import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAction, startHand, type EngineState } from "./engine";

function table(stacks: number[]): EngineState {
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
      handNo: 7,
      button: 0,
      sb: 10,
      bb: 20,
      rakePercent: 0,
      rakeCapBb: 0,
      bbjpEnabled: false,
      bbjpTrigger: "AAAKK",
      gameType: "NLH",
    },
  );
}

/**
 * Plays a long hand: on every street the first nine actions bet or raise by 20,
 * then everyone calls, so the hand runs well past 41 actions. Returns how many were taken.
 */
function callDown(state: EngineState, limit = 500): number {
  let taken = 0;
  let street = state.street;
  let aggressive = 0;
  while (state.street !== "showdown" && state.street !== "waiting" && state.toAct != null && taken < limit) {
    if (state.street !== street) {
      street = state.street;
      aggressive = 0;
    }
    const seat = state.seats.find((s) => s.seat === state.toAct)!;
    const toCall = state.currentBet - seat.bet;
    if (aggressive < 9) {
      aggressive += 1;
      applyAction(state, seat.seat, state.currentBet > 0 ? "raise" : "bet", state.currentBet + state.minRaise);
    } else {
      applyAction(state, seat.seat, toCall > 0 ? "call" : "check");
    }
    taken += 1;
  }
  return taken;
}

test("start stacks and blinds are recorded before any action", () => {
  const state = table([1000, 1000, 1000]);
  assert.deepEqual(state.startStacks, [
    { seat: 0, memberId: "p0", stack: 1000 },
    { seat: 1, memberId: "p1", stack: 1000 },
    { seat: 2, memberId: "p2", stack: 1000 },
  ]);
  const blinds = state.history!.filter((e) => e.kind === "blind");
  assert.equal(blinds.length, 2);
  assert.deepEqual(
    blinds.map((e) => [e.seat, e.memberId, e.amount, e.street]),
    [
      [1, "p1", 10, "preflop"],
      [2, "p2", 20, "preflop"],
    ],
  );
  assert.equal(state.history![0]!.n, 0);
});

test("every action is recorded in order with kind, amount and pot after it", () => {
  const state = table([1000, 1000, 1000]);
  applyAction(state, 0, "raise", 60); // seat 0 raises to 60
  applyAction(state, 1, "call");
  applyAction(state, 2, "fold");
  const actions = state.history!.filter((e) => e.kind !== "blind");
  assert.deepEqual(
    actions.map((e) => [e.n, e.seat, e.kind, e.amount, e.contributed]),
    [
      [2, 0, "raise", 60, 60],
      [3, 1, "call", 50, 60],
      [4, 2, "fold", 0, 20],
    ],
  );
  const last = state.history![state.history!.length - 1]!;
  assert.equal(last.pot, 140);
  assert.equal(state.history!.every((e, i) => e.n === i), true);
});

test("a hand of nine players keeps every action, including the first ones", () => {
  const state = table([1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000]);
  // one raise then everyone calls, check through each street
  applyAction(state, state.toAct!, "raise", 60);
  const more = callDown(state);
  const events = state.history!;
  assert.ok(more + 1 > 41, `hand should be longer than the old 41-entry log (got ${more + 1})`);
  assert.ok(events.length > 41, `history should keep more than 41 events (got ${events.length})`);
  assert.equal(events.filter((e) => e.kind !== "blind").length, more + 1);
  assert.equal(events[0]!.kind, "blind", "the first event is still there");
  assert.deepEqual(
    events.map((e) => e.n),
    events.map((_, i) => i),
  );
  // the final pot equals everything every seat put in
  const put = state.seats.reduce((a, s) => a + s.contributed, 0);
  assert.equal(events[events.length - 1]!.pot, Math.round(put * 100) / 100);
});

test("hands saved before history existed still play", () => {
  const state = table([1000, 1000]);
  delete state.history;
  delete state.startStacks;
  applyAction(state, state.toAct!, "call");
  assert.equal(state.history!.length, 1);
  assert.equal(state.history![0]!.kind, "call");
});
