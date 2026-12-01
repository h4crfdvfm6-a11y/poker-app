import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("admin emergency tools", async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { sitAtTable, leaveTable, getTableView, playerAction } = await import("./table-play");
  const { voidHand, chipCheck, setTournamentPaused, isTournamentPaused } = await import(
    "./admin-tools"
  );
  const { logAdmin, listAdminAudit } = await import("./admin-audit");
  await ensureClubSeeded();

  let counter = 0;
  async function makeTable() {
    const key = `tools_${++counter}`;
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
         rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1, $2, $1, 'ring', 10, 20, 6, 100, 1000, 5, 3, false)`,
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

  await t.test("void hand gives every chip in the pot back and the table waits", async () => {
    const table = await makeTable();
    const a = await makePlayer("a");
    const b = await makePlayer("b");
    await sitAtTable(table, a, 0, 1000);
    await sitAtTable(table, b, 1, 1000);
    let view = await getTableView(table, a); // deals: blinds go in
    assert.equal(view.hand?.street, "preflop");
    // the player to act raises so there's more than the blinds in the middle
    const actor = view.actions.length ? a : b;
    await playerAction(table, actor, "raise", 100);
    const out = await voidHand(table);
    assert.equal(out.refunds.length, 2);
    const stacks = await sql<{ member_id: string; stack: string }>(
      "select member_id, stack from table_seats where table_id = $1 and member_id is not null",
      [table],
    );
    for (const s of stacks) assert.equal(Number(s.stack), 1000, "everyone back to their buy-in");
    const [rt] = await sql<{ phase: string; state_json: string }>(
      "select phase, state_json from table_runtime where table_id = $1",
      [table],
    );
    assert.equal(rt!.phase, "waiting");
    await assert.rejects(voidHand(table), /No hand is being played/);
    // nobody was charged rake, and both can cash out their full buy-in
    await leaveTable(table, a);
    await leaveTable(table, b);
    assert.equal(await balance(a), 10000);
    assert.equal(await balance(b), 10000);
  });

  await t.test("chip check finds a balance that changed without a record", async () => {
    const a = await makePlayer("check");
    let check = await chipCheck();
    assert.equal(check.players.find((p) => p.memberId === a)?.diff, 0);
    await sql("update members set chip_balance = chip_balance + 77 where id = $1", [a]);
    check = await chipCheck();
    assert.equal(check.players.find((p) => p.memberId === a)?.diff, 77);
    assert.equal(check.ok, false);
    assert.equal(check.players[0]!.memberId, a, "mismatches are listed first");
  });

  await t.test("pause stops new deals and the blinds clock; resume carries on", async () => {
    const tbl = await makeTable();
    await sql(
      `insert into tournaments (id, club_id, title, buy_in, fee, starting_stack, max_players,
         blind_minutes, status, table_id, blind_level, level_started_at)
       values ('t_pause', $1, 'Pause test', 100, 0, 1000, 2, 10, 'running', $2, 1,
         now() - interval '5 minutes')`,
      [DEFAULT_CLUB_ID, tbl],
    );
    await setTournamentPaused("t_pause", true);
    assert.equal(await isTournamentPaused(tbl), true);
    await assert.rejects(setTournamentPaused("t_pause", true), /Only a running tournament/);
    await setTournamentPaused("t_pause", false);
    assert.equal(await isTournamentPaused(tbl), false);
    const [row] = await sql<{ mins: string }>(
      `select extract(epoch from (now() - level_started_at)) / 60 as mins from tournaments where id = 't_pause'`,
    );
    assert.ok(Number(row!.mins) < 6, "the paused time doesn't count towards the level");
  });

  await t.test("admin log records each action", async () => {
    await logAdmin("Test", "one");
    await logAdmin("Test", { two: 2 });
    const details = (await listAdminAudit(10)).map((r) => r.detail);
    assert.ok(details.includes("one"));
    assert.ok(details.includes('{"two":2}'));
  });
});
