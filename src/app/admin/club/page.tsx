"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { gbp } from "@/lib/money";
import "../hub.css";

type Stats = { games: number; hands: number; fee: number; jackpot: number; revenue: number };
type AdminData = { club: string; joinDate: string | null; groups: Record<string, Stats> };

const GROUPS = ["NLH", "PLO", "6+", "AoF", "OFC", "SNG", "MTT"];

/** Club Admin: all-time totals for each kind of game, and the club's admin pages. */
export default function ClubAdminPage() {
  const [data, setData] = useState<AdminData | null>(null);
  const [denied, setDenied] = useState(false);
  const [group, setGroup] = useState("NLH");

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/admin/club-data?view=admin", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setDenied(true);
        return;
      }
      setData(await res.json());
    })();
  }, []);

  const s = data?.groups[group];
  const tourney = group === "SNG" || group === "MTT";

  return (
    <main className="hub">
      <header className="hub-top">
        <Link href="/lobby" className="hub-back" aria-label="Back to the club">
          ‹
        </Link>
        <h1>Club Admin</h1>
        <span />
      </header>
      {denied ? (
        <div className="hub-body">
          <p className="hub-empty">Only the club&apos;s owner and managers can open this.</p>
          <div className="hub-menu">
            <Link href="/admin">
              <span className="ico">🔑</span>Sign in to admin<span className="go">›</span>
            </Link>
          </div>
        </div>
      ) : (
        <div className="hub-body">
          <div className="hub-row" style={{ fontSize: "0.95rem" }}>
            {data?.club || "Club"} · opened <b>{data?.joinDate ?? "–"}</b>
          </div>
          <div className="hub-seg">
            {GROUPS.map((g) => (
              <button key={g} className={group === g ? "on" : ""} onClick={() => setGroup(g)}>
                {g}
              </button>
            ))}
          </div>
          <div className="hub-card">
            <div className="hub-goldtxt" style={{ fontWeight: 700, fontSize: "1.2rem", marginBottom: "0.7rem" }}>
              {group}
            </div>
            <div className="hub-stats">
              <div>
                <small>Games</small>
                <b>{s?.games.toLocaleString("en-GB") ?? "–"}</b>
              </div>
              <div>
                <small>{tourney ? "Entry fees" : "Hands"}</small>
                <b>{tourney ? (s ? gbp(s.fee) : "–") : (s?.hands.toLocaleString("en-GB") ?? "–")}</b>
              </div>
              <div>
                <small>Fee (rake)</small>
                <b>{s ? gbp(s.fee) : "–"}</b>
              </div>
              <div>
                <small>Bad Beat share</small>
                <b>{s ? gbp(s.jackpot) : "–"}</b>
              </div>
              <div>
                <small>Club revenue</small>
                <b className="hub-goldtxt">{s ? gbp(s.revenue) : "–"}</b>
              </div>
            </div>
          </div>
          <nav className="hub-menu">
            <Link href="/admin/members">
              <span className="ico">👥</span>Members<span className="go">›</span>
            </Link>
            <Link href="/admin/counter">
              <span className="ico">💷</span>Counter<span className="go">›</span>
            </Link>
            <Link href="/admin/data">
              <span className="ico">📊</span>Game Data<span className="go">›</span>
            </Link>
            <Link href="/admin">
              <span className="ico">⚙️</span>Tables, chips, members, rake &amp; jackpot<span className="go">›</span>
            </Link>
          </nav>
        </div>
      )}
    </main>
  );
}
