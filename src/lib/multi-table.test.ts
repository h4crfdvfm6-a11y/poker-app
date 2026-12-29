import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("a player can sit at more than one table without losing the first seat", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { sitDown } = await import("./sit-down");
  const { markSeen, mySeatedTables, tablesFull, MAX_TABLES } = await import("./seat-presence");
  await ensureClubSeeded();

  await sql(
    `insert into members (id, club_id, display_name, role, chip_balance) values ('mt_a', $1, 'Multi', 'player', 1000)`,
    [DEFAULT_CLUB_ID],
  );
  await sql(
    `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by) values ('led_mt_a', $1, 'mt_a', 1000, 'test_start', 'test')`,
    [DEFAULT_CLUB_ID],
  );
  for (const id of ["mt_1", "mt_2", "mt_3", "mt_4", "mt_5"]) {
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1, $2, $1, 'ring', 1, 2, 6, 100, 400, 0, 0, false)`,
      [id, DEFAULT_CLUB_ID],
    );
  }

  await sitDown("mt_1", "mt_a", 0, 200);
  await sitDown("mt_2", "mt_a", 1, 200);
  const seated = await mySeatedTables("mt_a");
  assert.equal(seated.length, 2);
  const [bal] = await sql<{ chip_balance: string }>("select chip_balance from members where id = 'mt_a'");
  assert.equal(Number(bal!.chip_balance), 600);

  // the same chips cannot be used twice: only 600 remain, so a 400 buy-in still fits, a second 400 does not after that
  await sitDown("mt_3", "mt_a", 0, 400);
  await assert.rejects(sitDown("mt_4", "mt_a", 0, 400), /Not enough club chips/);
  assert.equal((await mySeatedTables("mt_a")).length, 3);

  // looking at one table keeps the other seats marked as seen
  await markSeen("mt_1", "mt_a");
  await sql(`update table_seats set last_seen_at = now() - interval '10 minutes' where member_id = 'mt_a'`);
  await markSeen("mt_1", "mt_a");
  const stale = await sql<{ n: number }>(
    `select count(*)::int as n from table_seats where member_id = 'mt_a' and last_seen_at < now() - interval '1 minute'`,
  );
  assert.equal(stale[0]!.n, 0);

  await sitDown("mt_4", "mt_a", 0, 100);
  assert.equal((await mySeatedTables("mt_a")).length, MAX_TABLES);
  assert.equal(await tablesFull("mt_a", "mt_5"), true);
  assert.equal(await tablesFull("mt_a", "mt_1"), false);
});
