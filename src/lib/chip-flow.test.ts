import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

/**
 * Buy-in and cash-out must never create or lose a single chip:
 * every chip a player has is either in their club balance or on the table,
 * every change has a ledger line, and double taps or a hand in progress
 * can never pay twice or let anyone slip away with chips still in play.
 */
void test("buy-in and cash-out move exactly the right chips", async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { sitAtTable, leaveTable, getTableView, playerAction } = await import(
    "./table-play"
  );
  await ensureClubSeeded();

  let counter = 0;
  async function makeTable() {
    const key = `chips_${++counter}`;
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
         rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1, $2, $1, 'ring', 10, 20, 6, 100, 1000, 0, 0, false)`,
      [key, DEFAULT_CLUB_ID],
    );
    return key;
  }
  async function makePlayer(name: string, chips = 10000) {
    const memberId = `${name}_${++counter}`;
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance)
       values ($1, $2, $1, 'player', $3)`,
      [memberId, DEFAULT_CLUB_ID, chips],
    );
    await sql(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
       values ($1, $2, $3, $4, 'test_start', 'test')`,
      [`led_${memberId}`, DEFAULT_CLUB_ID, memberId, chips],
    );
    return memberId;
  }
  async function balance(memberId: string) {
    const [row] = await sql<{ chip_balance: string }>(
      "select chip_balance from members where id = $1",
      [memberId],
    );
    return Number(row!.chip_balance);
  }
  async function ledgerTotal(memberId: string) {
    const [row] = await sql<{ total: string | null }>(
      "select sum(amount) as total from chip_ledger where member_id = $1",
      [memberId],
    );
    return Number(row?.total ?? 0);
  }
  async function seatsOf(tableId: string, memberId: string) {
    return sql<{ seat_no: number; stack: string }>(
      "select seat_no, stack from table_seats where table_id = $1 and member_id = $2",
      [tableId, memberId],
    );
  }
  /** balance + chips on this table == what they started with; ledger agrees */
  async function assertWhole(memberId: string, tableId: string, start: number) {
    const onTable = (await seatsOf(tableId, memberId)).reduce(
      (a, s) => a + Number(s.stack),
      0,
    );
    assert.equal((await balance(memberId)) + onTable, start, "no chip created or lost");
    assert.equal(await ledgerTotal(memberId), await balance(memberId), "ledger matches balance");
  }

  await t.test("buy in, cash out: exact amounts and ledger", async () => {
    const table = await makeTable();
    const a = await makePlayer("a");
    await sitAtTable(table, a, 0, 500);
    assert.equal(await balance(a), 9500);
    assert.equal(Number((await seatsOf(table, a))[0]!.stack), 500);
    await assertWhole(a, table, 10000);
    await leaveTable(table, a);
    assert.equal(await balance(a), 10000);
    assert.equal((await seatsOf(table, a)).length, 0);
    await assertWhole(a, table, 10000);
  });

  await t.test("refused buy-ins change nothing", async () => {
    const table = await makeTable();
    const a = await makePlayer("a");
    const b = await makePlayer("b", 50);
    await sitAtTable(table, a, 0, 300);
    await assert.rejects(sitAtTable(table, a, 1, 300), /Already seated/);
    await assert.rejects(sitAtTable(table, b, 0, 100), /Not enough|Seat taken/);
    const c = await makePlayer("c");
    await assert.rejects(sitAtTable(table, c, 0, 300), /Seat taken/);
    await assert.rejects(sitAtTable(table, c, 1, 5000), /Buy-in must be/);
    assert.equal(await balance(a), 9700);
    assert.equal(await balance(b), 50);
    assert.equal(await balance(c), 10000);
    await assertWhole(a, table, 10000);
    await assertWhole(b, table, 50);
    await assertWhole(c, table, 10000);
  });

  await t.test("double taps: one seat, paid once; one cash-out", async () => {
    const table = await makeTable();
    const a = await makePlayer("a");
    const sits = await Promise.allSettled([
      sitAtTable(table, a, 0, 400),
      sitAtTable(table, a, 1, 400),
      sitAtTable(table, a, 2, 400),
    ]);
    assert.equal(sits.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await seatsOf(table, a)).length, 1);
    assert.equal(await balance(a), 9600);
    await assertWhole(a, table, 10000);
    const leaves = await Promise.allSettled([leaveTable(table, a), leaveTable(table, a)]);
    assert.equal(leaves.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(await balance(a), 10000);
    await assertWhole(a, table, 10000);
  });

  await t.test("cannot cash out while a hand is being played", async () => {
    const table = await makeTable();
    const a = await makePlayer("a");
    const b = await makePlayer("b");
    await sitAtTable(table, a, 0, 1000);
    await sitAtTable(table, b, 1, 1000);
    const view = await getTableView(table, a); // deals the first hand
    assert.ok(view.hand && view.hand.street === "preflop", "a hand is running");
    await assert.rejects(leaveTable(table, a), /Wait for the hand to finish/);
    await assert.rejects(leaveTable(table, b), /Wait for the hand to finish/);
    assert.equal(await balance(a), 9000);
    assert.equal(await balance(b), 9000);
  });

  await t.test("after a played hand both players cash out every chip, none extra", async () => {
    const table = await makeTable();
    const a = await makePlayer("a");
    const b = await makePlayer("b");
    await sitAtTable(table, a, 0, 1000);
    await sitAtTable(table, b, 1, 1000);
    let view = await getTableView(table, a);
    // whoever is to act folds; the other wins the blinds
    const actor = view.actions.length ? a : b;
    await playerAction(table, actor, "fold");
    view = await getTableView(table, a);
    assert.equal(view.hand?.street, "showdown");
    const stacks = (
      await sql<{ stack: string }>(
        "select stack from table_seats where table_id = $1 and member_id is not null",
        [table],
      )
    ).reduce((x, r) => x + Number(r.stack), 0);
    assert.equal(stacks, 2000, "chips on the table add up after the hand");
    await leaveTable(table, a);
    await leaveTable(table, b);
    assert.equal((await balance(a)) + (await balance(b)), 20000, "nothing created or lost");
    assert.notEqual(await balance(a), 10000, "the blinds moved from one player to the other");
    assert.equal(await ledgerTotal(a), await balance(a));
    assert.equal(await ledgerTotal(b), await balance(b));
  });

  await t.test("leaving bumps the hand version so a next deal can't include the leaver", async () => {
    const table = await makeTable();
    const a = await makePlayer("a");
    await sitAtTable(table, a, 0, 200);
    const [before] = await sql<{ version: number }>(
      "select version from table_runtime where table_id = $1",
      [table],
    );
    await leaveTable(table, a);
    const [after] = await sql<{ version: number }>(
      "select version from table_runtime where table_id = $1",
      [table],
    );
    assert.ok(Number(after!.version) > Number(before?.version ?? -1));
  });
});
