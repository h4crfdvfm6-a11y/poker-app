"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { avatarSrc, defaultAvatar, sized } from "@/lib/looks";
import { gbp } from "@/lib/money";
import "../hub.css";
import "./members.css";

type Member = {
  id: string;
  number: string;
  name: string;
  username: string | null;
  role: string;
  chips: number;
  fee: number;
  net: number;
  hands: number;
  alias: string;
  avatar: string | null;
  joined: string;
};
type Applicant = { id: string; display_name: string; username: string; created_at: string };
type Data = {
  me: { super: boolean; role: string | null; memberId: string | null };
  members: Member[];
  applicants: Applicant[];
};

const ROLES = ["All", "Owner", "Manager", "Player"] as const;
const SORTS = [
  { id: "fee", label: "Fee" },
  { id: "chips", label: "Chips" },
  { id: "net", label: "Win / loss" },
  { id: "new", label: "Newest" },
  { id: "name", label: "Name" },
] as const;
type SortId = (typeof SORTS)[number]["id"];

const roleName = (r: string) => (r === "owner" ? "Owner" : r === "manager" ? "Manager" : r === "admin" ? "Admin" : "Player");

/** Club Members (ClubGG style): member list with search, role filter and sort, plus people asking to join. */
export default function MembersPage() {
  const [data, setData] = useState<Data | null>(null);
  const [denied, setDenied] = useState(false);
  const [tab, setTab] = useState<"list" | "applicants">("list");
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<(typeof ROLES)[number]>("All");
  const [sort, setSort] = useState<SortId>("fee");
  const [open, setOpen] = useState<string | null>(null);
  const [alias, setAlias] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/club-members", { cache: "no-store" });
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
    return data.members
      .filter((m) => role === "All" || roleName(m.role) === role)
      .filter(
        (m) =>
          !q ||
          m.name.toLowerCase().includes(q) ||
          (m.username ?? "").toLowerCase().includes(q) ||
          m.alias.toLowerCase().includes(q) ||
          (digits.length >= 3 && m.number.replace("-", "").includes(digits)),
      )
      .sort((a, b) => {
        if (sort === "fee") return b.fee - a.fee;
        if (sort === "chips") return b.chips - a.chips;
        if (sort === "net") return b.net - a.net;
        if (sort === "new") return b.joined.localeCompare(a.joined);
        return a.name.localeCompare(b.name);
      });
  }, [data, search, role, sort]);

  async function call(url: string, method: string, body: unknown) {
    setBusy(true);
    setError("");
    const res = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Something went wrong");
      return false;
    }
    await load();
    return true;
  }

  const canChangeJobs = Boolean(data?.me.super || data?.me.role === "owner");

  return (
    <main className="hub">
      <header className="hub-top">
        <Link href="/lobby" className="hub-back" aria-label="Back to the club">
          ‹
        </Link>
        <h1>Club Members</h1>
        <span />
      </header>
      {denied ? (
        <p className="hub-empty">Only the club&apos;s owner and managers can see this.</p>
      ) : (
        <>
          <nav className="mb-tabs">
            <button className={tab === "list" ? "on" : ""} onClick={() => setTab("list")}>
              Member List
            </button>
            <button className={tab === "applicants" ? "on" : ""} onClick={() => setTab("applicants")}>
              Applicants
              {data?.applicants.length ? <span className="mb-count">{data.applicants.length}</span> : null}
            </button>
          </nav>

          {tab === "list" ? (
            <div className="hub-body">
              <input
                className="mb-search"
                placeholder="Search name, login, note or ID"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="hub-seg">
                {ROLES.map((r) => (
                  <button key={r} className={role === r ? "on" : ""} onClick={() => setRole(r)}>
                    {r}
                  </button>
                ))}
              </div>
              <div className="mb-total">
                <span>
                  Total members<b>{data ? list.length : "–"}</b>
                </span>
                <select className="mb-sort" aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as SortId)}>
                  {SORTS.map((s) => (
                    <option key={s.id} value={s.id}>
                      ⇅ {s.label}
                    </option>
                  ))}
                </select>
              </div>
              {data && !list.length ? <p className="hub-empty">No one matches.</p> : null}
              {list.map((m) => {
                const pic = sized(avatarSrc(m.avatar) ?? avatarSrc(defaultAvatar(m.name))!, 128);
                const shown =
                  sort === "chips" ? gbp(m.chips) : sort === "net" ? gbp(m.net) : sort === "fee" ? gbp(m.fee) : gbp(m.chips);
                const isOpen = open === m.id;
                return (
                  <div key={m.id} className="mb-card">
                    <button
                      className="mb-main"
                      onClick={() => {
                        setOpen(isOpen ? null : m.id);
                        setAlias(m.alias);
                        setError("");
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img className="mb-av" src={pic} alt="" />
                      <span style={{ minWidth: 0 }}>
                        <span className={`mb-name${m.role === "owner" || m.role === "manager" ? " boss" : ""}`}>
                          {m.name}
                          {m.role !== "player" ? <span className="mb-role">{roleName(m.role).toUpperCase()}</span> : null}
                        </span>
                        <span className="mb-id" style={{ display: "block" }}>
                          (ID: {m.number})
                        </span>
                      </span>
                      <span className={`mb-val${sort === "net" && m.net < 0 ? " hub-neg" : ""}`}>
                        <span className="ch-coin" aria-hidden="true" style={{ width: "1rem", height: "1rem", borderRadius: "50%", background: "radial-gradient(circle at 35% 35%, #ffe7a3, #e9b949 55%, #9c7420)" }} />
                        {shown}
                      </span>
                    </button>
                    <div className="mb-alias">
                      Note <span>{m.alias || "—"}</span>
                    </div>
                    {isOpen ? (
                      <div className="mb-more">
                        <div className="mb-grid">
                          <div>
                            <small>Chips</small>
                            {gbp(m.chips)}
                          </div>
                          <div>
                            <small>Fee paid</small>
                            {gbp(m.fee)}
                          </div>
                          <div>
                            <small>Win / loss</small>
                            <span className={m.net < 0 ? "hub-neg" : m.net > 0 ? "hub-pos" : ""}>{gbp(m.net)}</span>
                          </div>
                          <div>
                            <small>Hands</small>
                            {m.hands.toLocaleString("en-GB")}
                          </div>
                          <div>
                            <small>Login</small>
                            {m.username ?? "—"}
                          </div>
                          <div>
                            <small>Joined</small>
                            {m.joined.slice(0, 10)}
                          </div>
                        </div>
                        <div className="mb-row">
                          <input
                            className="mb-input"
                            maxLength={40}
                            placeholder="Note only admins see (e.g. real name)"
                            value={alias}
                            onChange={(e) => setAlias(e.target.value)}
                          />
                          <button
                            className="mb-btn"
                            disabled={busy || alias === m.alias}
                            onClick={() => void call("/api/admin/club-members", "PATCH", { id: m.id, alias })}
                          >
                            Save note
                          </button>
                        </div>
                        {canChangeJobs && m.id !== data?.me.memberId && (m.role === "player" || m.role === "manager") ? (
                          <div className="mb-row">
                            {m.role === "player" ? (
                              <button
                                className="mb-btn ghost"
                                disabled={busy}
                                onClick={() => void call("/api/admin/members", "PATCH", { id: m.id, role: "manager" })}
                              >
                                Make manager
                              </button>
                            ) : (
                              <button
                                className="mb-btn ghost"
                                disabled={busy}
                                onClick={() => void call("/api/admin/members", "PATCH", { id: m.id, role: "player" })}
                              >
                                Make player
                              </button>
                            )}
                          </div>
                        ) : null}
                        {error ? <p className="mb-err">{error}</p> : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="hub-body">
              {data && !data.applicants.length ? <p className="hub-empty">No one is asking to join.</p> : null}
              {data?.applicants.map((a) => (
                <div key={a.id} className="mb-card">
                  <div className="mb-main" style={{ gridTemplateColumns: "3.4rem 1fr" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="mb-av" src={sized(avatarSrc(defaultAvatar(a.display_name))!, 128)} alt="" />
                    <span>
                      <span className="mb-name">{a.display_name}</span>
                      <span className="mb-id" style={{ display: "block" }}>
                        Login {a.username} · asked {new Date(a.created_at).toISOString().slice(0, 10)}
                      </span>
                    </span>
                  </div>
                  <div className="mb-more" style={{ background: "none" }}>
                    <div className="mb-row">
                      <button
                        className="mb-btn"
                        disabled={busy}
                        onClick={() => void call("/api/admin/clubs", "POST", { action: "accept", id: a.id })}
                      >
                        Let in
                      </button>
                      <button
                        className="mb-btn red"
                        disabled={busy}
                        onClick={() => void call("/api/admin/clubs", "POST", { action: "refuse", id: a.id })}
                      >
                        Refuse
                      </button>
                    </div>
                  </div>
                </div>
              ))}
              {error ? <p className="mb-err">{error}</p> : null}
            </div>
          )}
        </>
      )}
    </main>
  );
}
