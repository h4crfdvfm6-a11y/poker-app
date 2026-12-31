/**
 * The pot numbers on the table page. The pot the server sends already includes the
 * bets in front of the players, so those are taken off for the middle, never added.
 */
export function potView(pot: number, bets: number[]) {
  const total = Math.max(0, pot || 0);
  const inFront = bets.reduce((sum, b) => sum + (b || 0), 0);
  return {
    /** everything bet in this hand */
    total,
    /** the chips in the middle: the total without the bets still in front of players */
    middle: Math.max(0, Math.round((total - inFront) * 100) / 100),
  };
}

/** What to raise to for a part of the pot (1 = a pot-size bet), counting your call first. */
export function potBetTo(fraction: number, total: number, currentBet: number, myBet: number) {
  const toCall = Math.max(0, currentBet - myBet);
  return Math.round(currentBet + fraction * (total + toCall));
}
