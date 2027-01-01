import { gbp } from "./money";

/**
 * The short question a seated player gets when they tap Lobby or Leave table:
 * a title and one line with the chips they take back. The owner wants it short.
 * It must match what seat-presence.ts really does.
 * Used by the table page, so no database code.
 */
export type LobbySeat = {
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

export type LobbyChoice = { title: string; leave: string; line: string };

export function lobbyChoice(seat: LobbySeat): LobbyChoice {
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
