import assert from "node:assert/strict";
import test from "node:test";
import { betAt, betName, betPosition, betSteps } from "./bet-slider";
import { legalActions } from "./legal-actions";
import { applyAction, startHand } from "./poker/engine";

void test("the top of the slider is every chip, also with part of a chip", () => {
  const top = betSteps(4, 10175.53, 1);
  assert.equal(betAt(top, 4, 10175.53, 1), 10175.53);
  assert.equal(betAt(top - 1, 4, 10175.53, 1), 10175);
  assert.equal(betAt(0, 4, 10175.53, 1), 4);
  assert.equal(betPosition(10175.53, 4, 10175.53, 1), top);
  assert.equal(betPosition(10175, 4, 10175.53, 1), top - 1);
  assert.equal(betPosition(4, 4, 10175.53, 1), 0);
  // a big step that doesn't divide evenly
  assert.equal(betAt(betSteps(200, 1550, 100), 200, 1550, 100), 1550);
  // only one amount possible
  assert.equal(betAt(betSteps(50, 50, 10), 50, 50, 10), 50);
  for (let i = 0; i <= 14; i++) assert.equal(betPosition(betAt(i, 200, 1550, 100), 200, 1550, 100), i);
});

function hand(gameType: "NLH" | "PLO", stack: number) {
  const seats = [0, 1, 2].map((seat) => ({ seat, memberId: `m${seat}`, name: `m${seat}`, stack, isBot: false, sittingOut: false }));
  return startHand(seats, { handNo: 1, button: 0, sb: 1, bb: 2, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAJJ", gameType });
}

void test("no-limit: the top of the slider says ALL-IN and puts every chip in", () => {
  const state = hand("NLH", 10175.53);
  const seat = state.toAct!;
  const { sizing, actions } = legalActions(state, seat);
  const allIn = actions.find((a) => a.type === "allin")!.amount!;
  const amount = betAt(betSteps(sizing!.min, sizing!.max, 1), sizing!.min, sizing!.max, 1);
  assert.equal(betName(amount, sizing!.max, allIn, sizing!.kind), "ALL-IN");
  assert.equal(betName(sizing!.min, sizing!.max, allIn, sizing!.kind), "RAISE TO");
  const me = applyAction(state, seat, "allin", allIn).seats.find((s) => s.seat === seat)!;
  assert.equal(me.stack, 0);
  assert.equal(me.allIn, true);
});

void test("pot-limit: the top is the pot with a big stack, and ALL-IN with a short one", () => {
  const name = (stack: number) => {
    const state = hand("PLO", stack);
    const { sizing, actions } = legalActions(state, state.toAct!);
    return betName(sizing!.max, sizing!.max, actions.find((a) => a.type === "allin")?.amount, sizing!.kind);
  };
  assert.equal(name(10175.53), "POT");
  assert.equal(name(6.5), "ALL-IN");
});
