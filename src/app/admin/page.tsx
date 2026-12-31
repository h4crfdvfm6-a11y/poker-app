"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { BrandMark } from "../brand-mark";
import { LADDER, bbjpLadderBands, ladderName } from "@/lib/bbjp-ladder";
import { CHIP_SIGN, chipWords } from "@/lib/money";
import { TournamentsPanel } from "./tournaments-panel";
import { ToolsPanel } from "./tools-panel";
import { RequestsPanel } from "./requests-panel";
import { ScreenCheck } from "./screen-check";
import { ExtraOptions } from "./extra-options";
import { gbp } from "@/lib/money";
import { draftToValues, TABLE_OPTIONS, type OptionDraft, type OptionValues } from "@/lib/play-options";
import { ruleWords, tableRules } from "@/lib/table-rules";

type Overview = {
  club: { name: string; invite_code: string };
  members: number;
  openTables: number;
  activeTournaments: number;
  bbjp: {
    balance: string;
    enabled: boolean;
    trigger_hand: string;
    cycle_collections?: number;
    minimum_hand?: string;
  };
  totalRake: number;
  botFloat?: number;
};

type Member = {
  id: string;
  display_name: string;
  chip_balance: string | number;
  role: string;
};

type Table = {
  id: string;
  title: string;
  game_type?: string;
  sb: string | number;
  bb: string | number;
  seats: number;
  rake_percent: string | number;
  rake_cap_bb: string | number;
  bbjp_enabled: boolean;
  squid_enabled?: boolean;
  squid_target?: number;
  cucurucho_enabled?: boolean;
  cucurucho_ante_bb?: string | number;
  cucurucho_every_hands?: number;
  format?: string;
  straddle_enabled?: boolean;
  mississippi_enabled?: boolean;
  bots_enabled?: boolean;
  status: string;
  created_at: string;
  options?: OptionValues;
};

type Bbjp = {
  balance: string;
  enabled: boolean;
  trigger_hand: string;
  cycle_collections: number;
  minimum_hand: string;
  frozen?: boolean;
  rake_share_pct?: number;
  drop_every?: number;
  next_drop_in?: number | null;
  club_rake_percent?: number | null;
  club_rake_cap_bb?: number | null;
  topups: Array<{ id: string; amount: string; created_at: string }>;
};

function money(v: string | number) {
  return gbp(v);
}

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [pin, setPin] = useState("");
  const [tab, setTab] = useState<"overview" | "requests" | "players" | "tables" | "tournaments" | "bbjp" | "tools">(
    "overview",
  );
  // the phone notification opens Admin → Requests (?tab=requests)
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "requests") setTab("requests");
  }, []);
  const [error, setError] = useState("");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [bbjp, setBbjp] = useState<Bbjp | null>(null);

  const [playerName, setPlayerName] = useState("");
  const [playerChips, setPlayerChips] = useState("5000");
  const [sendMemberId, setSendMemberId] = useState("");
  const [sendAmount, setSendAmount] = useState("1000");

  const [tableForm, setTableForm] = useState({
    title: "",
    gameType: "NLH",
    sb: "25",
    bb: "50",
    seats: "6",
    buyinMin: "2000",
    buyinMax: "10000",
    rakePercent: "5",
    rakeCapBb: "3",
    bbjpEnabled: true,
    isPrivate: false,
    straddleEnabled: false,
    mississippiEnabled: false,
    botsEnabled: true,
  });
  const [tableExtra, setTableExtra] = useState<OptionDraft>({});

  const [bbjpAmount, setBbjpAmount] = useState("1000");
  // BBJP: choose the losing hand by hand, and the rake / jackpot share
  const [pickHand, setPickHand] = useState("");
  const [dropEvery, setDropEvery] = useState("");
  const [rakeForm, setRakeForm] = useState<{ pct: string; cap: string; share: string } | null>(
    null,
  );

  const refresh = useCallback(async () => {
    const ov = await fetch("/api/admin/overview", { cache: "no-store" });
    if (ov.status === 401) {
      setAuthed(false);
      return;
    }
    setAuthed(true);
    setOverview(await ov.json());
    const [m, t, b] = await Promise.all([
      fetch("/api/admin/members").then((r) => r.json()),
      fetch("/api/admin/tables").then((r) => r.json()),
      fetch("/api/admin/bbjp").then((r) => r.json()),
    ]);
    setMembers(m.members || []);
    setTables(t.tables || []);
    setBbjp(b);
    // fill the rake boxes once with the saved values
    setRakeForm(
      (f) =>
        f ?? {
          pct: String(b.club_rake_percent ?? 5),
          cap: String(b.club_rake_cap_bb ?? 5),
          share: String(b.rake_share_pct ?? 25),
        },
    );
    setTableForm((form) =>
      form.rakePercent === "5" && form.rakeCapBb === "3"
        ? {
            ...form,
            rakePercent: String(b.club_rake_percent ?? 5),
            rakeCapBb: String(b.club_rake_cap_bb ?? 3),
          }
        : form,
    );
    if (!sendMemberId && m.members?.[0]) setSendMemberId(m.members[0].id);
  }, [sendMemberId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function login(e: FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pin }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "Login failed");
      return;
    }
    await refresh();
  }

  async function logout() {
    await fetch("/api/admin/logout", { method: "POST" });
    setAuthed(false);
  }

  async function addPlayer(e: FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/admin/members", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        displayName: playerName,
        startingChips: Number(playerChips),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "Could not add player");
      return;
    }
    setPlayerName("");
    await refresh();
  }

  async function sendChips(e: FormEvent | null, sign: 1 | -1 = 1) {
    e?.preventDefault();
    setError("");
    const amount = Math.abs(Number(sendAmount)) * sign;
    if (!amount) {
      setError("Enter an amount");
      return;
    }
    const res = await fetch("/api/admin/chips", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        memberId: sendMemberId,
        amount,
        reason: sign > 0 ? "admin_send" : "admin_remove",
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "Could not send chips");
      return;
    }
    await refresh();
  }

  async function openTable(e: FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/admin/tables", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: tableForm.title,
        gameType: tableForm.gameType,
        sb: Number(tableForm.sb),
        bb: Number(tableForm.bb),
        seats: Number(tableForm.seats),
        buyinMin: Number(tableForm.buyinMin),
        buyinMax: Number(tableForm.buyinMax),
        rakePercent: Number(tableForm.rakePercent),
        rakeCapBb: Number(tableForm.rakeCapBb),
        bbjpEnabled: tableForm.bbjpEnabled,
        isPrivate: tableForm.isPrivate,
        straddleEnabled: tableForm.straddleEnabled,
        mississippiEnabled: tableForm.mississippiEnabled,
        botsEnabled: tableForm.botsEnabled,
        options: draftToValues(TABLE_OPTIONS, tableExtra),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "Could not open table");
      return;
    }
    setTableExtra({});
    setTab("tables");
    await refresh();
  }

  async function closeTable(id: string, remove = false) {
    if (
      remove &&
      !window.confirm("Delete this table? Anyone sitting is paid back and the table is gone for good.")
    ) {
      return;
    }
    setError("");
    const res = await fetch(
      `/api/admin/tables?id=${encodeURIComponent(id)}${remove ? "&delete=1" : ""}`,
      { method: "DELETE" },
    );
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setError(json.error || "Could not update table");
    }
    await refresh();
  }

  /** Switch straddles / Mississippi straddle on or off for a cash table. */
  async function setStraddle(
    id: string,
    flags: { straddleEnabled?: boolean; mississippiEnabled?: boolean; botsEnabled?: boolean },
  ) {
    setError("");
    const res = await fetch("/api/admin/tables", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, ...flags }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setError(json.error || "Could not update straddles");
    }
    await refresh();
  }

  async function removePlayer(m: Member) {
    if (
      !window.confirm(
        `Remove ${m.display_name} from the club? Their ${chipWords(m.chip_balance)} are taken back.`,
      )
    ) {
      return;
    }
    setError("");
    const res = await fetch(`/api/admin/members?id=${encodeURIComponent(m.id)}`, {
      method: "DELETE",
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json.error || "Could not remove player");
      return;
    }
    if (sendMemberId === m.id) setSendMemberId("");
    await refresh();
  }

  async function bbjpAction(action: string, extra: Record<string, unknown> = {}) {
    setError("");
    const res = await fetch("/api/admin/bbjp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, ...extra }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "BBJP action failed");
      return;
    }
    setBbjp(json);
    await refresh();
  }

  if (authed === null) {
    return (
      <main className="mx-auto max-w-lg px-5 py-10 text-[var(--muted)]">
        Checking admin session…
      </main>
    );
  }

  if (!authed) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col px-5 pb-10 pt-[max(28px,env(safe-area-inset-top))]">
        <div className="mb-8">
          <BrandMark size={44} />
        </div>
        <form onSubmit={login} className="panel p-5">
          <h1 className="brand mb-2 text-3xl">Admin</h1>
          <p className="mb-5 text-sm text-[var(--muted)]">
            Enter the club admin PIN to open tables, set rake, manage BBJP, and
            add players.
          </p>
          <label className="label">Admin PIN</label>
          <input
            className="field mb-4"
            type="password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="Admin PIN"
            required
          />
          {error ? <p className="mb-3 text-sm text-[#ffb4b6]">{error}</p> : null}
          <button className="btn btn-gold w-full" type="submit">
            Open admin panel
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-dvh max-w-lg px-5 pb-16 pt-[max(20px,env(safe-area-inset-top))]">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <BrandMark size={36} />
          <div className="mt-1 text-xs font-bold uppercase tracking-[0.2em] text-[var(--gold-strong)]">
            Club admin
          </div>
          <p className="text-sm text-[var(--muted)]">
            Invite {overview?.club.invite_code}
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/lobby" className="btn btn-ghost !py-2 !text-sm">
            Lobby
          </Link>
          <button className="btn btn-ghost !py-2 !text-sm" onClick={logout}>
            Log out
          </button>
        </div>
      </div>

      <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {(
          [
            ["overview", "Overview"],
            ["requests", "Requests"],
            ["players", "Players"],
            ["tables", "Tables"],
            ["tournaments", "Tournaments"],
            ["bbjp", "BBJP"],
            ["tools", "Tools"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            className={`btn !py-2 !text-sm ${tab === key ? "btn-gold" : "btn-ghost"}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {error ? <p className="mb-3 text-sm text-[#ffb4b6]">{error}</p> : null}

      {tab === "overview" && overview ? (
        <section className="grid grid-cols-2 gap-3">
          {[
            ["Players", overview.members],
            ["Open tables", overview.openTables],
            ["Club rake", money(overview.totalRake)],
            ["BBJP", money(overview.bbjp.balance)],
            ["BBJP status", overview.bbjp.enabled ? "On" : "Off"],
          ].map(([label, value]) => (
            <div key={String(label)} className="panel p-4">
              <div className="text-xs uppercase tracking-wide text-[var(--muted)]">
                {label}
              </div>
              <div className="brand mt-1 text-2xl text-[var(--gold-strong)]">
                {value}
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {tab === "players" ? (
        <section className="grid gap-4">
          <form onSubmit={addPlayer} className="panel grid gap-3 p-4">
            <h2 className="brand text-xl">Add player</h2>
            <div>
              <label className="label">Name</label>
              <input
                className="field"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label">Starting chips ({CHIP_SIGN})</label>
              <input
                className="field"
                type="number"
                value={playerChips}
                onChange={(e) => setPlayerChips(e.target.value)}
              />
            </div>
            <button className="btn btn-gold" type="submit">
              Add player
            </button>
          </form>

          <form onSubmit={(e) => sendChips(e, 1)} className="panel grid gap-3 p-4">
            <h2 className="brand text-xl">Add or remove chips</h2>
            <div>
              <label className="label">Player</label>
              <select
                className="field"
                value={sendMemberId}
                onChange={(e) => setSendMemberId(e.target.value)}
              >
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name} · {chipWords(m.chip_balance)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Amount ({CHIP_SIGN})</label>
              <input
                className="field"
                type="number"
                value={sendAmount}
                onChange={(e) => setSendAmount(e.target.value)}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button className="btn btn-gold" type="submit">
                + Add chips
              </button>
              <button
                className="btn btn-danger"
                type="button"
                onClick={() => void sendChips(null, -1)}
              >
                − Remove chips
              </button>
            </div>
          </form>

          <div className="grid gap-2">
            {members.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-xl border border-[var(--line)] px-4 py-3"
              >
                <div>
                  <div className="font-semibold">{m.display_name}</div>
                  <div className="text-xs text-[var(--muted)]">{m.role}</div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-[var(--gold)]">{money(m.chip_balance)}</div>
                  {m.role === "player" || m.role === "admin" ? (
                    <button
                      type="button"
                      className="btn btn-danger !px-3 !py-1 !text-xs"
                      onClick={() => void removePlayer(m)}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {tab === "tables" ? (
        <section className="grid gap-4">
          <form onSubmit={openTable} className="panel grid gap-3 p-4">
            <h2 className="brand text-xl">Open table</h2>
            <div>
              <label className="label">Game</label>
              <select
                className="field"
                value={tableForm.gameType}
                onChange={(e) =>
                  setTableForm((s) => ({ ...s, gameType: e.target.value }))
                }
              >
                <option value="NLH">Texas Hold&apos;em (NLH)</option>
                <option value="PLO">Pot-Limit Omaha (4)</option>
                <option value="PLO5">Pot-Limit Omaha 5</option>
                <option value="PLO6">Pot-Limit Omaha 6</option>
                <option value="PLO_HILO">PLO Hi-Lo</option>
                <option value="SHORT_DECK">Short Deck (6+) Hold&apos;em</option>
                <option value="OFC_PINEAPPLE">Open Face Chinese (Pineapple) · max 3</option>
                <option value="OFC_JOKER_ULTIMATE">OFC Joker Ultimate · max 3</option>
                <option value="AOF_NLH">All-in or Fold Hold&apos;em</option>
                <option value="AOF_PLO">All-in or Fold Omaha</option>
                <option value="BOMB_NLH">Bomb Pot Hold&apos;em</option>
              </select>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Seats are capped per game: PLO5 7, PLO6 6, OFC 3, others 9.
              </p>
            </div>
            <div>
              <label className="label">Title (optional)</label>
              <input
                className="field"
                placeholder="Auto from game + blinds"
                value={tableForm.title}
                onChange={(e) =>
                  setTableForm((s) => ({ ...s, title: e.target.value }))
                }
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">SB ({CHIP_SIGN})</label>
                <input
                  className="field"
                  type="number"
                  value={tableForm.sb}
                  onChange={(e) =>
                    setTableForm((s) => ({ ...s, sb: e.target.value }))
                  }
                />
              </div>
              <div>
                <label className="label">BB ({CHIP_SIGN})</label>
                <input
                  className="field"
                  type="number"
                  value={tableForm.bb}
                  onChange={(e) =>
                    setTableForm((s) => ({ ...s, bb: e.target.value }))
                  }
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Rake %</label>
                <input
                  className="field"
                  type="number"
                  step="0.1"
                  value={tableForm.rakePercent}
                  onChange={(e) =>
                    setTableForm((s) => ({ ...s, rakePercent: e.target.value }))
                  }
                />
              </div>
              <div>
                <label className="label">Rake cap (BB)</label>
                <input
                  className="field"
                  type="number"
                  step="0.1"
                  value={tableForm.rakeCapBb}
                  onChange={(e) =>
                    setTableForm((s) => ({ ...s, rakeCapBb: e.target.value }))
                  }
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Min buy-in ({CHIP_SIGN})</label>
                <input
                  className="field"
                  type="number"
                  value={tableForm.buyinMin}
                  onChange={(e) =>
                    setTableForm((s) => ({ ...s, buyinMin: e.target.value }))
                  }
                />
              </div>
              <div>
                <label className="label">Max buy-in ({CHIP_SIGN})</label>
                <input
                  className="field"
                  type="number"
                  value={tableForm.buyinMax}
                  onChange={(e) =>
                    setTableForm((s) => ({ ...s, buyinMax: e.target.value }))
                  }
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Seats</label>
                <input
                  className="field"
                  type="number"
                  value={tableForm.seats}
                  onChange={(e) =>
                    setTableForm((s) => ({ ...s, seats: e.target.value }))
                  }
                />
              </div>
              <label className="mt-6 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={tableForm.bbjpEnabled}
                  onChange={(e) =>
                    setTableForm((s) => ({
                      ...s,
                      bbjpEnabled: e.target.checked,
                    }))
                  }
                />
                BBJP on this table
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={tableForm.straddleEnabled}
                  onChange={(e) =>
                    setTableForm((s) => ({ ...s, straddleEnabled: e.target.checked }))
                  }
                />
                Straddles (unlimited, in turn)
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={tableForm.mississippiEnabled}
                  onChange={(e) =>
                    setTableForm((s) => ({ ...s, mississippiEnabled: e.target.checked }))
                  }
                />
                Mississippi straddle
              </label>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={tableForm.botsEnabled}
                onChange={(e) =>
                  setTableForm((s) => ({ ...s, botsEnabled: e.target.checked }))
                }
              />
              <span>
                <b>Add bots</b> — fill empty seats so the table can run. Turn this off for a players-only table.
              </span>
            </label>
            <ExtraOptions defs={TABLE_OPTIONS} draft={tableExtra} onChange={setTableExtra} />
            <button className="btn btn-gold" type="submit">
              Create table with rake
            </button>
          </form>

          <div className="grid gap-2">
            {tables.map((t) => (
              <div key={t.id} className="panel p-4">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <div className="font-semibold">{t.title}</div>
                  <span className="chip">{t.status}</span>
                </div>
                <p className="text-sm text-[var(--muted)]">
                  {t.game_type || "NLH"} · {money(t.sb)}/{money(t.bb)} ·{" "}
                  {t.seats}-max
                </p>
                <p className="text-sm text-[var(--gold)]">
                  Rake {Number(t.rake_percent)}% / {Number(t.rake_cap_bb)} BB
                  {t.bbjp_enabled ? " · BBJP" : ""}
                  {t.squid_enabled
                    ? ` · Squid ${t.squid_target || 3}`
                    : ""}
                  {t.cucurucho_enabled
                    ? ` · Cucurucho ${t.cucurucho_ante_bb || 5}BB / ${t.cucurucho_every_hands || 1}h`
                    : ""}
                  {t.straddle_enabled ? " · Straddles" : ""}
                  {t.mississippi_enabled ? " · Mississippi" : ""}
                  {t.status === "open"
                    ? ruleWords(tableRules(t.options, t)).map((w) => ` · ${w}`)
                    : ""}
                </p>
                {t.format !== "tournament" && t.status === "open" ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={`btn !py-2 !text-sm ${t.straddle_enabled ? "btn-gold" : "btn-ghost"}`}
                      onClick={() =>
                        void setStraddle(t.id, { straddleEnabled: !t.straddle_enabled })
                      }
                    >
                      Straddles {t.straddle_enabled ? "ON" : "OFF"}
                    </button>
                    <button
                      type="button"
                      className={`btn !py-2 !text-sm ${t.mississippi_enabled ? "btn-gold" : "btn-ghost"}`}
                      onClick={() =>
                        void setStraddle(t.id, { mississippiEnabled: !t.mississippi_enabled })
                      }
                    >
                      Mississippi {t.mississippi_enabled ? "ON" : "OFF"}
                    </button>
                    <button
                      type="button"
                      className={`btn !py-2 !text-sm ${t.bots_enabled === false ? "btn-ghost" : "btn-gold"}`}
                      onClick={() =>
                        void setStraddle(t.id, { botsEnabled: t.bots_enabled === false })
                      }
                    >
                      Bots {t.bots_enabled === false ? "OFF" : "ON"}
                    </button>
                    <button
                      type="button"
                      className={`btn !py-2 !text-sm ${t.options?.runMore ? "btn-gold" : "btn-ghost"}`}
                      onClick={() =>
                        void fetch("/api/admin/tables", {
                          method: "PATCH",
                          headers: { "content-type": "application/json" },
                          body: JSON.stringify({ id: t.id, options: { runMore: !t.options?.runMore } }),
                        }).then(() => refresh())
                      }
                    >
                      Run more {t.options?.runMore ? "ON" : "OFF"}
                    </button>
                  </div>
                ) : null}
                <div className="mt-3 flex gap-2">
                  {t.status === "open" ? (
                    <button
                      className="btn btn-ghost !py-2 !text-sm"
                      onClick={() => closeTable(t.id)}
                    >
                      Close table
                    </button>
                  ) : null}
                  <button
                    className="btn btn-danger !py-2 !text-sm"
                    onClick={() => closeTable(t.id, true)}
                  >
                    Delete table
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {tab === "tournaments" ? <TournamentsPanel /> : null}
      {tab === "requests" ? <RequestsPanel /> : null}

      {tab === "tools" ? <><ScreenCheck /><ToolsPanel /></> : null}

      {tab === "bbjp" && bbjp ? (
        <section className="grid gap-4">
          <div className="bbjp-panel p-4">
            <div className="bbjp-label text-xs uppercase tracking-wider">
              Jackpot pool
            </div>
            <div className="brand bbjp-amount text-4xl">
              {money(bbjp.balance)}
            </div>
            <p className="bbjp-meta mt-2 text-sm">
              {bbjp.enabled ? "Enabled" : "Disabled"} · losing hand{" "}
              <b>{bbjp.minimum_hand || bbjp.trigger_hand}</b>
              {bbjp.frozen ? " · FROZEN" : ""}
            </p>
            <p className="bbjp-meta mt-1 text-sm">
              {bbjp.frozen
                ? "Frozen: the money keeps adding, the hand stays."
                : `Drops one level every ${money(bbjp.drop_every ?? 50)} added to the jackpot · next drop in ${money(bbjp.next_drop_in ?? 0)}`}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {bbjp.enabled ? (
                <button
                  className="btn btn-ghost"
                  onClick={() => bbjpAction("disable")}
                >
                  Turn off
                </button>
              ) : (
                <button
                  className="btn btn-gold"
                  onClick={() => bbjpAction("enable")}
                >
                  Turn on
                </button>
              )}
              <button
                className={`btn ${bbjp.frozen ? "btn-gold" : "btn-ghost"}`}
                onClick={() => bbjpAction(bbjp.frozen ? "unfreeze" : "freeze")}
              >
                {bbjp.frozen ? "Unfreeze" : "Freeze hand"}
              </button>
            </div>
            <p className="bbjp-meta mt-2 text-xs">
              Freeze holds the losing hand where it is while the jackpot keeps
              growing (it stays after a jackpot win too) until you tap Unfreeze.
              Unfreeze carries on dropping from that hand.
            </p>
          </div>

          <form
            className="panel grid gap-3 p-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (pickHand) void bbjpAction("trigger", { triggerHand: pickHand });
            }}
          >
            <h2 className="brand text-xl">Choose the losing hand</h2>
            <p className="text-sm text-[var(--muted)]">
              Set the hand yourself. {bbjp.frozen
                ? "It's frozen, so it stays on the hand you pick."
                : `It carries on dropping one level for every ${money(bbjp.drop_every ?? 50)} that goes into the jackpot from there (freeze it to hold it).`}
            </p>
            <select
              className="field"
              value={pickHand || bbjp.minimum_hand || bbjp.trigger_hand}
              onChange={(e) => setPickHand(e.target.value)}
            >
              {LADDER.map((s) => (
                <option key={s.label} value={s.label}>
                  {s.label} · {ladderName(s.label)}
                </option>
              ))}
            </select>
            <button className="btn btn-gold" type="submit" disabled={!pickHand}>
              Set this hand
            </button>
          </form>

          <form
            className="panel grid gap-3 p-4"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Number(dropEvery || bbjp.drop_every || 50);
              void bbjpAction("dropEvery", { dropEvery: n }).then(() => setDropEvery(""));
            }}
          >
            <h2 className="brand text-xl">How fast the hand drops</h2>
            <p className="text-sm text-[var(--muted)]">
              The losing hand drops one level each time this many chips go into the
              jackpot from pots. Top-ups don&apos;t make it drop. Lower = faster.
            </p>
            <div className="flex gap-2">
              {[25, 50, 100].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`btn !py-2 !text-sm ${Number(bbjp.drop_every ?? 50) === n ? "btn-gold" : "btn-ghost"}`}
                  onClick={() => void bbjpAction("dropEvery", { dropEvery: n })}
                >
                  {money(n)}
                </button>
              ))}
            </div>
            <label className="label">Or your own amount per level</label>
            <input
              className="field"
              type="number"
              min="1"
              step="1"
              value={dropEvery || String(bbjp.drop_every ?? 50)}
              onChange={(e) => setDropEvery(e.target.value)}
            />
            <button className="btn btn-gold" type="submit">
              Save
            </button>
          </form>

          <form
            className="panel grid gap-3 p-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!rakeForm) return;
              void bbjpAction("rake", {
                rakePercent: Number(rakeForm.pct),
                rakeCapBb: Number(rakeForm.cap),
                sharePct: Number(rakeForm.share),
              });
            }}
          >
            <h2 className="brand text-xl">Rake and jackpot share</h2>
            <p className="text-sm text-[var(--muted)]">
              Rake taken from each pot that sees a flop, on every cash table. A hand that
              ends before the flop pays no rake. You also choose how much of that rake
              goes into the Bad Beat Jackpot (from pots of 10 big blinds or more, the
              ones that count for the jackpot). Applies to all cash tables from their
              next hand.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Rake % of each pot</label>
                <input
                  className="field"
                  type="number"
                  step="0.1"
                  value={rakeForm?.pct ?? ""}
                  onChange={(e) => setRakeForm((f) => f && { ...f, pct: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Capped at (big blinds)</label>
                <input
                  className="field"
                  type="number"
                  step="0.5"
                  value={rakeForm?.cap ?? ""}
                  onChange={(e) => setRakeForm((f) => f && { ...f, cap: e.target.value })}
                />
              </div>
            </div>
            <div>
              <label className="label">% of the rake that goes to the BBJP</label>
              <input
                className="field"
                type="number"
                step="1"
                value={rakeForm?.share ?? ""}
                onChange={(e) => setRakeForm((f) => f && { ...f, share: e.target.value })}
              />
            </div>
            {rakeForm ? (
              <p className="text-sm text-[var(--gold)]">
                {(() => {
                  // worked example at 25/50 with a 1,000 pot
                  const pct = Number(rakeForm.pct) || 0;
                  const cap = (Number(rakeForm.cap) || 0) * 50;
                  const rake = Math.min(cap, Math.floor(1000 * pct) / 100);
                  const jp = Math.floor(rake * (Number(rakeForm.share) || 0)) / 100;
                  return `Example at ${money(25)}/${money(50)}, pot ${money(1000)}: rake ${money(rake)} → ${money(jp)} to the jackpot, ${money(rake - jp)} to the club.`;
                })()}
              </p>
            ) : null}
            <button className="btn btn-gold" type="submit">
              Save for all cash tables
            </button>
          </form>

          <form
            className="panel grid gap-3 p-4"
            onSubmit={(e) => {
              e.preventDefault();
              void bbjpAction("topup", { amount: Number(bbjpAmount) });
            }}
          >
            <h2 className="brand text-xl">Top up BBJP</h2>
            <p className="text-sm text-[var(--muted)]">
              Minimum {money(100)}. Top-ups add to the pool only; they don&apos;t
              move the ladder. After a jackpot win the ladder resets to AAAKK.
            </p>
            <input
              className="field"
              type="number"
              value={bbjpAmount}
              onChange={(e) => setBbjpAmount(e.target.value)}
            />
            <button className="btn btn-gold" type="submit">
              Top up jackpot
            </button>
          </form>

          <div className="panel p-4">
            <h2 className="brand mb-2 text-xl">Jackpot ladder</h2>
            <p className="mb-3 text-sm text-[var(--muted)]">
              Starting from AAAKK after a jackpot win, the minimum losing hand drops
              one level for every {money(bbjp.drop_every ?? 50)} that goes into the
              jackpot, through every full house down to 22233, until someone wins.
              Current:{" "}
              {ladderName(bbjp.minimum_hand || bbjp.trigger_hand)}
            </p>
            <div className="grid gap-1 text-sm" style={{ maxHeight: 260, overflowY: "auto" }}>
              {bbjpLadderBands(bbjp.drop_every ?? 50).map(({ min, max, hand }) => [
                max == null ? `${money(min)}+` : `${money(min)}–${money(max)} in`,
                hand,
              ]).map(([band, hand]) => (
                <div
                  key={band}
                  className={`flex justify-between rounded-lg px-3 py-2 ${
                    hand === (bbjp.minimum_hand || bbjp.trigger_hand)
                      ? "bg-[rgba(93,202,134,0.2)]"
                      : "bg-black/15"
                  }`}
                >
                  <span className="text-[var(--muted)]">{band}</span>
                  <span className="font-semibold">{ladderName(hand)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-2">
            <h3 className="text-sm uppercase tracking-wider text-[var(--muted)]">
              Top-up history
            </h3>
            {bbjp.topups.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">No top-ups yet.</p>
            ) : (
              bbjp.topups.map((t) => (
                <div
                  key={t.id}
                  className="flex justify-between rounded-xl border border-[var(--line)] px-4 py-3 text-sm"
                >
                  <span>+{money(t.amount)}</span>
                  <span className="text-[var(--muted)]">
                    {new Date(t.created_at).toLocaleString("en-GB", {
                      timeZone: "Europe/London",
                    })}{" "}
                    Europe/London
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      ) : null}
    </main>
  );
}
