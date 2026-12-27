"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type CSSProperties } from "react";
import { gbp } from "@/lib/money";

type Result = { place: number; prize: number; players: number; title: string };
type Stopped = { title: string; refund: number };

function placeName(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]!);
}

const bar: CSSProperties = {
  position: "fixed",
  left: 8,
  right: 8,
  bottom: "calc(8px + env(safe-area-inset-bottom))",
  zIndex: 60,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
  padding: "10px 12px",
  borderRadius: 14,
  background: "rgba(8, 20, 58, 0.94)",
  border: "1px solid rgba(240, 200, 110, 0.75)",
  color: "#fff",
  fontSize: 14,
  lineHeight: 1.25,
  boxShadow: "0 6px 20px rgba(0,0,0,0.45)",
};

/**
 * Tournaments: when the player is moved to another table (balancing or a
 * table breaking) say so and take them there; once they are out, show their
 * finishing place and prize along the bottom (where the betting buttons were),
 * with a way back to the lobby. If the club stops the tournament, say so and
 * show what they got back. Tables outside a tournament stop checking after
 * the first answer.
 */
export function TournamentMover() {
  const params = useParams<{ id: string }>();
  const tableId = params?.id;
  const [moving, setMoving] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [stopped, setStopped] = useState<Stopped | null>(null);
  useEffect(() => {
    if (!tableId || tableId === "demo") return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const res = await fetch(`/api/table/${tableId}/moved`, { cache: "no-store" });
        const json = (await res.json()) as {
          tournament?: boolean;
          running?: boolean;
          movedTo?: string | null;
          result?: Result | null;
          stopped?: Stopped | null;
        };
        if (json.movedTo && json.movedTo !== tableId) {
          setMoving(true);
          const to = json.movedTo;
          setTimeout(() => window.location.replace(`/table/${to}`), 700);
          return;
        }
        if (json.result) {
          setResult(json.result);
          return;
        }
        if (json.stopped) {
          setStopped(json.stopped);
          return;
        }
        if (!json.tournament || !json.running) return;
      } catch {
        /* try again */
      }
      if (!stop) timer = setTimeout(() => void check(), 1500);
    };
    void check();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [tableId]);

  if (moving) {
    return (
      <div style={bar} role="status">
        <span>
          <b style={{ color: "#f0c86e" }}>Table change</b> · moving you to your new table…
        </span>
      </div>
    );
  }
  if (stopped) {
    return (
      <div style={bar} role="status">
        <span>
          <b style={{ color: "#f0c86e" }}>The club stopped this tournament</b>
          {stopped.refund > 0 ? ` · you got back ${gbp(stopped.refund)}` : " · there was nothing to give back"}
        </span>
        <Link href="/lobby" className="btn btn-gold !py-1.5 !px-3 !text-sm" style={{ flexShrink: 0 }}>
          Lobby
        </Link>
      </div>
    );
  }
  if (result) {
    return (
      <div style={bar} role="status">
        <span>
          <b style={{ color: "#f0c86e" }}>
            {result.place === 1 ? "🏆 You won!" : `You finished ${placeName(result.place)}`}
          </b>{" "}
          of {result.players}
          {result.prize > 0 ? ` · won ${gbp(result.prize)}` : ""}
        </span>
        <Link href="/lobby" className="btn btn-gold !py-1.5 !px-3 !text-sm" style={{ flexShrink: 0 }}>
          Lobby
        </Link>
      </div>
    );
  }
  return null;
}
