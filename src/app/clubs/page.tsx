"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { BrandMark } from "../brand-mark";
import { LobbyWater } from "../lobby-water";
import { chipWords, gbp } from "@/lib/money";

type MyClub = {
  memberId: string;
  clubId: string;
  name: string;
  clubCode: string;
  role: string;
  chips: string;
  hasLogo: boolean;
  isSharkClub: boolean;
  paused?: boolean;
};
type Waiting = { id: string; club_name: string; status: string; created_at: string };
type Data = { current: string; clubs: MyClub[]; joins: Waiting[]; applications: Waiting[]; reasons?: string[] };

const ROLE: Record<string, string> = { owner: "Owner", manager: "Manager", admin: "Admin" };

/** Shrink a picture to a small square badge (keeps the upload small). */
async function badgeFromFile(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That file isn't a picture"));
      i.src = url;
    });
    const size = 192;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d")!;
    const scale = Math.min(size / img.width, size / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
    let out = canvas.toDataURL("image/png");
    if (out.length > 140_000) out = canvas.toDataURL("image/jpeg", 0.85);
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function ClubBadge({ club, size = 44 }: { club: { clubId: string; hasLogo: boolean; isSharkClub?: boolean; name: string }; size?: number }) {
  const src = club.isSharkClub ? "/banners/app-icon.png" : club.hasLogo ? `/api/clubs/${club.clubId}/logo` : null;
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={size} height={size} className="shrink-0 rounded-xl object-cover" style={{ width: size, height: size }} />
  ) : (
    <span
      className="brand grid shrink-0 place-items-center rounded-xl bg-black/30 text-[var(--gold)]"
      style={{ width: size, height: size, fontSize: size * 0.45 }}
      aria-hidden="true"
    >
      {club.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** My clubs: switch club, ask to join a club with its club ID, ask to open your own club. */
export default function ClubsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [tableName, setTableName] = useState("");
  const [clubName, setClubName] = useState("");
  const [logo, setLogo] = useState("");
  const [about, setAbout] = useState("");
  const [reportClub, setReportClub] = useState("");
  const [reportReason, setReportReason] = useState("");
  const [reportNote, setReportNote] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/me/clubs", { cache: "no-store" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json.error || "Could not load your clubs");
      return;
    }
    setData(json);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const res = await fetch("/api/me/clubs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Failed");
      return json;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function open(c: MyClub) {
    if (c.memberId !== data?.current && !(await post({ action: "switch", memberId: c.memberId }))) return;
    window.location.href = "/lobby";
  }

  async function join(e: FormEvent) {
    e.preventDefault();
    const out = await post({ action: "join", code, displayName: tableName });
    if (!out) return;
    setCode("");
    if (out.joined) {
      window.location.href = "/lobby";
      return;
    }
    setNote(`Request sent to ${out.club}. You'll see the club here once its owner lets you in.`);
    await load();
  }

  async function pickLogo(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setLogo(await badgeFromFile(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read that picture");
    }
  }

  async function apply(e: FormEvent) {
    e.preventDefault();
    const out = await post({ action: "apply", clubName, logo, note: about });
    if (!out) return;
    setClubName("");
    setLogo("");
    setAbout("");
    setNote("Thanks! The Shark Club team will look at your club and answer soon.");
    await load();
  }

  async function report(e: FormEvent) {
    e.preventDefault();
    const out = await post({ action: "report", memberId: reportClub, reason: reportReason, note: reportNote });
    if (!out) return;
    setReportClub("");
    setReportReason("");
    setReportNote("");
    setNote("Thanks. Your report went to the Shark Club team.");
  }

  const waitingApp = data?.applications.find((a) => a.status === "pending");
  const otherClubs = data?.clubs.filter((c) => !c.isSharkClub) ?? [];

  return (
    <>
      <LobbyWater />
      <main className="lobby-content mx-auto min-h-dvh max-w-lg px-5 pb-12 pt-[max(20px,env(safe-area-inset-top))]">
        <div className="mb-6 flex items-start justify-between gap-3">
          <BrandMark href="/lobby" />
          <Link href="/lobby" className="btn btn-ghost !py-2 !text-sm">
            ← Lobby
          </Link>
        </div>
        <h1 className="brand mb-4 text-3xl">My clubs</h1>
        {error ? <p className="mb-3 text-sm text-[#ffb4b6]">{error}</p> : null}
        {note ? <p className="mb-3 text-sm text-[var(--gold)]">{note}</p> : null}

        {!data ? (
          error ? (
            <Link href="/lobby" className="btn btn-gold">
              Go to the lobby
            </Link>
          ) : (
            <p className="text-[var(--muted)]">Loading…</p>
          )
        ) : (
          <>
            <section className="mb-5 grid gap-2">
              {data.clubs.map((c) => (
                <button
                  key={c.memberId}
                  type="button"
                  disabled={busy || c.paused}
                  onClick={() => void open(c)}
                  className={`panel flex items-center gap-3 p-3 text-left ${c.memberId === data.current ? "!border-[var(--gold)]" : ""}`}
                >
                  <ClubBadge club={c} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{c.name}</span>
                    <span className="block text-xs text-[var(--muted)]">
                      {[c.clubCode ? `Club ID ${c.clubCode}` : "", ROLE[c.role] ?? "", c.paused ? "Paused by Shark Club" : "", c.memberId === data.current ? "You're here" : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <span className="brand text-[var(--gold)]">{gbp(c.chips)}</span>
                </button>
              ))}
              {data.clubs
                .filter((c) => c.role !== "owner")
                .map((c) => (
                  <button
                    key={`leave-${c.memberId}`}
                    type="button"
                    className="btn btn-ghost !py-2 !text-sm"
                    disabled={busy}
                    onClick={() => {
                      const chips = chipWords(c.chips);
                      if (
                        !window.confirm(
                          `Leave ${c.name}? Your ${chips} in that club are taken out of play, the same as when the club removes a player. Your account and your other clubs stay. You can ask to join again later.`,
                        )
                      ) {
                        return;
                      }
                      void post({ action: "leave", memberId: c.memberId })
                        .then(() => {
                          setNote(`You left ${c.name}.`);
                          return load();
                        })
                        .catch((err: Error) => setError(err.message));
                    }}
                  >
                    Leave {c.name}
                  </button>
                ))}
              <p className="text-xs text-[var(--muted)]">Each club has its own chips. Tap a club to play there.</p>
            </section>

            {data.joins.length ? (
              <section className="panel mb-5 grid gap-1 p-4 text-sm">
                <div className="label">Your requests to join</div>
                {data.joins.map((j) => (
                  <div key={j.id}>
                    {j.club_name} ·{" "}
                    {j.status === "pending" ? "waiting for the owner" : j.status === "accepted" ? "you're in" : "not accepted"}
                  </div>
                ))}
              </section>
            ) : null}

            <form onSubmit={join} className="panel mb-5 grid gap-3 p-4">
              <h2 className="brand text-xl">Join a club</h2>
              <div>
                <label className="label" htmlFor="club-code">Club ID</label>
                <input
                  id="club-code"
                  className="field"
                  inputMode="numeric"
                  value={code}
                  onChange={(e) => setCode(e.target.value.trim())}
                  placeholder="e.g. 482913"
                  required
                />
              </div>
              <div>
                <label className="label" htmlFor="table-name">Your name at the table</label>
                <input
                  id="table-name"
                  className="field"
                  value={tableName}
                  onChange={(e) => setTableName(e.target.value)}
                  maxLength={40}
                  required
                />
              </div>
              <button className="btn btn-gold" type="submit" disabled={busy}>
                Ask to join
              </button>
            </form>

            <form onSubmit={apply} className="panel grid gap-3 p-4">
              <h2 className="brand text-xl">Open your own club</h2>
              {waitingApp ? (
                <p className="text-sm text-[var(--muted)]">
                  Your club <b className="text-[var(--gold)]">{waitingApp.club_name}</b> is waiting for the Shark Club
                  team to approve it.
                </p>
              ) : (
                <>
                  <p className="text-sm text-[var(--muted)]">
                    Free play only. Tell us your club&apos;s name and add a logo badge. Once we approve it you&apos;ll be
                    its owner and get a club ID to share with your players.
                  </p>
                  <div>
                    <label className="label" htmlFor="new-club-name">Club name</label>
                    <input
                      id="new-club-name"
                      className="field"
                      value={clubName}
                      onChange={(e) => setClubName(e.target.value)}
                      maxLength={40}
                      required
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="new-club-logo">Logo badge (optional)</label>
                    <div className="flex items-center gap-3">
                      {logo ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={logo} alt="Your logo" width={56} height={56} className="rounded-xl" />
                      ) : null}
                      <input id="new-club-logo" type="file" accept="image/*" onChange={(e) => void pickLogo(e)} />
                    </div>
                  </div>
                  <div>
                    <label className="label" htmlFor="new-club-about">About your club (optional)</label>
                    <input
                      id="new-club-about"
                      className="field"
                      value={about}
                      onChange={(e) => setAbout(e.target.value)}
                      maxLength={300}
                      placeholder="Who plays, how many players"
                    />
                  </div>
                  <button className="btn btn-gold" type="submit" disabled={busy}>
                    Send my club for approval
                  </button>
                </>
              )}
            </form>

            {otherClubs.length ? (
              <form onSubmit={report} className="panel mt-5 grid gap-3 p-4">
                <h2 className="brand text-xl">Report a club</h2>
                <p className="text-sm text-[var(--muted)]">
                  Something wrong in a club, like selling chips for real money? Tell the Shark Club team.
                </p>
                <div>
                  <label className="label" htmlFor="report-club">Club</label>
                  <select
                    id="report-club"
                    className="field"
                    value={reportClub}
                    onChange={(e) => setReportClub(e.target.value)}
                    required
                  >
                    <option value="">Choose a club…</option>
                    {otherClubs.map((c) => (
                      <option key={c.memberId} value={c.memberId}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="report-reason">Why?</label>
                  <select
                    id="report-reason"
                    className="field"
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                    required
                  >
                    <option value="">Choose a reason…</option>
                    {(data.reasons ?? []).map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="report-note">What happened? (optional)</label>
                  <input
                    id="report-note"
                    className="field"
                    value={reportNote}
                    onChange={(e) => setReportNote(e.target.value)}
                    maxLength={300}
                  />
                </div>
                <button className="btn btn-ghost" type="submit" disabled={busy}>
                  Send report
                </button>
              </form>
            ) : null}
          </>
        )}
      </main>
    </>
  );
}
