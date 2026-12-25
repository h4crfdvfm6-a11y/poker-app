// Plays thousands of random hands in every ring game and checks the money always adds up:
// no chips made or lost, nobody below zero, no card dealt twice, every hand finishes,
// and an uncalled bet goes back to its owner without rake.
import test from "node:test";
import assert from "node:assert/strict";
import { applyAction, potLimitMaxTo, startHand, type EngineState } from "./engine";
import { cardId, parseCard } from "./cards";
import { isAllInOrFold, isPotLimit, maxSeatsFor, type GameType } from "./variants";

const GAMES: GameType[] = ["NLH", "PLO", "PLO5", "PLO6", "PLO_HILO", "SHORT_DECK", "AOF_NLH", "AOF_PLO", "BOMB_NLH"];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const cents = (n: number) => Math.round(n * 100) / 100;

function randomAction(state: EngineState, r: () => number): [string, number] {
  const seat = state.seats.find((s) => s.seat === state.toAct)!;
  const toCall = Math.max(0, state.currentBet - seat.bet);
  if (isAllInOrFold(state.gameType)) return r() < 0.5 ? ["fold", 0] : ["allin", 0];
  if (state.cucurucho) {
    if (state.currentBet === 0) return r() < 0.3 ? ["fold", 0] : seat.stack > 0 ? ["bet", 0] : ["fold", 0];
    return r() < 0.4 ? ["fold", 0] : ["call", 0];
  }
  const x = r();
  if (x < 0.15) return toCall > 0 ? ["fold", 0] : ["check", 0];
  if (x < 0.55) return toCall > 0 ? ["call", 0] : ["check", 0];
  if (x < 0.62) return ["allin", 0];
  // bet / raise to a random legal size
  const maxTo = isPotLimit(state.gameType) ? potLimitMaxTo(state, seat.seat) : seat.bet + seat.stack;
  const minTo = state.currentBet > 0 ? state.currentBet + state.minRaise : state.bb;
  if (minTo >= seat.bet + seat.stack || minTo > maxTo) return toCall > 0 ? ["call", 0] : ["check", 0];
  const to = cents(minTo + (maxTo - minTo) * r() * r());
  return [state.currentBet > 0 ? "raise" : "bet", Math.max(minTo, Math.min(maxTo, to))];
}

function playOne(seed: number, game: GameType, cucuruchoAnte = 0) {
  const r = rng(seed);
  const n = 2 + Math.floor(r() * (maxSeatsFor(game) - 1));
  const bb = [1, 2, 0.5, 0.2][Math.floor(r() * 4)]!;
  const seats = Array.from({ length: n }, (_, i) => ({
    seat: i + 1,
    memberId: `m${i}`,
    name: `P${i}`,
    // some short stacks so side pots happen a lot
    stack: cents(r() < 0.35 ? bb * (0.3 + r() * 8) : bb * (20 + r() * 200)),
  }));
  const before = seats.reduce((a, s) => a + s.stack, 0);
  const state = startHand(seats, {
    handNo: seed,
    button: 1 + Math.floor(r() * n),
    sb: cents(bb / 2),
    bb,
    rakePercent: [0, 5, 10][Math.floor(r() * 3)]!,
    rakeCapBb: 3,
    bbjpEnabled: r() < 0.5,
    bbjpTrigger: "AAAKK",
    bbjpRakeShare: 25,
    gameType: game,
    cucuruchoAnte,
  });
  const ids = [...state.board, ...state.seats.flatMap((s) => s.hole)].map(cardId);
  assert.equal(new Set(ids).size, ids.length, "card dealt twice");
  let steps = 0;
  while (state.street !== "showdown" && state.street !== "waiting") {
    assert.ok(state.toAct != null, `seed ${seed} ${game}: nobody to act on ${state.street}`);
    const [type, amount] = randomAction(state, r);
    applyAction(state, state.toAct!, type as never, amount);
    assert.ok(++steps < 400, `seed ${seed} ${game}: hand never ends`);
  }
  if (state.street === "waiting") return;
  const res = state.result!;
  assert.ok(res, "no result");
  for (const s of state.seats) {
    assert.ok(s.stack >= 0, `seed ${seed} ${game}: negative stack ${s.stack}`);
    assert.equal(cents(s.stack), Math.round(s.stack * 100) / 100);
  }
  const after = state.seats.reduce((a, s) => a + s.stack, 0);
  assert.ok(
    Math.abs(before - (after + res.rake + res.bbjpFee)) < 0.001,
    `seed ${seed} ${game}: chips don't add up (${before} vs ${after} + ${res.rake} + ${res.bbjpFee})`,
  );
  const all = [...state.board, ...state.seats.flatMap((s) => s.hole)].map(cardId);
  assert.equal(new Set(all).size, all.length, "card dealt twice");
  // Nobody pays rake on chips nobody called: the biggest contribution never beats the next one.
  const contrib = state.seats.map((s) => s.contributed).sort((a, b) => b - a);
  assert.ok(contrib[0]! - (contrib[1] ?? 0) < 0.001, `seed ${seed} ${game}: uncalled bet not returned`);
}

test("random hands in every game: chips always add up", () => {
  let seed = 1;
  for (const game of GAMES) for (let i = 0; i < 1500; i++) playOne(seed++, game);
});

test("random Cucurucho hands: chips always add up", () => {
  for (let i = 0; i < 1500; i++) playOne(50000 + i, "NLH", 1);
});

const base = { handNo: 1, sb: 1, bb: 2, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, bbjpTrigger: "AAAKK", bbjpRakeShare: 25 };

test("everyone folds to a raise: raiser gets the uncalled raise back, no rake on it", () => {
  const s = startHand(
    [1, 2, 3].map((n) => ({ seat: n, memberId: `m${n}`, name: `P${n}`, stack: 100 })),
    { ...base, button: 1 },
  );
  // button (seat 1) acts first three-handed
  applyAction(s, 1, "raise", 20);
  applyAction(s, 2, "fold");
  applyAction(s, 3, "fold");
  const p1 = s.seats.find((x) => x.seat === 1)!;
  // 18 of the raise was never called: pot is SB 1 + BB 2 + 2 matched = 5.
  // The hand ended before the flop, so no rake is taken.
  assert.equal(s.result!.winners[0]!.seat, 1);
  assert.ok(p1.stack > 100, "raiser wins the blinds");
  assert.equal(s.result!.rake, 0);
  assert.equal(s.result!.bbjpFee, 0);
});

test("short all-in: the extra bet over the all-in comes back untouched", () => {
  const s = startHand(
    [
      { seat: 1, memberId: "a", name: "A", stack: 500 },
      { seat: 2, memberId: "b", name: "B", stack: 30 },
    ],
    { ...base, button: 1 },
  );
  // heads-up: button = SB acts first
  applyAction(s, 1, "raise", 200);
  applyAction(s, 2, "allin");
  // B all-in for 30 total; A's extra 170 must come back before the showdown
  assert.equal(s.street, "showdown");
  const a = s.seats.find((x) => x.seat === 1)!;
  const b = s.seats.find((x) => x.seat === 2)!;
  assert.ok(Math.abs(a.stack + b.stack + s.result!.rake - 530) < 1e-9);
  assert.ok(s.result!.rake <= 3 + 1e-9, "rake only on the 60 called pot");
  assert.equal(s.seats.reduce((m, x) => Math.max(m, x.contributed), 0), 30);
});

test("three-way all-in with two side pots pays each pot to the right players", () => {
  for (let k = 0; k < 300; k++) {
    const s = startHand(
      [
        { seat: 1, memberId: "a", name: "A", stack: 10 },
        { seat: 2, memberId: "b", name: "B", stack: 40 },
        { seat: 3, memberId: "c", name: "C", stack: 100 },
      ],
      { ...base, rakePercent: 0, handNo: k, button: 3 },
    );
    // seat 1 is first to act after the blinds (3 = button, 1 = SB, 2 = BB) -> button acts first
    let guard = 0;
    while (s.street !== "showdown") {
      applyAction(s, s.toAct!, "allin");
      assert.ok(++guard < 10);
    }
    const pay = new Map(s.result!.winners.map((w) => [w.seat, w.amount]));
    // A can win at most 3 × 10, B at most 30 + 2 × 30, C keeps at least its unmatched 60
    assert.ok((pay.get(1) ?? 0) <= 30 + 1e-9);
    assert.ok((pay.get(2) ?? 0) <= 90 + 1e-9);
    const total = s.seats.reduce((a, x) => a + x.stack, 0);
    assert.ok(Math.abs(total - 150) < 1e-9);
    assert.ok(s.seats.find((x) => x.seat === 3)!.stack >= 60 - 1e-9);
  }
});

test("split pot with odd pennies: nothing lost, shares differ by at most a penny", () => {
  const s = startHand(
    [1, 2, 3].map((n) => ({ seat: n, memberId: `m${n}`, name: `P${n}`, stack: 10.01 })),
    { ...base, sb: 0.01, bb: 0.02, rakePercent: 0, button: 1 },
  );
  // Royal flush on the board, so all three tie. Deck pops from the end:
  // burn, flop ×3, burn, turn, burn, river.
  const hole = ["2c", "3d", "4c", "5d", "7c", "8d"].map(parseCard);
  s.seats.forEach((x, i) => (x.hole = [hole[i * 2]!, hole[i * 2 + 1]!]));
  s.deck = ["As", "9h", "Ks", "9c", "Qs", "Js", "Ts", "9d"].map(parseCard);
  while (s.street !== "showdown") applyAction(s, s.toAct!, "allin");
  const total = s.seats.reduce((a, x) => a + x.stack, 0);
  assert.ok(Math.abs(total - 30.03) < 1e-9, `total ${total}`);
  const amounts = s.result!.winners.map((w) => w.amount);
  assert.equal(amounts.length, 3);
  assert.ok(Math.max(...amounts) - Math.min(...amounts) <= 0.010001, amounts.join(","));
});
