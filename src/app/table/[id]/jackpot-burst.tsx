"use client";

import { useEffect, useState } from "react";
import "./jackpot-burst.css";

const COINS = Array.from({ length: 18 }, (_, i) => ({
  left: (i * 37) % 100,
  delay: (i % 6) * 0.22,
  dur: 1.8 + ((i * 7) % 5) * 0.2,
  // gold coins are drawn in CSS: the 🪙 emoji is missing on some phones
  bag: i % 3 === 0,
}));

/**
 * Bad Beat Jackpot hit at this table: gold coins rain for a few seconds and a
 * banner shows at the top. It never takes taps and goes away by itself, so it
 * doesn't get in the way of names, cards or buttons.
 */
export function JackpotBurst() {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setOn(false), 4500);
    return () => clearTimeout(t);
  }, []);
  if (!on) return null;
  return (
    <div className="jb-wrap" aria-live="polite">
      <div className="jb-banner">BAD BEAT JACKPOT!</div>
      {COINS.map((c, i) => (
        <span
          key={i}
          className="jb-coin"
          aria-hidden="true"
          style={{ left: `${c.left}%`, animationDelay: `${c.delay}s`, animationDuration: `${c.dur}s` }}
        >
          {c.bag ? "💰" : <i className="jb-disc" />}
        </span>
      ))}
    </div>
  );
}
