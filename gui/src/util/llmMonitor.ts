import type { LlmServerSlot, LlmServerStatus } from "core/llm/llmServerStatus";

export type SlotPhase = "prefill" | "generating" | "idle";

export interface SlotView {
  id: number;
  phase: SlotPhase;
  /** Context tokens in use (current request, or last request when idle) */
  used: number;
  nCtx: number;
  /** Prefill: prompt tokens read so far that were not cached */
  newPromptTokens: number;
  cachedPromptTokens: number;
  /** Generating: tokens generated so far */
  nDecoded: number;
  /** tok/s: prompt reading speed when prefilling, generation speed otherwise */
  rate: number;
}

export interface MonitorView {
  state: LlmServerStatus["state"];
  serverUrl?: string;
  error?: string;
  /** Server busy: slots show the last reading */
  stale: boolean;
  slots: SlotView[];
}

interface SlotSample {
  t: number;
  idTask?: number;
  nDecoded: number;
  donePrompt: number;
}

/**
 * Turns successive /slots readings into context use and tokens/sec per slot.
 * Generation speed is smoothed; a slot that finished keeps showing its last
 * request. Port of tools/llm_watch.py.
 */
export class LlmMonitorTracker {
  private prev = new Map<number, SlotSample>();
  private genRates = new Map<number, number>();
  private promptRates = new Map<number, number>();
  private last = new Map<number, { used: number; nCtx: number; rate: number }>();
  private lastSlots: LlmServerSlot[] = [];

  update(status: LlmServerStatus, nowMs: number): MonitorView {
    let slots: LlmServerSlot[] = [];
    const stale = status.state === "busy";
    if (status.state === "ok") {
      slots = status.slots;
      this.lastSlots = slots;
    } else if (stale) {
      slots = this.lastSlots;
    }

    const views: SlotView[] = [];
    for (const s of slots) {
      const doneP = s.nPromptTokensProcessed + s.nPromptTokensCache;
      const p = this.prev.get(s.id) ?? {
        t: nowMs,
        idTask: s.idTask,
        nDecoded: s.nDecoded,
        donePrompt: doneP,
      };
      const sameTask = s.idTask === p.idTask;
      const dec0 = sameTask ? p.nDecoded : 0;
      const pp0 = sameTask ? p.donePrompt : 0;
      const dt = Math.max((nowMs - p.t) / 1000, 1e-6);

      if (s.isProcessing) {
        const used = s.nPromptTokens + s.nDecoded;
        let phase: SlotPhase;
        let rate: number;
        if (s.nDecoded === 0) {
          // Still reading the prompt (prefill)
          phase = "prefill";
          if (!stale) {
            this.promptRates.set(
              s.id,
              sameTask ? Math.max(doneP - pp0, 0) / dt : 0,
            );
          }
          rate = this.promptRates.get(s.id) ?? 0;
        } else {
          phase = "generating";
          const inst = Math.max(s.nDecoded - dec0, 0) / dt;
          const r = this.genRates.get(s.id) ?? inst;
          if (!stale) {
            this.genRates.set(s.id, sameTask ? 0.7 * r + 0.3 * inst : inst);
          }
          rate = this.genRates.get(s.id) ?? 0;
        }
        this.last.set(s.id, {
          used,
          nCtx: s.nCtx,
          rate: this.genRates.get(s.id) ?? 0,
        });
        views.push({
          id: s.id,
          phase,
          used,
          nCtx: s.nCtx,
          newPromptTokens: doneP - s.nPromptTokensCache,
          cachedPromptTokens: s.nPromptTokensCache,
          nDecoded: s.nDecoded,
          rate,
        });
      } else {
        const l = this.last.get(s.id);
        if (l) {
          views.push({
            id: s.id,
            phase: "idle",
            used: l.used,
            nCtx: l.nCtx,
            newPromptTokens: 0,
            cachedPromptTokens: 0,
            nDecoded: 0,
            rate: l.rate,
          });
        }
      }
      if (!stale) {
        this.prev.set(s.id, {
          t: nowMs,
          idTask: s.idTask,
          nDecoded: s.nDecoded,
          donePrompt: doneP,
        });
      }
    }

    return {
      state: status.state,
      serverUrl: "serverUrl" in status ? status.serverUrl : undefined,
      error: status.state === "unreachable" ? status.error : undefined,
      stale,
      slots: views,
    };
  }
}

export function formatTokens(n: number): string {
  return n >= 10000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}
