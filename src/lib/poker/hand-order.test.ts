import assert from "node:assert/strict";
import test from "node:test";
import { sortHoleIds } from "./hand-order";

void test("Omaha hands show high to low; Hold'em and hidden cards stay as dealt", () => {
  assert.deepEqual(sortHoleIds(["5d", "Ah", "Tc", "Ks"]), ["Ah", "Ks", "Tc", "5d"]);
  assert.deepEqual(sortHoleIds(["2c", "2s", "9h", "Qd", "Jh"]), ["Qd", "Jh", "9h", "2s", "2c"]);
  assert.deepEqual(sortHoleIds(["5d", "Ah"]), ["5d", "Ah"]);
  assert.deepEqual(sortHoleIds(["xx", "xx", "xx", "xx"]), ["xx", "xx", "xx", "xx"]);
});

void test("orderHands sorts every shown Omaha hand in a view, not OFC", async () => {
  const { orderHands } = await import("./hand-order");
  const view = { hand: { mode: "holdem", seats: [{ hole: ["3c", "Kd", "9s", "Ah"] }, { hole: ["xx", "xx", "xx", "xx"] }] } };
  orderHands(view);
  assert.deepEqual(view.hand.seats[0]!.hole, ["Ah", "Kd", "9s", "3c"]);
  const ofc = { hand: { mode: "ofc", seats: [{ hole: ["3c", "Kd", "9s", "Ah"] }] } };
  orderHands(ofc);
  assert.deepEqual(ofc.hand.seats[0]!.hole, ["3c", "Kd", "9s", "Ah"]);
  assert.equal(orderHands(null), null);
});
