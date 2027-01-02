"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { netFetch } from "../table/[id]/connection";
import { miniTable, type MiniButton, type MiniView } from "@/lib/mini-table";
import { gbp, plainChips } from "@/lib/money";
import "./mini-table.css";

type Seat = { table_id: string; title: string; format: string };
type Loaded = MiniView & { minimumVpipWarning?: string | null; id: string; myTables?: Array<{ id: string; yourTurn: boolean }> };

const SUIT: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };

function MiniCard({ card }: { card: string }) {
  if (card === "xx") return <span className="mt-card back" />;
  if (card === "j0" || card === "j1") return <span className="mt-card">★</span>;
  const suit = card[1]!;
  return (
    <span className={`mt-card ${suit === "h" || suit === "d" ? "red" : ""}`}>
      {card[0] === "T" ? "10" : card[0]}
      <i>{SUIT[suit]}</i>
    </span>
  );
}

/**
 * Your table, live, in a corner of the lobby: the seat is kept, and simple moves
 * can be made here. Tapping it opens the full table. Asking for the table also
 * tells the server you are still here, so you aren't taken off for being away.
 */
export function MiniTable({ tables, changed }: { tables: Seat[]; changed: () => unknown }) {
  const [picked, setPicked] = useState("");
  const [view, setView] = useState<Loaded | null>(null);
  const [small, setSmall] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = tables.find((t) => t.table_id === picked) ?? tables[0]!;
  const id = current.table_id;
  const loading = useRef("");
  const onChanged = useRef(changed);
  useEffect(() => {
    onChanged.current = changed;
  });

  const load = useCallback(async () => {
    if (loading.current === id) return;
    loading.current = id;
    try {
      const res = await netFetch(`/api/table/${id}`, { cache: "no-store" });
      const json = await res.json();
      if (loading.current !== id) return; // another table was chosen meanwhile
      // moved, closed or taken off: the lobby's own list knows what is left
      if (!res.ok || json.meSeat == null) {
        if (res.status !== 503) onChanged.current();
        return;
      }
      setView({ ...json, id });
      // another of your tables needs you and this one doesn't: show that one
      if (!miniTable(json).myTurn) {
        const next = (json as Loaded).myTables?.find((t) => t.yourTurn && t.id !== id);
        if (next) setPicked(next.id);
      }
    } catch {
      /* no connection: try again next time */
    } finally {
      if (loading.current === id) loading.current = "";
    }
  }, [id]);

  useEffect(() => {
    void load();
    const look = () => {
      if (document.visibilityState === "visible") void load();
    };
    const t = setInterval(look, 1500);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", look);
    };
  }, [load]);

  async function press(b: MiniButton) {
    if (b.kind === "open") return;
    setBusy(true);
    setError("");
    const res = await netFetch(`/api/table/${id}/${b.kind === "act" ? "action" : "sitout"}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(b.kind === "act" ? { type: b.type, amount: b.amount, decision: view?.decision ?? "" } : { out: false }),
    });
    if (!res.ok) setError((await res.json().catch(() => ({}))).error || "Try again");
    await load();
    setBusy(false);
  }

  const mini = view?.id === id ? miniTable(view) : null;
  const chips = (n: number) => (current.format === "tournament" ? plainChips(n) : gbp(n));
  const href = `/table/${id}`;
  const status = mini ? `${mini.status}${mini.seconds != null ? ` ${mini.seconds}` : ""}` : "…";

  return (
    <section className={`mt ${mini?.myTurn ? "turn" : ""} ${small ? "small" : ""}`} aria-label={`Your table ${current.title}`}>
      <div className="mt-top">
        <Link href={href} className="mt-title">
          {small ? status : current.title}
        </Link>
        <button type="button" aria-label={small ? "Show your table" : "Make your table small"} onClick={() => setSmall(!small)}>
          {small ? "▴" : "▾"}
        </button>
      </div>
      {small ? null : (
        <>
          <Link href={href} className="mt-felt" aria-label={`Open ${current.title}`}>
            {mini?.pot ? <span className="mt-pot">Pot {chips(mini.pot)}</span> : null}
            {(mini?.boards ?? []).filter((b) => b.length).map((b, i) => (
              <span key={i} className="mt-cards">
                {b.map((c, n) => (
                  <MiniCard key={n} card={c} />
                ))}
              </span>
            ))}
            <span className="mt-status" role="status">
              {status}
            </span>
            {mini?.cards.length ? (
              <span className={`mt-cards mine ${mini.status === "Folded" ? "folded" : ""}`}>
                {mini.cards.map((c, n) => (
                  <MiniCard key={n} card={c} />
                ))}
              </span>
            ) : null}
            {mini ? <span className="mt-stack">{chips(mini.stack)}</span> : null}
          </Link>
          {view?.id === id && view.minimumVpipWarning ? <div className="mt-error" role="alert">{view.minimumVpipWarning}</div> : null}
          {error ? <div className="mt-error">{error}</div> : null}
          {mini?.buttons.length ? (
            <div className="mt-buttons">
              {mini.buttons.map((b) =>
                b.kind === "open" ? (
                  <Link key="open" href={href} className="mt-btn">
                    Open
                  </Link>
                ) : (
                  <button
                    key={b.label}
                    type="button"
                    disabled={busy}
                    className={`mt-btn ${b.label === "Fold" ? "fold" : "go"}`}
                    onClick={() => void press(b)}
                  >
                    {b.label}
                    {b.kind === "act" && b.amount ? ` ${chips(b.amount)}` : ""}
                  </button>
                ),
              )}
            </div>
          ) : null}
          {tables.length > 1 ? (
            <div className="mt-tabs">
              {tables.map((t, n) => (
                <button
                  key={t.table_id}
                  type="button"
                  aria-label={t.title}
                  aria-pressed={t.table_id === id}
                  className={view?.myTables?.some((m) => m.id === t.table_id && m.yourTurn) ? "turn" : ""}
                  onClick={() => setPicked(t.table_id)}
                >
                  {n + 1}
                </button>
              ))}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
