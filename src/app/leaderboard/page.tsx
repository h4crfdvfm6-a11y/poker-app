"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { gbp } from "@/lib/money";
import "../admin/hub.css";
import "./leaderboard.css";

type Row = { rank: number; memberId: string; name: string; net: number; hands: number; me: boolean };

const PERIODS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 0, label: "All time" },
] as const;

const signed = (n: number) => (n > 0 ? `+${gbp(n)}` : gbp(n));

/** Leaderboard (ClubGG style): the club's top players by winnings or hands played. */
export default function LeaderboardPage() {
  const [days, setDays] = useState<number>(7);
  const [by, setBy] = useState<"net" | "hands">("net");
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    let live = true;
    setRows(null);
    void fetch(`/api/leaderboard?days=${days}&by=${by}`, { cache: "no-store" }).then(async (res) => {
      if (live && res.ok) setRows(((await res.json()) as { rows: Row[] }).rows);
    });
    return () => {
      live = false;
    };
  }, [days, by]);

  return (
    <main className="hub">
      <header className="hub-top">
        <Link href="/lobby" className="hub-back" aria-label="Back to the club">
          ‹
        </Link>
        <h1>Leaderboard</h1>
        <span />
      </header>
      <div className="hub-body">
        <div className="hub-seg">
          <button className={by === "net" ? "on" : ""} onClick={() => setBy("net")}>
            Winnings
          </button>
          <button className={by === "hands" ? "on" : ""} onClick={() => setBy("hands")}>
            Hands
          </button>
        </div>
        <div className="hub-seg">
          {PERIODS.map((p) => (
            <button key={p.days} className={days === p.days ? "on" : ""} onClick={() => setDays(p.days)}>
              {p.label}
            </button>
          ))}
        </div>
        {rows == null ? (
          <p className="hub-empty">Loading…</p>
        ) : !rows.length ? (
          <p className="hub-empty">No cash hands played yet in this time.</p>
        ) : (
          <div className="lb-list">
            {rows.map((r) => (
              <div key={r.memberId} className={`lb-row${r.me ? " me" : ""}${r.rank <= 3 ? ` top top${r.rank}` : ""}`}>
                <span className="lb-rank">{r.rank <= 3 ? ["🥇", "🥈", "🥉"][r.rank - 1] : r.rank}</span>
                <span className="lb-name">
                  {r.me ? "You" : r.name}
                  <small>{r.hands.toLocaleString("en-GB")} hands</small>
                </span>
                <b className={by === "net" ? (r.net > 0 ? "hub-pos" : r.net < 0 ? "hub-neg" : "") : "hub-goldtxt"}>
                  {by === "net" ? signed(r.net) : r.hands.toLocaleString("en-GB")}
                </b>
              </div>
            ))}
          </div>
        )}
        <p className="hub-muted lb-note">Cash games only. Bots are not on the board.</p>
      </div>
    </main>
  );
}
