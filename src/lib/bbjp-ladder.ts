/**
 * Bad Beat Jackpot ladder.
 *
 * ONLINE (what the app uses now): the hand drops one level for every
 * `drop_every` chips that go into the jackpot from pots — see handFromBalance.
 * The hands-based version below is kept for reference (live game).
 *
 * The minimum losing hand starts at Aces full of Kings and moves ONE step down
 * every 50 qualifying hands (pots of 10 big blinds or more, the ones that pay
 * into the jackpot) since the jackpot was last won — the same speed at every
 * blind level. Admin top-ups add money but don't move the ladder.
 *
 * It does not stop at Aces full of 2s: it carries on through Kings full,
 * Queens full ... down to 2s full of 3s (the lowest full house), and only goes
 * back to Aces full of Kings when someone wins the jackpot.
 */

export const HANDS_PER_STEP = 50;

const RANKS: Array<[number, string]> = [
  [14, "A"],
  [13, "K"],
  [12, "Q"],
  [11, "J"],
  [10, "T"],
  [9, "9"],
  [8, "8"],
  [7, "7"],
  [6, "6"],
  [5, "5"],
  [4, "4"],
  [3, "3"],
  [2, "2"],
];

/** Every full house from best to worst: AAAKK, AAAQQ … AAA22, KKKAA … 22233. */
export const LADDER: Array<{ label: string; trip: number; pair: number }> = [];
for (const [trip, t] of RANKS) {
  for (const [pair, p] of RANKS) {
    if (pair === trip) continue;
    LADDER.push({ label: `${t}${t}${t}${p}${p}`, trip, pair });
  }
}

export type BbjpLadderHand = string;

/** Older names still found in saved data. */
const ALIASES: Record<string, string> = { AAA1010: "AAATT" };

/** [trip rank, pair rank] for a ladder label (unknown labels = Aces full of Kings). */
export function ladderValue(label: string): [number, number] {
  const key = ALIASES[label] ?? label;
  const step = LADDER.find((s) => s.label === key);
  return step ? [step.trip, step.pair] : [14, 13];
}

/** Qualifying hands since the last jackpot win → minimum losing hand. */
export function minimumHandFromCollections(handsThisCycle: number): BbjpLadderHand {
  const hands = Math.floor(Math.max(0, Number(handsThisCycle) || 0));
  const idx =
    hands === 0 ? 0 : Math.min(LADDER.length - 1, Math.floor((hands - 1) / HANDS_PER_STEP));
  return LADDER[idx]!.label;
}

/** Readable name, e.g. "Aces full of Kings". */
export function ladderName(label: string): string {
  const [trip, pair] = ladderValue(label);
  const name: Record<number, [string, string]> = {
    14: ["Aces", "Aces"],
    13: ["Kings", "Kings"],
    12: ["Queens", "Queens"],
    11: ["Jacks", "Jacks"],
    10: ["Tens", "Tens"],
    9: ["9s", "9s"],
    8: ["8s", "8s"],
    7: ["7s", "7s"],
    6: ["6s", "6s"],
    5: ["5s", "5s"],
    4: ["4s", "4s"],
    3: ["3s", "3s"],
    2: ["2s", "2s"],
  };
  return `${name[trip]![0]} full of ${name[pair]![1]}`;
}

/**
 * Online ladder: the losing hand drops one level for every `dropEvery` chips that
 * go into the jackpot (the admin sets it). `baseIdx` / `baseBalance` remember where
 * the admin last set or unfroze it, so it carries on from there: e.g. set to KKKAA
 * when the jackpot holds 3,000 with dropEvery 50, it stays KKKAA up to 3,050, then
 * KKKQQ up to 3,100, and so on.
 */
export function handFromBalance(
  balance: number,
  dropEvery: number,
  baseIdx = 0,
  baseBalance = 0,
): BbjpLadderHand {
  const step = Math.max(1, Number(dropEvery) || 50);
  const extra = Math.max(0, (Number(balance) || 0) - (Number(baseBalance) || 0));
  const drops = extra > 0 ? Math.floor((extra - 1e-9) / step) : 0;
  const idx = Math.min(LADDER.length - 1, Math.max(0, Math.floor(baseIdx)) + drops);
  return LADDER[idx]!.label;
}

/** Position of a hand on the ladder (0 = AAAKK). */
export function ladderIndex(label: string | null | undefined): number {
  if (!label) return 0;
  const i = LADDER.findIndex((s) => s.label === label);
  if (i >= 0) return i;
  try {
    const [trip, pair] = ladderValue(label);
    const j = LADDER.findIndex((s) => s.trip === trip && s.pair === pair);
    return j < 0 ? 0 : j;
  } catch {
    return 0;
  }
}

/** The ladder in jackpot chips added, starting at AAAKK. */
export function bbjpLadderBands(dropEvery = 50): Array<{
  min: number;
  max: number | null;
  hand: BbjpLadderHand;
}> {
  const step = Math.max(1, Number(dropEvery) || 50);
  return LADDER.map((s, i) => ({
    min: i * step,
    max: i === LADDER.length - 1 ? null : (i + 1) * step,
    hand: s.label,
  }));
}
