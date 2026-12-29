import { gbp, plainChips } from "@/lib/money";
import type { TableView } from "./table-parts";
import "./final-table.css";

type Info = NonNullable<TableView["tourneyInfo"]>;

/* outlines in the room picture (shown at 1116 × 2000): the felt, and the outside of the padded rail */
const FELT =
  "M558 495C735 495 832 540 851 655L939 1160C962 1345 800 1438 558 1438C316 1438 154 1345 177 1160L265 655C284 540 381 495 558 495Z";
const RAIL =
  "M558 418C765 418 908 478 950 606L1076 1150C1100 1385 890 1602 558 1602C226 1602 16 1385 40 1150L166 606C208 478 351 418 558 418Z";
/** 30 fine rays fanning out behind the logo */
const RAYS = Array.from({ length: 30 }, (_, i) => {
  const point = (turn: number) => {
    const a = (turn * Math.PI) / 15;
    return `${Math.round(558 + 1700 * Math.cos(a))} ${Math.round(300 + 1700 * Math.sin(a))}`;
  };
  return `M558 300L${point(i - 0.26)}L${point(i + 0.26)}Z`;
}).join("");

function place(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]!);
}

/** The last table of a multi-table tournament: a dark stage, a copper table, the title and the Shark Club logo. */
export function FinalTableScene() {
  return (
    <>
      {/* drawn in the same box as the room picture, so it follows the table on every phone */}
      <svg className="cs-final-stage" viewBox="0 0 1116 2000" aria-hidden="true">
        <defs>
          <radialGradient id="cs-final-room" gradientUnits="userSpaceOnUse" cx="558" cy="300" r="1250">
            <stop offset="0" className="room-a" />
            <stop offset="0.45" className="room-b" />
            <stop offset="1" className="room-c" />
          </radialGradient>
          <radialGradient id="cs-final-fade" gradientUnits="userSpaceOnUse" cx="558" cy="300" r="900">
            <stop offset="0" stopColor="#fff" stopOpacity="0.9" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
          <mask id="cs-final-rays">
            <rect x="-600" y="-200" width="2316" height="2600" fill="url(#cs-final-fade)" />
          </mask>
          <radialGradient id="cs-final-felt" gradientUnits="userSpaceOnUse" cx="558" cy="860" r="640">
            <stop offset="0" className="felt-a" />
            <stop offset="0.55" className="felt-b" />
            <stop offset="1" className="felt-c" />
          </radialGradient>
        </defs>
        {/* everything around the table */}
        <path className="room" fillRule="evenodd" d={`M-600 -200H1716V2400H-600Z${RAIL}`} />
        <path className="rays" d={RAYS} mask="url(#cs-final-rays)" clipPath="url(#cs-final-out)" />
        <clipPath id="cs-final-out">
          <path clipRule="evenodd" d={`M-600 -200H1716V2400H-600Z${RAIL}`} />
        </clipPath>
        <path className="edge" d={RAIL} />
        <path className="felt" d={FELT} />
        <path className="bet-line" d={FELT} transform="translate(558 966) scale(0.9 0.93) translate(-558 -966)" />
        <path className="trim" d={FELT} />
      </svg>
      <div className="cs-final-title">
        <span>FINAL TABLE</span>
        <div className="logo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/_next/image?url=%2Fbanners%2Flogo-gap65.png&w=750&q=75" alt="Shark Club" draggable={false} />
        </div>
      </div>
    </>
  );
}

/** Blinds and prizes in the middle of the final table. */
export function FinalTableInfo({ info, sb, bb }: { info: Info; sb: number; bb: number }) {
  const final = info.finalTable;
  if (!final) return null;
  const time = info.paused
    ? " · Paused"
    : info.nextLevelInSec != null
      ? ` · ${Math.max(1, Math.ceil(info.nextLevelInSec / 60))} min`
      : "";
  return (
    <div className="cs-tourney-info">
      <div>
        Blinds {plainChips(sb)} / {plainChips(bb)}
        {time}
      </div>
      {final.nextBlinds ? (
        <div>
          Next Blinds {plainChips(final.nextBlinds.sb)} / {plainChips(final.nextBlinds.bb)}
        </div>
      ) : null}
      <div>Prize Pool Left {gbp(final.prizeLeft)}</div>
      <div>1st Prize {gbp(final.firstPrize)}</div>
      {final.nextPrize ? (
        <div>
          Next Prize {place(final.nextPrize.place)} · {gbp(final.nextPrize.amount)}
        </div>
      ) : null}
    </div>
  );
}
