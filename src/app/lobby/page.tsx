"use client";

import Link from "next/link";
import { LobbyTournaments, type LobbyTournament } from "./lobby-tournaments";
import { AskChips } from "./ask-chips";
import { LoginOrJoin, SetupLogin, logOut } from "./login-box";
import { useCallback, useEffect, useRef, useState } from "react";
import { gameGroup, gameTag } from "@/lib/game-groups";
import { CHIP_SIGN, gbp, plainChips } from "@/lib/money";
import { ruleWords, type TableRules } from "@/lib/table-rules";
import "../admin/hub.css";
import type { ShownNotice } from "@/lib/notices";
import { NoticeBoard, NoticePopups } from "./club-notices";
import { earlyWords } from "@/lib/leave-words";
import { MiniTable } from "./mini-table";
import "./club-home.css";

type LobbyTable = {
  id: string;
  title: string;
  game_type?: string;
  sb: string | number;
  bb: string | number;
  seats: number;
  seated?: number;
  rake_percent: string | number;
  rake_cap_bb: string | number;
  bbjp_enabled: boolean;
  squid_enabled?: boolean;
  squid_target?: number;
  cucurucho_enabled?: boolean;
  cucurucho_ante_bb?: string | number;
  buyin_min: string | number;
  buyin_max: string | number;
  rules?: TableRules;
};

type LobbyData = {
  myTables?: Array<{ table_id: string; title: string; format: string }>;
  /** said leave during a hand: the chips come back when it ends */
  leavingTables?: Array<{ table_id: string; title: string; format: string }>;
  canAdmin?: boolean;
  tournaments?: LobbyTournament[];
  myTournamentIds?: string[];
  club: {
    name: string;
    id?: string;
    code?: string | null;
    notice?: string;
    popup?: { text: string; at: string | null };
    notices?: ShownNotice[];
    level?: number;
    players?: number;
    isSharkClub?: boolean;
    hasLogo?: boolean;
    paused?: boolean;
  };
  tables: LobbyTable[];
  bbjp: {
    balance: string | number;
    enabled: boolean;
    trigger_hand: string;
    cycle_collections?: number;
    minimum_hand?: string;
    omaha_balance?: number;
    last_hit?: {
      id: string;
      pool: number;
      tableTitle: string;
      potKind: "holdem" | "omaha";
      loserName: string;
      loserHand: string;
      winnerName: string;
    } | null;
  };
  me: { id: string; display_name: string; chip_balance: string | number; username?: string | null } | null;
};

const TABS = ["All", "NLH", "PLO", "AoF", "6+", "OFC", "SNG", "MTT"] as const;

/** A number that counts up (or down) smoothly to its new value, so the jackpot looks alive. */
function useCountUp(target: number, ms = 1200) {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = from.current;
    if (start === target) return;
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      const v = Math.round((start + (target - start) * eased) * 100) / 100;
      setShown(v);
      from.current = v;
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return shown;
}

/** Big 3D gold text for the Bad Beat Jackpot board. */
function Gold3d({ text }: { text: string }) {
  return (
    <span className="g3d">
      <span className="back" aria-hidden="true">
        {text}
      </span>
      <span className="front">{text}</span>
    </span>
  );
}

/** Club home page (the lobby), laid out like a ClubGG club in Shark Club colours. */
export default function LobbyPage() {
  const [data, setData] = useState<LobbyData | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("All");
  const [running, setRunning] = useState(false);
  const [hideFull, setHideFull] = useState(false);
  const [barOpen, setBarOpen] = useState(true);
  const [inbox, setInbox] = useState(0);
  const [editing, setEditing] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [noticeText, setNoticeText] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/lobby", { cache: "no-store" });
    setData(await res.json());
  }, []);

  useEffect(() => {
    void load();
    // keep the jackpot, seats and notice up to date while the club page is open
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 10_000);
    return () => clearInterval(t);
  }, [load]);

  // the jackpot amount counts up smoothly when a pot adds to it
  const jackpot = useCountUp(Number(data?.bbjp.balance ?? 0));
  const omahaJackpot = useCountUp(Number(data?.bbjp.omaha_balance ?? 0));

  // the jackpot board swaps Hold'em ↔ Omaha every 5 s (a swipe or a dot resets the timer)
  const [bbSlide, setBbSlide] = useState(0);
  const touchX = useRef<number | null>(null);
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") setBbSlide((v) => 1 - v);
    }, 5000);
    return () => clearInterval(t);
  }, [bbSlide]);

  // a jackpot was won in the last 2 days: every player sees it once (remembered on this phone)
  const lastHit = data?.bbjp.last_hit ?? null;
  const [hitShown, setHitShown] = useState<typeof lastHit>(null);
  const hitKey = data?.club.id ? `sc_bbjp_hit_${data.club.id}` : null;
  useEffect(() => {
    if (!lastHit || !hitKey) return;
    let seen: string | null = null;
    try {
      seen = window.localStorage.getItem(hitKey);
    } catch {
      /* storage unavailable: show it */
    }
    if (seen !== lastHit.id) setHitShown(lastHit);
  }, [lastHit, hitKey]);
  function closeHit() {
    try {
      if (hitKey && hitShown) window.localStorage.setItem(hitKey, hitShown.id);
    } catch {
      /* ignore */
    }
    setHitShown(null);
  }

  // the club's pop-up notice: shown once per version (remembered on this phone)
  const [popup, setPopup] = useState<string | null>(null);
  const popupKey = data?.club.id && data.club.popup?.at ? `sc_popup_${data.club.id}` : null;
  const popupAt = data?.club.popup?.at ?? null;
  const popupText = data?.club.popup?.text ?? "";
  useEffect(() => {
    if (!popupKey || !popupAt || !popupText) return;
    let seen: string | null = null;
    try {
      seen = window.localStorage.getItem(popupKey);
    } catch {
      /* storage unavailable: show it */
    }
    if (seen !== popupAt) setPopup(popupText);
  }, [popupKey, popupAt, popupText]);
  function closePopup() {
    setPopup(null);
    try {
      if (popupKey && popupAt) window.localStorage.setItem(popupKey, popupAt);
    } catch {
      /* ignore */
    }
  }

  // tables just left: off the screen at once, without waiting for the answer
  const [gone, setGone] = useState<string[]>([]);
  const [leaveError, setLeaveError] = useState("");
  const myTables = (data?.myTables ?? []).filter((t) => !gone.includes(t.table_id));
  const leavingCash = (data?.leavingTables ?? []).filter((t) => t.format !== "tournament");
  // until the chips are back: keep looking, so the amount at the top is right
  const stillLeaving = Boolean(data?.leavingTables?.length);
  useEffect(() => {
    if (!stillLeaving) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 2000);
    return () => clearInterval(t);
  }, [stillLeaving, load]);

  // registered in a tournament: keep the list fresh so "Go to your table" appears when it starts
  const waitingForTournament = Boolean(data?.tournaments?.some((t) => data.myTournamentIds?.includes(t.id)));
  useEffect(() => {
    if (!waitingForTournament) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [waitingForTournament, load]);

  // admins: players waiting for chips (red number on Inbox)
  const canAdmin = Boolean(data?.canAdmin);
  useEffect(() => {
    if (!canAdmin) return;
    let stop = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const res = await fetch("/api/admin/chip-requests?count=1", { cache: "no-store" }).catch(() => null);
      if (!res?.ok) return;
      const json = await res.json().catch(() => ({}));
      if (!stop) setInbox(Number(json.pending) || 0);
    };
    void check();
    const t = setInterval(() => void check(), 15_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [canAdmin]);

  async function leaveFromLobby(table: { table_id: string; title: string; format: string }) {
    const url = `/api/table/${table.table_id}/leave`;
    let words = `Forfeit ${table.title}? You are out of the tournament and your buy-in is not given back.`;
    if (table.format !== "tournament") {
      // a table where leaving early means a wait says so first
      const early = await fetch(url, { cache: "no-store" })
        .then((r) => r.json())
        .catch(() => ({}));
      const at = data?.tables.find((t) => t.id === table.table_id);
      const warning = earlyWords(
        Number(early.handsToGo) || 0,
        at ? `${plainChips(at.sb)}/${plainChips(at.bb)}` : "these blinds",
      );
      words = `Leave ${table.title}? If you are in a hand, you fold.${warning ? ` ${warning}` : ""}`;
    }
    if (!window.confirm(words)) return;
    setLeaveError("");
    setGone((ids) => [...ids, table.table_id]);
    const res = await fetch(url, { method: "POST" }).catch(() => null);
    const why = res?.ok ? "" : ((await res?.json().catch(() => null)) as { error?: string } | null)?.error;
    // "Not seated": already off the table
    if (!res?.ok && why !== "Not seated") setLeaveError(`You are still at ${table.title}. Please try Leave again.`);
    await load();
    // from here the lobby's own list decides, so sitting down there again shows it again
    setGone((ids) => ids.filter((x) => x !== table.table_id));
  }

  async function saveNotice() {
    setSaving(true);
    const res = await fetch("/api/admin/notice", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: noticeText }),
    });
    setSaving(false);
    if (res.ok) {
      setEditing(false);
      await load();
    }
  }

  if (!data) {
    return (
      <main className="hub">
        <p className="hub-empty">Loading the club…</p>
      </main>
    );
  }

  const club = data.club;
  const tables = data.tables.filter((t) => {
    if (tab === "SNG" || tab === "MTT") return false;
    if (tab !== "All" && gameGroup(t.game_type || "NLH") !== tab) return false;
    if (running && !(t.seated ?? 0)) return false;
    if (hideFull && (t.seated ?? 0) >= t.seats) return false;
    return true;
  });
  const tournaments = (data.tournaments ?? []).filter((t) => {
    if (tab === "All") return true;
    // one table (Sit & Go, Spin & Gold) under SNG; several tables under MTT
    const oneTable = t.kind === "spin" || t.max_players <= 9;
    if (tab === "MTT") return !oneTable;
    if (tab === "SNG") return oneTable;
    return false;
  });
  const logo = club.hasLogo && club.id ? `/api/clubs/${club.id}/logo` : "/banners/app-icon.png";

  return (
    <main className="hub ch">
      <header className="hub-top">
        <Link href={data.me?.username ? "/clubs" : "/"} className="hub-back" aria-label="Back">
          ‹
        </Link>
        <h1>Club</h1>
        {/* always a way in for the owners: the PIN sign-in, or Club Admin once signed in */}
        <Link href={canAdmin ? "/admin/club" : "/admin"} className="hub-back" aria-label="Admin" style={{ fontSize: "1.3rem" }}>
          ⚙️
        </Link>
      </header>

      <div className="hub-body">
        {/* club card: logo, name, club ID, players and tables, your chips */}
        <section className="ch-head">
          <div>
            <div className="ch-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={logo} alt="" />
            </div>
            <div className="ch-level">◆ Lv {club.level ?? 1}</div>
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="ch-name">{club.name}</div>
            {club.code ? <span className="ch-id">Club ID {club.code}</span> : null}
            <div className="ch-count">
              <b>{club.players ?? 0}</b> Players · <b>{data.tables.length}</b> Tables
            </div>
            {data.me ? (
              <div className="ch-wallet">
                <span style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                  <span className="ch-coin" aria-hidden="true" />
                  <span className="hub-muted">My chips</span>
                </span>
                <b className="hub-goldtxt">{gbp(data.me.chip_balance)}</b>
              </div>
            ) : null}
            {data.me ? (
              <div className="ch-mylinks">
                <Link href="/me">My Data</Link>
                <Link href="/hands">Hand History</Link>
                <Link href="/games">Game Data</Link>
                <Link href="/leaderboard">Leaderboard</Link>
              </div>
            ) : null}
          </div>
        </section>

        {leaveError ? <p className="hub-card" role="alert" style={{ color: "#ffb4b6", fontSize: "0.9rem" }}>{leaveError}</p> : null}
        {leavingCash.map((t) => (
          <p key={t.table_id} className="hub-card" role="status" style={{ fontSize: "0.9rem" }}>
            You left {t.title}. Your chips come back when the hand ends.
          </p>
        ))}
        {myTables.length ? (
          <section className="hub-card" style={{ display: "grid", gap: "0.4rem" }}>
            <b>
              You have a seat at {myTables.length} {myTables.length === 1 ? "table" : "tables"}
            </b>
            {myTables.map((table) => (
              <div key={table.table_id} style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                <Link href={`/table/${table.table_id}`}>Back to {table.title}</Link>
                <button
                  type="button"
                  className="btn btn-ghost !py-1 !text-sm"
                  onClick={() => void leaveFromLobby(table)}
                >
                  {table.format === "tournament" ? "Forfeit" : "Leave"}
                </button>
              </div>
            ))}
          </section>
        ) : null}

        {club.paused ? (
          <p className="hub-card" style={{ color: "#ffb4b6", fontSize: "0.9rem" }}>
            This club is paused by the Shark Club team, so there are no games here for now. Go back to My clubs to
            play in another club.
          </p>
        ) : null}

        {/* notice board: the owner/managers write it (hidden while empty, except for them) */}
        {club.notice || club.notices?.length || canAdmin ? (
        <section style={{ display: "grid", gap: "0.4rem" }}>
          <div className="ch-notice-label">
            Notice
            {canAdmin && !editing ? (
              <button
                className="ch-edit"
                aria-label="Edit the notice"
                onClick={() => {
                  setNoticeText(club.notice ?? "");
                  setEditing(true);
                }}
              >
                ✎
              </button>
            ) : null}
          </div>
          <div className="hub-card ch-notice">
            {editing ? (
              <div style={{ display: "grid", gap: "0.5rem" }}>
                <textarea
                  value={noticeText}
                  maxLength={400}
                  onChange={(e) => setNoticeText(e.target.value)}
                  placeholder="A message for everyone in the club"
                />
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <button className="ch-btn" disabled={saving} onClick={() => void saveNotice()}>
                    Save
                  </button>
                  <button className="ch-btn ghost" disabled={saving} onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : club.notice || club.notices?.length ? (
              <NoticeBoard first={club.notice ?? ""} notices={club.notices ?? []} />
            ) : (
              <span className="hub-muted">Welcome to {club.name}. Good luck at the tables!</span>
            )}
          </div>
        </section>
        ) : null}

        {/* Bad Beat Jackpot (owner 2026-12-21): one board that swaps between the Hold'em
            jackpot (deep sea blue + gold) and the Omaha jackpot (amber + gold) every 5 s.
            The game name and LOSING HAND are baked into the videos so they match the board.
            Swipe or tap the dots to switch; tap the board for the rules and winners. */}
        <div
          className="ch-bb-swap"
          onTouchStart={(e) => {
            touchX.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            const x0 = touchX.current;
            touchX.current = null;
            const x1 = e.changedTouches[0]?.clientX;
            if (x0 != null && x1 != null && Math.abs(x1 - x0) > 40) setBbSlide((v) => 1 - v);
          }}
        >
          {[0, 1].map((i) => {
            const omaha = i === 1;
            const on = bbSlide === i;
            return (
              <Link
                key={i}
                href="/jackpot"
                className={`ch-bb${on ? " on" : ""}`}
                aria-hidden={!on}
                tabIndex={on ? 0 : -1}
                aria-label={omaha ? "Omaha Bad Beat Jackpot: rules and winners" : "Hold'em Bad Beat Jackpot: rules and winners"}
              >
                <video
                  src={omaha ? "/banners/Shark_Club_Jackpot_Omaha.mp4" : "/banners/Shark_Club_Jackpot_Holdem.mp4"}
                  autoPlay
                  muted
                  loop
                  playsInline
                />
                <div
                  className="absolute flex items-end justify-between gap-2"
                  style={{ position: "absolute", left: "5%", right: "5%", top: "42%", bottom: "12%" }}
                >
                  <Gold3d text={gbp(omaha ? omahaJackpot : jackpot)} />
                  <div className="text-right">
                    <Gold3d
                      text={
                        !data.bbjp.enabled
                          ? "OFF"
                          : omaha
                            ? "QUADS"
                            : data.bbjp.minimum_hand || data.bbjp.trigger_hand
                      }
                    />
                  </div>
                </div>
              </Link>
            );
          })}
          <style>{`
            .g3d {
              position: relative;
              display: inline-block;
              font-family: "Shark Chip", "Times New Roman", Georgia, serif;
              font-weight: 700;
              font-size: clamp(19px, 6.4vw, 32px);
              line-height: 1;
              letter-spacing: 0.03em;
              white-space: nowrap;
            }
            .g3d .back {
              position: absolute;
              left: 0;
              top: 0;
              color: #5a4220;
              text-shadow: 0 1px 0 #4f3a1c, 0 2px 0 #433118, 0 3px 0 #372813,
                1px 4px 2px rgba(0, 0, 0, 0.8), 2px 7px 7px rgba(0, 0, 0, 0.65);
            }
            .g3d .front {
              position: relative;
              background: linear-gradient(180deg, #f7e0a2 0%, #dcbb7c 18%, #b8955a 42%,
                #8f7040 52%, #b08e55 66%, #d2b072 82%, #7d6035 100%);
              -webkit-background-clip: text;
              background-clip: text;
              color: transparent;
              -webkit-text-stroke: 0.6px rgba(70, 50, 22, 0.9);
            }
          `}</style>
        </div>
        <div className="ch-bb-under">
          <div className="ch-bb-dots">
            {[0, 1].map((i) => (
              <button
                key={i}
                type="button"
                className={bbSlide === i ? "on" : ""}
                aria-label={i ? "Show the Omaha jackpot" : "Show the Hold'em jackpot"}
                onClick={() => setBbSlide(i)}
              />
            ))}
          </div>
          <p className="hub-goldtxt" style={{ margin: 0, fontSize: 13, letterSpacing: "0.12em", fontWeight: 700 }}>
            FREE PLAY
          </p>
        </div>

        {/* signed in: name + log out; not signed in: log in / new player */}
        {data.me ? (
          <div className="hub-row" style={{ fontSize: "0.9rem" }}>
            <span>
              Playing as <b>{data.me.display_name}</b>
            </span>
            {data.me.username ? (
              <button
                type="button"
                className="hub-muted"
                style={{ background: "none", border: 0, textDecoration: "underline" }}
                onClick={async () => {
                  await logOut();
                  await load();
                }}
              >
                Log out
              </button>
            ) : null}
          </div>
        ) : null}
        {data.me && !data.me.username ? <SetupLogin onDone={load} /> : null}
        {data.me ? (
          <AskChips onAnswered={load} />
        ) : showLogin ? (
          <LoginOrJoin onDone={load} />
        ) : (
          // logged out: one button, so the tables show without scrolling past the form
          <button className="ch-btn ch-login" onClick={() => setShowLogin(true)}>
            Log in or join the club
          </button>
        )}

        {/* games */}
        <nav className="ch-tabs" role="tablist" aria-label="Games">
          {TABS.map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </nav>
        {tab !== "SNG" && tab !== "MTT" ? (
          <div className="ch-filters">
            <label>
              <input type="checkbox" checked={running} onChange={(e) => setRunning(e.target.checked)} />
              Running tables
            </label>
            <label>
              <input type="checkbox" checked={hideFull} onChange={(e) => setHideFull(e.target.checked)} />
              Hide full tables
            </label>
          </div>
        ) : null}
        {canAdmin ? (
          <Link href="/admin" className="ch-create">
            + Create New Table
          </Link>
        ) : null}

        {tournaments.length ? (
          <LobbyTournaments
            tournaments={tournaments}
            mine={data.myTournamentIds ?? []}
            signedIn={Boolean(data.me)}
            onChange={load}
          />
        ) : null}

        {tab !== "SNG" && tab !== "MTT"
          ? tables.map((t) => {
              const seated = t.seated ?? 0;
              const tag = gameTag(t.game_type || "NLH");
              const extras = [
                t.bbjp_enabled ? "BAD BEAT" : "",
                t.squid_enabled ? `SQUID ${t.squid_target || 3}` : "",
                t.cucurucho_enabled ? `CUCURUCHO ${t.cucurucho_ante_bb || 5}BB` : "",
                ...ruleWords(t.rules).map((w) => w.toUpperCase()),
                // the rake is for the owners/managers to see, not the players
                canAdmin && Number(t.rake_percent) > 0 ? `FEE ${Number(t.rake_percent)}%` : "",
              ].filter(Boolean);
              return (
                <Link key={t.id} href={`/table/${t.id}`} className="ch-table">
                  <div className="ch-ring" style={{ "--fill": `${(seated / Math.max(1, t.seats)) * 100}%` } as import("react").CSSProperties}>
                    <span>
                      {seated}/{t.seats}
                    </span>
                  </div>
                  <div className="ch-tmain">
                    <div className="ch-ttitle">{t.title}</div>
                    <div className="ch-blinds">
                      {gbp(t.sb)}/{gbp(t.bb)}
                    </div>
                    {extras.length ? (
                      <div className="ch-extra">
                        {extras.map((x) => (
                          <span key={x}>{x}</span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <div className="ch-buyin">
                    Buy-in
                    <b>{gbp(t.buyin_min)}</b>
                  </div>
                  <div className={`hub-tag ${tag}`}>
                    <span>{tag}</span>
                  </div>
                </Link>
              );
            })
          : null}
        {tab !== "SNG" && tab !== "MTT" && tables.length === 0 ? (
          <p className="hub-empty">
            {data.tables.length ? "No tables match." : canAdmin ? "No tables yet. Tap Create New Table." : "No tables open yet."}
          </p>
        ) : null}
        {(tab === "SNG" || tab === "MTT") && tournaments.length === 0 ? (
          <p className="hub-empty">No {tab === "SNG" ? "Sit & Go" : "tournaments"} right now.</p>
        ) : null}
        {hitShown ? (
          <div className="ch-pop-bg" role="dialog" aria-modal="true" aria-label="Jackpot won">
            <div className="ch-pop ch-pop-hit">
              <span className="ch-hit-rain" aria-hidden="true">
                {"💰 💰 💰"}
              </span>
              <b>BAD BEAT JACKPOT HIT!</b>
              <strong className="ch-hit-amount">{gbp(hitShown.pool)}</strong>
              <p>
                {hitShown.loserName} lost with {hitShown.loserHand || "a monster hand"} to {hitShown.winnerName}
                {hitShown.tableTitle ? ` at ${hitShown.tableTitle}` : ""}. The whole table got paid.
              </p>
              <Link href="/jackpot" className="ch-hit-link" onClick={closeHit}>
                See the winners
              </Link>
              <button className="ch-btn" onClick={closeHit}>
                Great!
              </button>
            </div>
          </div>
        ) : null}
        {popup ? (
          <div className="ch-pop-bg" role="dialog" aria-modal="true" aria-label="Club notice">
            <div className="ch-pop">
              <b>{club.name}</b>
              <p>{popup}</p>
              <button className="ch-btn" onClick={closePopup}>
                Got it
              </button>
            </div>
          </div>
        ) : null}
        {/* one pop-up at a time: a jackpot win and the pop-up message go first */}
        <NoticePopups clubId={club.id ?? ""} notices={club.notices ?? []} wait={Boolean(hitShown || popup)} />
        <nav className="ch-legal">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/support">Support</Link>
        </nav>
      </div>

      {/* owner / managers: the admin bar along the bottom */}
      {canAdmin ? (
        barOpen ? (
          <nav className="ch-bar" aria-label="Club admin">
            <Link href="/admin?tab=requests">
              <span className="i">✉️</span>Inbox
              {inbox ? <span className="ch-badge">{inbox}</span> : null}
            </Link>
            <Link href="/admin/members">
              <span className="i">👥</span>Members
            </Link>
            <Link href="/admin/counter">
              <span className="i">{CHIP_SIGN}</span>Counter
            </Link>
            <Link href="/admin/data">
              <span className="i">📊</span>Data
            </Link>
            <Link href="/admin/club">
              <span className="i">⚙️</span>Admin
            </Link>
            <button aria-label="Hide the admin bar" onClick={() => setBarOpen(false)}>
              <span className="i">✕</span>
            </button>
          </nav>
        ) : (
          <button className="ch-bar-open" aria-label="Show the admin bar" onClick={() => setBarOpen(true)}>
            ☰
          </button>
        )
      ) : null}
      {myTables.length ? <MiniTable tables={myTables} changed={load} /> : null}
    </main>
  );
}
