import type { HistoryEvent } from "./engine";

/**
 * Preflop statistics from structured hand history. Pure: no database, so tests can load it.
 * Blinds and antes are never counted as voluntary action.
 */

export type HandFlags = {
  /** put money in voluntarily preflop (call, bet or raise) */
  vpip: boolean;
  /** raised preflop */
  pfr: boolean;
  /** raised when someone had already raised */
  threeBet: boolean;
  /** had a chance to 3-bet: a raise had come in before their first preflop action */
  threeBetOpportunity: boolean;
};

/** Flags for one player in one hand, from that hand's events (in order). */
export function handFlags(events: HistoryEvent[], memberId: string): HandFlags | null {
  const preflop = events.filter((e) => e.street === "preflop" && e.kind !== "blind" && e.kind !== "ante");
  if (!events.some((e) => e.memberId === memberId)) return null;
  let raises = 0;
  let acted = false;
  const flags: HandFlags = { vpip: false, pfr: false, threeBet: false, threeBetOpportunity: false };
  for (const e of preflop) {
    if (e.memberId === memberId) {
      if (!acted) {
        acted = true;
        if (raises >= 1) flags.threeBetOpportunity = true;
      }
      if (e.kind === "call" || e.kind === "bet" || e.kind === "raise") flags.vpip = true;
      if (e.kind === "bet" || e.kind === "raise") {
        flags.pfr = true;
        if (raises >= 1) flags.threeBet = true;
      }
    }
    if (e.kind === "bet" || e.kind === "raise") raises += 1;
  }
  return flags;
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

export type PreflopSummary = {
  hands: number;
  vpip: number | null;
  pfr: number | null;
  threeBet: number | null;
  threeBetOpportunities: number;
};

/** Your preflop numbers over many hands. Each entry is one hand's history (in order). */
export function summarizePreflop(histories: HistoryEvent[][], memberId: string): PreflopSummary {
  let hands = 0;
  let vpip = 0;
  let pfr = 0;
  let three = 0;
  let opportunities = 0;
  for (const events of histories) {
    const f = handFlags(events, memberId);
    if (!f) continue;
    hands += 1;
    if (f.vpip) vpip += 1;
    if (f.pfr) pfr += 1;
    if (f.threeBetOpportunity) {
      opportunities += 1;
      if (f.threeBet) three += 1;
    }
  }
  return {
    hands,
    vpip: pct(vpip, hands),
    pfr: pct(pfr, hands),
    threeBet: pct(three, opportunities),
    threeBetOpportunities: opportunities,
  };
}
