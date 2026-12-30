import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("a visitor is not shown as sitting in an empty seat", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { sitAtTable, getTableView } = await import("./table-play");
  await ensureClubSeeded();

  await sql(
    `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
       rake_percent, rake_cap_bb, bbjp_enabled)
     values ('vs_t', $1, 'visitor', 'ring', 10, 20, 6, 100, 1000, 0, 0, false)`,
    [DEFAULT_CLUB_ID],
  );
  for (const m of ["vs_seated", "vs_watching"]) {
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1,$2,$1,'player',10000)`,
      [m, DEFAULT_CLUB_ID],
    );
    await sql(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by) values ($1,$2,$3,10000,'test_start','test')`,
      [`led_${m}`, DEFAULT_CLUB_ID, m],
    );
  }
  // Seat 0 stays empty, so a null login must not match it.
  await sitAtTable("vs_t", "vs_seated", 1, 500);

  const visitor = await getTableView("vs_t", null);
  assert.equal(visitor.meSeat, null);
  assert.equal(visitor.meMemberId, null);
  assert.equal(visitor.actions.length, 0);
  assert.equal(visitor.seats.filter((s) => s.empty).length, 5);
  assert.equal(visitor.seats.find((s) => s.seat === 0)?.empty, true);
  assert.equal(visitor.seats.find((s) => s.seat === 0)?.name, "");
  assert.equal(visitor.seats.find((s) => s.seat === 1)?.empty, false);

  const watching = await getTableView("vs_t", "vs_watching");
  assert.equal(watching.meSeat, null);
  assert.equal(watching.meMemberId, "vs_watching");
  assert.equal(watching.actions.length, 0);
  assert.equal(watching.seats.find((s) => s.seat === 0)?.empty, true);
  assert.equal(watching.seats.find((s) => s.seat === 1)?.empty, false);

  const seated = await getTableView("vs_t", "vs_seated");
  assert.equal(seated.meSeat, 1);
  assert.equal(seated.meMemberId, "vs_seated");
  assert.equal(seated.seats.find((s) => s.seat === 1)?.name, "vs_seated");
  assert.equal(seated.seats.find((s) => s.seat === 0)?.empty, true);
});
