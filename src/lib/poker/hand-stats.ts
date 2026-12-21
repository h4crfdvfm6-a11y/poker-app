import type { HistoryEvent } from "./engine";

/**
 * Preflop statistics from structured hand history. Pure: no database, so tests can load it.
 * Blinds, antes and refunds are never voluntary action. A hand is only counted when its
 * history is complete (see isCompleteHistory).
 */

export type HandFlags = {
  /** put money in voluntarily preflop (call, bet or raise) */
  vpip: boolean;
  /** raised preflop (any raise, including 3-bets and 4-bets) */
  pfr: boolean;
  /** made the second raise of the preflop round (a 3-bet) */
  threeBet: boolean;
  /** a raise came in since this player last acted (a chance to 3-bet) */
  threeBetOpportunity: boolean;
  /** made the third raise of the preflop round (a 4-bet) */
  fourBet: boolean;
  /** a second raise came in since this player last acted (a chance to 4-bet) */
  fourBetOpportunity: boolean;
};

/** True when the events are a whole hand: numbered in order from 0, opening with antes or blinds, with blinds present. */
export function isCompleteHistory(events: HistoryEvent[] | null | undefined): boolean {
  if (!events || events.length === 0) return false;
  if (events[0]!.kind !== "blind" && events[0]!.kind !== "ante") return false;
  if (!events.some((e) => e.kind === "blind")) return false;
  return events.every((e, i) => e.n === i);
}

/** Flags for one player in one hand, from that hand's events (in order). Null if they were not in it. */
export function handFlags(events: HistoryEvent[], memberId: string): HandFlags | null {
  if (!events.some((e) => e.memberId === memberId)) return null;
  const preflop = events.filter(
    (e) => e.street === "preflop" && e.kind !== "blind" && e.kind !== "ante" && e.kind !== "refund",
  );
  const flags: HandFlags = {
    vpip: false,
    pfr: false,
    threeBet: false,
    threeBetOpportunity: false,
    fourBet: false,
    fourBetOpportunity: false,
  };
  let raises = 0; // voluntary raises so far preflop
  let raisesAtLastAction = 0; // raises in front of this player when they last acted (0 before their first)
  for (const e of preflop) {
    const raisesRaised = e.kind === "bet" || e.kind === "raise";
    if (e.memberId === memberId) {
      if (raises > raisesAtLastAction) flags.threeBetOpportunity = true;
      if (raises >= 2 && raisesAtLastAction < 2) flags.fourBetOpportunity = true; // a 3-bet came in since they last acted
      raisesAtLastAction = raises;
      if (e.kind === "call" || raisesRaised) flags.vpip = true;
      if (raisesRaised) {
        flags.pfr = true;
        if (raises === 1) flags.threeBet = true; // second raise
        if (raises === 2) flags.fourBet = true; // third raise
      }
    }
    if (raisesRaised) raises += 1;
  }
  return flags;
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

export type PreflopSummary = {
  /** hands with a complete history that this player was dealt into */
  hands: number;
  /** hands left out because their history is incomplete */
  skipped: number;
  vpip: number | null;
  pfr: number | null;
  threeBet: number | null;
  threeBetOpportunities: number;
  fourBet: number | null;
  fourBetOpportunities: number;
};

/** Your preflop numbers over many hands. Each entry is one hand's history (in order). */
export function summarizePreflop(histories: HistoryEvent[][], memberId: string): PreflopSummary {
  let hands = 0;
  let skipped = 0;
  let vpip = 0;
  let pfr = 0;
  let three = 0;
  let threeOpp = 0;
  let four = 0;
  let fourOpp = 0;
  for (const events of histories) {
    if (!isCompleteHistory(events)) {
      skipped += 1;
      continue;
    }
    const f = handFlags(events, memberId);
    if (!f) continue;
    hands += 1;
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
    hands,
    skipped,
    vpip: pct(vpip, hands),
    pfr: pct(pfr, hands),
    threeBet: pct(three, threeOpp),
    threeBetOpportunities: threeOpp,
    fourBet: pct(four, fourOpp),
    fourBetOpportunities: fourOpp,
  };
}
