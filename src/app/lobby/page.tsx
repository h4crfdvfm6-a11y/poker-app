"use client";

import Link from "next/link";
import { BrandMark } from "../brand-mark";
import { LobbyWater } from "../lobby-water";
import { LobbyTournaments, type LobbyTournament } from "./lobby-tournaments";
import { AdminLink, AskChips } from "./ask-chips";
import { LoginOrJoin, SetupLogin, logOut } from "./login-box";
import { useCallback, useEffect, useState } from "react";
import { GAME_TYPES, gameTypeLabel, isGameType } from "@/lib/poker/variants";
import { gbp } from "@/lib/money";

type LobbyData = {
  leaving?: number;
  tournaments?: LobbyTournament[];
  myTournamentIds?: string[];
  club: { name: string; invite_code?: string; id?: string; isSharkClub?: boolean; hasLogo?: boolean; paused?: boolean };
  tables: Array<{
    id: string;
    title: string;
    game_type?: string;
    sb: string | number;
    bb: string | number;
    seats: number;
    rake_percent: string | number;
    rake_cap_bb: string | number;
    bbjp_enabled: boolean;
    squid_enabled?: boolean;
    squid_target?: number;
    cucurucho_enabled?: boolean;
    cucurucho_ante_bb?: string | number;
    buyin_min: string | number;
    buyin_max: string | number;
  }>;
  bbjp: {
    balance: string | number;
    enabled: boolean;
    trigger_hand: string;
    cycle_collections?: number;
    minimum_hand?: string;
  };
  me: { id: string; display_name: string; chip_balance: string | number; username?: string | null } | null;
};

function money(v: string | number) {
  return gbp(v);
}

/** Big 3D gold text for the Bad Beat Jackpot board (styles inside the lobby page). */
function Gold3d({ text }: { text: string }) {
  return (
    <span className="g3d">
      <span className="back" aria-hidden="true">
        {text}
      </span>
      <span className="front">{text}</span>
    </span>
  );
}

export default function LobbyPage() {
  const [data, setData] = useState<LobbyData | null>(null);
  const [game, setGame] = useState("ALL");
  const load = useCallback(async () => {
    const res = await fetch("/api/lobby", { cache: "no-store" });
    const json = await res.json();
    setData(json);
  }, []);

  useEffect(() => {
    void load();
    // keep the jackpot amount and its minimum hand up to date while the lobby is open
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 10_000);
    return () => clearInterval(t);
  }, [load]);

  // a table you just left was mid-hand: your chips come back when it ends
  const leaving = data?.leaving ?? 0;
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => void load(), 3000);
    return () => clearTimeout(t);
  }, [leaving, data, load]);

  // registered in a tournament: keep the list fresh so "Go to your table" appears when it starts
  const waitingForTournament = Boolean(
    data?.tournaments?.some((t) => data.myTournamentIds?.includes(t.id)),
  );
  useEffect(() => {
    if (!waitingForTournament) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [waitingForTournament, load]);

  if (!data) {
    return (
      <>
        <LobbyWater />
        <main className="lobby-content mx-auto max-w-lg px-5 py-10 text-[var(--muted)]">
          Loading club lobby…
        </main>
      </>
    );
  }

  return (
    <>
      <LobbyWater />
      <main className="lobby-content mx-auto min-h-dvh max-w-lg px-5 pb-12 pt-[max(20px,env(safe-area-inset-top))]">
      <div className="mb-6 flex items-start justify-between gap-3">
        <div>
          <BrandMark />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {data.me?.username ? (
            <Link href="/clubs" className="btn btn-ghost !py-2 !text-sm">
              My clubs
            </Link>
          ) : null}
          <AdminLink />
        </div>
      </div>

      {/* playing in another club: its badge and name */}
      {data.club.id && data.club.isSharkClub === false ? (
        <div className="-mt-2 mb-3 flex items-center gap-2">
          {data.club.hasLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/clubs/${data.club.id}/logo`} alt="" width={32} height={32} className="rounded-lg" />
          ) : null}
          <span className="brand text-lg text-[var(--gold)]">{data.club.name}</span>
        </div>
      ) : null}
      {data.club.paused ? (
        <p className="panel mb-4 p-3 text-sm text-[#ffb4b6]">
          This club is paused by the Shark Club team, so there are no games here for now. Tap My clubs to play in
          another club.
        </p>
      ) : null}

      {/* owner: "Free play" in gold, right side, just above the jackpot board */}
      <p
        className="brand -mt-3 mb-1 text-right text-[var(--gold)]"
        style={{ fontSize: 15, letterSpacing: "0.12em", textShadow: "0 1px 3px rgba(0,0,0,0.7)" }}
      >
        FREE PLAY
      </p>

      {/* Bad Beat Jackpot: the owner's wooden board video (one board), with the
          jackpot and the current losing hand written on the lower half of it. The
          lobby refreshes every 10 s, so it follows the ladder as it goes down. */}
      <div
        className="relative mb-4"
        // dark sea-wood colour shows if the phone won't play the video (e.g. iPhone Low Power Mode)
        style={{ aspectRatio: "944 / 272", background: "#10233a", borderRadius: 6 }}
      >
        <video
          src="/banners/Shark_Club_Sea_Jackpot_Gold_Rain.mp4"
          autoPlay
          muted
          loop
          playsInline
          aria-label="Bad Beat Jackpot"
          style={{ display: "block", width: "100%", height: "100%", borderRadius: 6 }}
        />
        <div
          className="absolute flex items-end justify-between gap-2"
          style={{ left: "5%", right: "5%", top: "42%", bottom: "12%" }}
        >
          <Gold3d text={money(data.bbjp.balance)} />
          <div className="text-right">
            <div
              style={{
                color: "#e4cf9e",
                fontFamily: "Georgia, 'Times New Roman', serif",
                fontWeight: 700,
                fontSize: 10,
                lineHeight: 1.2,
                letterSpacing: "0.04em",
                textShadow: "0 1px 2px rgba(0,0,0,0.8)",
              }}
            >
              {data.bbjp.enabled ? "LOSING HAND" : "BBJP"}
            </div>
            <Gold3d
              text={data.bbjp.enabled ? data.bbjp.minimum_hand || data.bbjp.trigger_hand : "OFF"}
            />
          </div>
        </div>
        {/* 3D gold letters like the board's title: a dark gold "side" behind, a
            shiny gold face in front */}
        <style>{`
          .g3d {
            position: relative;
            display: inline-block;
            font-family: "Times New Roman", Georgia, serif;
            font-weight: 700;
            font-size: clamp(24px, 8.4vw, 42px);
            line-height: 1;
            letter-spacing: 0.03em;
            white-space: nowrap;
          }
          .g3d .back {
            position: absolute;
            left: 0;
            top: 0;
            color: #5a4220;
            text-shadow: 0 1px 0 #4f3a1c, 0 2px 0 #433118, 0 3px 0 #372813,
              1px 4px 2px rgba(0, 0, 0, 0.8), 2px 7px 7px rgba(0, 0, 0, 0.65);
          }
          .g3d .front {
            position: relative;
            /* weathered brass, like the board's title */
            background: linear-gradient(180deg, #f7e0a2 0%, #dcbb7c 18%, #b8955a 42%,
              #8f7040 52%, #b08e55 66%, #d2b072 82%, #7d6035 100%);
            -webkit-background-clip: text;
            background-clip: text;
            color: transparent;
            -webkit-text-stroke: 0.6px rgba(70, 50, 22, 0.9);
          }
        `}</style>
      </div>

      {data.me ? (
        <div className="mb-5 flex items-center justify-between rounded-xl border border-[var(--line)] bg-black/20 px-4 py-3">
          <div>
            <div className="font-semibold">{data.me.display_name}</div>
            <div className="text-sm text-[var(--muted)]">
              Club chips
              {data.me.username ? (
                <>
                  {" · "}
                  <button
                    type="button"
                    className="underline"
                    onClick={async () => {
                      await logOut();
                      await load();
                    }}
                  >
                    Log out
                  </button>
                </>
              ) : null}
            </div>
          </div>
          <div className="brand text-xl text-[var(--gold)]">
            {money(data.me.chip_balance)}
          </div>
        </div>
      ) : null}
      {data.me && !data.me.username ? <SetupLogin onDone={load} /> : null}
      {data.me ? <AskChips onAnswered={load} /> : <LoginOrJoin onDone={load} />}

      <LobbyTournaments
        tournaments={data.tournaments ?? []}
        mine={data.myTournamentIds ?? []}
        signedIn={Boolean(data.me)}
        onChange={load}
      />

      <section className="mb-6">
        <div className="mb-3 flex items-center gap-3">
          <h2 className="brand shrink-0 text-2xl" id="open-tables-heading">Open tables</h2>
          <div className="flex min-w-0 gap-1 overflow-x-auto pb-1" role="tablist" aria-label="Game types">
            {["ALL", ...GAME_TYPES].map((g) => (
              <button
                key={g}
                type="button"
                role="tab"
                id={`game-${g}`}
                aria-selected={game === g}
                aria-controls="open-tables"
                title={isGameType(g) ? gameTypeLabel(g) : "All games"}
                className={`btn shrink-0 !px-3 !py-2 !text-xs ${game === g ? "btn-gold" : "btn-ghost"}`}
                onClick={() => setGame(g)}
              >
                {g === "ALL" ? "All" : g.replaceAll("_", " ")}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-3" id="open-tables" role="tabpanel" aria-labelledby={`game-${game}`}>
          {data.tables.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">
              No open tables yet. Admin can open one from the panel.
            </p>
          ) : (
            data.tables.filter((t) => game === "ALL" || (t.game_type || "NLH") === game).map((t) => (
              <article key={t.id} className="panel p-4">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <h3 className="font-semibold">{t.title}</h3>
                  <span className="chip">{t.seats}-max</span>
                </div>
                <p className="text-sm text-[var(--muted)]">
                  {t.game_type || "NLH"} · Blinds {money(t.sb)}/{money(t.bb)} ·
                  Buy-in {money(t.buyin_min)}–{money(t.buyin_max)}
                </p>
                {t.bbjp_enabled || t.squid_enabled || t.cucurucho_enabled ? (
                  <p className="mt-1 text-sm text-[var(--gold)]">
                    {[
                      t.bbjp_enabled ? "BBJP on" : "",
                      t.squid_enabled ? `Squid to ${t.squid_target || 3}` : "",
                      t.cucurucho_enabled
                        ? `Cucurucho ${t.cucurucho_ante_bb || 5}BB`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ) : null}
                <Link
                  href={`/table/${t.id}`}
                  className="btn btn-gold mt-3 !py-2 !text-sm"
                >
                  Join table
                </Link>
              </article>
            ))
          )}
          {data.tables.length > 0 && !data.tables.some((t) => game === "ALL" || (t.game_type || "NLH") === game) ? (
            <p className="text-sm text-[var(--muted)]">No open {game.replaceAll("_", " ")} tables.</p>
          ) : null}
        </div>
      </section>

      </main>
    </>
  );
}
