/**
 * Shark Club's own chip sign (a shark fin rising from two waves). It is one private
 * letter, drawn by the "Shark Chip" font in src/app/chip-sign.css.
 * Chips are play chips with no value, so never use a real money sign such as the pound.
 */
export const CHIP_SIGN = "\uEC01";

/**
 * Club chips with the chip sign, for anything shown on a page. A minus goes first.
 * (The name is from when chips had a pound sign.)
 * Use chipWords in pop-up boxes and drop-down lists, which the phone draws itself.
 */
export function gbp(v: string | number | null | undefined) {
  const n = Number(v) || 0;
  const s = Math.abs(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
  return `${n < 0 ? "-" : ""}${CHIP_SIGN}${s}`;
}

/** Club chips in words, "1,250 chips": for places the phone draws, where the sign can't show. */
export function chipWords(v: string | number | null | undefined) {
  return `${plainChips(v)} chips`;
}

/** Tournament chips: a plain number. */
export function plainChips(v: string | number | null | undefined) {
  return (Number(v) || 0).toLocaleString("en-GB", { maximumFractionDigits: 2 });
}
