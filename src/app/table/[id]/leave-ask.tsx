"use client";

import { useEffect, useRef } from "react";
import { leaveWords, type LeaveSeat } from "@/lib/leave-words";

/** "Leave the table?" for a seated player who taps Leave table. ✕ or a tap outside is the same as Cancel. */
export function LeaveAsk({
  seat,
  busy,
  leave,
  stay,
}: {
  seat: LeaveSeat;
  busy: boolean;
  leave: () => void;
  stay: () => void;
}) {
  const words = leaveWords(seat);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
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
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <button type="button" className="cs-sheet-btn font-bold" onClick={stay}>
            Cancel
          </button>
          <button type="button" className="cs-sheet-btn danger font-bold" disabled={busy} onClick={leave}>
            {words.leave}
          </button>
        </div>
      </div>
    </>
  );
}
