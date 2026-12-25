import { gbp, plainChips } from "@/lib/money";
import type { TableView } from "./table-parts";
import "./final-table.css";

type Info = NonNullable<TableView["tourneyInfo"]>;

function place(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]!);
}

/** The last table of a multi-table tournament: gold light round the felt and a title. */
export function FinalTableScene() {
  return (
    <>
      {/* drawn in the same box as the room picture, so the light follows the felt on every phone */}
      <svg className="cs-final-ring" viewBox="0 0 1116 2000" aria-hidden="true">
        <path d="M558 495C735 495 832 540 851 655L939 1160C962 1345 800 1438 558 1438C316 1438 154 1345 177 1160L265 655C284 540 381 495 558 495Z" />
      </svg>
      <div className="cs-final-title">
        <span>FINAL TABLE</span>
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
