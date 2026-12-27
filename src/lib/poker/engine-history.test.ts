import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAction, startHand, stampHistory, type EngineState } from "./engine";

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

test("uncalled chips handed back are recorded as a refund, with the amount", () => {
  const state = table([500, 500]);
  // p0 (button, SB) raises to 200; p1 folds, so the unmatched part comes back to p0
  applyAction(state, 0, "raise", 200);
  applyAction(state, 1, "fold");
  const refunds = (state.history ?? []).filter((e) => e.kind === "refund");
  assert.equal(refunds.length, 1);
  // the refund comes after the fold that caused it, and is the last event
  const log = state.history ?? [];
  assert.equal(log[log.length - 2]!.kind, "fold");
  assert.equal(log[log.length - 1]!.kind, "refund");
  assert.deepEqual(log.map((e) => e.n), log.map((_, i) => i));
  assert.equal(refunds[0]!.seat, 0);
  assert.equal(refunds[0]!.amount, 180); // p0 put in 200, the BB matched only 20
  assert.equal(refunds[0]!.memberId, "p0");
  // the fold keeps the pot from before the refund; the refund then shows the matched pot
  assert.equal(log[log.length - 2]!.pot, 220);
  assert.equal(log[log.length - 1]!.pot, 40);
});

test("stamps are applied only when the table code asks, and only once per event", () => {
  const state = table([500, 500, 500]);
  applyAction(state, 0, "call");
  applyAction(state, 1, "call");
  stampHistory(state, 1000);
  applyAction(state, 2, "check");
  stampHistory(state, 2000);
  const stamps = (state.history ?? []).map((e) => e.at);
  assert.deepEqual(stamps.slice(0, 3), [1000, 1000, 1000]); // blinds and p0's call, stamped at the first call
  assert.equal(stamps[stamps.length - 1], 2000);
});

test("squid chips are kept out of the main pot and reported separately", () => {
  const state = startHand(
    [0, 1, 2].map((seat) => ({ seat, memberId: `p${seat}`, name: `P${seat}`, stack: 500, isBot: false, sittingOut: false })),
    {
      handNo: 9,
      button: 0,
      sb: 10,
      bb: 20,
      rakePercent: 0,
      rakeCapBb: 0,
      bbjpEnabled: false,
      bbjpTrigger: "AAAKK",
      gameType: "NLH",
      squidAnte: 5,
    } as Parameters<typeof startHand>[1],
  );
  const squidEvents = (state.history ?? []).filter((e) => e.kind === "ante");
  assert.equal(squidEvents.length, 3);
  // each payment shows the running squid total, not the final one
  assert.deepEqual(squidEvents.map((e) => e.squidPot), [5, 10, 15]);
  assert.deepEqual(squidEvents.map((e) => e.amount), [5, 5, 5]);
  const last = state.history![state.history!.length - 1]!;
  // the main pot is blinds only: squid chips are not in it
  assert.equal(last.pot, 30);
});
