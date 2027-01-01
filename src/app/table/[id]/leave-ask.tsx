"use client";

import { useEffect, useRef, useState } from "react";
import { netFetch } from "./connection";
import { earlyWords, leaveWords, type LeaveSeat } from "@/lib/leave-words";

/** "Leave the table?" for a seated player who taps Leave table. ✕ or a tap outside is the same as Cancel. */
export function LeaveAsk({
  seat,
  busy,
  early,
  leave,
  stay,
}: {
  seat: LeaveSeat;
  busy: boolean;
  /** a table where leaving early means a wait; null = no such rule */
  early: { tableId: string; blinds: string } | null;
  leave: () => void;
  stay: () => void;
}) {
  const words = leaveWords(seat);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  // how many hands are still needed; null while asking, so nobody leaves before seeing the warning
  const [handsToGo, setHandsToGo] = useState<number | null>(early ? null : 0);
  const earlyTable = early?.tableId;
  useEffect(() => {
    if (!earlyTable) return;
    let stop = false;
    void netFetch(`/api/table/${earlyTable}/leave`, { cache: "no-store" })
      .then((r) => r.json())
      .catch(() => ({}))
      .then((json) => {
        if (!stop) setHandsToGo(Number(json.handsToGo) || 0);
      });
    return () => {
      stop = true;
    };
  }, [earlyTable]);
  const warning = early ? earlyWords(handsToGo ?? 0, early.blinds) : "";
  return (
    <>
      <div className="cs-sheet-backdrop" onClick={stay} />
      <div
        ref={box}
        className="cs-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-ask-title"
        tabIndex={-1}
        style={{ display: "grid", gap: 12, outline: "none" }}
        onKeyDown={(e) => {
          if (e.key === "Escape") stay();
        }}
      >
        <div className="flex items-center justify-between">
          <div id="leave-ask-title" className="text-base font-extrabold">
            {words.title}
          </div>
          <button type="button" className="cs-sheet-btn" aria-label="Stay at the table" onClick={stay}>
            ✕
          </button>
        </div>
        <div style={{ fontSize: 15 }}>{words.line}</div>
        {warning ? <div style={{ fontSize: 15, color: "#f6c74a" }}>{warning}</div> : null}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <button type="button" className="cs-sheet-btn font-bold" onClick={stay}>
            Cancel
          </button>
          <button type="button" className="cs-sheet-btn danger font-bold" disabled={busy || handsToGo == null} onClick={leave}>
            {words.leave}
          </button>
        </div>
      </div>
    </>
  );
}
