import type { HistoryEvent } from "./engine";

/**
 * Preflop statistics from structured hand history. Pure: no database, so tests can load it.
 * Blinds, antes and refunds are never voluntary action.
 */

/** One stored hand. `complete` comes from the saved record (set only when the hand finished). */
export type HandRecord = {
  complete: boolean;
  events: HistoryEvent[];
};

export type HandFlags = {
  /** put money in voluntarily preflop (call, bet or raise) */
  vpip: boolean;
  /** raised preflop (any raise, including 3-bets and 4-bets) */
  pfr: boolean;
  /** made the second raise preflop (a 3-bet: one raise was in front of them) */
  threeBet: boolean;
  /** faced exactly one raise (an open) and had not yet acted on it */
  threeBetOpportunity: boolean;
  /** made the third raise preflop (a 4-bet: two raises were in front of them) */
  fourBet: boolean;
  /** faced exactly two raises (open and 3-bet) and had not yet acted on the 3-bet */
  fourBetOpportunity: boolean;
};

/**
 * A hand counts only when the saved record says it finished, its events are numbered 0, 1, 2...
 * and it has blinds. Automatic all-in hands pass: they finish with the blinds posted.
 * A truncated record fails the `complete` flag, whatever its events look like.
 */
export function isCompleteHand(hand: HandRecord): boolean {
  if (!hand.complete) return false;
  const events = hand.events;
  if (!events || events.length === 0) return false;
  if (events[0]!.kind !== "blind" && events[0]!.kind !== "ante") return false;
  if (!events.some((e) => e.kind === "blind")) return false;
  return events.every((e, i) => e.n === i);
}

/** Flags for one player in one hand, from that hand's events (in order). Null if they were not in it. */
export function handFlags(events: HistoryEvent[], memberId: string): HandFlags | null {
  if (!events.some((e) => e.memberId === memberId)) return null;
  const flags: HandFlags = {
    vpip: false,
    pfr: false,
    threeBet: false,
    threeBetOpportunity: false,
    fourBet: false,
    fourBetOpportunity: false,
  };
  let raises = 0; // raises made preflop so far, by anyone
  let raisesAtLastAction = 0; // raises in front of this player when they last acted (0 before their first)
  let hasActed = false;
  // After a short all-in, players who already acted may only call or fold.
  let bettingOpen = true;
  for (const e of events) {
    if (e.street !== "preflop" || e.kind === "ante" || e.kind === "refund") {
      if (e.bettingOpen != null) bettingOpen = e.bettingOpen;
      continue;
    }
    if (e.kind === "blind") {
      if (e.bettingOpen != null) bettingOpen = e.bettingOpen;
      continue;
    }
    const isRaise = e.kind === "bet" || e.kind === "raise"; // a short all-in that raises counts too
    if (e.memberId === memberId) {
      const canRaise = bettingOpen || !hasActed;
      // exactly one raise came in since this player last acted: they faced an open
      if (canRaise && raisesAtLastAction === 0 && raises === 1) flags.threeBetOpportunity = true;
      // exactly two raises came in since they last acted: they faced a 3-bet
      if (canRaise && raisesAtLastAction < 2 && raises === 2) flags.fourBetOpportunity = true;
      raisesAtLastAction = raises;
      hasActed = true;
      if (e.kind === "call" || isRaise) flags.vpip = true;
      if (isRaise) {
        flags.pfr = true;
        if (raises === 1) flags.threeBet = true; // the second raise
        if (raises === 2) flags.fourBet = true; // the third raise
      }
    }
    if (isRaise) raises += 1;
    if (e.bettingOpen != null) bettingOpen = e.bettingOpen;
  }
  return flags;
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

export type PreflopSummary = {
  /** hands with a complete record that this player was dealt into */
  hands: number;
  /** hands left out because their record is incomplete */
  skipped: number;
  vpip: number | null;
  pfr: number | null;
  threeBet: number | null;
  threeBetOpportunities: number;
  fourBet: number | null;
  fourBetOpportunities: number;
};

/** Your preflop numbers over many hands. Each hand is its stored record. */
export function summarizePreflop(hands: HandRecord[], memberId: string): PreflopSummary {
  let counted = 0;
  let skipped = 0;
  let vpip = 0;
  let pfr = 0;
  let three = 0;
  let threeOpp = 0;
  let four = 0;
  let fourOpp = 0;
  for (const hand of hands) {
    if (!isCompleteHand(hand)) {
      skipped += 1;
      continue;
    }
    const f = handFlags(hand.events, memberId);
    if (!f) continue;
    counted += 1;
    if (f.vpip) vpip += 1;
    if (f.pfr) pfr += 1;
    if (f.threeBetOpportunity) {
      threeOpp += 1;
      if (f.threeBet) three += 1;
    }
    if (f.fourBetOpportunity) {
      fourOpp += 1;
      if (f.fourBet) four += 1;
    }
  }
  return {
    hands: counted,
    skipped,
    vpip: pct(vpip, counted),
    pfr: pct(pfr, counted),
    threeBet: pct(three, threeOpp),
    threeBetOpportunities: threeOpp,
    fourBet: pct(four, fourOpp),
    fourBetOpportunities: fourOpp,
  };
}
