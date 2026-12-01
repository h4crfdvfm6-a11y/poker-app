/**
 * Bad Beat Jackpot ladder.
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

export function bbjpLadderBands(): Array<{
  min: number;
  max: number | null;
  hand: BbjpLadderHand;
}> {
  return LADDER.map((s, i) => ({
    min: i === 0 ? 0 : i * HANDS_PER_STEP + 1,
    max: i === LADDER.length - 1 ? null : (i + 1) * HANDS_PER_STEP,
    hand: s.label,
  }));
}
