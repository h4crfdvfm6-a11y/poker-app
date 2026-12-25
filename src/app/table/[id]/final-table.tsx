import type { CSSProperties } from "react";
import { gbp, plainChips } from "@/lib/money";
import type { TableView } from "./table-parts";
import "./final-table.css";

/** the edge of the blue felt in the room picture (shown at 1116 × 2000) */
const FELT =
  "M558 495C735 495 832 540 851 655L939 1160C962 1345 800 1438 558 1438C316 1438 154 1345 177 1160L265 655C284 540 381 495 558 495Z";

type Info = NonNullable<TableView["tourneyInfo"]>;

function place(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]!);
}

/** gold sparkles rising through the water at both sides, clear of the cards and the text */
const SPARKS = Array.from({ length: 26 }, (_, i) => ({
  left: i % 2 ? (i * 7) % 20 : 80 + ((i * 7) % 20),
  size: 2 + ((i * 7) % 5),
  secs: 9 + ((i * 5) % 9),
  delay: -((i * 11) % 18),
  drift: ((i * 13) % 24) - 12,
}));

/** Shark Club's own shark, seen from the side. */
function Shark({ className }: { className: string }) {
  return (
    <svg className={`cs-final-shark ${className}`} viewBox="0 0 400 150">
      <path d="M4 78C40 58 92 48 142 47C158 45 166 22 190 6C194 4 198 7 197 12C194 26 198 40 212 49C258 54 296 63 330 71C346 60 360 38 388 20C393 17 397 21 395 26C386 46 376 62 372 76C376 88 386 98 392 112C394 117 389 120 385 117C366 106 350 95 334 86C318 90 304 93 290 95C288 102 283 108 276 112C273 113 271 111 271 108C271 104 270 101 268 98C246 101 224 102 204 102C194 118 176 134 152 142C147 143 144 139 147 135C156 124 160 112 160 100C108 98 48 94 4 78Z" />
      <path className="gill" d="M104 62q-6 11 0 22M114 61q-6 12 0 24M124 60q-6 13 0 26" />
    </svg>
  );
}

/** The last table of a multi-table tournament: golden light in the deep, sharks, sparkles and a title. */
export function FinalTableScene() {
  return (
    <>
      <div className="cs-final-scene" aria-hidden="true">
        <div className="cs-final-sun" />
        <div className="cs-final-rays" />
        <div className="cs-final-rays two" />
        <Shark className="far" />
        <Shark className="near" />
      </div>
      {/* drawn in the same box as the room picture, so the light follows the table on every phone */}
      <svg className="cs-final-ring" viewBox="0 0 1116 2000" aria-hidden="true">
        <defs>
          <radialGradient id="cs-final-felt" cx="50%" cy="42%" r="62%">
            <stop offset="0" stopColor="#5fb4ff" stopOpacity="0.5" />
            <stop offset="0.5" stopColor="#1b5be0" stopOpacity="0.16" />
            <stop offset="1" stopColor="#00061f" stopOpacity="0.62" />
          </radialGradient>
          <linearGradient id="cs-final-gold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#fff6cf" />
            <stop offset="0.35" stopColor="#f6c74a" />
            <stop offset="0.6" stopColor="#c48a1c" />
            <stop offset="1" stopColor="#ffe9a3" />
          </linearGradient>
        </defs>
        <path className="felt" d={FELT} fill="url(#cs-final-felt)" />
        <path className="glow" d={FELT} />
        <path className="line" d={FELT} stroke="url(#cs-final-gold)" />
      </svg>
      <div className="cs-final-sparks" aria-hidden="true">
        {SPARKS.map((p, i) => (
          <i
            key={i}
            style={
              {
                left: `${p.left}%`,
                width: p.size,
                height: p.size,
                animationDuration: `${p.secs}s`,
                animationDelay: `${p.delay}s`,
                "--drift": `${p.drift}px`,
              } as CSSProperties
            }
          />
        ))}
      </div>
      <div className="cs-final-title">
        <i />
        <span>FINAL TABLE</span>
        <i />
      </div>
    </>
  );
}

/** Blinds and prizes in the middle of the final table. */
export function FinalTableInfo({ info, sb, bb }: { info: Info; sb: number; bb: number }) {
  const final = info.finalTable;
  if (!final) return null;
  return (
    <div className="cs-tourney-info">
      <div>
        Blinds{" "}
        <b>
          {plainChips(sb)} / {plainChips(bb)}
        </b>{" "}
        {info.paused
          ? "· paused"
          : info.nextLevelInSec != null
            ? `· ${Math.max(1, Math.ceil(info.nextLevelInSec / 60))} min left`
            : ""}
      </div>
      {final.nextBlinds ? (
        <div>
          Next{" "}
          <b>
            {plainChips(final.nextBlinds.sb)} / {plainChips(final.nextBlinds.bb)}
          </b>
        </div>
      ) : null}
      <div>
        Still to win <b>{gbp(final.prizeLeft)}</b>
      </div>
      <div>
        Winner gets <b className="gold">{gbp(final.firstPrize)}</b>
      </div>
      {final.nextPrize ? (
        <div>
          Next paid: {place(final.nextPrize.place)} <b>{gbp(final.nextPrize.amount)}</b>
        </div>
      ) : null}
      {info.myRank != null ? (
        <div>
          You are{" "}
          <b>
            {place(info.myRank)} of {info.playersLeft}
          </b>
        </div>
      ) : null}
    </div>
  );
}
