"use client";

import Link from "next/link";
import { START_GRACE_MINUTES, startLabel } from "@/lib/start-time";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { GAME_TYPES, gameTypeLabel, isOfc, maxSeatsFor } from "@/lib/poker/variants";
import { autoPayouts, effectivePayouts, parsePayouts, payoutLabel } from "@/lib/payouts";
import { gbp, plainChips } from "@/lib/money";
import { draftToValues, TOURNAMENT_OPTIONS, type OptionDraft, type OptionValues } from "@/lib/play-options";
import { ExtraOptions } from "./extra-options";

type Tournament = {
  id: string;
  title: string;
  kind?: string;
  rebuy_until_level?: number;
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
  bots_enabled?: boolean;
  starts_at?: string | null;
  options?: OptionValues;
  results?: Array<{ member_id: string; display_name: string; finish_place: number; prize: string }>;
};

function place(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]!);
}

/** Running or registering tournament: change the payout percentages. */
function PayoutEditor({ t, onSaved }: { t: Tournament; onSaved: () => Promise<void> | void }) {
  const own = parsePayouts(t.payouts_json);
  const [text, setText] = useState(own ? own.join(", ") : "");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(value: string) {
    setBusy(true);
    setMsg("");
    const res = await fetch(`/api/admin/tournaments/${t.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payouts: value }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(json.error || "Could not save");
      return;
    }
    setMsg(value.trim() ? "Saved" : "Back to automatic");
    if (!value.trim()) setText("");
    await onSaved();
  }
  return (
    <div className="mt-2 grid gap-1">
      <label className="label">Payouts % by place (blank = automatic)</label>
      <div className="flex gap-2">
        <input
          className="field"
          inputMode="decimal"
          placeholder={autoPayouts(Math.max(2, Number(t.entries ?? 0))).join(", ")}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="button" className="btn btn-gold !py-2 !text-sm" disabled={busy} onClick={() => void save(text)}>
          Save
        </button>
      </div>
      {msg ? <p className="text-xs text-[var(--gold)]">{msg}</p> : null}
      {t.status === "running" ? (
        <p className="text-xs text-[var(--muted)]">Places already paid keep their prize; the change applies to the places still to come.</p>
      ) : null}
    </div>
  );
}

const GAMES = GAME_TYPES.filter((g) => !isOfc(g));

function money(v: string | number) {
  return gbp(v);
}

const STATUS: Record<string, string> = {
  scheduled: "Registering",
  running: "Playing",
  finished: "Finished",
  cancelled: "Cancelled",
};

/** Admin: create sit & gos / Spin & Gold, start them, cancel them. */
export function TournamentsPanel() {
  const [list, setList] = useState<Tournament[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    kind: "mtt" as "mtt" | "spin",
    title: "",
    gameType: "NLH",
    buyIn: "1000",
    fee: "100",
    startingStack: "10000",
    maxPlayers: "9",
    blindMinutes: "10",
    rebuyUntilLevel: "0",
    payouts: "",
    bounty: false,
    repeats: false,
    botsEnabled: false,
    /** date and time as typed on this phone; empty = the admin presses Start */
    startsAt: "",
  });
  const [extra, setExtra] = useState<OptionDraft>({});

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/tournaments", { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    if (res.ok) setList(json.tournaments ?? []);
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [load]);

  const seatCap = Math.min(9, maxSeatsFor(form.gameType as (typeof GAMES)[number]));

  /** these two start when they are full */
  const canSetStart = form.kind !== "spin" && !form.repeats;

  async function create(e: FormEvent) {
    e.preventDefault();
    setError("");
    const startsAt = canSetStart && form.startsAt ? new Date(form.startsAt) : null;
    if (startsAt && !(startsAt.getTime() > Date.now())) {
      setError("The start time must be in the future");
      return;
    }
    setBusy(true);
    const res = await fetch("/api/admin/tournaments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: form.kind,
        title: form.title,
        startsAt: startsAt?.toISOString() ?? null,
        gameType: form.gameType,
        buyIn: Number(form.buyIn),
        fee: Number(form.fee),
        startingStack: Number(form.startingStack),
        maxPlayers: form.kind === "spin" ? 3 : Number(form.maxPlayers),
        blindMinutes: Number(form.blindMinutes),
        rebuyUntilLevel: form.kind === "spin" ? 0 : Number(form.rebuyUntilLevel),
        payouts: form.kind === "spin" ? null : form.payouts,
        bountyPct: form.kind !== "spin" && form.bounty ? 50 : 0,
        repeats: form.repeats,
        botsEnabled: form.botsEnabled,
        options: form.kind === "spin" ? undefined : draftToValues(TOURNAMENT_OPTIONS, extra),
      }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Could not create the tournament");
      return;
    }
    setForm((s) => ({ ...s, title: "", botsEnabled: false }));
    setExtra({});
    await load();
    setForm((s) => ({ ...s, startsAt: "" }));
  }

  async function stop(t: Tournament) {
    const ok = window.confirm(
      `Stop "${t.title}" now? It is being played and can't be started again.\n\n` +
        "Prizes and bounties already paid stay paid. Players still in get their buy-in and fee back. " +
        "Money from players already out is shared between them: half equally, half by chips. " +
        "Once the prize places are reached, each gets the smallest prize left and the rest goes by chips.",
    );
    if (!ok) return;
    setError("");
    setBusy(true);
    const res = await fetch(`/api/admin/tournaments/${t.id}?running=1`, { method: "DELETE" });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setError(json.error || "Something went wrong");
    else if (json.finished) setError("It had already come down to one player, so it finished and paid the winner.");
    await load();
  }

  async function act(t: Tournament, what: "start" | "cancel") {
    if (what === "cancel" && !window.confirm(`Cancel "${t.title}"? Everyone registered gets their chips back.`)) {
      return;
    }
    setError("");
    setBusy(true);
    const res = await fetch(
      what === "start" ? `/api/admin/tournaments/${t.id}/start` : `/api/admin/tournaments/${t.id}`,
      { method: what === "start" ? "POST" : "DELETE" },
    );
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setError(json.error || "Something went wrong");
    await load();
  }

  const field = (key: keyof typeof form, label: string, type = "number") => (
    <div>
      <label className="label">{label}</label>
      <input
        className="field"
        type={type}
        value={String(form[key])}
        onChange={(e) => setForm((s) => ({ ...s, [key]: e.target.value }))}
      />
    </div>
  );

  const shown = list.filter((t) => t.status !== "cancelled").slice(0, 20);

  return (
    <section className="grid gap-4">
      <form onSubmit={create} className="panel grid gap-3 p-4">
        <h2 className="brand text-xl">Create tournament</h2>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ["mtt", "Sit & Go"],
              ["spin", "Spin & Gold"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`btn !py-2 !text-sm ${form.kind === k ? "btn-gold" : "btn-ghost"}`}
              onClick={() => setForm((s) => ({ ...s, kind: k }))}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-[var(--muted)]">
          {form.kind === "spin"
            ? form.botsEnabled
              ? "3 players, fast blinds. Starts by itself when the 3rd player registers. You can also press Start earlier, and bots fill the empty seats. The prize is the buy-in × a random multiplier."
              : "3 players, fast blinds. Starts by itself when the 3rd player registers; the prize is the buy-in × a random multiplier."
            : form.botsEnabled
              ? `Up to 9 players play one table; more players play on several tables of ${seatCap} that are balanced and broken as players bust, down to the final table. With bots on, you can press Start once at least 1 player has registered.`
              : `Up to 9 players play one table; more players play on several tables of ${seatCap} that are balanced and broken as players bust, down to the final table. You press Start when players have registered (at least 2).`}
        </p>
        {field("title", "Name (optional)", "text")}
        <div>
          <label className="label">Game</label>
          <select
            className="field"
            value={form.gameType}
            onChange={(e) => setForm((s) => ({ ...s, gameType: e.target.value }))}
          >
            {GAMES.map((g) => (
              <option key={g} value={g}>
                {gameTypeLabel(g)}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {field("buyIn", "Buy-in")}
          {field("fee", "Fee (to the club)")}
          {field("startingStack", form.kind === "spin" ? "Starting stack (max 500)" : "Starting stack")}
          {form.kind === "spin" ? null : field("maxPlayers", "Max players (2–200)")}
          {form.kind === "spin" ? null : field("blindMinutes", "Minutes per blind level")}
        </div>
        {canSetStart ? (
          <div>
            <label className="label" htmlFor="starts-at">Start time (optional)</label>
            <input
              id="starts-at"
              className="field"
              type="datetime-local"
              style={{ colorScheme: "dark", minWidth: 0 }}
              value={form.startsAt}
              onChange={(e) => setForm((s) => ({ ...s, startsAt: e.target.value }))}
            />
            <p className="mt-1 text-xs text-[var(--muted)]">
              Empty: you press Start. With a time, it starts by itself while anyone has the app open. If it
              can&apos;t start within {START_GRACE_MINUTES} minutes, it is cancelled and everyone gets their buy-in
              and fee back. You can still press Start earlier.
            </p>
          </div>
        ) : null}
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={form.repeats}
            onChange={(e) => setForm((s) => ({ ...s, repeats: e.target.checked }))}
          />
          <span>
            <b>Repeat</b> (one table): it starts by itself as soon as every seat is
            taken, and a new one just the same opens straight away for the next players. To stop it, cancel
            the one that is waiting for players.
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={form.botsEnabled}
            onChange={(e) => setForm((s) => ({ ...s, botsEnabled: e.target.checked }))}
          />
          <span>
            <b>Add bots</b> — when it starts, empty seats are filled with bots up to the player limit.
            Bots do not pay a buy-in, and a prize a bot wins goes back to the club bot fund.
          </span>
        </label>
        {form.kind !== "spin" ? (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={form.bounty}
              onChange={(e) => setForm((s) => ({ ...s, bounty: e.target.checked }))}
            />
            <span>
              <b>Bounty Hunters</b> (progressive knockout): half of each buy-in is a bounty on that
              player. Knock someone out and you win their bounty — half paid straight away in club chips,
              half added to your own bounty. The winner also collects their own bounty.
            </span>
          </label>
        ) : null}
        {form.kind !== "spin" ? <div>
          <label className="label" htmlFor="rebuy-until">Rebuys</label>
          <select id="rebuy-until" className="field" value={form.rebuyUntilLevel} onChange={(e) => setForm((s) => ({ ...s, rebuyUntilLevel: e.target.value }))}>
            <option value="0">Freezeout — no rebuys</option>
            {Array.from({ length: 17 }, (_, i) => <option key={i + 1} value={i + 1}>Rebuys through level {i + 1}</option>)}
          </select>
          <p className="mt-1 text-xs text-[var(--muted)]">Original buy-in + fee for a starting stack after busting. Players have 30 seconds to rebuy at their seat.</p>
        </div> : null}
        {form.kind !== "spin" ? (
          <div>
            <label className="label" htmlFor="payouts">Payouts % by place (optional)</label>
            <input
              id="payouts"
              className="field"
              inputMode="decimal"
              placeholder="Blank = automatic, e.g. 45, 27, 17, 11"
              value={form.payouts}
              onChange={(e) => setForm((s) => ({ ...s, payouts: e.target.value }))}
            />
            <p className="mt-1 text-xs text-[var(--muted)]">
              Automatic pays about the top 15%: up to 4 players 100 · 5–7: 65/35 · 8–12: 50/30/20 · 13–18: 45/27/17/11 · 19–27: 40/25/16/11/8. Your own must add up to 100. You can change them later, also during the tournament.
            </p>
          </div>
        ) : null}
        {form.kind !== "spin" ? <ExtraOptions defs={TOURNAMENT_OPTIONS} draft={extra} onChange={setExtra} /> : null}
        {error ? <p className="text-sm text-[#ffb4b6]">{error}</p> : null}
        <button className="btn btn-gold" type="submit" disabled={busy}>
          Create
        </button>
      </form>

      <div className="grid gap-3">
        <h2 className="brand text-xl">Tournaments</h2>
        {shown.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">No tournaments yet.</p>
        ) : (
          shown.map((t) => {
            const entries = Number(t.entries ?? 0);
            const spin = t.kind === "spin";
            return (
              <article key={t.id} className="panel p-4">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <h3 className="font-semibold">{t.title}</h3>
                  <span className="chip">{STATUS[t.status] ?? t.status}</span>
                </div>
                <p className="text-sm text-[var(--muted)]">
                  {spin ? "Spin & Gold" : t.max_players > 9 ? "Multi-table" : "Sit & Go"}
                  {Number(t.bounty_pct ?? 0) > 0 ? " · Bounty Hunters" : ""}
                  {t.repeats ? " · Repeats" : ""} · {gameTypeLabel((t.game_type || "NLH") as (typeof GAMES)[number])}
                </p>
                {t.starts_at && t.status === "scheduled" ? (
                  <p className="text-sm text-[var(--gold)]">Starts by itself · {startLabel(t.starts_at)}</p>
                ) : null}
                {!spin ? (
                  <p className="text-sm text-[var(--muted)]">
                    Pays{" "}
                    {payoutLabel(
                      effectivePayouts({ kind: t.kind, payoutsJson: t.payouts_json, players: Math.max(2, entries) }),
                    )}
                    {parsePayouts(t.payouts_json) ? " (your own)" : " (automatic)"}
                  </p>
                ) : null}
                {t.results?.length ? (
                  <p className="text-sm text-[var(--muted)]">
                    {t.results
                      .slice(0, 12)
                      .map((r) => `${place(r.finish_place)} ${r.display_name}${Number(r.prize) > 0 ? ` ${money(r.prize)}` : ""}`)
                      .join(" · ")}
                  </p>
                ) : null}
                <p className="text-sm text-[var(--muted)]">
                  Players {entries}/{t.max_players} · Buy-in {money(t.buy_in)} + {money(t.fee)} · Stack{" "}
                  {plainChips(t.starting_stack)}
                  {t.status !== "scheduled" && Number(t.prize_pool ?? 0) > 0
                    ? ` · Prize ${money(t.prize_pool!)}`
                    : ""}
                  {t.rebuy_until_level ? ` · Rebuy through level ${t.rebuy_until_level}` : ""}
                  {!spin && Number(t.options?.lateEntryLevel) > 0
                    ? ` · Late entry through level ${t.options!.lateEntryLevel}`
                    : ""}
                  {t.spin_multiplier ? ` · ×${t.spin_multiplier}` : ""}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {t.status === "scheduled" && (!spin || t.bots_enabled) ? (
                    <button
                      className="btn btn-gold !py-2 !text-sm"
                      disabled={busy || entries < (t.bots_enabled ? 1 : 2)}
                      onClick={() => void act(t, "start")}
                    >
                      {entries < (t.bots_enabled ? 1 : 2)
                        ? t.bots_enabled
                          ? "Start (needs 1 player)"
                          : "Start (needs 2 players)"
                        : "Start now"}
                    </button>
                  ) : null}
                  {t.status === "scheduled" ? (
                    <button
                      className="btn btn-ghost !py-2 !text-sm"
                      disabled={busy}
                      onClick={() => void act(t, "cancel")}
                    >
                      Cancel &amp; refund
                    </button>
                  ) : null}
                  {t.status === "running" ? (
                    <button className="btn btn-ghost !py-2 !text-sm" disabled={busy} onClick={() => void stop(t)}>
                      Stop &amp; refund
                    </button>
                  ) : null}
                  {t.status === "running" && t.table_id ? (
                    <Link href={`/table/${t.table_id}`} className="btn btn-ghost !py-2 !text-sm">
                      Watch table
                    </Link>
                  ) : null}
                </div>
                {!spin && (t.status === "scheduled" || t.status === "running") ? (
                  <PayoutEditor t={t} onSaved={load} />
                ) : null}
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
