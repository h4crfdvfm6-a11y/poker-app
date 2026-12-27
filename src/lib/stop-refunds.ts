/**
 * How the money left in a stopped tournament is shared (pure maths, whole pennies).
 *
 * 1. Every player still in gets back what they paid into the prize pool
 *    (buy-in and rebuys). If too little is left, it is shared in proportion.
 * 2. Anything over came from players already out. It is shared equally between
 *    everyone still in. A bot paid nothing in, so it only has a part in this step.
 */

export type StillIn = { memberId: string; /** paid into the prize pool; 0 for a bot */ paid: number };

export function shareWhatIsLeft(left: number, players: StillIn[]): Map<string, number> {
  const out = new Map<string, number>();
  const list = [...players].sort((a, b) => (a.memberId < b.memberId ? -1 : 1));
  const pot = Math.max(0, Math.round(left * 100));
  if (!list.length) return out;
  const paid = list.map((p) => Math.max(0, Math.round(p.paid * 100)));
  const allPaid = paid.reduce((a, b) => a + b, 0);

  let shares: number[];
  if (allPaid <= pot) {
    const extra = pot - allPaid;
    const each = Math.floor(extra / list.length);
    const odd = extra % list.length;
    shares = paid.map((c, i) => c + each + (i < odd ? 1 : 0));
  } else {
    // running totals, so the rounded parts always add up to the pot
    let sum = 0;
    let given = 0;
    shares = paid.map((c) => {
      sum += c;
      const upTo = Math.floor((pot * sum) / allPaid);
      const mine = upTo - given;
      given = upTo;
      return mine;
    });
  }
  list.forEach((p, i) => out.set(p.memberId, shares[i]! / 100));
  return out;
}
