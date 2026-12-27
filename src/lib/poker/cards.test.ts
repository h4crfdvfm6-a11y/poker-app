import assert from "node:assert/strict";
import { test } from "node:test";
import { cardId, freshDeck, shortDeck, shuffle } from "./cards";
import { startHand } from "./engine";
import { startOfcHand } from "./ofc";

function ids(cards: { r: number; s: number }[]) {
  return cards.map(cardId).sort();
}

function assertPermutation(original: { r: number; s: number }[], shuffled: { r: number; s: number }[]) {
  assert.equal(shuffled.length, original.length);
  assert.deepEqual(ids(shuffled), ids(original));
  assert.equal(new Set(shuffled.map(cardId)).size, original.length);
}

test("injected Fisher-Yates sequence produces a known permutation", () => {
  const draws = [0, 0, 0];
  let n = 0;
  const shuffled = shuffle(["A", "B", "C", "D"], () => draws[n++]!);
  assert.deepEqual(shuffled, ["B", "C", "D", "A"]);
  assert.equal(n, 3);
});

test("shuffle does not mutate the input and keeps every item once", () => {
  const deck = freshDeck();
  const copy = deck.map((c) => ({ ...c }));
  const shuffled = shuffle(deck);
  assert.deepEqual(deck, copy);
  assertPermutation(freshDeck(), shuffled);
});

test("cryptographic shuffles of 52-card and 36-card decks stay complete", () => {
  for (let i = 0; i < 20_000; i++) {
    assertPermutation(freshDeck(), shuffle(freshDeck()));
    assertPermutation(shortDeck(), shuffle(shortDeck()));
  }
});

test("Hold'em, Short Deck and Omaha deals use a complete shuffled deck", () => {
  const seats = [0, 1, 2].map((seat) => ({
    seat,
    memberId: `p${seat}`,
    name: `P${seat}`,
    stack: 1000,
  }));
  const opts = {
    handNo: 1,
    button: 0,
    sb: 10,
    bb: 20,
    rakePercent: 0,
    rakeCapBb: 0,
    bbjpEnabled: false,
    bbjpTrigger: "AAAKK",
  };
  for (const gameType of ["NLH", "SHORT_DECK", "PLO"] as const) {
    const state = startHand(seats, { ...opts, gameType });
    const dealt = [...state.deck, ...state.board, ...state.seats.flatMap((s) => s.hole)];
    const expected = gameType === "SHORT_DECK" ? shortDeck() : freshDeck();
    assertPermutation(expected, dealt);
  }
});

test("Open Face Chinese uses the same complete shuffle", () => {
  const state = startOfcHand(
    [
      { seat: 0, memberId: "a", name: "A", stack: 5000 },
      { seat: 1, memberId: "b", name: "B", stack: 5000 },
    ],
    { handNo: 1, button: 0, unit: 100 },
  );
  const dealt = [...state.deck, ...state.draft, ...state.seats.flatMap((s) => [...s.front, ...s.middle, ...s.back])];
  assertPermutation(freshDeck(), dealt);
});

test("a failing random draw stops the shuffle", () => {
  assert.throws(
    () =>
      shuffle(freshDeck(), () => {
        throw new Error("rng failed");
      }),
    /rng failed/,
  );
});
