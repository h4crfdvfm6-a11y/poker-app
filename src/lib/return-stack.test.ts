import assert from "node:assert/strict";
import test from "node:test";
import { CHIP_SIGN } from "./money";
import { checkOptions, TABLE_OPTIONS, withDefaults } from "./play-options";
import { returnWords, ruleWords, tableRules } from "./table-rules";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";
process.env.TEST_BOTS = "0";

/* Leaving with a win and coming back short (issue #182). */

void test("the rule is off by default and shown in plain words", () => {
  assert.equal(withDefaults(TABLE_OPTIONS, null).returnHours, 0);
  assert.deepEqual(checkOptions(TABLE_OPTIONS, { returnHours: 0.5 }), { returnHours: 0.5 });
  assert.throws(() => checkOptions(TABLE_OPTIONS, { returnHours: 0.1 }), /enter 0, or a number from 0.25 to 168/);
  assert.throws(() => checkOptions(TABLE_OPTIONS, { returnHours: 200 }), /168/);
  const table = { created_at: new Date() };
  const words = (returnHours: number) => ruleWords(tableRules({ returnHours }, table));
  assert.deepEqual(words(0), []);
  assert.deepEqual(words(0.5), ["Back within 30 minutes: bring the same chips"]);
  assert.deepEqual(words(1), ["Back within 1 hour: bring the same chips"]);
  assert.deepEqual(words(12), ["Back within 12 hours: bring the same chips"]);

  const now = new Date(2027, 0, 5, 20, 0).getTime();
  const until = new Date(2027, 0, 5, 21, 30).toISOString();
  assert.equal(
    returnWords({ left: 812, need: 812, until }, now),
    `You left this table with ${CHIP_SIGN}812. Until 21:30, you need at least that much to sit down again.`,
  );
  assert.match(returnWords({ left: 812, need: 500, until }, now), new RegExp(`at least ${CHIP_SIGN}500 .*fewer chips now`));
  assert.match(returnWords({ left: 812, need: 812, until: new Date(2027, 0, 6, 9, 0).toISOString() }, now), /Wed.* 09:00/);
});

void test("coming back to a table", { timeout: 180_000 }, async (t) => {
  const { sql, withTransaction, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { leaveTable, sitAtTable } = await import("./table-play");
  const { sitDown } = await import("./sit-down");
  const { returnStack } = await import("./return-stack");
  const { saveOptions } = await import("./option-store");
  await ensureClubSeeded();

  let counter = 0;
  async function makePlayer(chips = 5000) {
    const memberId = `ret_p${++counter}`;
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', $3)`,
      [memberId, DEFAULT_CLUB_ID, chips],
    );
    return memberId;
  }
  /** A table with one player who sat down with 200 and now has `stack`. */
  async function seated(options: Record<string, number>, stack: number, chips = 5000) {
    const table = `ret_t${++counter}`;
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
         rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1, $2, $1, 'ring', 10, 20, 6, 100, 1000, 0, 0, false)`,
      [table, DEFAULT_CLUB_ID],
    );
    await saveOptions("table", table, DEFAULT_CLUB_ID, options);
    const who = await makePlayer(chips);
    await sitAtTable(table, who, 0, 200);
    await setStack(table, who, stack);
    return { table, who };
  }
  const setStack = (table: string, who: string, stack: number) =>
    sql("update table_seats set stack = $3 where table_id = $1 and member_id = $2", [table, who, stack]);
  const balance = async (who: string) =>
    Number((await sql<{ b: string }>("select chip_balance as b from members where id = $1", [who]))[0]!.b);
  const stackOf = async (table: string, who: string) => {
    const rows = await sql<{ stack: string }>("select stack from table_seats where table_id = $1 and member_id = $2", [table, who]);
    return rows.length ? Number(rows[0]!.stack) : null;
  };
  const leftHoursAgo = (table: string, who: string, hours: number) =>
    sql(
      `update chip_ledger set created_at = created_at - make_interval(secs => $3::float8)
       where member_id = $1 and reason in ('table_cashout:' || $2, 'table_buyin:' || $2)`,
      [who, table, hours * 3600],
    );

  await t.test("off: a winner can come back with the minimum, as today", async () => {
    const { table, who } = await seated({}, 800);
    await leaveTable(table, who);
    assert.equal(await returnStack(table, who), null);
    await sitDown(table, who, 0, 100);
    assert.equal(await stackOf(table, who), 100);
  });

  await t.test("on: at least the same chips, and nothing is taken when it is refused", async () => {
    const { table, who } = await seated({ returnHours: 2 }, 800.5);
    await leaveTable(table, who);
    assert.equal(await balance(who), 5600.5, "leaving pays everything back");
    const back = await returnStack(table, who);
    assert.deepEqual([back?.left, back?.need], [800.5, 800.5]);
    await assert.rejects(sitDown(table, who, 0, 800), /You need at least .*800\.5/);
    assert.equal(await balance(who), 5600.5);
    assert.equal(await stackOf(table, who), null);
    await sitDown(table, who, 0, 800.5);
    assert.equal(await stackOf(table, who), 800.5);
    assert.equal(await balance(who), 4800);
  });

  await t.test("more than the table maximum: exactly what you left with, and no more", async () => {
    const { table, who } = await seated({ returnHours: 2 }, 2500);
    await leaveTable(table, who);
    await assert.rejects(sitDown(table, who, 0, 1000), /at least .*2,500/);
    await assert.rejects(sitDown(table, who, 0, 2501), /Buy-in must be/);
    await sitDown(table, who, 0, 2500);
    assert.equal(await stackOf(table, who), 2500);
    // anybody else still has the normal maximum
    await assert.rejects(sitDown(table, await makePlayer(), 1, 1001), /Buy-in must be/);
  });

  await t.test("fewer chips now: all you have is enough", async () => {
    const { table, who } = await seated({ returnHours: 2 }, 800, 200);
    await leaveTable(table, who);
    await sql("update members set chip_balance = 300 where id = $1", [who]);
    assert.equal((await returnStack(table, who))?.need, 300);
    await assert.rejects(sitDown(table, who, 0, 299), /at least .*300/);
    await sitDown(table, who, 0, 300);
    assert.equal(await balance(who), 0);
    // not even the table minimum: the normal answer
    const poor = await seated({ returnHours: 2 }, 800);
    await leaveTable(poor.table, poor.who);
    await sql("update members set chip_balance = 50 where id = $1", [poor.who]);
    await assert.rejects(sitDown(poor.table, poor.who, 0, 100), /Not enough club chips/);
  });

  await t.test("it ends after the chosen time, and only counts for this table and player", async () => {
    const { table, who } = await seated({ returnHours: 2 }, 800);
    await leaveTable(table, who);
    await leftHoursAgo(table, who, 1.9);
    assert.equal((await returnStack(table, who))?.need, 800);
    assert.equal(await returnStack(table, await makePlayer()), null);
    const other = await seated({ returnHours: 2 }, 800);
    assert.equal(await returnStack(other.table, who), null);
    await leftHoursAgo(table, who, 0.2);
    assert.equal(await returnStack(table, who), null);
    await sitDown(table, who, 0, 100);
    assert.equal(await stackOf(table, who), 100);
  });

  await t.test("came back with the chips and lost them all: the minimum is fine again", async () => {
    const { table, who } = await seated({ returnHours: 2 }, 800);
    await leaveTable(table, who);
    await sitDown(table, who, 0, 800);
    await setStack(table, who, 0);
    await leaveTable(table, who);
    assert.equal(await returnStack(table, who), null);
    await sitDown(table, who, 0, 100);
    assert.equal(await stackOf(table, who), 100);
  });

  await t.test("left with less than the minimum: nothing special", async () => {
    const { table, who } = await seated({ returnHours: 2 }, 40);
    await leaveTable(table, who);
    assert.equal(await returnStack(table, who), null);
    await sitDown(table, who, 0, 100);
  });

  await t.test("two phones at once can't slip a short stack in", async () => {
    const { table, who } = await seated({ returnHours: 2 }, 800);
    await leaveTable(table, who);
    const tries = await Promise.allSettled([
      sitDown(table, who, 0, 100),
      sitDown(table, who, 1, 800),
      sitDown(table, who, 2, 100),
      sitDown(table, who, 3, 800),
    ]);
    assert.equal(tries.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(await stackOf(table, who), 800);
    assert.equal(await balance(who), 4800);
    // and the check reads inside the same step as the payment
    await withTransaction(async (q) => assert.equal(await returnStack(table, who, q), null));
  });
});
