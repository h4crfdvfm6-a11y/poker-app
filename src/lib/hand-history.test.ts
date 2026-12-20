import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

const c = (r: number, s: number) => ({ r, s });

/** 3 players: seat 2 folds, seats 0 and 1 go to showdown, seat 0 wins. */
function hand(handNo: number) {
  return {
    handNo,
    gameType: "NLH",
    button: 1,
    dealtIn: [0, 1, 2],
    board: [c(14, 3), c(13, 1), c(2, 0), c(7, 2), c(9, 3)],
    log: ["m_a calls 2", "FLOP As Kd 2c", "m_a bets 4", "m_b calls 4", "m_a wins 19 (Pair of Aces)"],
    seats: [
      { seat: 0, memberId: "m_a", name: "Ann", hole: [c(14, 0), c(10, 1)], folded: false, isBot: false, contributed: 10 },
      { seat: 1, memberId: "m_b", name: "Bob", hole: [c(12, 2), c(12, 3)], folded: false, isBot: false, contributed: 10 },
      { seat: 2, memberId: "m_c", name: "Cat", hole: [c(5, 1), c(4, 1)], folded: true, isBot: false, contributed: 1 },
    ],
    result: { winners: [{ seat: 0, amount: 19, hand: "Pair of Aces" }], rake: 2, bbjpFee: 0 },
  } as never;
}

void test("hand history: own cards always, others only when shown", { timeout: 120_000 }, async (t) => {
  const { closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const fees = await import("./club-fees");
  const hh = await import("./hand-history");
  await club.ensureClubSeeded();
  const base = { sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 400, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, isPrivate: false };
  const table = await club.createTable({ ...base, title: "History table", gameType: "NLH", clubId: club.DEFAULT_CLUB_ID } as never);
  await fees.recordHandFees(table.id, club.DEFAULT_CLUB_ID, hand(1));
  await fees.recordHandFees(table.id, club.DEFAULT_CLUB_ID, hand(2));

  const list = await hh.myHands("m_c");
  assert.equal(list.length, 2);
  assert.equal(list[0]!.handNo, 2); // newest first
  assert.deepEqual(list[0]!.cards.length, 2);
  assert.equal(list[0]!.board.length, 5);
  assert.equal(list[0]!.title, "History table");

  const d = (await hh.handDetail("m_c", list[0]!.id))!;
  const me = d.players.find((p) => p.me)!;
  assert.equal(me.name, "Cat");
  assert.ok(!me.cards.includes("xx"));
  const ann = d.players.find((p) => p.name === "Ann")!;
  assert.ok(!ann.cards.includes("xx")); // reached showdown
  assert.equal(ann.hand, "Pair of Aces");
  assert.equal(ann.net, 9);
  assert.equal(d.button, 1);
  assert.ok(d.log.includes("FLOP As Kd 2c"));

  // Bob's view: Cat folded, so her cards stay hidden
  const bobView = (await hh.handDetail("m_b", list[0]!.id))!;
  assert.deepEqual(bobView.players.find((p) => p.name === "Cat")!.cards, ["xx", "xx"]);

  // someone who wasn't in the hand can't open it
  assert.equal(await hh.handDetail("m_zzz", list[0]!.id), null);

  // a show after the hand is recorded becomes visible to others
  await hh.markShown(table.id, 2, 2);
  const after = (await hh.handDetail("m_b", list[0]!.id))!;
  assert.ok(!after.players.find((p) => p.name === "Cat")!.cards.includes("xx"));

  const s = await hh.myStats("m_a", 7);
  assert.equal(s.hands, 2);
  assert.equal(s.won, 2);
  assert.ok(s.net > 0);
  assert.equal(s.games[0]!.gameType, "NLH");
});
