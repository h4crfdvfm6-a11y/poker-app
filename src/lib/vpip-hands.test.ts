import assert from "node:assert/strict";
import test from "node:test";
import { historyPayload } from "./hand-history";
import { applyAction, startHand, stampHistory } from "./poker/engine";
import { loadVpipHands, vpipSample } from "./vpip-hands";
import type { SqlFn } from "./db";

void test("VPIP history loads once across seats/polls, then only the newly saved hand", async () => {
  const rows = Array.from({ length: 301 }, (_, i) => {
    const n = i + 1;
    const s = startHand(["raise", "fold", "call"].map((memberId, seat) => ({ seat, memberId, name: memberId, stack: 200, isBot: false, sittingOut: false })),
      { handNo: n, button: 0, sb: 1, bb: 2, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType: "NLH" });
    applyAction(s, 0, "raise", 6); applyAction(s, 1, "fold"); applyAction(s, 2, "call");
    while (s.toAct != null) applyAction(s, s.toAct, "check");
    stampHistory(s, 10000 + n);
    return { hand_no: n, created_at: new Date(10000 + n), history_json: historyPayload(s) };
  });
  let completed = 300;
  const reads: number[] = [];
  const q: SqlFn = async (_text, params) => {
    const found = rows.filter((r) => r.hand_no > Number(params![1]) && r.hand_no <= completed).reverse().slice(0, Number(params![2]));
    reads.push(found.length);
    return found as never[];
  };
  const initial = await loadVpipHands(q, "cache-regression", completed);
  assert.equal(initial.length, 300);
  for (let phone = 0; phone < 9; phone++) {
    const hands = await loadVpipHands(q, "cache-regression", completed);
    assert.equal(vpipSample(hands, "fold", null).entered, 0);
    assert.equal(vpipSample(hands, "call", null).entered, 300);
  }
  assert.deepEqual(reads, [300], "nine phones reuse the same parsed history");
  completed++;
  assert.equal((await loadVpipHands(q, "cache-regression", completed)).length, 300);
  assert.deepEqual(reads, [300, 1], "only one new history row is read");
  await loadVpipHands(q, "cache-regression", completed, true);
  assert.deepEqual(reads, [300, 1, 300], "the final cash-out check bypasses memory");
});
