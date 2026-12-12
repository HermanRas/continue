import { ChevronDownIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { useContext, useEffect, useRef, useState } from "react";
import { IdeMessengerContext } from "../context/IdeMessenger";
import { useAppDispatch, useAppSelector } from "../redux/hooks";
import { selectSelectedChatModel } from "../redux/slices/configSlice";
import { setLlmMonitorCollapsed } from "../redux/slices/uiSlice";
import {
  formatTokens,
  LlmMonitorTracker,
  MonitorView,
  SlotView,
} from "../util/llmMonitor";

const POLL_MS = { ok: 1000, busy: 1000, unreachable: 3000, unsupported: 30000 };

function barColor(fraction: number) {
  if (fraction < 0.6) return "bg-success";
  if (fraction < 0.85) return "bg-warning";
  return "bg-error";
}

function phaseText(slot: SlotView) {
  const rate = `${slot.rate.toFixed(1)} tok/s`;
  switch (slot.phase) {
    case "prefill":
      return `reading prompt: ${formatTokens(slot.newPromptTokens)} new + ${formatTokens(slot.cachedPromptTokens)} cached · ${rate}`;
    case "generating":
      return `generating ${slot.nDecoded} tok · ${rate}`;
    default:
      return `last request · ${rate}`;
  }
}

function SlotRow({ slot, showId }: { slot: SlotView; showId: boolean }) {
  const fraction = Math.min(Math.max(slot.used / slot.nCtx, 0), 1);
  const pct = (100 * slot.used) / slot.nCtx;
  const active = slot.phase !== "idle";
  return (
    <div
      className={`flex flex-col gap-0.5 ${active ? "" : "opacity-60"}`}
      data-testid={`llm-monitor-slot-${slot.id}`}
    >
      <div className="flex items-center gap-2">
        {showId && (
          <span className="text-description shrink-0">
            {active ? "▶" : " "} {slot.id}
          </span>
        )}
        <div
          className="bg-vsc-input-background h-1.5 flex-1 overflow-hidden rounded-full"
          title={`${slot.used} / ${slot.nCtx} context tokens`}
        >
          <div
            className={`h-full rounded-full ${barColor(fraction)}`}
            style={{ width: `${fraction * 100}%` }}
          />
        </div>
        <span className="shrink-0 tabular-nums">
          {formatTokens(slot.used)}/{formatTokens(slot.nCtx)} ({pct.toFixed(1)}
          %)
        </span>
      </div>
      <span className="text-description tabular-nums">{phaseText(slot)}</span>
    </div>
  );
}

/**
 * Live context use and tokens/sec of the llama.cpp server behind the selected
 * chat model, read from its /slots endpoint. Hidden for other servers.
 */
export function LlmMonitorPanel() {
  const dispatch = useAppDispatch();
  const ideMessenger = useContext(IdeMessengerContext);
  const collapsed = useAppSelector((state) => state.ui.llmMonitorCollapsed);
  const chatModel = useAppSelector(selectSelectedChatModel);
  const [view, setView] = useState<MonitorView | undefined>();
  const tracker = useRef(new LlmMonitorTracker());

  useEffect(() => {
    tracker.current = new LlmMonitorTracker();
    setView(undefined);
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      let delay = POLL_MS.ok;
      if (!document.hidden) {
        try {
          const result = await ideMessenger.request(
            "llm/serverStatus",
            undefined,
          );
          if (cancelled) return;
          if (result.status === "success") {
            const next = tracker.current.update(result.content, Date.now());
            setView(next);
            delay = POLL_MS[next.state];
          } else {
            delay = POLL_MS.unsupported;
          }
        } catch {
          // Keep polling: a failed request must not stop the monitor
          delay = POLL_MS.unsupported;
        }
      }
      if (!cancelled) {
        timer = setTimeout(poll, delay);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ideMessenger, chatModel?.title]);

  if (!view || view.state === "unsupported") {
    return null;
  }

  const host = view.serverUrl?.replace(/^https?:\/\//, "");
  const activeSlot = view.slots.find((s) => s.phase !== "idle");
  let status: React.ReactNode = null;
  if (view.state === "unreachable") {
    status = <span className="text-error">unreachable</span>;
  } else if (view.stale) {
    status = <span className="text-warning">busy, showing last reading</span>;
  } else if (collapsed && activeSlot) {
    status = (
      <span className="tabular-nums">
        {((100 * activeSlot.used) / activeSlot.nCtx).toFixed(0)}% ctx ·{" "}
        {activeSlot.rate.toFixed(1)} tok/s
      </span>
    );
  } else if (!activeSlot) {
    status = <span className="text-description">idle</span>;
  }

  const Chevron = collapsed ? ChevronRightIcon : ChevronDownIcon;
  return (
    <div
      className="border-border text-2xs mx-2 mb-1 flex flex-col gap-1 rounded-md border border-solid px-2 py-1"
      data-testid="llm-monitor"
    >
      <div
        className="flex cursor-pointer select-none items-center gap-1.5"
        onClick={() => dispatch(setLlmMonitorCollapsed(!collapsed))}
        title={view.error ?? view.serverUrl}
      >
        <Chevron className="h-3 w-3 shrink-0" />
        <span className="font-medium">LLM</span>
        <span className="text-description min-w-0 flex-1 truncate">{host}</span>
        {status}
      </div>
      {!collapsed &&
        view.slots.map((slot) => (
          <SlotRow
            key={slot.id}
            slot={slot}
            showId={view.slots.length > 1}
          />
        ))}
    </div>
  );
}
