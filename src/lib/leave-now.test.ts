import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL = "";

void test("leave and sit out take effect without waiting on a disabled button", async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { sitAtTable, getTableView, playerAction } = await import("./table-play");
  const { sitDown } = await import("./sit-down");
  const { requestLeave, keepLeavingTablesMoving, markSeen, mySeatedTables, processPendingLeaves, setSitOut } = await import("./seat-presence");
  await ensureClubSeeded();

  let counter = 0;
  async function makeTable() {
    const key = `leave_${++counter}`;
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
    return memberId;
  }
  async function balance(memberId: string) {
    const [row] = await sql<{ chip_balance: string }>(
      "select chip_balance from members where id = $1",
      [memberId],
    );
    return Number(row!.chip_balance);
  }
  async function seatPlayer(tableId: string, memberId: string, seatNo: number, buyIn: number) {
    const rows = await sql("select 1 from table_seats where table_id = $1 limit 1", [tableId]);
    if (!rows.length) {
      await sitAtTable(tableId, memberId, seatNo, buyIn);
      return;
    }
    await sql(
      `update table_seats
       set member_id = $3, display_name = $3, stack = $4, is_bot = false, sitting_out = false
       where table_id = $1 and seat_no = $2 and member_id is null`,
      [tableId, seatNo, memberId, buyIn],
    );
    await sql("update members set chip_balance = chip_balance - $2 where id = $1", [memberId, buyIn]);
  }
  async function seated(tableId: string, memberId: string) {
    const rows = await sql("select 1 from table_seats where table_id = $1 and member_id = $2", [
      tableId,
      memberId,
    ]);
    return rows.length > 0;
  }

  await t.test("leaving during a heads-up hand takes the player off the table", async () => {
    const table = await makeTable();
    const a = await makePlayer("leave_a");
    const b = await makePlayer("leave_b");
    await sitAtTable(table, a, 0, 1000);
    await sitAtTable(table, b, 1, 1000);
    const view = await getTableView(table, a);
    assert.equal(view.hand?.street, "preflop");
    const result = await requestLeave(table, a);
    assert.equal(result, "left");
    assert.equal(await seated(table, a), false);
    const bSeat = (await getTableView(table, b)).seats.find((seat) => seat.memberId === b);
    assert.equal((await balance(a)) + (await balance(b)) + Number(bSeat?.stack ?? 0), 20000);
    assert.ok((await balance(a)) < 10000, "chips already posted stay in the hand");
  });

  await t.test("a table poll does not cancel a leave that is still finishing", async () => {
    const table = await makeTable();
    const a = await makePlayer("poll_a");
    const b = await makePlayer("poll_b");
    const c = await makePlayer("poll_c");
    await seatPlayer(table, a, 0, 1000);
    await seatPlayer(table, b, 1, 1000);
    await seatPlayer(table, c, 2, 1000);
    const view = await getTableView(table, a);
    assert.equal(view.hand?.street, "preflop");
    assert.equal(view.hand?.seats.filter((seat) => seat.hole?.length).length, 3);
    const result = await requestLeave(table, a);
    assert.equal(result, "after-hand");
    assert.equal(await seated(table, a), true);
    // the lobby takes the table off the screen now, not when the hand ends
    assert.deepEqual((await mySeatedTables(a)).map((t) => [t.table_id, t.leaving]), [[table, true]]);
    assert.deepEqual((await mySeatedTables(b)).map((t) => [t.table_id, t.leaving]), [[table, false]]);
    await markSeen(table, a);
    const [flag] = await sql<{ leave_requested: boolean }>(
      "select leave_requested from table_seats where table_id = $1 and member_id = $2",
      [table, a],
    );
    assert.equal(flag?.leave_requested, true);
    // Finish the hand, then the next poll takes the leaver off.
    for (let i = 0; i < 12; i++) {
      const [runtime] = await sql<{ state_json: string }>(
        "select state_json from table_runtime where table_id = $1",
        [table],
      );
      const state = JSON.parse(runtime?.state_json || "{}") as { street?: string; toAct?: number | null };
      if (!state.street || state.street === "showdown" || state.street === "waiting") break;
      const [actor] = await sql<{ member_id: string }>(
        "select member_id from table_seats where table_id = $1 and seat_no = $2",
        [table, state.toAct],
      );
      if (!actor?.member_id) break;
      const other = await getTableView(table, actor.member_id);
      if (!other.actions.length) break;
      const fold = other.actions.find((action) => action.type === "fold");
      const check = other.actions.find((action) => action.type === "check");
      const call = other.actions.find((action) => action.type === "call");
      await playerAction(table, actor.member_id, (fold ?? check ?? call)!.type);
    }
    await processPendingLeaves(table);
    assert.equal(await seated(table, a), false);
    const left = await getTableView(table, b);
    const stacks = left.seats.reduce((sum, seat) => sum + (seat.empty ? 0 : seat.stack), 0);
    assert.equal((await balance(a)) + (await balance(b)) + (await balance(c)) + stacks, 30000);
  });

  await t.test("nobody looks at the table after leaving: the lobby still brings the chips back", async () => {
    const table = await makeTable();
    const a = await makePlayer("gone_a");
    const b = await makePlayer("gone_b");
    const c = await makePlayer("gone_c");
    await seatPlayer(table, a, 0, 1000);
    await seatPlayer(table, b, 1, 1000);
    await seatPlayer(table, c, 2, 1000);
    await getTableView(table, a);
    assert.equal(await requestLeave(table, a), "after-hand");
    for (let i = 0; i < 20 && (await seated(table, a)); i++) {
      // the others don't act, so their time runs out
      await sql("update table_runtime set updated_at = now() - interval '5 minutes' where table_id = $1", [table]);
      await keepLeavingTablesMoving([table]);
    }
    assert.equal(await seated(table, a), false);
    assert.deepEqual(await mySeatedTables(a), []);
    const [sum] = await sql<{ n: string }>("select coalesce(sum(stack), 0) as n from table_seats where table_id = $1", [table]);
    const [hand] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = $1", [table]);
    const live = JSON.parse(hand!.state_json) as { street?: string; seats?: Array<{ stack: number; contributed: number }> };
    const onTable = live.street && live.street !== "showdown" && live.street !== "waiting"
      ? live.seats!.reduce((n, s) => n + s.stack + s.contributed, 0)
      : Number(sum!.n);
    assert.equal((await balance(a)) + (await balance(b)) + (await balance(c)) + onTable, 30000);
  });

  await t.test("sitting out skips the next hand", async () => {
    const table = await makeTable();
    const a = await makePlayer("sit_a");
    const b = await makePlayer("sit_b");
    const c = await makePlayer("sit_c");
    await seatPlayer(table, a, 0, 1000);
    await seatPlayer(table, b, 1, 1000);
    await seatPlayer(table, c, 2, 1000);
    let view = await getTableView(table, a);
    assert.equal(view.hand?.seats.filter((seat) => seat.hole?.length).length, 3);
    assert.equal(view.hand?.street, "preflop");
    await setSitOut(table, a, true);
    const [sat] = await sql<{ sitting_out: boolean }>(
      "select sitting_out from table_seats where table_id = $1 and member_id = $2",
      [table, a],
    );
    assert.equal(sat?.sitting_out, true);
    const players = [a, b, c];
    for (let i = 0; i < 16; i++) {
      const [runtime] = await sql<{ state_json: string }>(
        "select state_json from table_runtime where table_id = $1",
        [table],
      );
      const state = JSON.parse(runtime?.state_json || "{}") as { street?: string; toAct?: number | null };
      if (!state.street || state.street === "showdown" || state.street === "waiting") break;
      const [actor] = await sql<{ member_id: string }>(
        "select member_id from table_seats where table_id = $1 and seat_no = $2",
        [table, state.toAct],
      );
      if (!actor?.member_id || !players.includes(actor.member_id)) break;
      const actorView = await getTableView(table, actor.member_id);
      const action = actorView.actions.find((item) => item.type === "fold")
        ?? actorView.actions.find((item) => item.type === "check")
        ?? actorView.actions.find((item) => item.type === "call");
      if (!action) break;
      await playerAction(table, actor.member_id, action.type);
    }
    await sql(
      `update table_runtime
       set state_json = jsonb_set(state_json::jsonb, '{endedAt}', to_jsonb((extract(epoch from now()) * 1000 - 5000)::bigint))::text
       where table_id = $1`,
      [table],
    );
    await getTableView(table, b, { advance: true });
    const [still] = await sql<{ sitting_out: boolean }>(
      "select sitting_out from table_seats where table_id = $1 and member_id = $2",
      [table, a],
    );
    assert.equal(still?.sitting_out, true);
    const [nextRuntime] = await sql<{ state_json: string }>(
      "select state_json from table_runtime where table_id = $1",
      [table],
    );
    const nextState = JSON.parse(nextRuntime?.state_json || "{}") as {
      street?: string;
      seats?: Array<{ memberId: string; hole?: unknown[] }>;
    };
    assert.ok(nextState.street && nextState.street !== "waiting" && nextState.street !== "showdown", "next hand started");
    const live = nextState.seats?.find((seat) => seat.memberId === a);
    assert.ok(!live?.hole?.length, "sat-out player is not dealt into the next hand");
  });
});
