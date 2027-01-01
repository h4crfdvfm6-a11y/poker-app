"use client";

import { useEffect, useRef } from "react";
import { lobbyChoice, type LobbySeat } from "@/lib/lobby-choice";

/**
 * "Leave the table?" for a seated player. From Lobby the other button keeps the
 * seat and goes to the lobby. From Leave table it is Cancel. ✕ or a tap outside stays.
 */
export function LobbyAsk({
  seat,
  busy,
  keep,
  leave,
  stay,
}: {
  seat: LobbySeat;
  busy: boolean;
  /** go to the lobby with the seat kept; null = only Cancel */
  keep: (() => void) | null;
  leave: () => void;
  stay: () => void;
}) {
  const words = lobbyChoice(seat);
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
        aria-labelledby="lobby-ask-title"
        tabIndex={-1}
        style={{ display: "grid", gap: 12, outline: "none" }}
        onKeyDown={(e) => {
          if (e.key === "Escape") stay();
        }}
      >
        <div className="flex items-center justify-between">
          <div id="lobby-ask-title" className="text-base font-extrabold">
            {words.title}
          </div>
          <button type="button" className="cs-sheet-btn" aria-label="Stay at the table" onClick={stay}>
            ✕
          </button>
        </div>
        <div style={{ fontSize: 15 }}>{words.line}</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <button type="button" className="cs-sheet-btn font-bold" onClick={keep ?? stay}>
            {keep ? "Keep my seat" : "Cancel"}
          </button>
          <button type="button" className="cs-sheet-btn danger font-bold" disabled={busy} onClick={leave}>
            {words.leave}
          </button>
        </div>
      </div>
    </>
  );
}
