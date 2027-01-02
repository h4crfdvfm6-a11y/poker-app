"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { gameTag } from "@/lib/game-groups";
import { gbp } from "@/lib/money";
import { DeleteAccount } from "../delete-account/delete-account";
import "../admin/hub.css";
import "./me.css";

type Stats = {
  hands: number;
  won: number;
  net: number;
  fee: number;
  biggestWin: number;
  biggestLoss: number;
  games: Array<{ gameType: string; hands: number; net: number }>;
};

type Rates = {
  cash: { hands: number; bbPer100: number | null };
  tournaments: { finished: number; itm: number | null; roi: number | null };
};

type Streets = {
  streets: {
    steal: number | null;
    flopCbet: number | null;
    flopFold: number | null;
    flopCall: number | null;
    flopRaise: number | null;
    turnCbet: number | null;
    turnFold: number | null;
    turnCall: number | null;
    turnRaise: number | null;
    wtsd: number | null;
    wsd: number | null;
    aggression: number | null;
  };
  best: Array<{ id: string; at: string; net: number; cards: string[]; gameType: string }>;
  worst: Array<{ id: string; at: string; net: number; cards: string[]; gameType: string }>;
};

type Preflop = {
  hands: number;
  skipped: number;
  vpip: number | null;
  pfr: number | null;
  threeBet: number | null;
  threeBetOpportunities: number;
  fourBet: number | null;
  fourBetOpportunities: number;
};

const PERIODS = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 0, label: "All time" },
] as const;

const signed = (n: number) => (n > 0 ? `+${gbp(n)}` : gbp(n));
const tone = (n: number) => (n > 0 ? "hub-pos" : n < 0 ? "hub-neg" : "");
const rate = (n: number | null) => (n == null ? "—" : `${n}%`);

/** My Data (ClubGG style): your cash-game numbers and a way into your hand history. */
export default function MyDataPage() {
  const [days, setDays] = useState<number>(7);
  const [stats, setStats] = useState<Stats | null>(null);
  const [rates, setRates] = useState<Rates | null>(null);
  const [preflop, setPreflop] = useState<Preflop | null>(null);
  const [street, setStreet] = useState<Streets | null>(null);
  const [game, setGame] = useState("");
  const [needLogin, setNeedLogin] = useState(false);
  const [deleted, setDeleted] = useState(false);

  useEffect(() => {
    let live = true;
    setStats(null);
    setRates(null);
    setPreflop(null);
    setStreet(null);
    const q = new URLSearchParams({ days: String(days) });
    if (game) q.set("game", game);
    void fetch(`/api/me/stats?${q}`, { cache: "no-store" }).then(async (res) => {
      if (!live) return;
      if (res.status === 401) return setNeedLogin(true);
      const body = (await res.json()) as { stats: Stats; rates: Rates; preflop: Preflop; streets: Streets };
      setStats(body.stats);
      setRates(body.rates);
      setPreflop(body.preflop);
      setStreet(body.streets);
    });
    return () => {
      live = false;
    };
  }, [days, game]);

  return (
    <main className="hub">
      <header className="hub-top">
        <Link href="/lobby" className="hub-back" aria-label="Back to the club">
          ‹
        </Link>
        <h1>My Data</h1>
        <span />
      </header>
      {deleted ? (
        <div className="hub-body" role="status">
          <p>Your account is deleted. You have been logged out.</p>
          <a href="/lobby" className="md-link">
            Back to Shark Club <span>›</span>
          </a>
        </div>
      ) : needLogin ? (
        <p className="hub-empty">Log in to see your numbers.</p>
      ) : (
        <div className="hub-body">
          <div className="hub-seg">
            {PERIODS.map((p) => (
              <button key={p.days} className={days === p.days ? "on" : ""} onClick={() => setDays(p.days)}>
                {p.label}
              </button>
            ))}
          </div>

          {!stats ? (
            <p className="hub-empty">Loading…</p>
          ) : (
            <>
              <section className="md-big hub-card">
                <span className="hub-muted">Win / loss</span>
                <b className={tone(stats.net)}>{signed(stats.net)}</b>
                <span className="hub-muted">Cash games only</span>
              </section>

              <section className="md-grid">
                <div className="hub-card">
                  <span className="hub-muted">Hands</span>
                  <b>{stats.hands.toLocaleString("en-GB")}</b>
                </div>
                <div className="hub-card">
                  <span className="hub-muted">Hands won</span>
                  <b>{stats.hands ? Math.round((stats.won / stats.hands) * 100) : 0}%</b>
                </div>
                <div className="hub-card">
                  <span className="hub-muted">Biggest win</span>
                  <b className={tone(stats.biggestWin)}>{signed(stats.biggestWin)}</b>
                </div>
                <div className="hub-card">
                  <span className="hub-muted">Biggest loss</span>
                  <b className={tone(stats.biggestLoss)}>{signed(stats.biggestLoss)}</b>
                </div>
                <div className="hub-card">
                  <span className="hub-muted">Fee paid</span>
                  <b>{gbp(stats.fee)}</b>
                </div>
                <div className="hub-card">
                  <span className="hub-muted">Per 100 hands</span>
                  <b className={tone(stats.net)}>{stats.hands ? signed(Math.round((stats.net / stats.hands) * 10000) / 100) : gbp(0)}</b>
                </div>
                <div className="hub-card">
                  <span className="hub-muted">BB/100</span>
                  <b className={tone(rates?.cash.bbPer100 ?? 0)}>
                    {rates?.cash.bbPer100 == null ? "—" : `${rates.cash.bbPer100 > 0 ? "+" : ""}${rates.cash.bbPer100}`}
                  </b>
                </div>
              </section>

              <section className="md-grid">
                <div className="hub-card">
                  <span className="hub-muted">Tournaments</span>
                  <b>{rates ? rates.tournaments.finished.toLocaleString("en-GB") : "—"}</b>
                </div>
                <div className="hub-card">
                  <span className="hub-muted">Tournament ITM</span>
                  <b>{rates?.tournaments.itm == null ? "—" : `${rates.tournaments.itm}%`}</b>
                </div>
                <div className="hub-card">
                  <span className="hub-muted">Tournament ROI</span>
                  <b className={tone(rates?.tournaments.roi ?? 0)}>
                    {rates?.tournaments.roi == null ? "—" : `${rates.tournaments.roi > 0 ? "+" : ""}${rates.tournaments.roi}%`}
                  </b>
                </div>
              </section>

              <section className="md-games">
                <h3>Preflop</h3>
                <p className="hub-muted md-note">
                  {preflop
                    ? `${preflop.hands.toLocaleString("en-GB")} hands with full history${
                        preflop.skipped
                          ? ` · ${preflop.skipped.toLocaleString("en-GB")} left out`
                          : ""
                      }`
                    : "Loading…"}
                </p>
                <div className="md-grid">
                  <div className="hub-card">
                    <span className="hub-muted">VPIP</span>
                    <b>{rate(preflop?.vpip ?? null)}</b>
                  </div>
                  <div className="hub-card">
                    <span className="hub-muted">PFR</span>
                    <b>{rate(preflop?.pfr ?? null)}</b>
                  </div>
                  <div className="hub-card">
                    <span className="hub-muted">3-Bet</span>
                    <b>{rate(preflop?.threeBet ?? null)}</b>
                  </div>
                  <div className="hub-card">
                    <span className="hub-muted">4-Bet</span>
                    <b>{rate(preflop?.fourBet ?? null)}</b>
                  </div>
                  <div className="hub-card">
                    <span className="hub-muted">Attempt to steal</span>
                    <b>{rate(street?.streets.steal ?? null)}</b>
                    <small className="hub-muted">Raised from a late seat when everyone folded to you.</small>
                  </div>
                </div>
              </section>

              <section className="md-games">
                <h3>Game</h3>
                <p className="hub-muted md-note">This choice changes the hand-history numbers below, and the preflop numbers above.</p>
                <select className="field" value={game} onChange={(e) => setGame(e.target.value)} aria-label="Game type">
                  <option value="">All games</option>
                  {(stats?.games ?? []).map((g) => (
                    <option key={g.gameType} value={g.gameType}>
                      {gameTag(g.gameType)}
                    </option>
                  ))}
                </select>
              </section>

              <section className="md-games">
                <h3>Flop</h3>
                <p className="hub-muted md-note">A dash means fewer than 10 chances.</p>
                <div className="md-grid">
                  <div className="hub-card"><span className="hub-muted">Continuation bet</span><b>{rate(street?.streets.flopCbet ?? null)}</b><small className="hub-muted">You raised before the flop, then bet the flop.</small></div>
                  <div className="hub-card"><span className="hub-muted">Fold to c-bet</span><b>{rate(street?.streets.flopFold ?? null)}</b><small className="hub-muted">You folded when the preflop raiser bet the flop.</small></div>
                  <div className="hub-card"><span className="hub-muted">Call c-bet</span><b>{rate(street?.streets.flopCall ?? null)}</b><small className="hub-muted">You called that flop bet.</small></div>
                  <div className="hub-card"><span className="hub-muted">Raise c-bet</span><b>{rate(street?.streets.flopRaise ?? null)}</b><small className="hub-muted">You raised that flop bet.</small></div>
                </div>
              </section>

              <section className="md-games">
                <h3>Turn</h3>
                <div className="md-grid">
                  <div className="hub-card"><span className="hub-muted">Continuation bet</span><b>{rate(street?.streets.turnCbet ?? null)}</b><small className="hub-muted">You made the flop continuation bet, then bet the turn too.</small></div>
                  <div className="hub-card"><span className="hub-muted">Fold to c-bet</span><b>{rate(street?.streets.turnFold ?? null)}</b><small className="hub-muted">You folded when that player bet again on the turn.</small></div>
                  <div className="hub-card"><span className="hub-muted">Call c-bet</span><b>{rate(street?.streets.turnCall ?? null)}</b><small className="hub-muted">You called that turn bet.</small></div>
                  <div className="hub-card"><span className="hub-muted">Raise c-bet</span><b>{rate(street?.streets.turnRaise ?? null)}</b><small className="hub-muted">You raised that turn bet.</small></div>
                </div>
              </section>

              <section className="md-games">
                <h3>River</h3>
                <div className="md-grid">
                  <div className="hub-card"><span className="hub-muted">Went to showdown</span><b>{rate(street?.streets.wtsd ?? null)}</b><small className="hub-muted">You saw the flop and were still in at the end.</small></div>
                  <div className="hub-card"><span className="hub-muted">Won at showdown</span><b>{rate(street?.streets.wsd ?? null)}</b><small className="hub-muted">You won chips when the hand reached a showdown.</small></div>
                  <div className="hub-card"><span className="hub-muted">Total aggression</span><b>{street?.streets.aggression == null ? "—" : street.streets.aggression}</b><small className="hub-muted">Bets and raises after the flop, divided by calls.</small></div>
                </div>
              </section>

              <section className="md-games">
                <h3>Best and worst, last 3 months</h3>
                {[...(street?.best ?? []), ...(street?.worst ?? [])].map((h) => (
                  <Link key={`${h.id}-${h.net}`} href={`/hands?hand=${h.id}`} className="md-game">
                    <span>{new Date(h.at).toLocaleDateString("en-GB")}</span>
                    <span className="hub-muted">{h.cards.join(" ") || "Cards not saved"}</span>
                    <b className={tone(h.net)}>{signed(h.net)}</b>
                  </Link>
                ))}
              </section>

              {stats.games.length ? (
                <section className="md-games">
                  <h3>By game</h3>
                  {stats.games.map((g) => (
                    <div key={g.gameType} className="md-game">
                      <span className="md-tag">{gameTag(g.gameType)}</span>
                      <span className="hub-muted">{g.hands.toLocaleString("en-GB")} hands</span>
                      <b className={tone(g.net)}>{signed(g.net)}</b>
                    </div>
                  ))}
                </section>
              ) : null}
            </>
          )}

          <Link href="/profile" className="md-link">
            My profile <span>›</span>
          </Link>
          <Link href="/hands" className="md-link">
            Hand History <span>›</span>
          </Link>
          <DeleteAccount onDeleted={() => setDeleted(true)} />
        </div>
      )}
    </main>
  );
}
