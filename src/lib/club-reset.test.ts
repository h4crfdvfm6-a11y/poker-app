import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("reset club for a test: one player keeps their chips, everything else starts clean", async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { resetClubForTest, START_BOT_FLOAT } = await import("./club-reset");
  const { chipCheck } = await import("./admin-tools");
  await ensureClubSeeded();

  const member = async (mid: string, name: string, chips: number) => {
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1,$2,$3,'player',$4)`,
      [mid, DEFAULT_CLUB_ID, name, chips],
    );
    await sql(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by) values ($1,$2,$3,$4,'grant','admin')`,
      [`led_${mid}`, DEFAULT_CLUB_ID, mid, chips + 500],
    );
  };
  await member("r_fer", "Fernando", 5000);
  await member("r_bob", "Bob", 3000);
  // each had 500 at a cash table (taken off their balance, recorded as a buy-in)
  for (const m of ["r_fer", "r_bob"]) {
    await sql(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by) values ($1,$2,$3,-500,'buyin','player')`,
      [`buy_${m}`, DEFAULT_CLUB_ID, m],
    );
  }
  await sql(
    `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, status)
     values ('r_tbl', $1, 'Reset table', 'ring', 5, 10, 6, 100, 1000, 'open')`,
    [DEFAULT_CLUB_ID],
  );
  await sql(
    `insert into table_seats (table_id, seat_no, member_id, display_name, stack, is_bot, sitting_out)
     values ('r_tbl',0,'r_fer','Fernando',500,false,false), ('r_tbl',1,'r_bob','Bob',500,false,false)`,
  );
  await sql(
    `insert into table_runtime (table_id, hand_no, button_seat, version, phase, state_json) values ('r_tbl',0,0,0,'waiting','{}')`,
  );
  await sql("update club_rake set total_rake = 777, bot_float = 1234 where club_id = $1", [DEFAULT_CLUB_ID]);
  await sql("update bbjp_settings set balance = 999 where club_id = $1", [DEFAULT_CLUB_ID]);

  await assert.rejects(resetClubForTest("Nobody"), /No player called/);

  const out = await resetClubForTest(" fernando ");
  assert.equal(out.keeper, "Fernando");
  assert.equal(out.keeperBalance, 5500, "keeps 5000 + 500 back from the table");
  assert.equal(out.backFromTables, 500);
  assert.ok(out.tablesClosed >= 1);

  const [bob] = await sql<{ chip_balance: string }>("select chip_balance from members where id = 'r_bob'");
  assert.equal(Number(bob!.chip_balance), 0);
  const open = await sql("select 1 from cash_tables where status = 'open'");
  assert.equal(open.length, 0, "every table closed");
  const seated = await sql("select 1 from table_seats where member_id is not null");
  assert.equal(seated.length, 0, "nobody seated");
  const [rake] = await sql<{ total_rake: string; bot_float: string }>(
    "select total_rake, bot_float from club_rake where club_id = $1",
    [DEFAULT_CLUB_ID],
  );
  assert.equal(Number(rake!.total_rake), 0);
  assert.equal(Number(rake!.bot_float), START_BOT_FLOAT);
  const [jp] = await sql<{ balance: string }>("select balance from bbjp_settings where club_id = $1", [DEFAULT_CLUB_ID]);
  assert.equal(Number(jp!.balance), 0);

  const check = await chipCheck();
  for (const id of ["r_fer", "r_bob"]) {
    const row = check.players.find((p) => p.memberId === id);
    assert.equal(row?.diff, 0, `chip records match for ${id}`);
  }
});
