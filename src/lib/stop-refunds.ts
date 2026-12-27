/**
 * How the money left in a stopped tournament is shared (pure maths, whole pennies).
 *
 * Before the prize places: every player still in gets back what they paid into
 * the prize pool (buy-in and rebuys). The money of players already out is over:
 * half is shared equally between everyone still in, half by chip count.
 *
 * In the prize places (`lowestPrize` given): every player still in gets the
 * smallest prize not yet paid, and the rest is shared by chip count.
 *
 * A bot paid nothing in, so it has no buy-in to get back.
 */

export type StillIn = {
  memberId: string;
  /** paid into the prize pool; 0 for a bot */
  paid: number;
  chips: number;
};

/** Split whole pennies by weight. Running totals, so the parts always add up. */
function byWeight(pot: number, weights: number[]): number[] {
  const all = weights.reduce((a, b) => a + b, 0);
  if (all <= 0) return equally(pot, weights.length);
  let sum = 0;
  let given = 0;
  return weights.map((w) => {
    sum += w;
    const upTo = Math.floor((pot * sum) / all);
    const mine = upTo - given;
    given = upTo;
    return mine;
  });
}

function equally(pot: number, n: number): number[] {
  const each = Math.floor(pot / n);
  return Array.from({ length: n }, (_, i) => each + (i < pot % n ? 1 : 0));
}

export function shareWhatIsLeft(
  left: number,
  players: StillIn[],
  lowestPrize: number | null = null,
): Map<string, number> {
  const list = [...players].sort((a, b) => (a.memberId < b.memberId ? -1 : 1));
  if (!list.length) return new Map();
  const n = list.length;
  const pot = Math.max(0, Math.round(left * 100));
  const paid = list.map((p) => Math.max(0, Math.round(p.paid * 100)));
  const chips = list.map((p) => Math.max(0, Math.round(p.chips)));
  const allPaid = paid.reduce((a, b) => a + b, 0);

  let shares: number[];
  if (lowestPrize != null) {
    const each = Math.min(Math.max(0, Math.round(lowestPrize * 100)), Math.floor(pot / n));
    shares = byWeight(pot - each * n, chips).map((c) => c + each);
  } else if (allPaid > pot) {
    shares = byWeight(pot, paid); // too little left: in proportion
  } else {
    const over = pot - allPaid;
    const half = Math.floor(over / 2);
    const chipPart = byWeight(half, chips);
    const evenPart = equally(over - half, n);
    shares = paid.map((c, i) => c + evenPart[i]! + chipPart[i]!);
  }
  return new Map(list.map((p, i) => [p.memberId, shares[i]! / 100]));
}
