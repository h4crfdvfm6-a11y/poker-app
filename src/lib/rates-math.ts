/**
 * Pure rate maths for My Data (no database here, so tests can load it).
 */

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Share of finished tournaments that paid (0–100), or null with no finishes. */
export function itmPercent(finished: number, paid: number): number | null {
  if (finished <= 0) return null;
  return round1((paid / finished) * 100);
}

/** Return on money staked (0–…, e.g. -12.5 means you got back 87.5%), or null with nothing staked. */
export function roiPercent(staked: number, returned: number): number | null {
  if (staked <= 0) return null;
  return round1(((returned - staked) / staked) * 100);
}

/** Big blinds won per 100 hands, from the sum of (net ÷ big blind) over hands. */
export function bbPer100(bbResult: number, hands: number): number | null {
  if (hands <= 0) return null;
  return Math.round((bbResult / hands) * 10000) / 100;
}
