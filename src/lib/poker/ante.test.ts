import assert from "node:assert/strict";
import test from "node:test";
import { applyAction, potLimitMaxTo, publicPot, startHand, type EngineState } from "./engine";
import { handFlags, isCompleteHand } from "./hand-stats";
import { applyStraddles } from "./straddle";
import { legalActions } from "../table-play";
import { handLine } from "../chip-lines";
import { gbp } from "../money";
import type { GameType } from "./variants";

process.env.DATABASE_URL = "";

const base = {
  handNo: 1,
  button: 1,
  sb: 1,
  bb: 2,
  rakePercent: 0,
  rakeCapBb: 0,
  bbjpEnabled: false,
  bbjpTrigger: "AAAKK",
};
const seats = (...stacks: number[]) =>
  stacks.map((stack, i) => ({ seat: i + 1, memberId: `m${i + 1}`, name: `P${i + 1}`, stack }));
const cents = (n: number) => Math.round(n * 100);

/** Every chip in play, in cents. */
function chips(state: EngineState) {
  const stacks = state.seats.reduce((a, s) => a + cents(s.stack), 0);
  return state.street === "showdown"
    ? stacks + cents(state.result?.rake ?? 0) + cents(state.result?.bbjpFee ?? 0)
    : stacks + state.seats.reduce((a, s) => a + cents(s.contributed), 0);
}

test("the ante is in the pot at once and does not change the price to call", () => {
  // P1 button, P2 small blind, P3 big blind
  const state = startHand(seats(100, 100, 100), { ...base, ante: 5 });
  assert.equal(state.street, "preflop");
  assert.equal(publicPot(state), 18);
  assert.equal(state.currentBet, 2);
  assert.deepEqual(state.seats.map((s) => s.bet), [0, 1, 2]);
  assert.deepEqual(state.seats.map((s) => s.stack), [95, 94, 93]);
  assert.equal(state.toAct, 1);
  assert.equal(legalActions(state, 1).actions.find((a) => a.type === "call")?.amount, 2);

  // everyone folds: the big blind wins the antes and blinds, and nothing goes missing
  applyAction(state, 1, "fold");
  applyAction(state, 2, "fold");
  assert.equal(state.street as string, "showdown");
  assert.deepEqual(state.seats.map((s) => s.stack), [95, 94, 111]);
});

test("no ante: the hand is exactly as before", () => {
  const state = startHand(seats(100, 100, 100), { ...base, ante: 0 });
  assert.equal(publicPot(state), 3);
  assert.deepEqual(state.pots, []);
  assert.ok(!state.history!.some((e) => e.kind === "ante"));
});

test("a short stack posts its blind first and can win only what it covered", () => {
  // P3, the big blind, has 4: 2 for the blind and 2 of the 5 ante
  const state = startHand(seats(100, 100, 4), { ...base, ante: 5 });
  const short = state.seats[2]!;
  assert.deepEqual([short.stack, short.bet, short.contributed, short.allIn], [0, 2, 4, true]);
  assert.equal(state.currentBet, 2);
  applyAction(state, 1, "call");
  applyAction(state, 2, "call");
  // 4 from each player in the main pot, the other 3 from P1 and P2 on the side
  assert.deepEqual(state.pots, [
    { amount: 12, eligible: [1, 2, 3] },
    { amount: 6, eligible: [1, 2] },
  ]);
  assert.equal(chips(state), 20400);
});

test("everyone all-in from the ante runs straight to the end", () => {
  const state = startHand(seats(3, 3, 3), { ...base, ante: 5 });
  assert.equal(state.street, "showdown");
  assert.equal(state.board.length, 5);
  assert.equal(chips(state), 900);
});

test("pot-limit bets count the antes", () => {
  const without = startHand(seats(500, 500, 500), { ...base, gameType: "PLO" });
  const withAnte = startHand(seats(500, 500, 500), { ...base, gameType: "PLO", ante: 5 });
  assert.equal(potLimitMaxTo(withAnte, 1) - potLimitMaxTo(without, 1), 15);
});

test("straddles still work, and an ante is not counted as choosing to play", () => {
  const state = applyStraddles(startHand(seats(100, 100, 100, 100), { ...base, ante: 1 }), {
    straddle: true,
    mississippi: false,
    straddleSeats: [4],
    mississippiSeats: [],
  });
  assert.equal(state.currentBet, 4);
  assert.equal(state.toAct, 1);
  assert.equal(publicPot(state), 11);
  while (state.street !== "showdown") applyAction(state, state.toAct!, "fold");
  assert.equal(chips(state), 40000);
  assert.ok(isCompleteHand({ complete: true, events: state.history! }));
  assert.equal(handFlags(state.history!, "m4")?.vpip, false);
});

test("bomb pots and cucurucho use their own ante only", () => {
  const bomb = startHand(seats(100, 100, 100), { ...base, ante: 5, bombAnte: 4 });
  assert.equal(publicPot(bomb), 12);
  const cucurucho = startHand(seats(100, 100, 100), { ...base, ante: 5, cucuruchoAnte: 10 });
  assert.equal(publicPot(cucurucho), 30);
});

test("the ante line shows the chip sign", () => {
  assert.equal(handLine("Ante 5 · pot +15"), `Ante ${gbp(5)} · pot +${gbp(15)}`);
  assert.equal(handLine("Ante Up calls 3"), `Ante Up calls ${gbp(3)}`);
});

test("5,000 random hands with antes: no chip is made or lost", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)]!;
  const games: GameType[] = ["NLH", "PLO", "PLO_HILO", "SHORT_DECK", "AOF_NLH"];
  for (let n = 0; n < 5000; n++) {
    const stacks = Array.from({ length: 2 + Math.floor(rnd() * 5) }, () => cents(0.5 + rnd() * (rnd() < 0.5 ? 8 : 200)) / 100);
    const state = startHand(seats(...stacks), {
      ...base,
      handNo: n,
      button: 1 + Math.floor(rnd() * stacks.length),
      gameType: pick(games),
      ante: pick([0.25, 1, 2, 5]),
      squidAnte: 0,
      rakePercent: 5,
      rakeCapBb: 3,
    });
    const start = stacks.reduce((a, s) => a + cents(s), 0);
    let guard = 0;
    while (state.street !== "showdown") {
      assert.ok(state.toAct != null && guard++ < 200, `hand ${n} is stuck`);
      const { actions, sizing } = legalActions(state, state.toAct);
      const act = pick(actions);
      applyAction(state, state.toAct, act.type, act.type === "bet" || act.type === "raise" ? sizing!.min : (act.amount ?? 0));
      assert.equal(chips(state), start, `hand ${n} after ${act.type}`);
    }
    assert.ok(state.seats.every((s) => s.stack >= 0));
  }
});
