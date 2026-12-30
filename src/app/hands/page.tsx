"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { handLine } from "@/lib/chip-lines";
import type { MyGame } from "@/lib/games";
import { gbp } from "@/lib/money";
import { GameCard, GameList, placeName, tone, useOpen, when } from "../games/game-list";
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
  boards?: string[][];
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
type Detail = Summary & { button: number; players: Player[]; log: string[]; boards?: string[][] };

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

/** One hand: the board, the cards you may see, and every action. */
function Replay({ hand, onBack }: { hand: Detail; onBack: () => void }) {
  return (
    <main className="hub">
      <header className="hub-top">
        <button className="hub-back" onClick={onBack} aria-label="Back to the list">
          ‹
        </button>
        <h1>Hand #{hand.handNo}</h1>
        <span />
      </header>
      <div className="hub-body">
        <section className="hh-head">
          <div>
            <b>{hand.title}</b>
            <span className="hub-muted">
              {blinds(hand)} · {when(hand.at)}
            </span>
          </div>
          <div className="hh-pot">
            Pot <b>{gbp(hand.pot)}</b>
          </div>
        </section>

        <section className="hh-board">
          <span className="hub-muted">Board</span>
          {hand.boards?.some((board) => board.length) ? (
            hand.boards.map((board, i) => (
              <div key={i}>
                <span className="hub-muted">Board {i + 1}</span>
                <Cards ids={board} />
              </div>
            ))
          ) : hand.board.length ? (
            <Cards ids={hand.board} />
          ) : (
            <span className="hub-muted">No flop</span>
          )}
        </section>

        <section className="hh-players">
          {hand.players.map((p) => (
            <div key={p.seat} className={`hh-player${p.me ? " me" : ""}${p.folded ? " folded" : ""}`}>
              <span className="hh-name">
                {p.seat === hand.button ? <em className="hh-dealer">D</em> : null}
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

        {streets(hand.log).map((s, i) => (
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

/** The hands of one cash game, newest first. Tap one to replay it. */
function GameHands({ game, onBack }: { game: MyGame; onBack: () => void }) {
  const [hands, setHands] = useState<Summary[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const { open, show: showHand, close } = useOpen<Detail>();

  const load = useCallback(
    async (before?: string) => {
      setBusy(true);
      setProblem("");
      try {
        const q = new URLSearchParams({ table: game.tableId ?? "", from: game.from ?? "", to: game.to ?? "" });
        if (before) q.set("before", before);
        const res = await fetch(`/api/me/hands?${q}`, { cache: "no-store" });
        if (!res.ok) throw new Error();
        const json = (await res.json()) as { hands: Summary[] };
        setHands((old) => [...(before ? (old ?? []) : []), ...json.hands]);
        setMore(json.hands.length >= 50);
      } catch {
        setProblem("Could not load the hands. Try again.");
      } finally {
        setBusy(false);
      }
    },
    [game],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function show(id: string) {
    const res = await fetch(`/api/me/hands/${id}`, { cache: "no-store" }).catch(() => null);
    if (res?.ok) showHand(((await res.json()) as { hand: Detail }).hand);
    else setProblem("Could not open that hand. Try again.");
  }

  return (
    <>
      {open ? <Replay hand={open} onBack={close} /> : null}
      <main className="hub" hidden={open != null}>
        <header className="hub-top">
          <button className="hub-back" onClick={onBack} aria-label="Back to your games">
            ‹
          </button>
          <h1>Hands</h1>
          <span />
        </header>
        <div className="hub-body">
          <section className="hh-head">
            <div>
              <b>{game.title}</b>
              <span className="hub-muted">
                {game.hands.toLocaleString("en-GB")} hands · {when(game.at)}
              </span>
            </div>
            <b className={tone(game.net)}>{signed(game.net)}</b>
          </section>
          {hands == null && !problem ? <p className="hub-empty">Loading…</p> : null}
          {hands?.map((h) => (
            <button key={h.id} className="hh-row" onClick={() => void show(h.id)}>
              <span className="hh-top">
                <span>
                  Hand #{h.handNo} · {blinds(h)}
                </span>
                <span className="hub-muted">{when(h.at)}</span>
              </span>
              <span className="hh-mid">
                <Cards ids={h.cards} />
                <span className="hh-boardsm">
                  {h.boards?.some((board) => board.length)
                    ? h.boards.map((board, i) => (board.length ? <Cards key={i} ids={board} /> : null))
                    : h.board.length
                      ? <Cards ids={h.board} />
                      : null}
                </span>
                <b className={tone(h.net)}>{signed(h.net)}</b>
              </span>
            </button>
          ))}
          {problem ? <p className="hub-empty">{problem}</p> : null}
          {more || (problem && hands == null) ? (
            <button className="hh-more" disabled={busy} onClick={() => void load(hands?.[hands.length - 1]?.id)}>
              {busy ? "Loading…" : hands == null ? "Try again" : "Older hands"}
            </button>
          ) : null}
        </div>
      </main>
    </>
  );
}

function tournamentLines(g: MyGame): Array<[string, ReactNode]> {
  const lines: Array<[string, ReactNode]> = [["Buy-in", `${gbp(g.buyIn)} + ${gbp(g.fee)}`]];
  if (g.rebuys) lines.push(["Rebuys", g.rebuys]);
  lines.push([
    "Finished",
    g.stopped ? "Stopped by the club" : g.place == null ? "Left early" : `${placeName(g.place)} of ${g.players}`,
  ]);
  return lines;
}

/** Hand History: your games, newest first. A cash game opens its hands. */
export default function HandsPage() {
  const { open, show, close } = useOpen<MyGame>();
  const [direct, setDirect] = useState<Detail | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("hand");
    if (!id) return;
    void fetch(`/api/me/hands/${id}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json?.hand) setDirect(json.hand as Detail);
      })
      .catch(() => undefined);
  }, []);
  return (
    <>
      {direct ? <Replay hand={direct} onBack={() => setDirect(null)} /> : null}
      {open ? <GameHands game={open} onBack={close} /> : null}
      {/* stays in place, so Back returns to the same spot and filter */}
      <main className="hub" hidden={open != null || direct != null}>
        <header className="hub-top">
          <Link href="/lobby" className="hub-back" aria-label="Back to the club">
            ‹
          </Link>
          <h1>Hand History</h1>
          <span />
        </header>
        <GameList<MyGame>
          url="/api/me/games"
          idOf={(g) => g.key}
          empty="No games here yet. Play a game and it shows here."
          needLogin="Log in to see your games."
        >
          {(g) => (
            <GameCard
              tag={g.tag}
              title={g.title}
              lines={[
                ...(g.kind === "cash"
                  ? ([
                      ["Blinds", `${gbp(g.sb)}/${gbp(g.bb)}`],
                      ["Hands", g.hands.toLocaleString("en-GB")],
                    ] as Array<[string, ReactNode]>)
                  : tournamentLines(g)),
                ["Ended", when(g.at)],
              ]}
              foot={
                <>
                  <span>Win / loss</span>
                  <span>
                    <b className={tone(g.net)}>{signed(g.net)}</b>
                    {g.kind === "cash" ? <span className="hub-muted"> ›</span> : null}
                  </span>
                </>
              }
              onOpen={g.kind === "cash" ? () => show(g) : undefined}
            />
          )}
        </GameList>
      </main>
    </>
  );
}
