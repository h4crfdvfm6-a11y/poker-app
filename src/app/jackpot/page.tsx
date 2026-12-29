"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { gbp } from "@/lib/money";
import "../admin/hub.css";
import "./jackpot.css";

type Hit = {
  id: string;
  at: string;
  tableTitle: string;
  potKind: "holdem" | "omaha";
  pool: number;
  loserName: string;
  loserHand: string;
  loserPay: number;
  winnerName: string;
  winnerHand: string;
  winnerPay: number;
  othersPay: number;
  othersCount: number;
};
type Data = {
  enabled: boolean;
  holdem: { balance: number; backup: number; hand: string };
  omaha: { balance: number; backup: number };
  backupPct: number;
  feeSharePct: number;
  hits: Hit[];
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** Bad Beat Jackpot: how it works, both jackpots and the last winners. */
export default function JackpotPage() {
  const [data, setData] = useState<Data | null>(null);

  useEffect(() => {
    const load = () =>
      fetch("/api/jackpot", { cache: "no-store" })
        .then((r) => r.json())
        .then(setData)
        .catch(() => undefined);
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 15_000);
    return () => clearInterval(t);
  }, []);

  return (
    <main className="hub">
      <header className="hub-top">
        <Link href="/lobby" className="hub-back" aria-label="Back to the club">
          ‹
        </Link>
        <h1>Bad Beat Jackpot</h1>
        <span />
      </header>
      {!data ? (
        <p className="hub-empty">Loading…</p>
      ) : (
        <div className="hub-body">
          {!data.enabled ? <p className="jp-off">The jackpot is switched off in this club right now.</p> : null}

          <section className="jp-pots">
            <div className="hub-card jp-pot">
              <span className="hub-muted">Hold&apos;em &amp; Short Deck</span>
              <b className="hub-goldtxt">{gbp(data.holdem.balance)}</b>
              <span>
                Lose with <b>{data.holdem.hand}</b> or better
              </span>
              <small className="hub-muted">Next jackpot starts at {gbp(data.holdem.backup)}</small>
            </div>
            <div className="hub-card jp-pot">
              <span className="hub-muted">Omaha (all kinds)</span>
              <b className="hub-goldtxt">{gbp(data.omaha.balance)}</b>
              <span>
                Lose with <b>Four of a Kind</b> or better
              </span>
              <small className="hub-muted">Next jackpot starts at {gbp(data.omaha.backup)}</small>
            </div>
          </section>

          <section className="hub-card jp-rules">
            <h3>How it works</h3>
            <ul>
              <li>Cash tables with the BAD BEAT tag only.</li>
              <li>At least 4 players dealt in, and a pot of 10 big blinds or more.</li>
              <li>The hand goes to showdown, and a very strong hand loses.</li>
              <li>
                Any losing hand can win it, not only the second best. If more than one is strong enough, the strongest
                one counts. The jackpot is paid once per hand.
              </li>
              <li>Both that losing hand and the winning hand must use both their hole cards (Omaha: exactly two).</li>
              <li>
                Hold&apos;em: the losing hand needed starts at AAAKK and gets easier as the jackpot grows. Omaha: Four of a
                Kind or better.
              </li>
            </ul>
            <h3>Who gets paid</h3>
            <div className="jp-split">
              <span>
                <b>50%</b>
                Loser
              </span>
              <span>
                <b>25%</b>
                Winner
              </span>
              <span>
                <b>25%</b>
                Rest of the table
              </span>
            </div>
            <p className="hub-muted jp-small">
              {data.feeSharePct}% of the table fee on big pots goes to the jackpot. {data.backupPct}% of that is kept
              back, so after a win the next jackpot never starts from zero. Play chips only.
            </p>
          </section>

          <section className="jp-hits">
            <h3>Last winners</h3>
            {!data.hits.length ? (
              <p className="hub-muted">No jackpot won yet. It could be you!</p>
            ) : (
              data.hits.map((h) => (
                <div key={h.id} className="hub-card jp-hit">
                  <div className="jp-hit-top">
                    <b className="hub-goldtxt">{gbp(h.pool)}</b>
                    <span className="hub-muted">
                      {when(h.at)} · {h.potKind === "omaha" ? "Omaha" : "Hold'em"}
                    </span>
                  </div>
                  <p>
                    <b>{h.loserName}</b> lost with {h.loserHand || "a monster"} to <b>{h.winnerName}</b>
                    {h.winnerHand ? ` (${h.winnerHand})` : ""}
                    {h.tableTitle ? ` at ${h.tableTitle}` : ""}.
                  </p>
                  <p className="hub-muted jp-small">
                    Loser {gbp(h.loserPay)} · Winner {gbp(h.winnerPay)}
                    {h.othersCount ? ` · ${h.othersCount} others shared ${gbp(h.othersPay)}` : ""}
                  </p>
                </div>
              ))
            )}
          </section>
        </div>
      )}
    </main>
  );
}
