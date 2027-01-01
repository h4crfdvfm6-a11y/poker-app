/**
 * The words on the question a seated player gets when they tap Lobby: keep the
 * seat, or leave the table. They must match what seat-presence.ts really does.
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
};

export type LobbyChoice = { keep: string; leaveLabel: string; leave: string };

export function lobbyChoice(seat: LobbySeat): LobbyChoice {
  if (seat.tournament) {
    return {
      keep: "You stay in the tournament. Your blinds are still paid, and you can miss your turn.",
      leaveLabel: "Forfeit tournament",
      leave: "You are out of the tournament, and your buy-in is not given back.",
    };
  }
  return {
    keep: "You can open another table. You can miss your turn here. After 3 minutes in the lobby you are taken off this table, and your chips come back.",
    leaveLabel: "Leave table",
    leave: leaveWords(seat),
  };
}

function leaveWords(seat: LobbySeat): string {
  if (!seat.handRunning) return "Your chips go back to your club balance now.";
  if (seat.inHand && seat.allIn) {
    return "You are all-in, so the hand is played to the end first. Any chips you have then go back to your club balance.";
  }
  if (seat.inHand && !seat.openFace) {
    return "You fold this hand, and chips you already bet stay in the pot. The rest go back to your club balance when the hand ends.";
  }
  return "Your chips go back to your club balance when this hand ends.";
}
