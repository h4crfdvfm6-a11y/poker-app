/**
 * Club chips are shown as pounds (play money), e.g. £1,250 or -£40.
 * Tournament chips are just numbers — use plainChips for those.
 */
export function gbp(v: string | number | null | undefined) {
  const n = Number(v) || 0;
  const s = Math.abs(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
  return `${n < 0 ? "-" : ""}£${s}`;
}

/** Tournament chips: a plain number. */
export function plainChips(v: string | number | null | undefined) {
  return (Number(v) || 0).toLocaleString("en-GB", { maximumFractionDigits: 2 });
}
