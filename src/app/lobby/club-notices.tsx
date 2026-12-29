"use client";

import { useEffect, useRef, useState } from "react";
import type { ShownNotice } from "@/lib/notices";
import "./club-notices.css";

/** The notice board: one notice at a time. Swipe, or tap the arrows. */
export function NoticeBoard({ first, notices }: { first: string; notices: ShownNotice[] }) {
  const pages = [
    ...(first ? [{ id: "first", title: "", text: first }] : []),
    ...notices.map(({ id, title, text }) => ({ id, title, text })),
  ];
  const strip = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const last = pages.length - 1;
  const now = Math.min(at, last);

  function go(to: number) {
    const el = strip.current;
    if (el) el.scrollTo({ left: to * el.clientWidth, behavior: "smooth" });
  }

  return (
    <>
      <div
        ref={strip}
        className="cn-strip"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.clientWidth) setAt(Math.round(el.scrollLeft / el.clientWidth));
        }}
      >
        {pages.map((p) => (
          <article key={p.id} className="cn-page">
            {p.title ? <b className="hub-goldtxt">{p.title}</b> : null}
            <p>{p.text}</p>
          </article>
        ))}
      </div>
      {pages.length > 1 ? (
        <div className="cn-nav">
          <button type="button" aria-label="Notice before" disabled={now === 0} onClick={() => go(now - 1)}>
            ‹
          </button>
          <span className="hub-muted">
            {now + 1} of {pages.length}
          </span>
          <button type="button" aria-label="Next notice" disabled={now === last} onClick={() => go(now + 1)}>
            ›
          </button>
        </div>
      ) : null}
    </>
  );
}

type Seen = Record<string, string>;

function readSeen(key: string): Seen {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(key) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Seen) : {};
  } catch {
    return {};
  }
}

/** New or changed notices, once each, one after the other. Remembered on this phone. */
export function NoticePopups({ clubId, notices, wait }: { clubId: string; notices: ShownNotice[]; wait: boolean }) {
  const key = `sc_notices_${clubId}`;
  const [seen, setSeen] = useState<Seen | null>(null);
  useEffect(() => setSeen(readSeen(key)), [key]);
  if (wait || !seen) return null;
  const next = notices.find((n) => n.popup && seen[n.id] !== n.changed);
  if (!next) return null;

  function close(n: ShownNotice) {
    // forget notices that are gone, so this never grows
    const kept = Object.fromEntries(
      Object.entries({ ...seen, [n.id]: n.changed }).filter(([id]) => notices.some((x) => x.id === id)),
    );
    setSeen(kept);
    try {
      window.localStorage.setItem(key, JSON.stringify(kept));
    } catch {
      /* storage unavailable: it shows again next time */
    }
  }

  return (
    <div className="ch-pop-bg" role="dialog" aria-modal="true" aria-label={next.title}>
      <div className="ch-pop cn-pop">
        <b>{next.title}</b>
        <p>{next.text}</p>
        <button type="button" className="ch-btn" onClick={() => close(next)}>
          OK
        </button>
      </div>
    </div>
  );
}
