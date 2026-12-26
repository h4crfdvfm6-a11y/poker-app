"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { avatarSrc, defaultAvatar, sized } from "@/lib/looks";
import { gbp } from "@/lib/money";
import "../hub.css";
import "./counter.css";

type Member = { id: string; number: string; name: string; role: string; chips: number; avatar: string | null };
type Trade = {
  id: string;
  at: string;
  kind: "send" | "claim" | "topup";
  amount: number;
  memberId: string | null;
  memberName: string | null;
  by: string;
};
type Data = {
  me: { super: boolean; role: string | null };
  summary: { balance: number; memberChips: number; players: number; fees7d: number; requests: number };
  members: Member[];
  trades: Trade[];
};
type Tab = "send" | "claim" | "record";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** Counter (ClubGG style): the club's chip balance, Send Out / Claim Back and the Trade Record. */
export default function CounterPage() {
  const [data, setData] = useState<Data | null>(null);
  const [denied, setDenied] = useState(false);
  const [tab, setTab] = useState<Tab>("send");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [amount, setAmount] = useState("");
  const [claimAll, setClaimAll] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [topUpAmt, setTopUpAmt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/counter", { cache: "no-store" });
    if (res.status === 401 || res.status === 403) {
      setDenied(true);
      return;
    }
    setData(await res.json());
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const list = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    return data.members.filter(
      (m) => !q || m.name.toLowerCase().includes(q) || (digits.length >= 3 && m.number.replace("-", "").includes(digits)),
    );
  }, [data, search]);

  function toggle(id: string) {
    setPicked((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const allTicked = list.length > 0 && list.every((m) => picked.has(m.id));
  function tickAll() {
    setPicked((old) => {
      const next = new Set(old);
      if (allTicked) list.forEach((m) => next.delete(m.id));
      else list.forEach((m) => next.add(m.id));
      return next;
    });
  }

  async function call(body: unknown) {
    setBusy(true);
    setError("");
    setDone("");
    const res = await fetch("/api/admin/counter", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Something went wrong");
      return null;
    }
    await load();
    return json;
  }

  async function go() {
    const ids = [...picked];
    if (tab === "send") {
      const out = await call({ action: "send", ids, amount: Number(amount) });
      if (out) setDone(`Sent ${gbp(Number(amount))} chips to ${out.sent} player${out.sent === 1 ? "" : "s"}.`);
    } else {
      const out = await call({ action: "claim", ids, amount: claimAll ? "all" : Number(amount) });
      if (out) setDone(`Claimed back ${gbp(out.total)} chips from ${out.claimed} player${out.claimed === 1 ? "" : "s"}.`);
    }
    setPicked(new Set());
    setAmount("");
  }

  async function doTopUp() {
    const out = await call({ action: "topup", amount: Number(topUpAmt) });
    if (out) {
      setDone(`Club balance is now ${gbp(out.balance)} chips.`);
      setTopUpOpen(false);
      setTopUpAmt("");
    }
  }

  const canTopUp = Boolean(data?.me.super || data?.me.role === "owner");
  const n = picked.size;
  const amt = Number(amount) || 0;

  return (
    <main className="hub">
      <header className="hub-top">
        <Link href="/lobby" className="hub-back" aria-label="Back to the club">
          ‹
        </Link>
        <h1>Counter</h1>
        <span />
      </header>
      {denied ? (
        <p className="hub-empty">Only the club&apos;s owner and managers can see this.</p>
      ) : !data ? (
        <p className="hub-empty">Loading…</p>
      ) : (
        <div className="hub-body">
          <section className="hub-card ct-bal">
            <span className="hub-muted">Club balance</span>
            <b className="hub-goldtxt">{gbp(data.summary.balance)}</b>
            <div className="ct-sub">
              <span>
                Members hold <b>{gbp(data.summary.memberChips)}</b>
              </span>
              <span>
                Fees, 7 days <b>{gbp(data.summary.fees7d)}</b>
              </span>
            </div>
            {canTopUp ? (
              topUpOpen ? (
                <div className="ct-row">
                  <input
                    className="ct-input"
                    inputMode="numeric"
                    placeholder="Amount to add"
                    value={topUpAmt}
                    onChange={(e) => setTopUpAmt(e.target.value.replace(/[^0-9]/g, ""))}
                  />
                  <button className="ct-btn" disabled={busy || !Number(topUpAmt)} onClick={() => void doTopUp()}>
                    Add
                  </button>
                  <button className="ct-btn ghost" onClick={() => setTopUpOpen(false)}>
                    ✕
                  </button>
                </div>
              ) : (
                <button className="ct-btn ghost" onClick={() => setTopUpOpen(true)}>
                  Top up the club (free play chips)
                </button>
              )
            ) : null}
          </section>

          <Link href="/admin?tab=requests" className="ct-req">
            <span>Chip Requests</span>
            <span>
              {data.summary.requests ? <em>{data.summary.requests}</em> : null} ›
            </span>
          </Link>

          <div className="hub-seg">
            {(
              [
                ["send", "Send Out"],
                ["claim", "Claim Back"],
                ["record", "Trade Record"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                className={tab === id ? "on" : ""}
                onClick={() => {
                  setTab(id);
                  setError("");
                  setDone("");
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {error ? <p className="ct-error">{error}</p> : null}
          {done ? <p className="ct-done">{done}</p> : null}

          {tab === "record" ? (
            data.trades.length ? (
              <div className="ct-list">
                {data.trades.map((t) => (
                  <div key={t.id} className="ct-trade">
                    <span className={`ct-kind k-${t.kind}`}>
                      {t.kind === "send" ? "Sent" : t.kind === "claim" ? "Claimed" : "Top up"}
                    </span>
                    <span className="ct-who">
                      {t.memberName ?? "Club balance"}
                      <small>
                        {when(t.at)}
                        {t.by ? ` · by ${t.by}` : ""}
                      </small>
                    </span>
                    <b className={t.kind === "claim" || t.kind === "topup" ? "hub-pos" : "hub-neg"}>
                      {t.kind === "send" ? "−" : "+"}
                      {gbp(t.amount)}
                    </b>
                  </div>
                ))}
              </div>
            ) : (
              <p className="hub-empty">No chip moves yet.</p>
            )
          ) : (
            <>
              <input
                className="ct-input"
                placeholder="Search name or ID"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <label className="ct-all">
                <input type="checkbox" checked={allTicked} onChange={tickAll} />
                Tick everyone shown ({list.length})
              </label>
              <div className="ct-list">
                {list.map((m) => (
                  <label key={m.id} className={`ct-member${picked.has(m.id) ? " on" : ""}`}>
                    <input type="checkbox" checked={picked.has(m.id)} onChange={() => toggle(m.id)} />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={sized(avatarSrc(m.avatar) ?? avatarSrc(defaultAvatar(m.name))!, 64)} alt="" />
                    <span className="ct-who">
                      {m.name}
                      <small>ID {m.number}</small>
                    </span>
                    <b>{gbp(m.chips)}</b>
                  </label>
                ))}
              </div>

              {/* action bar: amount + the button, kept at the bottom of the screen */}
              <div className="ct-bar">
                {tab === "claim" ? (
                  <label className="ct-all">
                    <input type="checkbox" checked={claimAll} onChange={(e) => setClaimAll(e.target.checked)} />
                    Claim everything they hold
                  </label>
                ) : null}
                <div className="ct-row">
                  {!(tab === "claim" && claimAll) ? (
                    <input
                      className="ct-input"
                      inputMode="numeric"
                      placeholder={tab === "send" ? "Chips to each player" : "Chips from each player"}
                      value={amount}
                      onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ""))}
                    />
                  ) : null}
                  <button
                    className="ct-btn"
                    disabled={busy || !n || (!(tab === "claim" && claimAll) && !amt)}
                    onClick={() => void go()}
                  >
                    {tab === "send"
                      ? `Send${n && amt ? ` ${gbp(amt * n)}` : ""}`
                      : "Claim back"}
                  </button>
                </div>
                <small className="hub-muted">
                  {n} player{n === 1 ? "" : "s"} ticked
                  {tab === "send" ? ` · club balance ${gbp(data.summary.balance)}` : " · chips on a table are not touched"}
                </small>
              </div>
            </>
          )}
        </div>
      )}
    </main>
  );
}
