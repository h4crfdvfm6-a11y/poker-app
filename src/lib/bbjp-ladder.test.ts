import assert from "node:assert/strict";
import { test } from "node:test";
import { bbjpLadderBands, handFromBalance, ladderIndex } from "./bbjp-ladder";

test("online BBJP ladder follows the jackpot amount", () => {
  assert.equal(handFromBalance(0, 50), "AAAKK");
  assert.equal(handFromBalance(50, 50), "AAAKK");
  assert.equal(handFromBalance(50.01, 50), "AAAQQ");
  assert.equal(handFromBalance(100, 50), "AAAQQ");
  // 5% capped at 5bb online: 10 chips a level
  assert.equal(handFromBalance(25, 10), "AAAJJ");
  // carries on from a hand the admin picked when the jackpot held 3,000
  const k = ladderIndex("KKKAA");
  assert.equal(handFromBalance(3000, 50, k, 3000), "KKKAA");
  assert.equal(handFromBalance(3050, 50, k, 3000), "KKKAA");
  assert.equal(handFromBalance(3051, 50, k, 3000), "KKKQQ");
  // never goes past the bottom
  assert.equal(handFromBalance(1e9, 1), "22233");
  assert.equal(ladderIndex("AAA1010"), ladderIndex("AAATT"));
  assert.equal(bbjpLadderBands(10)[1]!.min, 10);
});
