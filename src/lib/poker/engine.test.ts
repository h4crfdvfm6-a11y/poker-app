import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAction, foldSeatNow, startHand, type EngineState } from "./engine";

function chips(state: EngineState) {
  const stacks = state.seats.reduce((sum, seat) => sum + seat.stack + seat.bet, 0);
  const pots = state.street === "showdown" ? 0 : state.pots.reduce((sum, pot) => sum + pot.amount, 0);
  return Math.round((stacks + pots + (state.result?.rake ?? 0) + (state.result?.bbjpFee ?? 0)) * 100) / 100;
}

function hand(stacks: number[], rakePercent = 0, rakeCapBb = 0) {
  return startHand(
    stacks.map((stack, seat) => ({
      seat,
      memberId: `p${seat}`,
      name: `P${seat}`,
      stack,
      isBot: false,
      sittingOut: false,
    })),
    {
      handNo: 1,
      button: 0,
      sb: 10,
      bb: 20,
      rakePercent,
      rakeCapBb,
      bbjpEnabled: false,
      bbjpTrigger: "AAAKK",
      gameType: "NLH",
    },
  );
}

test("bomb pot all-in antes run out to showdown", () => {
  const state = startHand(
    [
      {
        seat: 0,
        memberId: "a",
        name: "A",
        stack: 50,
        isBot: false,
        sittingOut: false,
      },
      {
        seat: 1,
        memberId: "b",
        name: "B",
        stack: 50,
        isBot: true,
        sittingOut: false,
      },
    ],
    {
      handNo: 1,
      button: 0,
      sb: 25,
      bb: 50,
      rakePercent: 0,
      rakeCapBb: 0,
      bbjpEnabled: false,
      bbjpTrigger: "AAAKK",
      gameType: "BOMB_NLH",
    },
  );
  assert.equal(state.street, "showdown");
  assert.ok(state.result);
  assert.equal(state.board.length, 5);
  assert.equal(state.toAct, null);
});

test("bomb pot with chips left starts on flop", () => {
  const state = startHand(
    [
      {
        seat: 0,
        memberId: "a",
        name: "A",
        stack: 500,
        isBot: false,
        sittingOut: false,
      },
      {
        seat: 1,
        memberId: "b",
        name: "B",
        stack: 500,
        isBot: true,
        sittingOut: false,
      },
    ],
    {
      handNo: 2,
      button: 0,
      sb: 25,
      bb: 50,
      rakePercent: 0,
      rakeCapBb: 0,
      bbjpEnabled: false,
      bbjpTrigger: "AAAKK",
      gameType: "BOMB_NLH",
    },
  );
  assert.equal(state.street, "flop");
  assert.equal(state.board.length, 3);
  assert.ok(state.toAct != null);
  assert.equal(state.result, null);
});

test("short all-in raise then a fold keeps every chip", () => {
  let state = hand([40, 400]);
  assert.equal(chips(state), 440);
  state = applyAction(state, state.toAct!, "allin");
  state = applyAction(state, state.toAct!, "raise", 200);
  assert.equal(state.street, "showdown");
  assert.equal(chips(state), 440);
});

test("three-way cover fold cannot delete the uncalled raise", () => {
  let state = hand([40, 400, 400]);
  const start = chips(state);
  state = applyAction(state, state.toAct!, "allin");
  // whoever can still raise puts in more than the short stack
  if (state.toAct != null && state.street !== "showdown") {
    state = applyAction(state, state.toAct, "raise", 200);
  }
  if (state.toAct != null && state.street !== "showdown") {
    state = applyAction(state, state.toAct, "fold");
  }
  assert.equal(chips(state), start);
});

test("a raise that is not a number is rejected", () => {
  const state = hand([400, 400]);
  assert.throws(() => applyAction(state, state.toAct!, "raise", Number("abc")), /Bad bet size/);
  assert.equal(state.seats.every((seat) => Number.isFinite(seat.stack)), true);
});

test("a short all-in does not reopen betting", () => {
  let state = hand([500, 500, 130]);
  // button, then the next seats, until the short stack can shove over a raise
  state = applyAction(state, state.toAct!, "raise", 100);
  const raiser = state.lastAggressor;
  if (state.toAct != null) state = applyAction(state, state.toAct, "call");
  assert.equal(state.toAct, 2);
  state = applyAction(state, 2, "allin");
  assert.equal(state.currentBet, 130);
  assert.equal(state.toAct, raiser);
  const before = state.seats.find((seat) => seat.seat === raiser)!.stack;
  state = applyAction(state, raiser!, "raise", 300);
  const after = state.seats.find((seat) => seat.seat === raiser)!;
  assert.equal(after.bet, 130);
  assert.equal(before - after.stack, 30);
  if (state.toAct != null && state.street === "preflop") {
    state = applyAction(state, state.toAct, "call");
  }
  assert.equal(state.street, "flop");
});

test("a player can fold out of turn and the hand ends when one player remains", () => {
  const state = hand([1000, 1000]);
  const other = state.seats.find((seat) => seat.seat !== state.toAct)!;
  const start = chips(state);
  foldSeatNow(state, other.seat);
  assert.equal(state.street, "showdown");
  assert.equal(other.folded, true);
  assert.equal(chips(state), start);
});

test("rake cap applies once to the whole hand", () => {
  let state = hand([100, 200, 400], 10, 3);
  const start = chips(state);
  while (state.street !== "showdown" && state.toAct != null) {
    const seat = state.seats.find((s) => s.seat === state.toAct)!;
    const toCall = state.currentBet - seat.bet;
    state = applyAction(state, seat.seat, toCall > 0 ? "call" : "check");
    if (state.street !== "preflop" && state.street !== "showdown") {
      // get chips in: shove when someone can
      if (state.toAct != null) state = applyAction(state, state.toAct, "allin");
    }
  }
  assert.ok(state.result);
  assert.ok((state.result?.rake ?? 0) <= 60);
  assert.equal(chips(state), start);
});
