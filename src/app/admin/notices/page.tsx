"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { MAX_NOTICES, noticeState, TEXT_MAX, TITLE_MAX, type Notice } from "@/lib/notices";
import "../hub.css";
import "../../lobby/club-home.css";
import "./notices.css";

type Draft = { id: string | null; title: string; text: string; from: string; to: string; popup: boolean };

const STATE = { waiting: "Waiting", showing: "Showing now", ended: "Ended" } as const;

/** A moment as the phone's own date and time box wants it, e.g. 2026-12-27T20:30. */
function toBox(ms: number) {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
/** …and back to an exact moment, using the phone's time zone on that day. */
const fromBox = (v: string) => (v && !Number.isNaN(new Date(v).getTime()) ? new Date(v).toISOString() : "");

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

const fresh = (): Draft => ({
  id: null,
  title: "",
  text: "",
  from: toBox(Date.now()),
  to: toBox(Date.now() + 7 * 86_400_000),
  popup: true,
});

/** Club notices: several, each with a title and dates, in the club's order. */
export default function NoticesPage() {
  const [list, setList] = useState<Notice[] | null>(null);
  const [denied, setDenied] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    setMsg("");
    const res = await fetch("/api/admin/notices", { cache: "no-store" }).catch(() => null);
    if (res?.status === 401 || res?.status === 403) return setDenied(true);
    if (!res?.ok) return setMsg("Could not load the notices. Try again.");
    setList(((await res.json()) as { notices: Notice[] }).notices);
  }, []);
  useEffect(() => {
    void load();
    // the "Showing now" labels follow the clock
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [load]);

  async function send(body: object) {
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/admin/notices", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { notices?: Notice[]; error?: string };
      if (!res.ok || !json.notices) throw new Error(json.error || "Could not save it. Try again.");
      setList(json.notices);
      return true;
    } catch (error) {
      setMsg(error instanceof Error ? error.message : "Could not save it. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(d: Draft) {
    const notice = { title: d.title, text: d.text, from: fromBox(d.from), to: fromBox(d.to), popup: d.popup };
    if (await send(d.id ? { id: d.id, notice } : { notice })) setDraft(null);
  }

  const problem = msg ? (
    <p role="alert" className="nt-msg">
      {msg}
    </p>
  ) : null;

  return (
    <main className="hub">
      <header className="hub-top">
        {draft ? (
          <button className="hub-back" aria-label="Back to the notices" onClick={() => setDraft(null)}>
            ‹
          </button>
        ) : (
          <Link href="/admin/club" className="hub-back" aria-label="Back">
            ‹
          </Link>
        )}
        <h1>{draft ? (draft.id ? "Change notice" : "New notice") : "Club notices"}</h1>
        <span />
      </header>
      {denied ? (
        <p className="hub-empty">Only the club&apos;s owner and managers can change notices.</p>
      ) : draft ? (
        <form
          className="hub-body nt-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save(draft);
          }}
        >
          <label>
            Title
            <input value={draft.title} maxLength={TITLE_MAX} required onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </label>
          <label>
            Notice
            <textarea rows={6} value={draft.text} maxLength={TEXT_MAX} required onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
          </label>
          <label>
            Starts
            <input type="datetime-local" value={draft.from} required onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
          </label>
          <label>
            Ends
            <input type="datetime-local" value={draft.to} required onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
          </label>
          <label className="nt-tick">
            <input type="checkbox" checked={draft.popup} onChange={(e) => setDraft({ ...draft, popup: e.target.checked })} />
            Also show it once to each player as a pop-up
          </label>
          {problem}
          <button className="ch-btn" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </form>
      ) : (
        <div className="hub-body">
          <p className="hub-muted" style={{ margin: 0 }}>
            Players see the ones showing now, in this order. Times are your phone&apos;s time.
          </p>
          {problem}
          {list == null ? (
            msg ? (
              <button className="ch-btn" onClick={() => void load()}>
                Try again
              </button>
            ) : (
              <p className="hub-empty">Loading…</p>
            )
          ) : (
            <>
              {list.map((n, i) => {
                const state = noticeState(n);
                return (
                  <article key={n.id} className={`hub-card nt-card ${state}`}>
                    <div className="nt-head">
                      <span className={`hub-pill${state === "showing" ? "" : " off"}`}>{STATE[state]}</span>
                      <b>{n.title}</b>
                    </div>
                    <span className="hub-muted">
                      {when(n.from)} – {when(n.to)}
                      {n.popup ? " · pop-up" : ""}
                    </span>
                    <div className="nt-acts">
                      <button aria-label={`Move ${n.title} up`} disabled={busy || i === 0} onClick={() => void send({ id: n.id, move: -1 })}>
                        ↑
                      </button>
                      <button
                        aria-label={`Move ${n.title} down`}
                        disabled={busy || i === list.length - 1}
                        onClick={() => void send({ id: n.id, move: 1 })}
                      >
                        ↓
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => {
                          setMsg("");
                          setDraft({ id: n.id, title: n.title, text: n.text, from: toBox(Date.parse(n.from)), to: toBox(Date.parse(n.to)), popup: n.popup });
                        }}
                      >
                        Change
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(`Delete "${n.title}"?`)) void send({ id: n.id, remove: true });
                        }}
                      >
                        Delete
                      </button>
                    </div>
                  </article>
                );
              })}
              {!list.length ? <p className="hub-empty">No notices yet.</p> : null}
              {list.length < MAX_NOTICES ? (
                <button
                  className="ch-btn"
                  onClick={() => {
                    setMsg("");
                    setDraft(fresh());
                  }}
                >
                  + New notice
                </button>
              ) : (
                <p className="hub-muted">A club can have {MAX_NOTICES} notices. Delete one to add another.</p>
              )}
            </>
          )}
        </div>
      )}
    </main>
  );
}
