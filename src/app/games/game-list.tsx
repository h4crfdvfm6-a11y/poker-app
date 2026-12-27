"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { GAME_GROUPS } from "@/lib/game-groups";
import "../admin/hub.css";
import "./games.css";

/** Day and time in the player's own time zone. */
export const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** What is open on top of a list. Closing it goes back to the same place in the list. */
export function useOpen<T>() {
  const [open, setOpen] = useState<T | null>(null);
  const scroll = useRef(0);
  const show = useCallback((item: T) => {
    scroll.current = window.scrollY;
    setOpen(item);
  }, []);
  const close = useCallback(() => setOpen(null), []);
  useLayoutEffect(() => {
    window.scrollTo(0, open ? 0 : scroll.current);
  }, [open]);
  return { open, show, close };
}

export const tone = (n: number) => (n > 0 ? "hub-pos" : n < 0 ? "hub-neg" : "");

export function placeName(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]!);
}

/** One game in a list: its name, a few lines, a foot, and a coloured strip with the game type. */
export function GameCard({
  tag,
  title,
  pill,
  lines,
  foot,
  onOpen,
}: {
  tag: string;
  title: string;
  pill?: { text: string; on: boolean };
  lines: Array<[string, ReactNode]>;
  foot: ReactNode;
  onOpen?: () => void;
}) {
  const inside = (
    <>
      <div className="main">
        <div className="head">
          {pill ? <span className={`hub-pill${pill.on ? "" : " off"}`}>{pill.text}</span> : null}
          <span className="title">{title}</span>
        </div>
        {lines.map(([label, value]) => (
          <div key={label} className="hub-row">
            {label} <b>{value}</b>
          </div>
        ))}
        <div className="foot">{foot}</div>
      </div>
      <div className={`hub-tag ${tag}`}>
        <span>{tag}</span>
      </div>
    </>
  );
  return onOpen ? (
    <button type="button" className="hub-game gm-open" onClick={onOpen}>
      {inside}
    </button>
  ) : (
    <div className="hub-game">{inside}</div>
  );
}

/**
 * A list of games with the game filter, loaded 20 at a time from `url`.
 * `idOf` keeps a game from showing twice when a new one appears while scrolling.
 */
export function GameList<T>({
  url,
  idOf,
  empty,
  needLogin,
  children,
}: {
  url: string;
  idOf: (game: T) => string;
  empty: string;
  needLogin: string;
  children: (game: T) => ReactNode;
}) {
  const [group, setGroup] = useState("All");
  const [games, setGames] = useState<T[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const offset = useRef(0);
  const turn = useRef(0);
  const id = useRef(idOf);

  const load = useCallback(
    async (first: boolean) => {
      const mine = ++turn.current;
      if (first) {
        offset.current = 0;
        setGames(null);
      }
      setBusy(true);
      setProblem("");
      try {
        const q = new URLSearchParams({ offset: String(offset.current) });
        if (group !== "All") q.set("group", group);
        const res = await fetch(`${url}?${q}`, { cache: "no-store" });
        if (mine !== turn.current) return; // another filter was tapped meanwhile
        if (res.status === 401) return setProblem(needLogin);
        if (!res.ok) throw new Error();
        const json = (await res.json()) as { games: T[]; more: boolean };
        if (mine !== turn.current) return;
        offset.current += json.games.length;
        setMore(json.more);
        setGames((old) => {
          const have = first ? [] : (old ?? []);
          const seen = new Set(have.map(id.current));
          return [...have, ...json.games.filter((g) => !seen.has(id.current(g)))];
        });
      } catch {
        if (mine === turn.current) setProblem("Could not load the games. Try again.");
      } finally {
        if (mine === turn.current) setBusy(false);
      }
    },
    [group, url, needLogin],
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  return (
    <div className="hub-body">
      <div className="hub-seg gm-filter" role="group" aria-label="Game type">
        {["All", ...GAME_GROUPS].map((g) => (
          <button key={g} type="button" className={group === g ? "on" : ""} aria-pressed={group === g} onClick={() => setGroup(g)}>
            {g}
          </button>
        ))}
      </div>
      {games?.map((g) => <div key={idOf(g)}>{children(g)}</div>)}
      {problem ? (
        <p className="hub-empty">{problem}</p>
      ) : games == null ? (
        <p className="hub-empty">Loading…</p>
      ) : !games.length ? (
        <p className="hub-empty">{empty}</p>
      ) : null}
      {(more || (problem && problem !== needLogin)) && !(games == null && busy) ? (
        <button type="button" className="gm-more" disabled={busy} onClick={() => void load(games == null)}>
          {busy ? "Loading…" : problem ? "Try again" : "Older games"}
        </button>
      ) : null}
    </div>
  );
}
