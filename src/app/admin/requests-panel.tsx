"use client";

import { useCallback, useEffect, useState } from "react";
import { gbp } from "@/lib/money";
import { ClubRequests } from "./club-requests";

const OWNER_KEY = "sc_owner";

type Req = {
  id: string;
  display_name?: string;
  chip_balance?: string;
  amount: string;
  status: string;
  sent_amount: string | null;
  created_at: string;
  handled_at: string | null;
};
type Device = { endpoint: string; label: string; enabled: boolean; created_at: string };

function ago(iso: string | null) {
  if (!iso) return "";
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function keyBytes(base64url: string) {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function readOwner() {
  try {
    return localStorage.getItem(OWNER_KEY) || "";
  } catch {
    return "";
  }
}

/** Admin → Requests: players asking for chips, and phone notifications for the owners. */
export function RequestsPanel() {
  const [pending, setPending] = useState<Req[]>([]);
  const [recent, setRecent] = useState<Req[]>([]);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [owner, setOwner] = useState("");
  /** names to pick from: Shark Club's owners, or just your own name in another club */
  const [owners, setOwners] = useState<string[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [publicKey, setPublicKey] = useState("");
  const [myEndpoint, setMyEndpoint] = useState<string | null>(null);
  const [support, setSupport] = useState<"checking" | "ok" | "homescreen" | "no">("checking");

  const loadRequests = useCallback(async () => {
    const res = await fetch("/api/admin/chip-requests", { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return;
    setPending(json.pending ?? []);
    setRecent(json.recent ?? []);
  }, []);

  const loadDevices = useCallback(async () => {
    const res = await fetch("/api/admin/push", { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return;
    setDevices(json.devices ?? []);
    setPublicKey(json.publicKey ?? "");
    const names: string[] = Array.isArray(json.owners) ? json.owners.filter(Boolean) : [];
    setOwners(names);
    // a club owner / manager is named by their login: nothing to choose
    if (names.length === 1) setOwner(names[0]!);
  }, []);

  useEffect(() => {
    setOwner(readOwner());
    void loadRequests();
    void loadDevices();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void loadRequests();
    }, 10_000);
    return () => clearInterval(t);
  }, [loadRequests, loadDevices]);

  // can this phone get notifications, and is it already signed up?
  useEffect(() => {
    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true;
    const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent);
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      setSupport(iphone && !standalone ? "homescreen" : "no");
      return;
    }
    setSupport("ok");
    navigator.serviceWorker
      .getRegistration("/")
      .then((reg) => reg?.pushManager.getSubscription())
      .then((sub) => setMyEndpoint(sub?.endpoint ?? null))
      .catch(() => undefined);
  }, []);

  function pickOwner(name: string) {
    setOwner(name);
    try {
      localStorage.setItem(OWNER_KEY, name);
    } catch {
      /* private mode */
    }
  }

  async function turnOn() {
    setMsg("");
    if (!owner) {
      setMsg("Pick your name first.");
      return;
    }
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        throw new Error("Notifications are blocked. Allow them for Shark Club in your phone's Settings → Notifications.");
      }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
      const res = await fetch("/api/admin/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "subscribe", subscription: sub.toJSON(), label: owner }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not turn notifications on");
      setDevices(json.devices ?? []);
      setMyEndpoint(sub.endpoint);
      setMsg("Notifications are on for this phone.");
    } catch (error) {
      setMsg(error instanceof Error ? error.message : "Could not turn notifications on");
    } finally {
      setBusy(false);
    }
  }

  async function setDevice(endpoint: string, enabled: boolean) {
    setBusy(true);
    const res = await fetch("/api/admin/push", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "set", endpoint, enabled }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) setDevices(json.devices ?? []);
  }

  async function removeDevice(d: Device) {
    if (!window.confirm(`Remove ${d.label || "this phone"} from notifications?`)) return;
    setBusy(true);
    const res = await fetch("/api/admin/push", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "remove", endpoint: d.endpoint }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) setDevices(json.devices ?? []);
    if (d.endpoint === myEndpoint) setMyEndpoint(null);
  }

  async function test() {
    setBusy(true);
    setMsg("");
    const res = await fetch("/api/admin/push", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "test" }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? `Test sent to ${json.sent} phone${json.sent === 1 ? "" : "s"}.` : json.error || "Failed");
    if (json.devices) setDevices(json.devices);
  }

  async function answer(r: Req, action: "send" | "decline") {
    setBusy(true);
    setMsg("");
    const res = await fetch("/api/admin/chip-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: r.id, action, amount: Number(amounts[r.id] ?? r.amount), by: owner }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(json.error || "Failed");
      await loadRequests();
      return;
    }
    setPending(json.pending ?? []);
    setRecent(json.recent ?? []);
    setMsg(action === "send" ? `Sent to ${r.display_name}.` : `Declined ${r.display_name}'s request.`);
  }

  const mine = devices.find((d) => d.endpoint === myEndpoint);

  return (
    <section className="grid gap-4">
      {msg ? <p className="text-sm text-[var(--gold)]">{msg}</p> : null}

      <ClubRequests />

      <div className="panel grid gap-3 p-4">
        <h2 className="brand text-xl">Chip requests</h2>
        {pending.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">No one is waiting for chips.</p>
        ) : (
          pending.map((r) => (
            <article key={r.id} className="grid gap-2 rounded-xl border border-[var(--line)] p-3">
              <div className="flex items-center justify-between gap-2">
                <b>{r.display_name}</b>
                <span className="text-xs text-[var(--muted)]">{ago(r.created_at)}</span>
              </div>
              <p className="text-sm text-[var(--muted)]">
                Asks for <b className="text-[var(--gold)]">{gbp(r.amount)} chips</b> · has {gbp(r.chip_balance ?? 0)}
              </p>
              <div className="flex gap-2">
                <input
                  className="field"
                  inputMode="decimal"
                  aria-label={`Amount to send ${r.display_name}`}
                  value={amounts[r.id] ?? String(Number(r.amount))}
                  onChange={(e) => setAmounts((s) => ({ ...s, [r.id]: e.target.value.replace(/[^0-9.]/g, "") }))}
                />
                <button className="btn btn-gold !py-2 !text-sm" disabled={busy} onClick={() => void answer(r, "send")}>
                  Send
                </button>
                <button className="btn btn-ghost !py-2 !text-sm" disabled={busy} onClick={() => void answer(r, "decline")}>
                  Decline
                </button>
              </div>
            </article>
          ))
        )}
        {recent.length ? (
          <details>
            <summary className="cursor-pointer text-sm text-[var(--muted)]">Answered recently</summary>
            <ul className="mt-2 grid gap-1 text-sm text-[var(--muted)]">
              {recent.map((r) => (
                <li key={r.id}>
                  {r.display_name} · asked {gbp(r.amount)} ·{" "}
                  {r.status === "sent" ? `sent ${gbp(r.sent_amount ?? r.amount)}` : "declined"} · {ago(r.handled_at)}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>

      <div className="panel grid gap-3 p-4">
        <h2 className="brand text-xl">Phone notifications</h2>
        <p className="text-sm text-[var(--muted)]">
          Each owner turns this on once on their own phone. When a player asks for chips, every phone switched on
          gets a notification. Busy? Switch yours off and the others still get them.
        </p>
        <div>
          <label className="label" htmlFor="owner-name">This phone belongs to</label>
          <select id="owner-name" className="field" value={owner} onChange={(e) => pickOwner(e.target.value)}>
            <option value="">Choose your name…</option>
            {owners.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>
        {support === "homescreen" ? (
          <p className="text-sm text-[#ffb4b6]">
            On iPhone, notifications only work in the Shark Club app on your Home Screen: open sharkclub.uk in
            Safari → Share → Add to Home Screen, open it from there and come back to Admin → Requests.
          </p>
        ) : support === "no" ? (
          <p className="text-sm text-[#ffb4b6]">This phone or browser can&apos;t get notifications.</p>
        ) : support === "ok" ? (
          mine ? (
            <div className="flex flex-wrap gap-2">
              <button
                className={`btn !py-2 !text-sm ${mine.enabled ? "btn-gold" : "btn-ghost"}`}
                disabled={busy}
                onClick={() => void setDevice(mine.endpoint, !mine.enabled)}
              >
                {mine.enabled ? "☑ My notifications are ON — tap to switch off" : "☐ My notifications are OFF — tap to switch on"}
              </button>
            </div>
          ) : (
            <button className="btn btn-gold !py-2 !text-sm" disabled={busy || !publicKey} onClick={() => void turnOn()}>
              Turn on notifications on this phone
            </button>
          )
        ) : null}

        {devices.length ? (
          <div className="grid gap-1">
            <div className="label">Owners&apos; phones</div>
            {devices.map((d) => (
              <div key={d.endpoint} className="flex items-center justify-between gap-2 text-sm">
                <span>
                  {d.label || "Phone"}
                  {d.endpoint === myEndpoint ? " (this phone)" : ""}
                </span>
                <span className="flex gap-2">
                  <button
                    className={`btn !px-3 !py-1 !text-xs ${d.enabled ? "btn-gold" : "btn-ghost"}`}
                    disabled={busy}
                    onClick={() => void setDevice(d.endpoint, !d.enabled)}
                  >
                    {d.enabled ? "ON" : "OFF"}
                  </button>
                  <button
                    className="btn btn-ghost !px-3 !py-1 !text-xs"
                    disabled={busy}
                    aria-label={`Remove ${d.label || "phone"}`}
                    onClick={() => void removeDevice(d)}
                  >
                    ✕
                  </button>
                </span>
              </div>
            ))}
            <button className="btn btn-ghost mt-2 !py-2 !text-sm" disabled={busy} onClick={() => void test()}>
              Send a test notification
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
