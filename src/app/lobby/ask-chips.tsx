"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { gbp } from "@/lib/money";

type Req = { id: string; amount: string; status: string; sent_amount: string | null };

/** Lobby: ask the club for chips (the owners get a notification on their phones). */
export function AskChips({ onAnswered }: { onAnswered?: () => void }) {
  const [req, setReq] = useState<Req | null>(null);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/me/chip-request", { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    const next: Req | null = json.request ?? null;
    setReq((prev) => {
      // answered while you were looking: refresh the balance
      if (prev?.status === "pending" && next && next.status !== "pending") onAnswered?.();
      return next;
    });
  }, [onAnswered]);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 10_000);
    return () => clearInterval(t);
  }, [load]);

  async function ask() {
    setError("");
    setBusy(true);
    const res = await fetch("/api/me/chip-request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount: Number(amount) }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Could not send your request");
      return;
    }
    setReq(json.request);
    setOpen(false);
    setAmount("");
  }

  async function cancel() {
    setBusy(true);
    await fetch("/api/me/chip-request", { method: "DELETE" }).catch(() => undefined);
    setBusy(false);
    setReq(null);
  }

  if (req?.status === "pending") {
    return (
      <div className="-mt-3 mb-5 flex items-center justify-between gap-2 px-1 text-sm text-[var(--muted)]">
        <span>
          You asked for <b className="text-[var(--gold)]">{gbp(req.amount)} chips</b> — waiting for the club.
        </span>
        <button className="btn btn-ghost !px-3 !py-1 !text-xs" disabled={busy} onClick={() => void cancel()}>
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="-mt-3 mb-5 grid gap-2 px-1">
      {req?.status === "sent" ? (
        <p className="text-sm text-[var(--gold)]">The club sent you {gbp(req.sent_amount ?? req.amount)} chips.</p>
      ) : req?.status === "declined" ? (
        <p className="text-sm text-[var(--muted)]">Your last chip request was declined.</p>
      ) : null}
      {open ? (
        <div className="flex gap-2">
          <input
            className="field"
            inputMode="numeric"
            aria-label="Chips to ask for"
            placeholder="How many? e.g. 1000"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ""))}
            style={{ fontSize: 16 }}
          />
          <button className="btn btn-gold !py-2 !text-sm" disabled={busy || !(Number(amount) > 0)} onClick={() => void ask()}>
            Ask
          </button>
          <button className="btn btn-ghost !py-2 !text-sm" disabled={busy} onClick={() => setOpen(false)}>
            ✕
          </button>
        </div>
      ) : (
        <button className="btn btn-ghost !py-2 !text-sm" onClick={() => setOpen(true)}>
          Ask the club for chips
        </button>
      )}
      {error ? <p className="text-sm text-[#ffb4b6]">{error}</p> : null}
    </div>
  );
}

/** Lobby Admin button with a red number when players are waiting for chips (owners only). */
export function AdminLink() {
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    let stop = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const res = await fetch("/api/admin/chip-requests?count=1", { cache: "no-store" }).catch(() => null);
      if (!res?.ok) return; // not signed in as admin: no number
      const json = await res.json().catch(() => ({}));
      if (!stop) setWaiting(Number(json.pending) || 0);
    };
    void check();
    const t = setInterval(() => void check(), 15_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);
  return (
    <Link
      href={waiting ? "/admin?tab=requests" : "/admin/club"}
      className="btn btn-ghost relative !py-2 !text-sm"
      aria-label={waiting ? `Admin, ${waiting} chip requests waiting` : "Admin"}
    >
      Admin
      {waiting ? (
        <span
          className="absolute -right-2 -top-2 grid min-w-5 place-items-center rounded-full bg-[#e5484d] px-1 text-xs font-bold text-white"
          style={{ height: 20 }}
        >
          {waiting}
        </span>
      ) : null}
    </Link>
  );
}
