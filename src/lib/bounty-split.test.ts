import assert from "node:assert/strict";
import test from "node:test";
import { splitBounty } from "./mtt";

function cents(n: number) {
  return Math.round(n * 100);
}

function total(shares: ReturnType<typeof splitBounty>) {
  return shares.reduce((sum, share) => sum + cents(share.cash) + cents(share.progressive), 0);
}

test("a bounty split keeps every cent and gives remainder pennies to the first sorted winners", () => {
  const shares = splitBounty(1, ["p_c", "p_a", "p_b"]);
  assert.deepEqual(
    shares.map((share) => share.memberId),
    ["p_a", "p_b", "p_c"],
  );
  assert.equal(total(shares), 100);
  assert.deepEqual(
    shares.map((share) => [cents(share.cash), cents(share.progressive)]),
    [
      [17, 17], // 34 cents
      [16, 17], // 33 cents
      [16, 17],
    ],
  );
});

test("several bounty values and winner counts account for the whole bounty", () => {
  const cases: Array<[number, string[]]> = [
    [1, ["a", "b", "c"]],
    [1.01, ["a", "b", "c"]],
    [0.05, ["b", "a"]],
    [2.5, ["z", "m", "a"]],
    [10, ["solo"]],
    [0.01, ["c", "a", "b"]],
    [50, ["b", "a"]],
    [7.77, ["d", "c", "b", "a"]],
    [0.03, ["b", "a"]],
  ];
  for (const [bounty, ids] of cases) {
    const shares = splitBounty(bounty, ids);
    assert.equal(shares.length, new Set(ids).size, `${bounty} among ${ids.join(",")}`);
    assert.equal(total(shares), cents(bounty), `${bounty} was not fully assigned`);
    for (const share of shares) {
      assert.ok(cents(share.cash) >= 0);
      assert.ok(cents(share.progressive) >= cents(share.cash));
    }
  }
});

test("the same winners get the same pennies regardless of winner order", () => {
  const left = splitBounty(7.77, ["d", "a", "c", "b"]);
  const right = splitBounty(7.77, ["b", "d", "a", "c"]);
  assert.deepEqual(left, right);
});

test("the previous floor split dropped remainder pennies", () => {
  const oldPaid = Math.floor((1 / 3) * 100) / 100 * 3;
  assert.equal(Math.round(oldPaid * 100) / 100, 0.99);
  assert.equal(total(splitBounty(1, ["a", "b", "c"])), 100);
});
