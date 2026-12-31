import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";
process.env.TEST_BOTS = "0";

/* Hands that stop because everybody closed the app (issue #166). */

void test("a hand nobody is watching", { timeout: 180_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { getTableView, sitAtTable, addBot } = await import("./table-play");
  const { markSeen, processPendingLeaves, setSitOut } = await import("./seat-presence");
  const { dueForLook, finishStalledTables, stalledTables, tidyStalledTables } = await import("./stalled-tables");
  await ensureClubSeeded();

  let counter = 0;
  async function makePlayer() {
    const memberId = `stall_p${++counter}`;
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', 5000)`,
      [memberId, DEFAULT_CLUB_ID],
    );
    return memberId;
  }
  async function makeTable(format = "ring") {
    const key = `stall_t${++counter}`;
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
         rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1, $2, $1, $3, 10, 20, 6, 100, 1000, 0, 0, false)`,
      [key, DEFAULT_CLUB_ID, format],
    );
    return key;
  }
  const balance = async (m: string) =>
    Number((await sql<{ b: string }>("select chip_balance as b from members where id = $1", [m]))[0]!.b);
  const street = async (table: string) => {
    const [r] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = $1", [table]);
    return (JSON.parse(r?.state_json || "{}") as { street?: string }).street;
  };
  const people = async (table: string) =>
    (await sql("select 1 from table_seats where table_id = $1 and member_id is not null and not is_bot", [table])).length;
  /** Everyone was last seen, and the table last moved, this many seconds ago. */
  async function ago(table: string, seconds: number) {
    await sql(`update table_seats set last_seen_at = now() - make_interval(secs => $2) where table_id = $1 and member_id is not null and not is_bot`, [table, seconds]);
    await sql(`update table_runtime set updated_at = now() - make_interval(secs => $2) where table_id = $1`, [table, seconds]);
  }
  async function headsUp() {
    const table = await makeTable();
    const [a, b] = [await makePlayer(), await makePlayer()];
    await sitAtTable(table, a, 0, 1000);
    await sitAtTable(table, b, 1, 1000);
    await getTableView(table, a, { advance: true });
    assert.equal(await street(table), "preflop");
    await markSeen(table, a);
    await markSeen(table, b);
    return { table, a, b };
  }

  await t.test("today: nothing moves while nobody asks for the table", async () => {
    const { table, a, b } = await headsUp();
    await ago(table, 3600);
    assert.equal(await street(table), "preflop");
    assert.equal(await people(table), 2);
    // both balances are still short by their buy-ins, an hour later
    assert.deepEqual([await balance(a), await balance(b)], [4000, 4000]);

    // somebody opens the lobby: the hand is finished and both get their chips back, all of them
    assert.deepEqual(await stalledTables(DEFAULT_CLUB_ID), [table]);
    assert.equal(await finishStalledTables(DEFAULT_CLUB_ID), 1);
    assert.equal(await people(table), 0);
    assert.equal((await balance(a)) + (await balance(b)), 10_000);
    assert.deepEqual(await stalledTables(DEFAULT_CLUB_ID), []);
  });

  await t.test("many phones in the lobby at once pay everyone exactly once", async () => {
    const { table, a, b } = await headsUp();
    await ago(table, 600);
    await Promise.all(Array.from({ length: 6 }, () => finishStalledTables(DEFAULT_CLUB_ID)));
    assert.equal(await people(table), 0);
    assert.equal((await balance(a)) + (await balance(b)), 10_000);
  });

  await t.test("a player alone with bots is freed too", async () => {
    const table = await makeTable();
    const a = await makePlayer();
    await sitAtTable(table, a, 0, 1000);
    await addBot(table, 1);
    await markSeen(table, a);
    await ago(table, 600);
    assert.deepEqual(await stalledTables(DEFAULT_CLUB_ID), [table]);
    for (let i = 0; i < 5 && (await people(table)); i++) await finishStalledTables(DEFAULT_CLUB_ID);
    assert.equal(await people(table), 0);
    // bots alone are left as they are
    await ago(table, 600);
    assert.deepEqual(await stalledTables(DEFAULT_CLUB_ID), []);
  });

  await t.test("a table is left alone while someone is there, or only just left", async () => {
    const { table, b } = await headsUp();
    await ago(table, 120);
    assert.deepEqual(await stalledTables(DEFAULT_CLUB_ID), [], "seen two minutes ago");
    await ago(table, 600);
    await markSeen(table, b);
    assert.deepEqual(await stalledTables(DEFAULT_CLUB_ID), [], "one player is still here");
    await ago(table, 600);
    assert.deepEqual(await stalledTables("club_other"), [], "another club's lobby");
    await sql("update cash_tables set format = 'tournament' where id = $1", [table]);
    assert.deepEqual(await stalledTables(DEFAULT_CLUB_ID), [], "tournaments wait for their players");
  });

  await t.test("a return after the absence check but before cash-out keeps the seat", async () => {
    const table = await makeTable();
    const a = await makePlayer();
    await sitAtTable(table, a, 0, 1000);
    await ago(table, 600);
    // PGlite queues the presence update after the initial scan, before the leave transaction.
    await Promise.all([processPendingLeaves(table), markSeen(table, a)]);
    assert.equal(await people(table), 1);
    assert.equal(await balance(a), 4000);

    await setSitOut(table, a, true);
    await sql("update table_seats set sat_out_at = now() - interval '20 minutes' where table_id = $1", [table]);
    await Promise.all([processPendingLeaves(table), setSitOut(table, a, false)]);
    assert.equal(await people(table), 1);
    assert.equal(await balance(a), 4000);

    await ago(table, 600);
    await processPendingLeaves(table);
    assert.equal(await people(table), 0);
    assert.equal(await balance(a), 5000);
  });

  await t.test("the lobby looks at most every 30 seconds and never waits for it", async () => {
    assert.equal(dueForLook("club_x", 1_000), true);
    assert.equal(dueForLook("club_x", 20_000), false);
    assert.equal(dueForLook("club_y", 20_000), true);
    assert.equal(dueForLook("club_x", 31_000), true);
    const jobs: Array<() => Promise<unknown>> = [];
    tidyStalledTables("club_z", (job) => jobs.push(job));
    tidyStalledTables("club_z", (job) => jobs.push(job));
    assert.equal(jobs.length, 1);
    await jobs[0]!();
  });
});
