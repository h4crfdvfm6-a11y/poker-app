"use client";

import { FormEvent, useState } from "react";

async function post(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as {
    error?: string;
    loginError?: string | null;
    pending?: string;
  };
  return { ok: res.ok, json };
}

/** Not signed in: log in with username + password, or join the club with the invite code. */
export function LoginOrJoin({ onDone }: { onDone: () => void | Promise<void> }) {
  const [mode, setMode] = useState<"login" | "join">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [invite, setInvite] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    const { ok, json } =
      mode === "login"
        ? await post("/api/account/login", { username, password })
        : await post("/api/join", { displayName: name, inviteCode: invite, username, password });
    setBusy(false);
    if (!ok) {
      setError(json.error || "Something went wrong");
      return;
    }
    if (json.pending) {
      // another club's club ID: its owner has to let you in first
      setPassword("");
      setMode("login");
      setInfo(`Request sent to ${json.pending}. Log in here once the club's owner lets you in.`);
      return;
    }
    if (json.loginError) alert(`You're in the club, but your login wasn't saved: ${json.loginError}`);
    setPassword("");
    await onDone();
  }

  return (
    <form onSubmit={submit} className="panel mb-5 grid gap-3 p-4">
      <div className="grid grid-cols-2 gap-2" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "login"}
          className={`btn !py-2 !text-sm ${mode === "login" ? "btn-gold" : "btn-ghost"}`}
          onClick={() => { setMode("login"); setError(""); }}
        >
          Log in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "join"}
          className={`btn !py-2 !text-sm ${mode === "join" ? "btn-gold" : "btn-ghost"}`}
          onClick={() => { setMode("join"); setError(""); }}
        >
          New player
        </button>
      </div>
      {mode === "join" ? (
        <>
          <div>
            <label className="label">Name at the table</label>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Player name" required maxLength={40} />
          </div>
          <div>
            <label className="label">Club invite or club ID</label>
            <input className="field" value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="Club invite or club ID" required />
          </div>
        </>
      ) : null}
      <div>
        <label className="label">Username</label>
        <input
          className="field"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="username"
          required
          maxLength={20}
        />
      </div>
      <div>
        <label className="label">Password</label>
        <input
          className="field"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          required
          minLength={mode === "join" ? 8 : undefined}
        />
        {mode === "join" ? (
          <p className="mt-1 text-xs text-[var(--muted)]">Username 3–20 letters or numbers. Password at least 8 characters.</p>
        ) : null}
      </div>
      {error ? <p className="text-sm text-[#ffb4b6]">{error}</p> : null}
      {info ? <p className="text-sm text-[var(--gold)]">{info}</p> : null}
      <button className="btn btn-gold" type="submit" disabled={busy}>
        {mode === "login" ? "Log in" : "Join club"}
      </button>
    </form>
  );
}

/** Joined before logins existed: pick a username and password so you can log in on any phone. */
export function SetupLogin({ onDone }: { onDone: () => void | Promise<void> }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const { ok, json } = await post("/api/account/setup", { username, password });
    setBusy(false);
    if (!ok) {
      setError(json.error || "Could not save your login");
      return;
    }
    setPassword("");
    await onDone();
  }

  return (
    <form onSubmit={submit} className="panel mb-5 grid gap-3 p-4" style={{ borderColor: "var(--gold)" }}>
      <div>
        <div className="font-semibold text-[var(--gold)]">Set your login</div>
        <p className="text-sm text-[var(--muted)]">
          Pick a username and password so you can log in on any phone and never lose your chips.
        </p>
      </div>
      <div>
        <label className="label">Username</label>
        <input
          className="field"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="username"
          required
          maxLength={20}
        />
      </div>
      <div>
        <label className="label">Password</label>
        <input
          className="field"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          required
          minLength={8}
        />
        <p className="mt-1 text-xs text-[var(--muted)]">Username 3–20 letters or numbers. Password at least 8 characters.</p>
      </div>
      {error ? <p className="text-sm text-[#ffb4b6]">{error}</p> : null}
      <button className="btn btn-gold" type="submit" disabled={busy}>
        Save my login
      </button>
    </form>
  );
}

export async function logOut() {
  await post("/api/account/logout", {});
}
