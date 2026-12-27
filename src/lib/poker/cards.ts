import { randomInt } from "node:crypto";

export type Card = { r: number; s: number }; // rank 2-14 (A=14), suit 0-3

const RANKS = "23456789TJQKA";
const SUITS = "cdhs";

export function cardId(c: Card): string {
  return `${RANKS[c.r - 2]}${SUITS[c.s]}`;
}

export function parseCard(id: string): Card {
  const r = RANKS.indexOf(id[0]!.toUpperCase());
  const s = SUITS.indexOf(id[1]!.toLowerCase());
  if (r < 0 || s < 0) throw new Error(`Bad card ${id}`);
  return { r: r + 2, s };
}

export function freshDeck(): Card[] {
  const deck: Card[] = [];
  for (let s = 0; s < 4; s++) {
    for (let r = 2; r <= 14; r++) deck.push({ r, s });
  }
  return deck;
}

/** Short Deck / 6+ : remove 2–5 (36-card deck). */
export function shortDeck(): Card[] {
  const deck: Card[] = [];
  for (let s = 0; s < 4; s++) {
    for (let r = 6; r <= 14; r++) deck.push({ r, s });
  }
  return deck;
}

/**
 * Fisher-Yates shuffle. Production draws use `crypto.randomInt`, which returns
 * a uniform integer in `[0, max)` with rejection of biased ranges. Pass `rnd`
 * only in tests that need a deterministic sequence. There is no Math.random
 * fallback: if the cryptographic draw throws, the shuffle fails.
 */
export function shuffle<T>(arr: T[], rnd?: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd ? Math.floor(rnd() * (i + 1)) : randomInt(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

