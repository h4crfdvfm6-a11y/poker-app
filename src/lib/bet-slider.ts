/**
 * The bet slider in whole steps, with the last step always exactly the most you
 * can bet. A plain slider stops at the last full step, so a stack with part of a
 * chip (10,175.53) could never be bet in full. No database code: used by the table page.
 */
export function betSteps(min: number, max: number, step: number): number {
  return max > min ? Math.ceil((max - min) / step - 1e-9) : 0;
}

/** The amount at a position of the slider. */
export function betAt(position: number, min: number, max: number, step: number): number {
  if (position >= betSteps(min, max, step)) return max;
  return Math.round((min + Math.max(0, position) * step) * 100) / 100;
}

/** Where an amount sits on the slider. The top is only for the full amount. */
export function betPosition(amount: number, min: number, max: number, step: number): number {
  const top = betSteps(min, max, step);
  if (amount >= max) return top;
  return Math.max(0, Math.min(top - 1, Math.round((amount - min) / step)));
}

/**
 * What the bet button says. ALL-IN when the amount is every chip you have; POT when
 * it is the most a pot-limit game allows and you have more.
 */
export function betName(amount: number, max: number, allIn: number | undefined, kind: "bet" | "raise") {
  if (allIn !== undefined && amount >= allIn) return "ALL-IN";
  if (allIn !== undefined && amount >= max) return "POT";
  return kind === "bet" ? "BET" : "RAISE TO";
}
