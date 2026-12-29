import assert from "node:assert/strict";
import test from "node:test";
import { cardId } from "./cards";
import { applyAction, startHand, type EngineState } from "./engine";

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

function chips(state: EngineState) {
  if (state.street !== "showdown") {
    return Math.round(state.seats.reduce((sum, seat) => sum + seat.stack + seat.contributed, 0) * 100) / 100;
  }
  const stacks = state.seats.reduce((sum, seat) => sum + seat.stack, 0);
  return Math.round((stacks + (state.result?.rake ?? 0) + (state.result?.bbjpFee ?? 0)) * 100) / 100;
}

function seats(n: number, stack: number) {
  return Array.from({ length: n }, (_, i) => ({
    seat: i + 1,
    memberId: `m${i + 1}`,
    name: `P${i + 1}`,
    stack,
  }));
}

test("a scheduled bomb pot antes and starts on the flop", () => {
  const state = startHand(seats(2, 40), { ...base, bombAnte: 4 });
  assert.equal(state.street, "flop");
  assert.equal(state.board.length, 3);
  assert.equal(chips(state), 80);
  assert.match(state.log.join("\n"), /BOMB/);
});

test("the existing bomb pot game still antes one big blind", () => {
  const state = startHand(seats(2, 40), { ...base, gameType: "BOMB_NLH" });
  assert.equal(state.street, "flop");
  assert.equal(state.seats.reduce((sum, s) => sum + s.contributed, 0), 4);
});

test("a bomb pot with a double board shows both flops at once", () => {
  const state = startHand(seats(2, 40), { ...base, bombAnte: 4, doubleBoard: true });
  assert.equal(state.street as string, "flop");
  assert.equal(state.board.length, 3);
  assert.equal(state.boards?.[1]?.length, 3);
});

test("a double board deals both boards street by street and splits the pot", () => {
  const state = startHand(seats(2, 40), { ...base, doubleBoard: true });
  assert.equal(state.street as string, "preflop");
  assert.equal(state.boards?.[1]?.length, 0);
  let guard = 0;
  while (state.street !== "showdown" && guard++ < 20) {
    if (state.toAct == null) break;
    const street: string = state.street;
    if (street === "flop") {
      assert.equal(state.board.length, 3);
      assert.equal(state.boards?.[1]?.length, 3);
    }
    if (street === "turn") {
      assert.equal(state.board.length, 4);
      assert.equal(state.boards?.[1]?.length, 4);
    }
    const seat = state.seats.find((s) => s.seat === state.toAct)!;
    applyAction(state, seat.seat, seat.bet < state.currentBet ? "call" : "check");
  }
  assert.equal(state.street, "showdown");
  assert.equal(state.boards?.length, 2);
  assert.equal(state.boards![0]!.length, 5);
  assert.equal(state.boards![1]!.length, 5);
  assert.notDeepEqual(state.boards![0]!.map(cardId), state.boards![1]!.map(cardId));
  assert.equal(chips(state), 80);
  const riverAt = state.log.findIndex((line) => line.startsWith("RIVER "));
  const secondRiver = state.log.findIndex((line, i) => i > riverAt && line.startsWith("Second board "));
  assert.ok(riverAt >= 0);
  assert.ok(secondRiver > riverAt);
  assert.equal(state.log[secondRiver]!.split(" ").length, 7);
});

test("a double-board hand is never offered a run more than once", () => {
  const state = startHand(seats(2, 2), { ...base, bombAnte: 2, doubleBoard: true, runMore: true });
  assert.equal(state.street, "showdown");
  assert.equal(state.runVote, undefined);
  assert.equal(state.boards?.length, 2);
  assert.equal(state.boards![1]!.length, 5);
});

test("PLO6 with six players still has cards for two boards", () => {
  const state = startHand(seats(6, 40), {
    ...base,
    gameType: "PLO6",
    doubleBoard: true,
    button: 1,
  });
  let guard = 0;
  while (state.street !== "showdown" && guard++ < 40) {
    if (state.toAct == null) break;
    const seat = state.seats.find((s) => s.seat === state.toAct)!;
    const call = seat.bet < state.currentBet;
    applyAction(state, seat.seat, call ? "call" : "check");
  }
  assert.equal(state.street, "showdown");
  assert.equal(state.boards?.length, 2);
  assert.equal(chips(state), 240);
});

test("stress: bomb pots and double boards keep every chip", () => {
  for (let i = 0; i < 30; i++) {
    const state = startHand(seats(3, 30), {
      ...base,
      handNo: i + 1,
      bombAnte: i % 2 === 0 ? 2 : 0,
      doubleBoard: true,
      rakePercent: 5,
      rakeCapBb: 3,
    });
    let guard = 0;
    while (state.street !== "showdown" && guard++ < 30) {
      if (state.toAct == null) break;
      const seat = state.seats.find((s) => s.seat === state.toAct)!;
      applyAction(state, seat.seat, seat.bet < state.currentBet ? "call" : "check");
    }
    assert.equal(state.street, "showdown", `hand ${i}`);
    assert.equal(chips(state), 90);
  }
});
