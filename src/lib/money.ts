/**
 * Club chips: a plain number, e.g. 1,250 or -40. They are play chips with no value,
 * so never add a £ or any other money sign. (The name is from when they had one.)
 * Tournament chips are just numbers — use plainChips for those.
 */
export function gbp(v: string | number | null | undefined) {
  const n = Number(v) || 0;
  const s = Math.abs(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
  return `${n < 0 ? "-" : ""}${s}`;
}

/** Tournament chips: a plain number. */
export function plainChips(v: string | number | null | undefined) {
  return (Number(v) || 0).toLocaleString("en-GB", { maximumFractionDigits: 2 });
}
