"use client";

import { useCallback, useEffect, useState } from "react";

type Player = { seat: number; name: string };

/** Table ☰ menu → Report a player: the report goes to the club's owners (only admins act on it). */
export function PlayersSafety({ tableId }: { tableId: string }) {
  const [players, setPlayers] = useState<Player[]>([]);
  const [reasons, setReasons] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [reporting, setReporting] = useState<Player | null>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/table/${tableId}/players`, { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    setLoaded(true);
    if (!res.ok) {
      setErr(json.error || "Could not load the players");
      return;
    }
    setPlayers(json.players ?? []);
    setReasons(json.reasons ?? []);
  }, [tableId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function sendReport() {
    if (!reporting) return;
    if (!reason) {
      setErr("Pick a reason");
      return;
    }
    setBusy(true);
    setMsg("");
    setErr("");
    const res = await fetch(`/api/table/${tableId}/players`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "report", seat: reporting.seat, reason, note }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setErr(json.error || "Failed");
      return;
    }
    setMsg(json.message || "Report sent.");
    setReporting(null);
    setReason("");
    setNote("");
  }

  if (!loaded) return <p>Loading…</p>;

  return (
    <div className="grid gap-2">
      {msg ? <p className="cs-menu-notice" role="status">{msg}</p> : null}
      {err ? <p className="cs-menu-error" role="alert">{err}</p> : null}

      {reporting ? (
        <div className="grid gap-2">
          <p>
            Report <b>{reporting.name}</b>. Why?
          </p>
          <div className="cs-sheet-row" style={{ flexWrap: "wrap" }}>
            {reasons.map((r) => (
              <button
                key={r}
                type="button"
                className="cs-sheet-btn"
                aria-pressed={reason === r}
                style={reason === r ? { borderColor: "#ffd34d", color: "#ffd34d" } : undefined}
                onClick={() => setReason(r)}
              >
                {r}
              </button>
            ))}
          </div>
          <input
            className="field"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            placeholder="What happened? (optional)"
            style={{ fontSize: 16 }}
          />
          <div className="cs-sheet-row">
            <button type="button" className="cs-sheet-btn" disabled={busy} onClick={() => void sendReport()}>
              Send report
            </button>
            <button type="button" className="cs-sheet-btn" disabled={busy} onClick={() => setReporting(null)}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <>
          {players.length === 0 ? <p>No other players at this table.</p> : null}
          {players.map((p) => (
            <div key={p.seat} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">{p.name}</span>
              <button
                type="button"
                className="cs-sheet-btn shrink-0"
                disabled={busy}
                onClick={() => {
                  setMsg("");
                  setErr("");
                  setReporting(p);
                }}
              >
                Report
              </button>
            </div>
          ))}
          <p style={{ fontSize: 12, opacity: 0.75 }}>A report goes to the club&apos;s owners.</p>
        </>
      )}
    </div>
  );
}
