import assert from "node:assert/strict";
import test from "node:test";
import { earlyWords } from "./leave-words";
import { TABLE_OPTIONS, withDefaults } from "./play-options";
import { ruleWords, tableRules } from "./table-rules";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";
process.env.TEST_BOTS = "0";

void test("off by default, and said in plain words", () => {
  assert.equal(withDefaults(TABLE_OPTIONS, null).earlyLeave, false);
  const words = (game_type: string) => ruleWords(tableRules({ earlyLeave: true }, { game_type, created_at: new Date() }));
  assert.deepEqual(words("NLH"), ["Leave before 10 hands: 5 min wait"]);
  assert.deepEqual(words("AOF_NLH"), []);
  assert.deepEqual(words("OFC_PINEAPPLE"), []);
  assert.equal(earlyWords(9, "10/20"), "Play 9 more hands, or wait 5 minutes to join 10/20 again.");
  assert.equal(earlyWords(1, "10/20"), "Play 1 more hand, or wait 5 minutes to join 10/20 again.");
  assert.equal(earlyWords(0, "10/20"), "");
});

void test("leaving before 10 hands", { timeout: 180_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { getTableView, leaveTable, playerAction, sitAtTable } = await import("./table-play");
  const { sitDown } = await import("./sit-down");
  const { handsBeforeLeaving, earlyLeaveWait } = await import("./early-leave");
  const { saveOptions } = await import("./option-store");
  await ensureClubSeeded();

  let counter = 0;
  async function makePlayer() {
    const who = `early_p${++counter}`;
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', 5000)`,
      [who, DEFAULT_CLUB_ID],
    );
    return who;
  }
  async function makeTable(on: boolean, over: { bb?: number; game?: string } = {}) {
    const table = `early_t${++counter}`;
    const bb = over.bb ?? 20;
    await sql(
      `insert into cash_tables (id, club_id, title, format, game_type, sb, bb, seats, buyin_min, buyin_max,
         rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1, $2, $1, 'ring', $3, $4, $5, 6, 100, 1000, 0, 0, false)`,
      [table, DEFAULT_CLUB_ID, over.game ?? "NLH", bb / 2, bb],
    );
    if (on) await saveOptions("table", table, DEFAULT_CLUB_ID, { earlyLeave: true });
    return table;
  }
  /** A finished hand at this table, saved the way club-fees.ts and hand-history.ts do. */
  let handNo = 1000;
  async function savedHand(table: string, players: string[]) {
    const [row] = await sql<{ id: string }>(
      `insert into hand_fees (club_id, table_id, hand_no, pot) values ($1, $2, $3, 30) returning id`,
      [DEFAULT_CLUB_ID, table, ++handNo],
    );
    await sql("insert into hand_records (hand_fee_id, players_json) values ($1, $2)", [
      row!.id,
      JSON.stringify(players.map((memberId, seat) => ({ seat, memberId, name: memberId }))),
    ]);
  }
  async function seated(on: boolean, hands: number, over: { bb?: number; game?: string } = {}) {
    const table = await makeTable(on, over);
    const who = await makePlayer();
    await sitAtTable(table, who, 0, 200);
    for (let i = 0; i < hands; i++) await savedHand(table, [who, "someone"]);
    return { table, who };
  }
  const isSeated = async (table: string, who: string) =>
    (await sql("select 1 from table_seats where table_id = $1 and member_id = $2", [table, who])).length === 1;
  const balance = async (who: string) =>
    Number((await sql<{ b: string }>("select chip_balance as b from members where id = $1", [who]))[0]!.b);

  await t.test("off: no warning and no wait", async () => {
    const { table, who } = await seated(false, 2);
    assert.equal(await handsBeforeLeaving(table, who), 0);
    await leaveTable(table, who);
    await sitDown(table, who, 0, 100);
    assert.ok(await isSeated(table, who));
  });

  await t.test("on: warned, can always leave, then waits 5 minutes for the same game and blinds", async () => {
    const { table, who } = await seated(true, 3);
    await savedHand(table, ["someone", "else"]); // not dealt in: doesn't count
    assert.equal(await handsBeforeLeaving(table, who), 7);
    await leaveTable(table, who);
    assert.equal(await balance(who), 5000, "leaving pays everything back");
    const wait = await earlyLeaveWait(table, who);
    assert.ok(wait > 280 && wait <= 300, `${wait} seconds`);

    await assert.rejects(sitDown(table, who, 0, 100), /before 10 hands. You can sit here in 5 minutes/);
    // same game and blinds: also a table without the rule, and one nobody has opened yet
    const same = await makeTable(false);
    await assert.rejects(sitDown(same, who, 0, 100), /before 10 hands/);
    await sitAtTable(same, await makePlayer(), 1, 100);
    await assert.rejects(sitDown(same, who, 0, 100), /before 10 hands/);
    assert.equal(await balance(who), 5000);
    // other blinds or another game are fine, and so is everybody else
    await sitDown(await makeTable(true, { bb: 40 }), who, 0, 100);
    await sitDown(await makeTable(true, { game: "PLO" }), who, 0, 100);
    await sitDown(table, await makePlayer(), 2, 100);

    await sql("update chip_ledger set created_at = created_at - interval '5 minutes 1 second' where member_id = $1", [who]);
    await sitDown(table, who, 0, 100);
    assert.ok(await isSeated(table, who));
  });

  await t.test("10 hands: free to go and come back", async () => {
    const { table, who } = await seated(true, 9);
    assert.equal(await handsBeforeLeaving(table, who), 1);
    await savedHand(table, [who, "someone"]);
    assert.equal(await handsBeforeLeaving(table, who), 0);
    await leaveTable(table, who);
    await sitDown(table, who, 0, 100);
    // a new visit starts counting again
    await savedHand(table, [who, "someone"]);
    assert.equal(await handsBeforeLeaving(table, who), 9);
  });

  await t.test("nobody to play with, or everything lost: no wait", async () => {
    const quiet = await seated(true, 0);
    assert.equal(await handsBeforeLeaving(quiet.table, quiet.who), 0);
    await leaveTable(quiet.table, quiet.who);
    await sitDown(quiet.table, quiet.who, 0, 100);

    const lost = await seated(true, 2);
    await sql("update table_seats set stack = 0 where table_id = $1 and member_id = $2", [lost.table, lost.who]);
    await leaveTable(lost.table, lost.who);
    await sitDown(lost.table, lost.who, 0, 100);
    assert.ok(await isSeated(lost.table, lost.who));
  });

  await t.test("the club closing the table is not leaving early", async () => {
    const { closeTable } = await import("./club");
    const { table, who } = await seated(true, 2);
    await closeTable(table);
    await sitDown(await makeTable(true), who, 0, 100);
  });

  await t.test("All-in or Fold has no such rule", async () => {
    const { table, who } = await seated(true, 2, { game: "AOF_NLH" });
    assert.equal(await handsBeforeLeaving(table, who), 0);
    await leaveTable(table, who);
    await sitDown(table, who, 0, 100);
  });

  await t.test("a hand played after you left never adds a wait", async () => {
    const { table, who } = await seated(true, 0);
    assert.equal(await handsBeforeLeaving(table, who), 0);
    await leaveTable(table, who);
    assert.equal(await earlyLeaveWait(table, who), 0);
    await savedHand(table, ["someone", "else"]);
    assert.equal(await earlyLeaveWait(table, who), 0);
  });

  await t.test("a table nobody has opened checks it in the same step as the payment", async () => {
    const { table, who } = await seated(true, 2);
    await leaveTable(table, who);
    await assert.rejects(sitAtTable(await makeTable(false), who, 0, 100), /before 10 hands/);
    assert.equal(await balance(who), 5000);
  });

  await t.test("the hand being played counts, once", async () => {
    const table = await makeTable(true);
    const [a, b] = [await makePlayer(), await makePlayer()];
    await sitAtTable(table, a, 0, 500);
    await sitAtTable(table, b, 1, 500);
    await getTableView(table, a, { advance: true });
    // first hand at a table that was quiet: the warning is already right
    assert.equal(await handsBeforeLeaving(table, a), 9);
    for (let i = 0; i < 8; i++) await savedHand(table, [a, b]);
    assert.equal(await handsBeforeLeaving(table, a), 1);
    await savedHand(table, [a, b]);
    assert.equal(await handsBeforeLeaving(table, a), 0, "nine finished and the tenth being played");
    for (const who of [a, b]) await playerAction(table, who, "fold").catch(() => undefined);
    assert.equal(await handsBeforeLeaving(table, a), 0);
    await leaveTable(table, a);
    assert.equal(await earlyLeaveWait(table, a), 0);
    // not dealt in yet: the running hand doesn't count for them
    const late = await seated(true, 3);
    assert.equal(await handsBeforeLeaving(late.table, late.who), 7);
  });

  await t.test("a real hand is counted", async () => {
    const table = await makeTable(true);
    const [a, b] = [await makePlayer(), await makePlayer()];
    await sitAtTable(table, a, 0, 500);
    await sitAtTable(table, b, 1, 500);
    await getTableView(table, a, { advance: true });
    for (const who of [a, b]) await playerAction(table, who, "fold").catch(() => undefined);
    assert.equal(await handsBeforeLeaving(table, a), 9);
    await leaveTable(table, a);
    assert.ok((await earlyLeaveWait(table, a)) > 0);
  });
});
