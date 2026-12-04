import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

/**
 * Tapping SIT while a hand is being played: the seat is taken and paid for at
 * once, the player is not in the hand being played, and is dealt in next hand.
 */
void test("sit down during a hand, dealt in from the next hand", async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { sitAtTable, getTableView, playerAction } = await import("./table-play");
  const { sitDown } = await import("./sit-down");
  await ensureClubSeeded();

  await sql(
    `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
       rake_percent, rake_cap_bb, bbjp_enabled)
     values ('sd_t', $1, 'sd', 'ring', 10, 20, 6, 100, 1000, 0, 0, false)`,
    [DEFAULT_CLUB_ID],
  );
  for (const m of ["sd_a", "sd_b", "sd_c"]) {
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1,$2,$1,'player',10000)`,
      [m, DEFAULT_CLUB_ID],
    );
    await sql(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by) values ($1,$2,$3,10000,'test_start','test')`,
      [`led_${m}`, DEFAULT_CLUB_ID, m],
    );
  }
  const balance = async (m: string) =>
    Number((await sql<{ chip_balance: string }>("select chip_balance from members where id = $1", [m]))[0]!.chip_balance);

  await sitAtTable("sd_t", "sd_a", 0, 1000);
  await sitAtTable("sd_t", "sd_b", 1, 1000);
  let view = await getTableView("sd_t", "sd_a"); // deals the first hand
  assert.equal(view.hand?.street, "preflop", "a hand is running");

  // two taps at once: one seat, paid once
  const sits = await Promise.allSettled([
    sitDown("sd_t", "sd_c", 2, 500),
    sitDown("sd_t", "sd_c", 3, 500),
  ]);
  assert.equal(sits.filter((r) => r.status === "fulfilled").length, 1, "seated once");
  assert.equal(await balance("sd_c"), 9500, "paid once");
  const [ledger] = await sql<{ total: string }>("select sum(amount) as total from chip_ledger where member_id = 'sd_c'");
  assert.equal(Number(ledger!.total), 9500, "chip records match");

  view = await getTableView("sd_t", "sd_c");
  assert.ok(view.meSeat != null, "has a seat");
  assert.ok(!view.hand?.seats.some((s) => s.seat === view.meSeat), "not in the hand being played");
  assert.equal(view.actions.length, 0, "nothing to do this hand");

  // finish the hand
  view = await getTableView("sd_t", "sd_a");
  await playerAction("sd_t", view.actions.length ? "sd_a" : "sd_b", "fold");
  const [rt] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = 'sd_t'");
  const st = JSON.parse(rt!.state_json);
  st.endedAt -= 60_000;
  await sql("update table_runtime set state_json = $1 where table_id = 'sd_t'", [JSON.stringify(st)]);

  view = await getTableView("sd_t", "sd_c"); // next hand is dealt
  assert.equal(view.hand?.handNo, 2);
  const mine = view.hand?.seats.find((s) => s.seat === view.meSeat);
  assert.ok(mine && mine.hole.length === 2, "dealt in from the next hand");

  assert.equal(view.hand?.seats.filter((s) => s.hole.length > 0).length, 3, "three players in the new hand");
});
