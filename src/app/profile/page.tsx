"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AvatarPicker } from "../table/[id]/looks-menu";
import { FlagMark } from "../flag-mark";
import { FLAGS } from "@/lib/flags";
import { avatarSrc, defaultAvatar, sized } from "@/lib/looks";
import { loadProfile, saveAvatar, saveFlag, type ProfileView } from "@/lib/profile-save";
import "../admin/hub.css";
import "./profile.css";

/** Your profile: avatar, table name and optional flag, as other players see them. */
export default function ProfilePage() {
  const [profile, setProfile] = useState<ProfileView | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const result = await loadProfile();
    if (result.needLogin) {
      setNeedLogin(true);
      return;
    }
    if (result.error || !result.profile) {
      setError(result.error || "Could not load your profile");
      return;
    }
    setError("");
    setProfile(result.profile);
  }

  useEffect(() => {
    void load();
  }, []);

  async function pickAvatar(id: string) {
    setBusy(true);
    setError("");
    try {
      const result = await saveAvatar(id);
      if (result.needLogin) setNeedLogin(true);
      else if (result.error || !result.profile) setError(result.error || "Could not change avatar");
      else setProfile(result.profile);
    } finally {
      setBusy(false);
    }
  }

  async function pickFlag(code: string) {
    setBusy(true);
    setError("");
    try {
      const result = await saveFlag(code);
      if (result.needLogin) setNeedLogin(true);
      else if (result.error || !result.profile) setError(result.error || "Could not change flag");
      else setProfile(result.profile);
    } finally {
      setBusy(false);
    }
  }

  const shownAvatar = profile
    ? avatarSrc(profile.avatar) ?? avatarSrc(defaultAvatar(profile.tableName))
    : null;

  return (
    <main className="hub">
      <header className="hub-top">
        <Link href="/lobby" className="hub-back" aria-label="Back to the club">
          ‹
        </Link>
        <h1>My profile</h1>
        <span />
      </header>
      {needLogin ? (
        <p className="hub-empty">Log in to see your profile.</p>
      ) : !profile ? (
        <div className="hub-body">
          <p className="hub-empty">{error || "Loading…"}</p>
          {error ? (
            <button type="button" className="hub-download" onClick={() => void load()}>
              Try again
            </button>
          ) : null}
        </div>
      ) : (
        <div className="hub-body">
          <section className="hub-card pf-preview" aria-label="How other players see you">
            <p className="hub-muted">How other players see you</p>
            {shownAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="pf-avatar" src={sized(shownAvatar, 256)} alt="" />
            ) : null}
            <p className="pf-name">
              <FlagMark code={profile.flag} />
              {profile.tableName}
            </p>
            <p className="hub-muted">{profile.flag ? "Flag shown by your seat" : "No flag"}</p>
          </section>

          {error ? (
            <p className="hub-empty" role="alert">
              {error}
            </p>
          ) : null}

          <section className="hub-card pf-block">
            <h2>Avatar</h2>
            <AvatarPicker current={profile.avatar} disabled={busy} onPick={(id) => void pickAvatar(id)} />
          </section>

          <section className="hub-card pf-block">
            <h2>Country flag</h2>
            <p className="hub-muted">Optional. Off until you pick one. The app never guesses it.</p>
            <label className="pf-flag-label" htmlFor="profile-flag">
              Flag
            </label>
            <select
              id="profile-flag"
              className="field"
              value={profile.flag ?? ""}
              disabled={busy}
              onChange={(e) => void pickFlag(e.target.value)}
            >
              <option value="">No flag</option>
              {FLAGS.map((f) => (
                <option key={f.code} value={f.code}>
                  {f.name}
                </option>
              ))}
            </select>
          </section>
        </div>
      )}
    </main>
  );
}
