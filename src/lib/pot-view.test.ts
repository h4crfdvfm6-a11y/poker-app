import assert from "node:assert/strict";
import test from "node:test";
import { applyAction, potLimitMaxTo, publicPot, startHand, type EngineState } from "./poker/engine";
import { potBetTo, potView } from "./pot-view";

const deal = (gameType: "NLH" | "PLO", stacks: number[]) =>
  startHand(
    stacks.map((stack, i) => ({ seat: i + 1, memberId: `m${i + 1}`, name: `P${i + 1}`, stack })),
    { handNo: 1, button: 1, sb: 25, bb: 50, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType },
  );
/** The numbers the table page works out from what the server sends. */
const shown = (s: EngineState) => potView(publicPot(s), s.seats.map((x) => x.bet));
const paidIn = (s: EngineState) => s.seats.reduce((sum, x) => sum + x.contributed, 0);

test("the blinds are counted once, and the middle is empty before the flop", () => {
  const s = deal("NLH", [5000, 5000, 5000]);
  assert.deepEqual(shown(s), { total: 75, middle: 0 });
});

test("the total is what players paid in, on every street and with a side pot", () => {
  const s = deal("NLH", [5000, 300, 5000]);
  applyAction(s, 1, "raise", 400);
  assert.deepEqual(shown(s), { total: 475, middle: 0 });
  applyAction(s, 2, "allin");
  applyAction(s, 3, "call");
  assert.equal(s.street, "flop");
  assert.deepEqual(shown(s), { total: 1100, middle: 1100 });
  applyAction(s, 3, "bet", 200);
  assert.deepEqual(shown(s), { total: 1300, middle: 1100 });
  assert.equal(shown(s).total, paidIn(s));
  applyAction(s, 1, "call");
  assert.deepEqual(shown(s), { total: 1500, middle: 1500 });
});

test("a pot button in Omaha is exactly the most the server allows", () => {
  const s = deal("PLO", [5000, 5000, 5000]);
  const pot = () => {
    const me = s.seats.find((x) => x.seat === s.toAct)!;
    const to = potBetTo(1, shown(s).total, s.currentBet, me.bet);
    assert.equal(to, potLimitMaxTo(s, me.seat));
    return to;
  };
  assert.equal(pot(), 175); // call 50 into 75 makes 125 on top of the 50
  applyAction(s, s.toAct!, "raise", 175);
  pot();
  applyAction(s, s.toAct!, "call");
  applyAction(s, s.toAct!, "call");
  assert.equal(pot(), 525); // first to bet on the flop: the pot
  assert.equal(potBetTo(0.5, shown(s).total, 0, 0), 263);
});

test("nothing in the pot, and pennies", () => {
  assert.deepEqual(potView(0, []), { total: 0, middle: 0 });
  assert.deepEqual(potView(0.3, [0.1, 0.1]), { total: 0.3, middle: 0.1 });
});
