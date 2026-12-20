import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("counter: top up, send out, claim back, trade record", { timeout: 120_000 }, async (t) => {
  const { closeDatabase, sql } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const counter = await import("./counter");
  await club.ensureClubSeeded();
  const clubId = club.DEFAULT_CLUB_ID;
  const a = (await club.addMember("Counter A", 0, clubId))!;
  const b = (await club.addMember("Counter B", 0, clubId))!;
  const start = (await counter.counterSummary(clubId)).balance;

  await assert.rejects(counter.sendOut(clubId, [a.id], start + 1_000_000, "test"), /too low/);
  assert.equal(await counter.topUp(clubId, 1000, "Owner"), start + 1000);
  const out = await counter.sendOut(clubId, [a.id, b.id], 300, "Owner");
  assert.deepEqual(out, { sent: 2, total: 600 });
  assert.equal((await counter.counterSummary(clubId)).balance, start + 400);

  const [ra] = await sql<{ chip_balance: string }>(`select chip_balance from members where id = $1`, [a.id]);
  assert.equal(Number(ra!.chip_balance), 300);

  // asking for more than someone holds takes what they have
  const back = await counter.claimBack(clubId, [a.id], 500, "Owner");
  assert.deepEqual(back, { claimed: 1, total: 300 });
  const all = await counter.claimBack(clubId, [b.id], "all", "Owner");
  assert.deepEqual(all, { claimed: 1, total: 300 });
  assert.equal((await counter.counterSummary(clubId)).balance, start + 1000);

  await assert.rejects(counter.sendOut(clubId, ["mem_not_here"], 10, "x"), /isn't in this club/);
  await assert.rejects(counter.topUp(clubId, -5, "x"), /above 0/);

  const rec = await counter.tradeRecord(clubId);
  assert.equal(rec[0]!.kind, "claim");
  assert.equal(rec.filter((r) => r.kind === "send").length, 2);
  assert.equal(rec.find((r) => r.kind === "topup")!.by, "Owner");

  await counter.creditFee(clubId, 12.5);
  assert.equal((await counter.counterSummary(clubId)).balance, start + 1012.5);
});
