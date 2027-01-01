"use client";

import { useState } from "react";
import { netFetch } from "./connection";
import { PlayingCard } from "./table-parts";

/** Always labelled with the old hand number; never replaces the live board. */
export function RabbitHunt({ tableId, handNo }: { tableId: string; handNo: number }) {
  const [boards, setBoards] = useState<string[][] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function reveal() {
    setBusy(true);
    setError("");
    try {
      const res = await netFetch(`/api/table/${tableId}/rabbit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handNo }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not show rabbit board");
      setBoards(json.boards);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not show rabbit board");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="cs-sheet-box" aria-label={`Rabbit hunt for finished hand ${handNo}`}>
      <h3>Rabbit hunt · finished hand #{handNo}</h3>
      <p>The board that would have come. This does not change the result or pause play.</p>
      {!boards ? (
        <button type="button" className="cs-sheet-btn" disabled={busy} onClick={() => void reveal()}>
          {busy ? "Loading…" : "Show rabbit board"}
        </button>
      ) : boards.map((board, i) => (
        <div key={i}>
          {boards.length > 1 ? <p>Board {i + 1}</p> : null}
          <div className="cs-board">{board.map((card) => <PlayingCard key={card} card={card} blink={false} />)}</div>
        </div>
      ))}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
