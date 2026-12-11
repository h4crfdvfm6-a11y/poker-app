const RANKS = "23456789TJQKA";
const SUITS = "shdc";

/**
 * Omaha hands (4–6 cards) are shown sorted high to low, for everyone at the
 * table. Hidden cards ("xx") and Hold'em hands keep their order.
 */
export function sortHoleIds(ids: string[]): string[] {
  if (ids.length < 4 || ids.some((c) => c === "xx")) return ids;
  return [...ids].sort((a, b) => {
    const byRank = RANKS.indexOf(b[0]!.toUpperCase()) - RANKS.indexOf(a[0]!.toUpperCase());
    return byRank || SUITS.indexOf(a[1]!) - SUITS.indexOf(b[1]!);
  });
}

/** Sort every shown Omaha hand in a table view (not OFC boards). */
export function orderHands<T>(view: T): T {
  const hand = (view as { hand?: { mode?: string; seats?: Array<{ hole?: string[] }> } | null } | null)?.hand;
  if (hand && hand.mode !== "ofc" && Array.isArray(hand.seats)) {
    for (const s of hand.seats) if (Array.isArray(s.hole)) s.hole = sortHoleIds(s.hole);
  }
  return view;
}
