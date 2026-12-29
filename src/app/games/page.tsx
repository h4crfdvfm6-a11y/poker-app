"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { CashResult, ClubGame, TournamentResultView } from "@/lib/games";
import { gbp } from "@/lib/money";
import { GameCard, GameList, placeName, tone, useOpen, when } from "./game-list";

const signed = (n: number) => (n > 0 ? `+${gbp(n)}` : gbp(n));

function Result({ game, onBack }: { game: ClubGame; onBack: () => void }) {
  const [result, setResult] = useState<CashResult | TournamentResultView | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let live = true;
    void fetch(`/api/games/${encodeURIComponent(game.id)}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const json = (await res.json()) as { result: CashResult | TournamentResultView };
        if (live) setResult(json.result);
      })
      .catch(() => live && setProblem("Could not load this game."));
    return () => {
      live = false;
    };
  }, [game.id]);

  return (
    <main className="hub">
      <header className="hub-top">
        <button className="hub-back" onClick={onBack} aria-label="Back to the list">
          ‹
        </button>
        <h1>Result</h1>
        <span />
      </header>
      <div className="hub-body">
        <section className="hub-card">
          <b>{game.title}</b>
          <div className="hub-row">
            {game.running ? "Started" : "Ended"} <b>{when(game.at)}</b>
          </div>
          {result?.kind === "tournament" ? (
            <>
              <div className="hub-row">
                Buy-in <b>{gbp(game.buyIn)} + {gbp(game.fee)}</b>
              </div>
              <div className="hub-row">
                Prize pool <b>{gbp(result.prizePool)}</b>
              </div>
              <div className="hub-row">
                Players <b>{game.running ? `${result.left} of ${result.players} left` : result.players}</b>
              </div>
            </>
          ) : result ? (
            <>
              <div className="hub-row">
                Blinds <b>{gbp(game.sb)}/{gbp(game.bb)}</b>
              </div>
              <div className="hub-row">
                Hands <b>{result.hands.toLocaleString("en-GB")}</b>
              </div>
            </>
          ) : null}
        </section>
        {problem ? <p className="hub-empty">{problem}</p> : !result ? <p className="hub-empty">Loading…</p> : null}

        {result?.kind === "tournament" ? (
          <>
            {game.stopped ? (
              <p className="hub-muted">
                The club stopped this tournament.
                {result.gotBack != null ? ` You got back ${gbp(result.gotBack)}.` : ""}
              </p>
            ) : null}
            {result.places.length ? (
              <section className="gm-places">
                {result.places.map((p) => (
                  <div key={p.place} className={`gm-place${p.me ? " me" : ""}`}>
                    <b className="hub-goldtxt">{placeName(p.place)}</b>
                    <span>{p.me ? "You" : p.name}</span>
                    <span>
                      <b>{p.prize > 0 ? gbp(p.prize) : "–"}</b>
                      {p.bounties > 0 ? <small>bounties {gbp(p.bounties)}</small> : null}
                    </span>
                  </div>
                ))}
              </section>
            ) : (
              <p className="hub-empty">Nobody is out yet.</p>
            )}
          </>
        ) : null}

        {result?.kind === "cash" ? (
          result.players ? (
            <section className="gm-places">
              <p className="hub-muted" style={{ margin: 0 }}>
                Only the club&apos;s owner and managers see every player.
              </p>
              {result.players.map((p, i) => (
                <div key={i} className={`gm-place${p.me ? " me" : ""}`}>
                  <span className="hub-muted">{i + 1}</span>
                  <span>{p.me ? "You" : p.name}</span>
                  <span>
                    <b className={tone(p.net)}>{signed(p.net)}</b>
                    <small>{p.hands.toLocaleString("en-GB")} hands</small>
                  </span>
                </div>
              ))}
            </section>
          ) : (
            <section className="hub-card">
              <span className="hub-muted">Your result</span>
              {result.mine ? (
                <div className="hub-row">
                  {result.mine.hands.toLocaleString("en-GB")} hands{" "}
                  <b className={tone(result.mine.net)}>{signed(result.mine.net)}</b>
                </div>
              ) : (
                <div className="hub-row">You did not play in this game.</div>
              )}
            </section>
          )
        ) : null}
      </div>
    </main>
  );
}

/** Game Data: the club's games, being played or ended, and their results. */
export default function GamesPage() {
  const { open, show, close } = useOpen<ClubGame>();
  return (
    <>
      {open ? <Result game={open} onBack={close} /> : null}
      {/* stays in place, so Back returns to the same spot and filter */}
      <main className="hub" hidden={open != null}>
        <header className="hub-top">
          <Link href="/lobby" className="hub-back" aria-label="Back to the club">
            ‹
          </Link>
          <h1>Game Data</h1>
          <span />
        </header>
        <GameList<ClubGame>
          url="/api/games"
          idOf={(g) => g.id}
          empty="No games here yet."
          needLogin="Log in to see your club's games."
        >
          {(g) => (
            <GameCard
              tag={g.tag}
              title={g.title}
              pill={{ text: g.running ? "Playing now" : g.stopped ? "Stopped" : "Ended", on: g.running }}
              lines={[
                g.kind === "cash"
                  ? ["Blinds", `${gbp(g.sb)}/${gbp(g.bb)}`]
                  : ["Buy-in", `${gbp(g.buyIn)} + ${gbp(g.fee)}`],
                [g.running ? "Started" : "Ended", when(g.at)],
              ]}
              foot={
                <>
                  <span>Result</span>
                  <span className="hub-muted">›</span>
                </>
              }
              onOpen={() => show(g)}
            />
          )}
        </GameList>
      </main>
    </>
  );
}
