import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

function fakeHand(handNo: number) {
  // seat 0 put in 60, seat 1 put in 40; pot 100, rake 5 + jackpot 1; seat 0 wins 94
  return {
    handNo,
    gameType: "PLO",
    seats: [
      { seat: 0, memberId: "m_a", contributed: 60 },
      { seat: 1, memberId: "m_b", contributed: 40 },
      { seat: 2, memberId: "m_c", contributed: 0 },
    ],
    result: { winners: [{ seat: 0, amount: 94 }], rake: 5, bbjpFee: 1 },
  } as never;
}

void test("hand fee is split by what each player put in", async () => {
  const { splitHandFees, gameGroup, gameTag } = await import("./club-fees");
  const out = splitHandFees(fakeHand(1));
  assert.equal(out.pot, 100);
  assert.equal(out.rake, 5);
  assert.equal(out.jackpot, 1);
  assert.deepEqual(out.shares, [
    { memberId: "m_a", fee: 3.6, net: 34 },
    { memberId: "m_b", fee: 2.4, net: -40 },
  ]);
  assert.equal(gameGroup("PLO5"), "PLO");
  assert.equal(gameGroup("SHORT_DECK"), "6+");
  assert.equal(gameGroup("AOF_PLO"), "AoF");
  assert.equal(gameTag("SHORT_DECK"), "6+");
});

void test("club data and club admin totals", { timeout: 120_000 }, async (t) => {
  const { closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const fees = await import("./club-fees");
  await club.ensureClubSeeded();
  const base = { sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 400, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, isPrivate: false };
  const table = await club.createTable({ ...base, title: "Fee table", gameType: "PLO", clubId: club.DEFAULT_CLUB_ID } as never);

  await fees.recordHandFees(table.id, club.DEFAULT_CLUB_ID, fakeHand(1));
  await fees.recordHandFees(table.id, club.DEFAULT_CLUB_ID, fakeHand(1)); // same hand twice: kept once
  await fees.recordHandFees(table.id, club.DEFAULT_CLUB_ID, fakeHand(2));

  const data = await fees.clubData(club.DEFAULT_CLUB_ID, 1);
  assert.equal(data.games, 1);
  assert.equal(data.fee, 12);
  assert.equal(data.pnl, -12);
  const game = data.byDay[0]!.games[0]!;
  assert.equal(game.title, "Fee table");
  assert.equal(game.hands, 2);
  assert.equal(game.buyin, 400);
  assert.equal(game.running, true);

  const admin = await fees.clubAdminStats(club.DEFAULT_CLUB_ID);
  assert.equal(admin.groups.PLO.hands, 2);
  assert.equal(admin.groups.PLO.fee, 12);
  assert.equal(admin.groups.PLO.revenue, 10);
  assert.equal(admin.groups.NLH.hands, 0);

  const totals = await fees.memberFeeTotals(club.DEFAULT_CLUB_ID);
  assert.deepEqual(totals.get("m_a"), { fee: 7.2, net: 68, hands: 2 });

  // another club sees nothing
  const empty = await fees.clubData("club_nobody", 14);
  assert.equal(empty.games, 0);
});
