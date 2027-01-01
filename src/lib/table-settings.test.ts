import assert from "node:assert/strict";
import test from "node:test";
import { CHIP_SIGN } from "./money";
import { checkOptions, TABLE_OPTIONS, withDefaults } from "./play-options";
import { ruleWords, tableRules } from "./table-rules";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";
process.env.TEST_BOTS = "0";

/* Thinking time, ante and table length (issue #180). */

void test("the settings are off by default and silly values are refused", () => {
  const off = withDefaults(TABLE_OPTIONS, null);
  assert.deepEqual([off.thinkSeconds, off.ante, off.tableHours, off.autoExtend], [0, 0, 0, false]);
  assert.deepEqual(checkOptions(TABLE_OPTIONS, { thinkSeconds: 0, tableHours: 0.5 }), { thinkSeconds: 0, tableHours: 0.5 });
  assert.throws(() => checkOptions(TABLE_OPTIONS, { thinkSeconds: 2 }), /enter 0, or a whole number from 5 to 60/);
  assert.throws(() => checkOptions(TABLE_OPTIONS, { tableHours: 0.01 }), /enter 0, or a number from 0.25 to 168/);
  assert.throws(() => checkOptions(TABLE_OPTIONS, { ante: -1 }), /Ante/);
});

void test("players see the settings in short words", () => {
  const opened = new Date(2027, 0, 5, 20, 0);
  const at = (h: number) => new Date(2027, 0, 5, h, 0).getTime();
  const table = { game_type: "NLH", created_at: opened };
  assert.deepEqual(ruleWords(tableRules(withDefaults(TABLE_OPTIONS, null), table)), []);
  const rules = tableRules({ thinkSeconds: 20, ante: 5, tableHours: 2, autoExtend: false }, table);
  assert.deepEqual(ruleWords(rules, at(20)), ["20 sec to act", `Ante ${CHIP_SIGN}5`, "Ends 22:00"]);
  const extended = tableRules({ tableHours: 2, autoExtend: true }, table);
  assert.deepEqual(ruleWords(extended, at(21)), ["Ends 22:00 or later"]);
  assert.deepEqual(ruleWords(extended, at(23)), ["Open while 2 or more play"]);
  // a table that ends tomorrow says which day
  assert.match(ruleWords(tableRules({ tableHours: 24 }, table), at(20))[0]!, /Wed.* 20:00/);
  // no ante in Open Face or the bomb pot game
  assert.equal(tableRules({ ante: 5 }, { ...table, game_type: "OFC_PINEAPPLE" }).ante, null);
  assert.equal(tableRules({ ante: 5 }, { ...table, game_type: "BOMB_NLH" }).ante, null);
});

void test("at the table", { timeout: 180_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { getTableView, sitAtTable, addBot, playerAction } = await import("./table-play");
  const { saveOptions } = await import("./option-store");
  const { actionClock, enforceActionTimeout } = await import("./action-timeout");
  const { closeEndedTables, closeIfTimeUp, tableTimeUp } = await import("./table-length");
  const { recentLeave } = await import("./seat-presence");
  await ensureClubSeeded();

  let counter = 0;
  async function makePlayer() {
    const memberId = `set_p${++counter}`;
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', 5000)`,
      [memberId, DEFAULT_CLUB_ID],
    );
    return memberId;
  }
  async function makeTable(options: Record<string, number | boolean>, game = "NLH") {
    const key = `set_t${++counter}`;
    await sql(
      `insert into cash_tables (id, club_id, title, format, game_type, sb, bb, seats, buyin_min, buyin_max,
         rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1, $2, $1, 'ring', $3, 10, 20, 6, 100, 1000, 0, 0, false)`,
      [key, DEFAULT_CLUB_ID, game],
    );
    await saveOptions("table", key, DEFAULT_CLUB_ID, options);
    return key;
  }
  async function headsUp(options: Record<string, number | boolean>) {
    const table = await makeTable(options);
    const [a, b] = [await makePlayer(), await makePlayer()];
    await sitAtTable(table, a, 0, 1000);
    await sitAtTable(table, b, 1, 1000);
    const view = await getTableView(table, a, { advance: true });
    assert.equal(view.hand?.street, "preflop");
    return { table, a, b, view };
  }
  const opened = (table: string, hoursAgo: number) =>
    sql(`update cash_tables set created_at = now() - make_interval(secs => $2::float8) where id = $1`, [table, hoursAgo * 3600]);
  const status = async (table: string) =>
    (await sql<{ status: string }>("select status from cash_tables where id = $1", [table]))[0]!.status;
  const balances = async (...ids: string[]) =>
    (await sql<{ b: string }>("select chip_balance as b from members where id = any($1::text[])", [ids])).reduce(
      (sum, r) => sum + Number(r.b),
      0,
    );
  const street = async (table: string) => (await getTableView(table, null, { trusted: true })).hand?.street;
  /** The player to act folds, then the result has been on screen long enough. */
  async function finishHand(table: string, a: string, b: string) {
    for (const who of [a, b]) await playerAction(table, who, "fold").catch(() => undefined);
    assert.equal(await street(table), "showdown");
  }
  const resultSeen = (table: string) =>
    sql(
      `update table_runtime set state_json = jsonb_set(state_json::jsonb, '{endedAt}', '1')::text where table_id = $1`,
      [table],
    );
  const thinkingFor = (table: string, seconds: number) =>
    sql(`update table_runtime set updated_at = now() - make_interval(secs => $2) where table_id = $1`, [table, seconds]);

  await t.test("the club's thinking time replaces the normal one", async () => {
    const normal = await headsUp({});
    assert.equal((await actionClock(normal.table))?.totalMs, 10_000);

    const slow = await headsUp({ thinkSeconds: 30 });
    assert.equal((await actionClock(slow.table))?.totalMs, 30_000);
    await sql("insert into member_time_bank (member_id, cards) values ($1, 0), ($2, 0) on conflict (member_id) do update set cards = 0", [slow.a, slow.b]);
    await thinkingFor(slow.table, 25);
    await enforceActionTimeout(slow.table);
    assert.equal(await street(slow.table), "preflop", "still thinking after 25 seconds");
    await thinkingFor(slow.table, 31);
    await enforceActionTimeout(slow.table);
    assert.equal(await street(slow.table), "showdown", "out of time after 30");
  });

  await t.test("bots keep to a short thinking time", async () => {
    const table = await makeTable({ thinkSeconds: 5 });
    const a = await makePlayer();
    await sitAtTable(table, a, 0, 1000);
    await addBot(table, 1);
    let bots = 0;
    for (let i = 0; i < 200 && bots < 5; i++) {
      const view = await getTableView(table, a, { advance: true });
      const actor = view.hand?.seats.find((s) => s.seat === view.hand?.toAct);
      if (view.hand?.street === "showdown") await resultSeen(table);
      else if (actor?.isBot) {
        const before = view.version;
        await thinkingFor(table, 3.6);
        assert.notEqual((await getTableView(table, a, { advance: true })).version, before, "the bot has acted");
        bots += 1;
      } else if (actor) {
        // never calls a bet, so nobody runs out of chips before the bot has acted often enough
        await playerAction(table, a, view.actions.some((x) => x.type === "check") ? "check" : "fold");
      }
    }
    assert.ok(bots >= 5, `${bots} bot decisions seen`);
  });

  await t.test("the ante is taken from everyone, every hand", async () => {
    const { view } = await headsUp({ ante: 5 });
    assert.equal(view.hand?.pot, 40);
    assert.deepEqual(view.rules, { thinkSeconds: null, ante: 5, endsAt: null, autoExtend: false, returnHours: null, earlyLeave: false });
    assert.equal(view.hand?.seats.reduce((sum, s) => sum + s.stack, 0), 1960);
  });

  await t.test("time up: the hand is finished first, then everyone is paid back", async () => {
    const { table, a, b } = await headsUp({ tableHours: 2 });
    await opened(table, 1.9);
    assert.equal(await tableTimeUp(table), false);
    await opened(table, 2.1);
    assert.equal(await tableTimeUp(table), true);

    // during the hand nothing closes
    await getTableView(table, a, { advance: true });
    assert.equal(await closeIfTimeUp(table), false);
    assert.equal(await street(table), "preflop");
    await finishHand(table, a, b);
    // the result stays on screen for a moment
    assert.equal(await closeIfTimeUp(table), false);
    assert.equal(await status(table), "open");

    await resultSeen(table);
    const last = await getTableView(table, a, { advance: true });
    assert.equal(last.meSeat, null);
    assert.equal(await status(table), "closed");
    assert.equal(await balances(a, b), 10_000);
    assert.equal((await recentLeave(table, a))?.reason, "ended");
    await assert.rejects(getTableView(table, a, { advance: true }), /Table not open/);
  });

  await t.test("many phones at the end pay everyone exactly once", async () => {
    const { table, a, b } = await headsUp({ tableHours: 1 });
    await finishHand(table, a, b);
    await opened(table, 1.5);
    await resultSeen(table);
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        i % 2 ? closeEndedTables(DEFAULT_CLUB_ID) : getTableView(table, i % 4 ? a : b, { advance: true }).catch(() => null),
      ),
    );
    assert.equal(await status(table), "closed");
    assert.equal(await balances(a, b), 10_000);
    const paid = await sql("select 1 from chip_ledger where reason = $1", [`table_close_cashout:${table}`]);
    assert.equal(paid.length, 2);
  });

  await t.test("a table nobody is watching closes when somebody opens the lobby", async () => {
    const table = await makeTable({ tableHours: 1 });
    const forever = await makeTable({});
    await opened(table, 3);
    await opened(forever, 300);
    // nobody can sit down any more
    const late = await makePlayer();
    await assert.rejects(sitAtTable(table, late, 0, 1000), /reached its end time/);
    assert.equal(await balances(late), 5000);
    assert.equal(await closeEndedTables(DEFAULT_CLUB_ID), 1);
    assert.equal(await status(table), "closed");
    assert.equal(await status(forever), "open");
  });

  await t.test("kept open while two people play, then closes", async () => {
    const { table, a, b } = await headsUp({ tableHours: 1, autoExtend: true });
    await opened(table, 5);
    await finishHand(table, a, b);
    await resultSeen(table);
    const next = await getTableView(table, a, { advance: true });
    assert.equal(next.hand?.street, "preflop", "the next hand is dealt");
    assert.equal(next.hand?.handNo, 2);

    await finishHand(table, a, b);
    const { leaveTable } = await import("./table-play");
    await leaveTable(table, b);
    await resultSeen(table).catch(() => undefined);
    await getTableView(table, a, { advance: true }).catch(() => undefined);
    assert.equal(await status(table), "closed");
    assert.equal(await balances(a, b), 10_000);
  });

  await t.test("bots alone do not keep a table open, and their chips go back to the bot fund", async () => {
    const fund = async () =>
      Number((await sql<{ b: string }>("select bot_float as b from club_rake where club_id = $1", [DEFAULT_CLUB_ID]))[0]!.b);
    const before = await fund();
    assert.ok(before > 0);
    const table = await makeTable({ tableHours: 1, autoExtend: true });
    await addBot(table, 0);
    await addBot(table, 1);
    await opened(table, 2);
    for (let i = 0; i < 60 && (await status(table)) === "open"; i++) {
      await thinkingFor(table, 30);
      const view = await getTableView(table, null, { advance: true, trusted: true }).catch(() => null);
      if (view?.hand?.street === "showdown") await resultSeen(table);
    }
    assert.equal(await status(table), "closed");
    assert.equal(await fund(), before);
  });
});
