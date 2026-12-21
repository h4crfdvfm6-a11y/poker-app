import { test } from "node:test";
import assert from "node:assert/strict";
import { bbPer100, itmPercent, roiPercent } from "./rates-math";

test("ITM is the share of finishes that paid", () => {
  assert.equal(itmPercent(0, 0), null);
  assert.equal(itmPercent(4, 1), 25);
  assert.equal(itmPercent(3, 1), 33.3);
});

test("ROI compares returns with everything staked, rebuys included", () => {
  assert.equal(roiPercent(0, 0), null);
  assert.equal(roiPercent(10, 0), -100);
  assert.equal(roiPercent(10, 12.5), 25);
  assert.equal(roiPercent(20, 15), -25);
});

test("BB/100 is big blinds won per 100 hands", () => {
  assert.equal(bbPer100(0, 0), null);
  assert.equal(bbPer100(5, 100), 5);
  assert.equal(bbPer100(-2.5, 50), -5);
});
