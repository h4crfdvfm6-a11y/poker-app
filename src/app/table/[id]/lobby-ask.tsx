"use client";

import { useEffect, useRef } from "react";
import { lobbyChoice, type LobbySeat } from "@/lib/lobby-choice";

/** Tapping Lobby while seated: keep the seat, leave the table, or stay here. */
export function LobbyAsk({
  seat,
  myTurn,
  busy,
  keep,
  leave,
  stay,
}: {
  seat: LobbySeat;
  myTurn: boolean;
  busy: boolean;
  keep: () => void;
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
        <div id="lobby-ask-title" className="text-base font-extrabold">
          Going to the lobby?
        </div>
        {myTurn ? <div style={{ color: "#f6c74a", fontWeight: 700 }}>It is your turn now.</div> : null}
        <div>
          <button type="button" className="cs-sheet-btn w-full font-bold" onClick={keep}>
            Keep my seat
          </button>
          <p style={{ color: "#9ea8b8", marginTop: 5 }}>{words.keep}</p>
        </div>
        <div>
          <button type="button" className="cs-sheet-btn danger w-full font-bold" disabled={busy} onClick={leave}>
            {words.leaveLabel}
          </button>
          <p style={{ color: "#9ea8b8", marginTop: 5 }}>{words.leave}</p>
        </div>
        <button type="button" className="cs-sheet-btn w-full font-bold" onClick={stay}>
          Stay here
        </button>
      </div>
    </>
  );
}
