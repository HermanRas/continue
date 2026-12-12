import type { LlmServerSlot } from "core/llm/llmServerStatus";
import { describe, expect, it } from "vitest";
import { formatTokens, LlmMonitorTracker } from "./llmMonitor";

function slot(overrides: Partial<LlmServerSlot>): LlmServerSlot {
  return {
    id: 0,
    idTask: 1,
    nCtx: 1000,
    isProcessing: true,
    nDecoded: 0,
    nPromptTokens: 0,
    nPromptTokensProcessed: 0,
    nPromptTokensCache: 0,
    ...overrides,
  };
}

const ok = (...slots: LlmServerSlot[]) => ({
  state: "ok" as const,
  serverUrl: "http://host:8080",
  slots,
});

describe("LlmMonitorTracker", () => {
  it("reports prompt reading speed during prefill", () => {
    const t = new LlmMonitorTracker();
    t.update(
      ok(slot({ nPromptTokens: 300, nPromptTokensProcessed: 100, nPromptTokensCache: 200 })),
      0,
    );
    const view = t.update(
      ok(slot({ nPromptTokens: 700, nPromptTokensProcessed: 500, nPromptTokensCache: 200 })),
      2000,
    );
    expect(view.slots[0]).toMatchObject({
      phase: "prefill",
      used: 700,
      newPromptTokens: 500,
      cachedPromptTokens: 200,
      rate: 200,
    });
  });

  it("smooths generation speed and keeps the last request when idle", () => {
    const t = new LlmMonitorTracker();
    t.update(ok(slot({ nPromptTokens: 100, nDecoded: 10 })), 0);
    // first reading after start: 20 tok/s, smoothed from the initial 0
    let view = t.update(ok(slot({ nPromptTokens: 100, nDecoded: 30 })), 1000);
    expect(view.slots[0].phase).toBe("generating");
    expect(view.slots[0].used).toBe(130);
    expect(view.slots[0].rate).toBeCloseTo(6);

    view = t.update(ok(slot({ isProcessing: false })), 2000);
    expect(view.slots[0]).toMatchObject({ phase: "idle", used: 130 });
    expect(view.slots[0].rate).toBeCloseTo(6);
  });

  it("does not show slots that never processed a request", () => {
    const t = new LlmMonitorTracker();
    expect(t.update(ok(slot({ isProcessing: false })), 0).slots).toEqual([]);
  });

  it("keeps the last reading while the server is busy", () => {
    const t = new LlmMonitorTracker();
    t.update(ok(slot({ nPromptTokens: 50, nDecoded: 5 })), 0);
    const view = t.update(
      { state: "busy", serverUrl: "http://host:8080" },
      1000,
    );
    expect(view.stale).toBe(true);
    expect(view.slots[0].used).toBe(55);
  });

  it("shows no slots when unreachable", () => {
    const t = new LlmMonitorTracker();
    t.update(ok(slot({ nDecoded: 5 })), 0);
    const view = t.update(
      { state: "unreachable", serverUrl: "http://host:8080", error: "down" },
      1000,
    );
    expect(view).toMatchObject({ state: "unreachable", error: "down", slots: [] });
  });
});

describe("formatTokens", () => {
  it("abbreviates large counts", () => {
    expect(formatTokens(9999)).toBe("9999");
    expect(formatTokens(32768)).toBe("32.8k");
  });
});
