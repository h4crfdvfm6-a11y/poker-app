"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { gbp } from "@/lib/money";
import "../hub.css";

type Game = {
  tableId: string;
  title: string;
  tag: string;
  sb: number;
  bb: number;
  buyin: number;
  hands: number;
  fee: number;
  pnl: number;
  startedAt: string;
  running: boolean;
};
type Data = {
  from: string;
  to: string;
  days: number;
  games: number;
  fee: number;
  pnl: number;
  byDay: Array<{ day: string; games: Game[] }>;
  error?: string;
};

const DAY_MS = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);
const shift = (day: string, n: number) =>
  new Date(new Date(`${day}T00:00:00Z`).getTime() + n * DAY_MS).toISOString().slice(0, 10);
const hhmm = (iso: string) => new Date(iso).toISOString().slice(11, 16);

/** Club Data: the club's games, players' profit & loss and fees, by day (UTC). */
export default function ClubDataPage() {
  const [days, setDays] = useState(1);
  const [end, setEnd] = useState(today);
  const [data, setData] = useState<Data | null>(null);
  const [denied, setDenied] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/club-data?days=${days}&end=${end}`, { cache: "no-store" });
    if (res.status === 401 || res.status === 403) {
      setDenied(true);
      return;
    }
    setData(await res.json());
  }, [days, end]);

  useEffect(() => {
    void load();
  }, [load]);

  const atToday = end >= today();

  return (
    <main className="hub">
      <header className="hub-top">
        <Link href="/admin/club" className="hub-back" aria-label="Back">
          ‹
        </Link>
        <h1>Club Data</h1>
        <span />
      </header>
      {denied ? (
        <p className="hub-empty">Only the club&apos;s owner and managers can see this.</p>
      ) : (
        <div className="hub-body">
          <div className="hub-date">
            <button className="hub-round" aria-label="Earlier" onClick={() => setEnd((d) => shift(d, -days))}>
              ‹
            </button>
            <div className="mid">
              📅 {data?.from ?? shift(end, 1 - days)} ~ {end}
            </div>
            <button
              className="hub-round"
              aria-label="Later"
              disabled={atToday}
              onClick={() => setEnd((d) => (shift(d, days) > today() ? today() : shift(d, days)))}
            >
              ›
            </button>
          </div>
          <div className="hub-tz">
            Time zone<b>UTC 0</b>
          </div>
          <div className="hub-seg">
            {[1, 7, 14].map((n) => (
              <button key={n} className={days === n ? "on" : ""} onClick={() => setDays(n)}>
                {n === 1 ? "1 Day" : `${n} Days`}
              </button>
            ))}
          </div>
          <div className="hub-card hub-sum">
            <div>
              <small>Games</small>
              <b>{data?.games ?? "–"}</b>
            </div>
            <div>
              <small>Profit &amp; Loss</small>
              <b className={(data?.pnl ?? 0) < 0 ? "hub-neg" : (data?.pnl ?? 0) > 0 ? "hub-pos" : ""}>
                {data ? gbp(data.pnl) : "–"}
              </b>
            </div>
            <div>
              <small>Fee</small>
              <b>{data ? gbp(data.fee) : "–"}</b>
            </div>
          </div>
          {data && data.byDay.length > 0 ? (
            <a className="hub-download" href={`/api/admin/club-data?days=${days}&end=${end}&format=csv`} download>
              Download as spreadsheet (CSV)
            </a>
          ) : null}
          {data && data.byDay.length === 0 ? <p className="hub-empty">No games in these days.</p> : null}
          {data?.byDay.map((d) => (
            <section key={d.day} style={{ display: "grid", gap: "0.7rem" }}>
              <div className="hub-muted">{d.day}</div>
              {d.games.map((g) => (
                <div key={g.tableId} className="hub-game">
                  <div className="main">
                    <div className="head">
                      <span className={`hub-pill${g.running ? "" : " off"}`}>{g.running ? "Running" : "Closed"}</span>
                      <span className="title">{g.title}</span>
                    </div>
                    <div className="hub-row">
                      Blinds <b>{gbp(g.sb)} / {gbp(g.bb)}</b>
                    </div>
                    <div className="hub-row">
                      Buy-in <b>{gbp(g.buyin)}</b>
                    </div>
                    <div className="hub-row">
                      Hands <b>{g.hands}</b>
                    </div>
                    <div className="foot">
                      <span>🕑 {hhmm(g.startedAt)}</span>
                      <span>
                        <span className="hub-muted">Fee&nbsp;&nbsp;</span>
                        <b className="hub-goldtxt">{gbp(g.fee)}</b>
                      </span>
                    </div>
                  </div>
                  <div className={`hub-tag ${g.tag}`}>
                    <span>{g.tag}</span>
                  </div>
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
    </main>
  );
}
