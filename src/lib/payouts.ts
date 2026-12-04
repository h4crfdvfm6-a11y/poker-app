/**
 * Tournament payouts (pure functions, used by the server and the screens).
 * About the top 15% are paid. The admin can replace these with their own
 * percentages when setting up a tournament or while it is running.
 */

const AUTO: Array<[maxPlayers: number, percents: number[]]> = [
  [4, [100]],
  [7, [65, 35]],
  [12, [50, 30, 20]],
  [18, [45, 27, 17, 11]],
  [27, [40, 25, 16, 11, 8]],
  [36, [37, 23, 15, 11, 8, 6]],
  [54, [30, 20, 14, 10, 8, 6, 5, 4, 3]],
  [Infinity, [28, 18, 12, 9, 7, 6, 5, 4, 3.5, 3, 2.5, 2]],
];

/** The automatic payout for this many players. */
export function autoPayouts(players: number): number[] {
  for (const [max, pcts] of AUTO) if (players <= max) return [...pcts];
  return [100];
}

/** Parse the stored admin choice ("[]" = automatic). */
export function parsePayouts(json: string | null | undefined): number[] | null {
  try {
    const v = JSON.parse(json || "[]");
    if (Array.isArray(v) && v.length && v.every((n) => typeof n === "number")) return v;
  } catch {
    /* fall through */
  }
  return null;
}

/** The percentages in force: the admin's own, else automatic. Spin & Gold: winner takes all. */
export function effectivePayouts(opts: {
  kind?: string | null;
  payoutsJson?: string | null;
  players: number;
}): number[] {
  if (opts.kind === "spin") return [100];
  return parsePayouts(opts.payoutsJson) ?? autoPayouts(opts.players);
}

/** Admin input like "45, 27, 17, 11" → [45, 27, 17, 11]; blank → null (automatic). */
export function readPayoutInput(input: unknown): number[] | null {
  if (input == null) return null;
  const parts = Array.isArray(input)
    ? input
    : String(input)
        .split(/[\s,;/%]+/)
        .filter(Boolean);
  if (!parts.length) return null;
  const pcts = parts.map((p) => Number(p));
  if (pcts.some((n) => !Number.isFinite(n) || n <= 0)) {
    throw new Error("Payouts must be positive numbers, e.g. 45, 27, 17, 11");
  }
  if (pcts.length > 50) throw new Error("At most 50 paid places");
  const total = pcts.reduce((a, b) => a + b, 0);
  if (Math.abs(total - 100) > 0.01) {
    throw new Error(`Payouts must add up to 100% (now ${Math.round(total * 100) / 100}%)`);
  }
  for (let i = 1; i < pcts.length; i++) {
    if (pcts[i]! > pcts[i - 1]!) throw new Error("Each place must pay the same or less than the place above");
  }
  return pcts;
}

/** "45 / 27 / 17 / 11%" */
export function payoutLabel(pcts: number[]): string {
  return `${pcts.join(" / ")}%`;
}
