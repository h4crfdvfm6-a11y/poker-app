import { gbp } from "./money";
import { EARLY_WAIT_MINUTES } from "./table-rules";

/**
 * The short question a seated player gets when they tap Leave table:
 * a title and one line with the chips they take back. The owner wants it short.
 * It must match what seat-presence.ts really does.
 * Used by the table page, so no database code.
 */
export type LeaveSeat = {
  tournament: boolean;
  /** a hand is being played right now */
  handRunning: boolean;
  /** you still have live cards in it, and haven't folded */
  inHand: boolean;
  allIn: boolean;
  /** Open Face: there is no folding */
  openFace: boolean;
  /** chips behind: bets already in the pot are not in it */
  stack: number;
};

export type LeaveWords = { title: string; leave: string; line: string };

export function leaveWords(seat: LeaveSeat): LeaveWords {
  if (seat.tournament) {
    return { title: "Leave the tournament?", leave: "Forfeit", line: "You won't get your buy-in back." };
  }
  const live = seat.handRunning && seat.inHand;
  const back = `You take back ${gbp(seat.stack)}.`;
  const line =
    // all-in hands are played to the end, and Open Face has no folding: the amount isn't known yet
    live && (seat.allIn || seat.openFace)
      ? "Your chips come back when the hand ends."
      : live
        ? `You fold. ${back}`
        : back;
  return { title: "Leave the table?", leave: "Leave table", line };
}

/** At a table with "Wait after leaving early". Empty when leaving is free. */
export function earlyWords(handsToGo: number, blinds: string): string {
  if (handsToGo <= 0) return "";
  return `Play ${handsToGo} more ${handsToGo === 1 ? "hand" : "hands"}, or wait ${EARLY_WAIT_MINUTES} minutes to join ${blinds} again.`;
}
