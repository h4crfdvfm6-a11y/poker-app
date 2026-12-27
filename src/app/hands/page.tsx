"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { handLine } from "@/lib/chip-lines";
import { gbp } from "@/lib/money";
import "../admin/hub.css";
import "./hands.css";

type Summary = {
  id: string;
  at: string;
  handNo: number;
  title: string;
  gameType: string;
  sb: number;
  bb: number;
  pot: number;
  net: number;
  cards: string[];
  board: string[];
};
type Player = {
  seat: number;
  name: string;
  cards: string[];
  folded: boolean;
  net: number;
  hand: string;
  shown: boolean;
  me: boolean;
};
type Detail = Summary & { button: number; players: Player[]; log: string[] };

const SUIT: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };

/** A small playing card: "Ah" → A♥ (hidden cards show a plain back). */
function Mini({ id }: { id: string }) {
  if (!id || id === "xx") return <span className="hh-card back" aria-label="hidden card" />;
  const rank = id[0] === "T" ? "10" : id[0];
  const suit = id[1] ?? "";
  return (
    <span className={`hh-card s-${suit}`}>
      {rank}
      <i>{SUIT[suit] ?? ""}</i>
    </span>
  );
}

function Cards({ ids }: { ids: string[] }) {
  return (
    <span className="hh-cards">
      {ids.map((c, i) => (
        <Mini key={i} id={c} />
      ))}
    </span>
  );
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const blinds = (h: Summary) => `${gbp(h.sb)}/${gbp(h.bb)}`;
const signed = (n: number) => (n > 0 ? `+${gbp(n)}` : gbp(n));

/** Split the log into streets: lines like "FLOP Ah Kd 2c" start a new street. */
function streets(log: string[]) {
  const out: Array<{ name: string; cards: string[]; lines: string[] }> = [{ name: "Pre-flop", cards: [], lines: [] }];
  for (const line of log) {
    const m = /^(FLOP|TURN|RIVER)\s+(.*)$/.exec(line);
    if (m) {
      const name = m[1]![0] + m[1]!.slice(1).toLowerCase();
      out.push({ name, cards: m[2]!.split(/\s+/).filter(Boolean), lines: [] });
    } else out[out.length - 1]!.lines.push(line);
  }
  return out.filter((s) => s.lines.length || s.cards.length);
}

/** Hand History (ClubGG style): your last cash hands, tap one to replay it. */
export default function HandsPage() {
  const [hands, setHands] = useState<Summary[] | null>(null);
  const [more, setMore] = useState(true);
  const [needLogin, setNeedLogin] = useState(false);
  const [open, setOpen] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (before?: string) => {
    setBusy(true);
    const res = await fetch(`/api/me/hands${before ? `?before=${before}` : ""}`, { cache: "no-store" });
    setBusy(false);
    if (res.status === 401) {
      setNeedLogin(true);
      return;
    }
    const json = (await res.json()) as { hands: Summary[] };
    setHands((old) => [...(before ? old ?? [] : []), ...json.hands]);
    setMore(json.hands.length >= 50);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function show(id: string) {
    const res = await fetch(`/api/me/hands/${id}`, { cache: "no-store" });
    if (res.ok) setOpen(((await res.json()) as { hand: Detail }).hand);
  }

  if (open) {
    return (
      <main className="hub">
        <header className="hub-top">
          <button className="hub-back" onClick={() => setOpen(null)} aria-label="Back to the list">
            ‹
          </button>
          <h1>Hand #{open.handNo}</h1>
          <span />
        </header>
        <div className="hub-body">
          <section className="hh-head">
            <div>
              <b>{open.title}</b>
              <span className="hub-muted">
                {blinds(open)} · {when(open.at)}
              </span>
            </div>
            <div className="hh-pot">
              Pot <b>{gbp(open.pot)}</b>
            </div>
          </section>

          <section className="hh-board">
            <span className="hub-muted">Board</span>
            {open.board.length ? <Cards ids={open.board} /> : <span className="hub-muted">No flop</span>}
          </section>

          <section className="hh-players">
            {open.players.map((p) => (
              <div key={p.seat} className={`hh-player${p.me ? " me" : ""}${p.folded ? " folded" : ""}`}>
                <span className="hh-name">
                  {p.seat === open.button ? <em className="hh-dealer">D</em> : null}
                  {p.me ? "You" : p.name}
                </span>
                <Cards ids={p.cards} />
                <span className="hh-res">
                  <b className={p.net > 0 ? "hub-pos" : p.net < 0 ? "hub-neg" : ""}>{signed(p.net)}</b>
                  <small>{p.hand || (p.folded ? "Folded" : "")}</small>
                </span>
              </div>
            ))}
          </section>

          {streets(open.log).map((s, i) => (
            <section key={i} className="hh-street">
              <h3>
                {s.name} {s.cards.length ? <Cards ids={s.cards} /> : null}
              </h3>
              {s.lines.map((line, j) => (
                <p key={j}>{handLine(line)}</p>
              ))}
            </section>
          ))}
        </div>
      </main>
    );
  }

  return (
    <main className="hub">
      <header className="hub-top">
        <Link href="/lobby" className="hub-back" aria-label="Back to the club">
          ‹
        </Link>
        <h1>Hand History</h1>
        <span />
      </header>
      {needLogin ? (
        <p className="hub-empty">Log in to see your hands.</p>
      ) : hands == null ? (
        <p className="hub-empty">Loading…</p>
      ) : !hands.length ? (
        <p className="hub-empty">No hands yet. Play a cash game and your hands show here.</p>
      ) : (
        <div className="hub-body">
          {hands.map((h) => (
            <button key={h.id} className="hh-row" onClick={() => void show(h.id)}>
              <span className="hh-top">
                <span>
                  {h.title} · {blinds(h)}
                </span>
                <span className="hub-muted">{when(h.at)}</span>
              </span>
              <span className="hh-mid">
                <Cards ids={h.cards} />
                <span className="hh-boardsm">{h.board.length ? <Cards ids={h.board} /> : null}</span>
                <b className={h.net > 0 ? "hub-pos" : h.net < 0 ? "hub-neg" : ""}>{signed(h.net)}</b>
              </span>
            </button>
          ))}
          {more ? (
            <button className="hh-more" disabled={busy} onClick={() => void load(hands[hands.length - 1]?.id)}>
              {busy ? "Loading…" : "Older hands"}
            </button>
          ) : null}
        </div>
      )}
    </main>
  );
}
