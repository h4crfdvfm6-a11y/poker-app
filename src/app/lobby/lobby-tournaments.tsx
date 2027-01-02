"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { gameTypeLabel, type GameType } from "@/lib/poker/variants";
import { effectivePayouts, payoutLabel } from "@/lib/payouts";
import { lateEntryWords, type LateEntry } from "@/lib/late-entry-words";
import { gbp, plainChips } from "@/lib/money";
import { START_GRACE_MINUTES, startCountdown, startLabel } from "@/lib/start-time";

export type LobbyTournament = {
  id: string;
  title: string;
  kind?: string;
  game_type?: string;
  status: string;
  buy_in: string | number;
  fee: string | number;
  starting_stack: number;
  max_players: number;
  blind_minutes: number;
  entries?: string | number;
  table_id?: string | null;
  prize_pool?: string | number;
  spin_multiplier?: string | number | null;
  payouts_json?: string | null;
  /** Bounty Hunters: % of each buy-in that is a bounty (0 = normal) */
  bounty_pct?: number;
  /** repeating Sit & Go: starts when full, then a new one opens */
  repeats?: boolean;
  /** starts by itself at this time; empty = the admin presses Start */
  starts_at?: string | null;
  bots_enabled?: boolean;
  /** joining after the start; empty = this tournament doesn't have it */
  late?: LateEntry | null;
};

/** When it starts, in this phone's own time zone, with a countdown on the day. */
function StartsAt({ at, needed }: { at: string; needed: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = startCountdown(at, now);
  const due = Date.parse(at) <= now;
  return (
    <>
      <p className="text-sm text-[var(--gold)]">
        {due ? "Start time reached" : "Starts"} · {startLabel(at)}
        {left ? <span className="tabular-nums"> · in {left}</span> : null}
      </p>
      <p className="text-xs text-[var(--muted)]">
        Needs {needed} {needed === 1 ? "player" : "players"}. If it hasn&apos;t started {START_GRACE_MINUTES} minutes
        after this time, it is cancelled and everyone gets their buy-in and fee back.
      </p>
    </>
  );
}

function money(v: string | number) {
  return gbp(v);
}

/** Lobby: tournaments open for registration or being played. */
export function LobbyTournaments({
  tournaments,
  mine,
  signedIn,
  onChange,
}: {
  tournaments: LobbyTournament[];
  mine: string[];
  signedIn: boolean;
  onChange: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function register(t: LobbyTournament, action: "register" | "unregister") {
    setError("");
    setBusy(t.id);
    const res = await fetch(`/api/tournaments/${t.id}/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) setError(json.error || "Something went wrong");
    // joined one that is being played: straight to the table, or the first hands are missed
    else if (json.tableId) {
      window.location.href = `/table/${json.tableId}`;
      return;
    }
    await onChange();
  }

  if (!tournaments.length) return null;

  return (
    <section className="mb-6">
      <h2 className="brand mb-3 text-2xl">Tournaments</h2>
      {error ? <p className="mb-2 text-sm text-[#ffb4b6]">{error}</p> : null}
      <div className="grid gap-3">
        {tournaments.map((t) => {
          const entries = Number(t.entries ?? 0);
          const spin = t.kind === "spin";
          const isMine = mine.includes(t.id);
          const full = entries >= t.max_players;
          const playing = t.status === "running";
          return (
            <article key={t.id} className="panel p-4">
              <div className="mb-1 flex items-center justify-between gap-2">
                <h3 className="font-semibold">{t.title}</h3>
                <span className="chip">{playing ? "Playing" : `${entries}/${t.max_players}`}</span>
              </div>
              <p className="text-sm text-[var(--muted)]">
                {spin ? "Spin & Gold" : t.max_players > 9 ? "Multi-table" : "Sit & Go"}
                {t.repeats && !playing ? " · starts when full" : ""} ·{" "}
                {gameTypeLabel((t.game_type || "NLH") as GameType)}
              </p>
              {Number(t.bounty_pct ?? 0) > 0 ? (
                <p className="text-sm text-[var(--gold)]">
                  Bounty Hunters · {money(Math.floor(Number(t.buy_in) * Number(t.bounty_pct)) / 100)} on every
                  player&apos;s head — knock them out to win it
                </p>
              ) : null}
              {!spin ? (
                <p className="text-sm text-[var(--muted)]">
                  Pays {payoutLabel(effectivePayouts({ kind: t.kind, payoutsJson: t.payouts_json, players: Math.max(2, entries) }))}
                </p>
              ) : null}
              <p className="text-sm text-[var(--muted)]">
                Buy-in {money(t.buy_in)} + {money(t.fee)} · Stack {plainChips(t.starting_stack)}
                {spin ? " · Prize: buy-in × random multiplier" : ` · Blinds up every ${t.blind_minutes} min`}
              </p>
              {t.late && !isMine ? (
                <p className="text-sm text-[var(--gold)]">{lateEntryWords(t.late, playing)}</p>
              ) : null}
              {t.starts_at && !playing ? <StartsAt at={t.starts_at} needed={t.bots_enabled ? 1 : 2} /> : null}
              {isMine && !playing ? (
                <p className="mt-1 text-sm text-[var(--gold)]">
                  You&apos;re registered.{" "}
                  {spin
                    ? "It starts when 3 players are in."
                    : t.starts_at
                      ? "Be here at the start time: it starts by itself."
                      : "It starts when the club starts it."}
                </p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {playing && isMine && t.table_id ? (
                  <Link href={`/table/${t.table_id}`} className="btn btn-gold !py-2 !text-sm">
                    Go to your table
                  </Link>
                ) : null}
                {playing && signedIn && !isMine && t.late?.open ? (
                  <button
                    className="btn btn-gold !py-2 !text-sm"
                    disabled={busy === t.id}
                    onClick={() => void register(t, "register")}
                  >
                    Join now · {money(Number(t.buy_in) + Number(t.fee))}
                  </button>
                ) : null}
                {!playing && signedIn && !isMine ? (
                  <button
                    className="btn btn-gold !py-2 !text-sm"
                    disabled={busy === t.id || full}
                    onClick={() => void register(t, "register")}
                  >
                    {full ? "Full" : `Register · ${money(Number(t.buy_in) + Number(t.fee))}`}
                  </button>
                ) : null}
                {!playing && isMine ? (
                  <button
                    className="btn btn-ghost !py-2 !text-sm"
                    disabled={busy === t.id}
                    onClick={() => void register(t, "unregister")}
                  >
                    Unregister (chips back)
                  </button>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
