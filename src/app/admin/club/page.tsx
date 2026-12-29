"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CHIP_SIGN, gbp } from "@/lib/money";
import "../hub.css";

type Stats = { games: number; hands: number; fee: number; jackpot: number; revenue: number };
type AdminData = { club: string; joinDate: string | null; groups: Record<string, Stats> };

const GROUPS = ["NLH", "PLO", "6+", "AoF", "OFC", "SNG", "MTT"];

/** Club Admin: all-time totals for each kind of game, and the club's admin pages. */
export default function ClubAdminPage() {
  const [data, setData] = useState<AdminData | null>(null);
  const [denied, setDenied] = useState(false);
  const [group, setGroup] = useState("NLH");
  const [popup, setPopup] = useState("");
  const [popupMsg, setPopupMsg] = useState("");

  useEffect(() => {
    void fetch("/api/lobby", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: { club?: { popup?: { text?: string } } }) => setPopup(j.club?.popup?.text ?? ""))
      .catch(() => undefined);
  }, []);

  async function savePopup(text: string) {
    setPopupMsg("");
    const res = await fetch("/api/admin/notice", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ popup: text }),
    });
    if (res.ok) {
      setPopup(text);
      setPopupMsg(text ? "Saved. Every player sees it once, next time they open the club." : "Pop-up turned off.");
    } else setPopupMsg("Could not save it.");
  }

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
          <section className="hub-card" style={{ display: "grid", gap: "0.5rem" }}>
            <b className="hub-goldtxt">Pop-up message</b>
            <span className="hub-muted" style={{ fontSize: "0.85rem" }}>
              Shows once to each player when they open the club. Saving it again shows it again.
            </span>
            <textarea
              value={popup}
              maxLength={300}
              rows={3}
              onChange={(e) => setPopup(e.target.value)}
              placeholder="e.g. Tournament tonight at 8pm!"
              style={{
                width: "100%",
                padding: "0.6rem",
                borderRadius: "0.6rem",
                border: "1px solid #24356a",
                background: "#0f1b3d",
                color: "#eef1f8",
                fontSize: 16,
              }}
            />
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <button
                onClick={() => void savePopup(popup.trim())}
                style={{ flex: 1, padding: "0.55rem", border: 0, borderRadius: "0.6rem", background: "#e9b949", color: "#1b1405", fontWeight: 600 }}
              >
                Save and show
              </button>
              <button
                onClick={() => void savePopup("")}
                style={{ padding: "0.55rem 0.9rem", border: "1px solid #24356a", borderRadius: "0.6rem", background: "none", color: "#eef1f8" }}
              >
                Turn off
              </button>
            </div>
            {popupMsg ? <span style={{ fontSize: "0.85rem", color: "#3ccf7f" }}>{popupMsg}</span> : null}
            <Link href="/admin/notices" className="hub-goldtxt" style={{ padding: "0.4rem 0", fontSize: "0.92rem" }}>
              Club notices with dates ›
            </Link>
          </section>
          <nav className="hub-menu">
            <Link href="/admin/members">
              <span className="ico">👥</span>Members<span className="go">›</span>
            </Link>
            <Link href="/admin/counter">
              <span className="ico">{CHIP_SIGN}</span>Counter<span className="go">›</span>
            </Link>
            <Link href="/admin/data">
              <span className="ico">📊</span>Club Data<span className="go">›</span>
            </Link>
            <Link href="/games">
              <span className="ico">🏁</span>Game Data<span className="go">›</span>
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
