"use client";

import { useCallback, useEffect, useState } from "react";

type Join = { id: string; display_name: string; username: string; created_at: string };
type App = {
  id: string;
  owner_name: string;
  username: string;
  club_name: string;
  logo: string | null;
  note: string;
  created_at: string;
};
type Club = { id: string; name: string; invite_code: string; status: string; members: number };
type Report = {
  id: string;
  club_name: string;
  reporter: string;
  reported: string | null;
  reason: string;
  note: string;
  created_at: string;
};

/** Admin → Requests: players asking to join this club; for the app owners, new clubs to approve. */
export function ClubRequests() {
  const [joins, setJoins] = useState<Join[]>([]);
  const [apps, setApps] = useState<App[]>([]);
  const [clubs, setClubs] = useState<Club[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [isSuper, setIsSuper] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/clubs", { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return;
    setJoins(json.joins ?? []);
    setApps(json.applications ?? []);
    setClubs(json.clubs ?? []);
    setReports(json.reports ?? []);
    setIsSuper(Boolean(json.super));
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 15_000);
    return () => clearInterval(t);
  }, [load]);

  async function act(action: string, id: string, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setMsg("");
    const res = await fetch("/api/admin/clubs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, id }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setMsg(json.error || "Failed");
    else if (json.club) setMsg(`${json.club.name} is open. Its club ID is ${json.club.invite_code}.`);
    else if (action === "suspend") setMsg(`${json.name} is paused. ${json.tables} tables closed, ${json.tournaments} tournaments cancelled.`);
    else if (action === "restore") setMsg(`${json.name} is open again.`);
    await load();
  }

  return (
    <>
      {msg ? <p className="text-sm text-[var(--gold)]">{msg}</p> : null}
      <div className="panel grid gap-3 p-4">
        <h2 className="brand text-xl">Asking to join</h2>
        {joins.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">No one is waiting to join.</p>
        ) : (
          joins.map((j) => (
            <div key={j.id} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] px-3 py-2">
              <div className="min-w-0">
                <div className="truncate font-semibold">{j.display_name}</div>
                <div className="text-xs text-[var(--muted)]">login: {j.username}</div>
              </div>
              <span className="flex gap-2">
                <button className="btn btn-gold !px-3 !py-1 !text-xs" disabled={busy} onClick={() => void act("accept", j.id)}>
                  Let in
                </button>
                <button className="btn btn-ghost !px-3 !py-1 !text-xs" disabled={busy} onClick={() => void act("refuse", j.id)}>
                  No
                </button>
              </span>
            </div>
          ))
        )}
      </div>

      <div className="panel grid gap-3 p-4">
        <h2 className="brand text-xl">Reports</h2>
        {reports.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">No reports.</p>
        ) : (
          reports.map((r) => (
            <article key={r.id} className="grid gap-1 rounded-xl border border-[var(--line)] p-3 text-sm">
              <div className="font-semibold">
                {r.reported ? `${r.reported} (player)` : `${r.club_name} (whole club)`}
              </div>
              <div className="text-[var(--gold)]">{r.reason}</div>
              {r.note ? <p className="text-[var(--muted)]">“{r.note}”</p> : null}
              <div className="text-xs text-[var(--muted)]">
                From {r.reporter}
                {isSuper ? ` · ${r.club_name}` : ""} · {new Date(r.created_at).toLocaleString("en-GB")}
              </div>
              <button
                className="btn btn-ghost mt-1 !py-1 !text-xs justify-self-start"
                disabled={busy}
                onClick={() => void act("close-report", r.id)}
              >
                Dealt with
              </button>
            </article>
          ))
        )}
      </div>

      {isSuper ? (
        <div className="panel grid gap-3 p-4">
          <h2 className="brand text-xl">New clubs to approve</h2>
          {apps.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">No new clubs waiting.</p>
          ) : (
            apps.map((a) => (
              <article key={a.id} className="grid gap-2 rounded-xl border border-[var(--line)] p-3">
                <div className="flex items-center gap-3">
                  {a.logo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.logo} alt={`${a.club_name} logo`} width={56} height={56} className="rounded-xl" />
                  ) : (
                    <span className="grid h-14 w-14 place-items-center rounded-xl bg-black/30 text-xs text-[var(--muted)]">
                      no logo
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{a.club_name}</div>
                    <div className="text-xs text-[var(--muted)]">
                      Owner: {a.owner_name} (login {a.username})
                    </div>
                  </div>
                </div>
                {a.note ? <p className="text-sm text-[var(--muted)]">{a.note}</p> : null}
                <p className="text-xs text-[var(--muted)]">Check the name and logo are suitable before approving.</p>
                <div className="flex gap-2">
                  <button
                    className="btn btn-gold !py-2 !text-sm"
                    disabled={busy}
                    onClick={() => void act("approve", a.id, `Open ${a.club_name} with ${a.owner_name} as owner?`)}
                  >
                    Approve
                  </button>
                  <button className="btn btn-ghost !py-2 !text-sm" disabled={busy} onClick={() => void act("decline", a.id)}>
                    Decline
                  </button>
                </div>
              </article>
            ))
          )}
          {clubs.length ? (
            <details>
              <summary className="cursor-pointer text-sm text-[var(--muted)]">All clubs ({clubs.length})</summary>
              <ul className="mt-2 grid gap-1 text-sm text-[var(--muted)]">
                {clubs.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      {c.name} · club ID {c.invite_code} · {c.members} players
                      {c.status === "suspended" ? <b className="text-[#ffb4b6]"> · paused</b> : null}
                    </span>
                    {c.status === "suspended" ? (
                      <button
                        className="btn btn-ghost shrink-0 !px-3 !py-1 !text-xs"
                        disabled={busy}
                        onClick={() => void act("restore", c.id, `Open ${c.name} again?`)}
                      >
                        Restore
                      </button>
                    ) : (
                      <button
                        className="btn btn-ghost shrink-0 !px-3 !py-1 !text-xs"
                        disabled={busy}
                        onClick={() =>
                          void act(
                            "suspend",
                            c.id,
                            `Pause ${c.name}? Its tables close (players get their chips back), tournaments not started are cancelled, and its owner can't run it until you restore it.`,
                          )
                        }
                      >
                        Pause
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
