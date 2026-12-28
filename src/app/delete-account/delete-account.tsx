"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import type { DeleteAccountInfo } from "@/lib/account-delete";
import { gbp } from "@/lib/money";
import "./delete-account.css";

async function post(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  return { ok: res.ok, json };
}

/** Delete your own account. On My Data it starts closed; on the web page it also lets you log in. */
export function DeleteAccount({ web = false, onDeleted }: { web?: boolean; onDeleted?: () => void }) {
  const [open, setOpen] = useState(web);
  const [info, setInfo] = useState<DeleteAccountInfo | null>(null);
  const [loggedOut, setLoggedOut] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/account/delete", { cache: "no-store" });
      if (res.status === 401) {
        setInfo(null);
        setLoggedOut(true);
        return;
      }
      if (!res.ok) throw new Error();
      setLoggedOut(false);
      setInfo((await res.json()) as DeleteAccountInfo);
    } catch {
      setError("Could not load your account. Try again.");
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  async function logIn(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const { ok, json } = await post("/api/account/login", { username, password });
      if (!ok) return setError(json.error || "Could not log in");
      setPassword("");
      await load();
    } catch {
      setError("Could not connect. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const { ok, json } = await post("/api/account/delete", { password });
      if (!ok) return setError(json.error || "Could not delete your account");
      setPassword("");
      setDone(true);
      onDeleted?.();
    } catch {
      setError("Could not connect. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <section className="da hub-card" role="status">
        <h2>Your account is deleted</h2>
        <p>You have been logged out.</p>
        <a href="/lobby" className="da-link">
          Back to Shark Club
        </a>
      </section>
    );
  }

  if (!open) {
    return (
      <button type="button" className="da-open" onClick={() => setOpen(true)}>
        Delete my account
      </button>
    );
  }

  const cancel = web ? null : (
    <button
      type="button"
      className="da-cancel"
      disabled={busy}
      onClick={() => {
        setOpen(false);
        setInfo(null);
        setPassword("");
        setError("");
      }}
    >
      Cancel
    </button>
  );

  return (
    <>
      {web ? (
        <ol>
          <li>Leave any table and tournament you are in.</li>
          <li>Log in below.</li>
          <li>Type your password again and confirm.</li>
        </ol>
      ) : null}
      <section className="da hub-card" aria-label="Delete my account">
        {web ? null : <h2>Delete my account</h2>}
        {loggedOut ? (
          web ? (
            <form onSubmit={logIn} className="da-form">
              <p>Log in to delete your account.</p>
              <label>
                Username
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  autoCapitalize="none"
                  required
                />
              </label>
              <label>
                Password
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </label>
              <button className="da-go" disabled={busy}>
                {busy ? "Logging in…" : "Log in"}
              </button>
            </form>
          ) : (
            <p>Log in first.</p>
          )
        ) : !info ? (
          error ? null : <p className="hub-muted">Loading…</p>
        ) : !info.username ? (
          <p>
            Set a username and password in the <Link href="/lobby">lobby</Link> first, or{" "}
            <Link href="/support">email support</Link> to delete your account.
          </p>
        ) : info.blocked ? (
          <>
            <p className="da-error" role="alert">
              {info.blocked}
            </p>
            <button type="button" className="da-cancel" onClick={() => void load()}>
              Check again
            </button>
        </>
      ) : (
        <form onSubmit={remove} className="da-form">
          <p>
            This deletes <b>{info.username}</b> for good. Your username, password and table name are removed.
          </p>
          {info.clubs.length ? (
            <ul>
              {info.clubs.map((c) => (
                <li key={c.name}>
                  {c.name}: your {gbp(c.chips)} will be removed
                </li>
              ))}
            </ul>
          ) : null}
          <p className="hub-muted">Chip records the club needs are kept without your name.</p>
          <label>
            Type your password to confirm
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </label>
          <button className="da-delete" disabled={busy || !password}>
            {busy ? "Deleting…" : "Delete my account for good"}
          </button>
        </form>
      )}
      {error ? (
        <p className="da-error" role="alert">
          {error}
        </p>
      ) : null}
      {cancel}
    </section>
    </>
  );
}
