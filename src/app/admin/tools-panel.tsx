"use client";

import { useCallback, useEffect, useState } from "react";
import { adminLine } from "@/lib/chip-lines";
import { gbp } from "@/lib/money";

type ToolsData = {
  check: {
    ok: boolean;
    mismatches: number;
    players: Array<{
      memberId: string;
      name: string;
      role: string;
      balance: number;
      ledger: number;
      diff: number;
      atTables: number;
    }>;
    totals: {
      playerBalances: number;
      playerChipsAtTables: number;
      botChipsAtTables: number;
      bbjp: number;
      clubRake: number;
      botFloat: number;
    };
  };
  live: {
    tables: Array<{
      id: string;
      title: string;
      format: string;
      handLive: boolean;
      handNo: number;
      players: number;
      bots: number;
    }>;
    tournaments: Array<{ id: string; title: string; level: number; paused: boolean }>;
  };
  audit: Array<{ id: string; action: string; detail: string; created_at: string }>;
  /** only the app owners (admin PIN) can reset Shark Club */
  canReset?: boolean;
};

function money(v: number) {
  return gbp(v);
}

/** Admin → Tools: emergency buttons, chip check and the admin log. */
export function ToolsPanel() {
  const [data, setData] = useState<ToolsData | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [keepName, setKeepName] = useState("Fernando");
  const [confirmWord, setConfirmWord] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/tools", { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json.error || "Could not load tools");
      return;
    }
    setData(json);
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 10000);
    return () => clearInterval(t);
  }, [load]);

  async function reset() {
    if (
      !window.confirm(
        `Reset the club? Everyone except ${keepName.trim()} goes to 0 chips, every table closes, open tournaments are cancelled, rake and jackpot go to 0. This can't be undone.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      const res = await fetch("/api/admin/tools", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "reset", keepName, confirm: confirmWord.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Failed");
        return;
      }
      setConfirmWord("");
      setNote(
        `Done. ${json.keeper} has ${money(json.keeperBalance)}${
          json.backFromTables ? ` (${money(json.backFromTables)} came back from tables)` : ""
        }. ${json.playersReset} other players set to 0 · ${json.tablesClosed} tables closed · ${json.tournamentsCancelled} tournaments cancelled · rake, jackpot and bot fund reset.`,
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function act(body: Record<string, string>, confirmText: string) {
    if (!window.confirm(confirmText)) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      const res = await fetch("/api/admin/tools", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Failed");
        return;
      }
      if (body.action === "void") {
        setNote(
          `Hand #${json.handNo} on ${json.table} cancelled. Chips back: ${json.refunds
            .map((r: { name: string; back: number }) => `${r.name} +${money(r.back)}`)
            .join(", ")}`,
        );
      } else {
        setNote(`${json.title} ${json.paused ? "paused" : "resumed"}.`);
      }
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return <p className="text-sm text-[var(--muted)]">{error || "Loading tools…"}</p>;
  }
  const { check, live, audit } = data;
  const shown = showAll ? check.players : check.players.filter((p) => p.diff !== 0);

  return (
    <section className="grid gap-4">
      {error ? <p className="text-sm text-[#ffb4b6]">{error}</p> : null}
      {note ? <p className="text-sm text-[var(--gold)]">{note}</p> : null}

      <div className="panel grid gap-3 p-4">
        <h2 className="brand text-xl">Live tables</h2>
        <p className="text-sm text-[var(--muted)]">
          Void hand cancels the hand being played: everyone gets back exactly what they put
          in, no rake or jackpot is taken, and the table deals a fresh hand.
        </p>
        {live.tables.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">No open tables.</p>
        ) : (
          live.tables.map((t) => (
            <div
              key={t.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] px-3 py-2"
            >
              <div className="min-w-0">
                <div className="truncate font-semibold">{t.title}</div>
                <div className="text-xs text-[var(--muted)]">
                  {t.players} players · {t.bots} bots ·{" "}
                  {t.handLive ? `hand #${t.handNo} in play` : "between hands"}
                </div>
              </div>
              <button
                className="btn btn-danger !px-3 !py-1 !text-xs"
                disabled={!t.handLive || busy}
                onClick={() =>
                  void act(
                    { action: "void", tableId: t.id },
                    `Cancel hand #${t.handNo} on ${t.title}? Everyone gets back what they put in.`,
                  )
                }
              >
                Void hand
              </button>
            </div>
          ))
        )}
      </div>

      <div className="panel grid gap-3 p-4">
        <h2 className="brand text-xl">Running tournaments</h2>
        <p className="text-sm text-[var(--muted)]">
          Pause lets the hand being played finish, then stops dealing and stops the blinds
          clock. Resume carries on from the same level and time left.
        </p>
        {live.tournaments.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">No tournament running.</p>
        ) : (
          live.tournaments.map((t) => (
            <div
              key={t.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] px-3 py-2"
            >
              <div className="min-w-0">
                <div className="truncate font-semibold">{t.title}</div>
                <div className="text-xs text-[var(--muted)]">
                  Level {t.level}
                  {t.paused ? " · PAUSED" : ""}
                </div>
              </div>
              <button
                className={`btn !px-3 !py-1 !text-xs ${t.paused ? "btn-gold" : "btn-ghost"}`}
                disabled={busy}
                onClick={() =>
                  void act(
                    { action: t.paused ? "resume" : "pause", tournamentId: t.id },
                    t.paused ? `Resume ${t.title}?` : `Pause ${t.title} after this hand?`,
                  )
                }
              >
                {t.paused ? "Resume" : "Pause"}
              </button>
            </div>
          ))
        )}
      </div>

      <div className="panel grid gap-3 p-4">
        <h2 className="brand text-xl">Chip check</h2>
        <p
          className={`rounded-lg px-3 py-2 text-sm font-semibold ${
            check.ok ? "bg-[rgba(93,202,134,0.2)]" : "bg-[rgba(255,90,90,0.2)] text-[#ffb4b6]"
          }`}
        >
          {check.ok
            ? `All ${check.players.length} players: balance matches their chip records.`
            : `${check.mismatches} player${check.mismatches === 1 ? "" : "s"} with a balance that doesn't match their chip records.`}
        </p>
        <div className="grid grid-cols-2 gap-2 text-sm">
          {(
            [
              ["Players' club chips", check.totals.playerBalances],
              ["Players' chips at tables", check.totals.playerChipsAtTables],
              ["Bots' chips at tables", check.totals.botChipsAtTables],
              ["Bot fund", check.totals.botFloat],
              ["BBJP", check.totals.bbjp],
              ["Club rake", check.totals.clubRake],
            ] as const
          ).map(([label, v]) => (
            <div key={label} className="rounded-lg bg-black/15 px-3 py-2">
              <div className="text-xs text-[var(--muted)]">{label}</div>
              <div className="font-semibold text-[var(--gold)]">{money(v)}</div>
            </div>
          ))}
        </div>
        <button className="btn btn-ghost !py-2 !text-sm" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show only mismatches" : "Show every player"}
        </button>
        <div className="grid gap-1 text-sm">
          {shown.length === 0 ? (
            <p className="text-[var(--muted)]">Nothing to show.</p>
          ) : (
            shown.map((p) => (
              <div
                key={p.memberId}
                className={`grid grid-cols-[1fr_auto] gap-x-2 rounded-lg px-3 py-2 ${
                  p.diff !== 0 ? "bg-[rgba(255,90,90,0.15)]" : "bg-black/15"
                }`}
              >
                <span className="truncate font-semibold">{p.name}</span>
                <span className={p.diff !== 0 ? "text-[#ffb4b6]" : "text-[var(--muted)]"}>
                  {p.diff === 0 ? "OK" : `${p.diff > 0 ? "+" : ""}${money(p.diff)}`}
                </span>
                <span className="col-span-2 text-xs text-[var(--muted)]">
                  balance {money(p.balance)} · records {money(p.ledger)}
                  {p.atTables ? ` · ${money(p.atTables)} at tables` : ""}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      {data?.canReset ? (
      <div className="panel grid gap-3 p-4">
        <h2 className="brand text-xl">Reset club for a test</h2>
        <p className="text-sm text-[var(--muted)]">
          One player keeps their chips (and gets back any chips at a cash table). Everyone else
          goes to 0, every table closes, open tournaments are cancelled, the club rake and the
          bad beat jackpot go to 0 and the bot fund goes back to {money(250000)}. Can&apos;t be undone.
        </p>
        <div>
          <label className="label" htmlFor="keep-name">Keeps their chips</label>
          <input id="keep-name" className="field" value={keepName} onChange={(e) => setKeepName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="reset-word">Type RESET to confirm</label>
          <input
            id="reset-word"
            className="field"
            autoCapitalize="characters"
            value={confirmWord}
            onChange={(e) => setConfirmWord(e.target.value)}
          />
        </div>
        <button
          className="btn btn-danger !py-2 !text-sm"
          disabled={busy || confirmWord.trim() !== "RESET" || !keepName.trim()}
          onClick={() => void reset()}
        >
          Reset club
        </button>
      </div>
      ) : null}

      <div className="panel grid gap-2 p-4">
        <h2 className="brand text-xl">Admin log</h2>
        {audit.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">Nothing yet.</p>
        ) : (
          <div className="grid gap-1 text-sm" style={{ maxHeight: 320, overflowY: "auto" }}>
            {audit.map((a) => (
              <div key={a.id} className="rounded-lg bg-black/15 px-3 py-2">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold">{a.action}</span>
                  <span className="shrink-0 text-xs text-[var(--muted)]">
                    {new Date(a.created_at).toLocaleString("en-GB", {
                      timeZone: "Europe/London",
                      day: "2-digit",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                {a.detail ? (
                  <div className="break-words text-xs text-[var(--muted)]">{adminLine(a.action, a.detail)}</div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
