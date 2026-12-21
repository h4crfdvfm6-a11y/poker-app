"use client";

import { useEffect, useState } from "react";
import { gbp } from "@/lib/money";
import "./jackpot-burst.css";

type Hit = { pool?: number; loserName?: string; loserHand?: string; winnerName?: string };

/**
 * Bad Beat Jackpot hit at this table: a small gold card under the top bar
 * (like the lobby pop-up, but small). It never takes taps and fades out by
 * itself after a few seconds, so it doesn't get in the players' way.
 */
export function JackpotBurst({ hit }: { hit: unknown }) {
  const h = (hit && typeof hit === "object" ? hit : {}) as Hit;
  const [on, setOn] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setOn(false), 6000);
    return () => clearTimeout(t);
  }, []);
  if (!on) return null;
  return (
    <div className="jb-card" aria-live="polite">
      <span className="jb-row">
        <span className="jb-title">💰 BAD BEAT JACKPOT</span>
        {h.pool ? <b className="jb-amount">{gbp(h.pool)}</b> : null}
      </span>
      {h.loserName ? (
        <span className="jb-line">
          {h.loserName} lost with {h.loserHand || "a monster"}
          {h.winnerName ? ` to ${h.winnerName}` : ""}
        </span>
      ) : null}
    </div>
  );
}
