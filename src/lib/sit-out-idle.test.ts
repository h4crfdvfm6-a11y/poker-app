import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL = "";

void test("missed-hand sit-out for humans", { timeout: 180_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { sitAtTable, getTableView, playerAction, addBot, leaveTable } = await import("./table-play");
  const { sitDown } = await import("./sit-down");
  const { enforceActionTimeout } = await import("./action-timeout");
  const { setSitOut, markSeen, processPendingLeaves } = await import("./seat-presence");
  const { requestAddOn } = await import("./table-addon");
  const { idleHumansAfterHand, sitOutIdleHumans } = await import("./sit-out-idle");
  await ensureClubSeeded();

  let counter = 0;
  async function makeTable() {
    const key = `idle_${++counter}`;
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
         rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1, $2, $1, 'ring', 10, 20, 6, 100, 1000, 0, 0, false)`,
      [key, DEFAULT_CLUB_ID],
    );
    return key;
  }
  async function makePlayer(name: string) {
    const memberId = `${name}_${++counter}`;
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance)
       values ($1, $2, $1, 'player', 10000)`,
      [memberId, DEFAULT_CLUB_ID],
    );
    await sql(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
       values ($1, $2, $3, 10000, 'test_start', 'test')`,
      [`led_${memberId}`, DEFAULT_CLUB_ID, memberId],
    );
    return memberId;
  }
  async function seatRow(tableId: string, memberId: string) {
    const [row] = await sql<{
      stack: string;
      sitting_out: boolean;
      sat_out_at: string | null;
      member_id: string;
      is_bot: boolean;
    }>(
      `select stack, sitting_out, sat_out_at::text as sat_out_at, member_id, is_bot
       from table_seats where table_id = $1 and member_id = $2`,
      [tableId, memberId],
    );
    return row!;
  }
  async function skipShowdown(tableId: string) {
    const [rt] = await sql<{ state_json: string }>(
      "select state_json from table_runtime where table_id = $1",
      [tableId],
    );
    const st = JSON.parse(rt!.state_json);
    if (st.endedAt) {
      st.endedAt -= 60_000;
      await sql("update table_runtime set state_json = $1 where table_id = $2", [
        JSON.stringify(st),
        tableId,
      ]);
    }
  }
  async function drainTimeBank(memberId: string) {
    await sql(
      `insert into member_time_bank (member_id, cards) values ($1, 0)
       on conflict (member_id) do update set cards = 0`,
      [memberId],
    );
  }
  async function expireClock(tableId: string) {
    await sql(
      `update table_runtime set updated_at = now() - interval '30 seconds' where table_id = $1`,
      [tableId],
    );
  }
  async function seatMember(tableId: string, seatNo: number) {
    const [row] = await sql<{ member_id: string | null; is_bot: boolean }>(
      `select member_id, is_bot from table_seats where table_id = $1 and seat_no = $2`,
      [tableId, seatNo],
    );
    return row ?? { member_id: null, is_bot: false };
  }
  async function firstToAct(tableId: string) {
    const [rt] = await sql<{ state_json: string }>(
      "select state_json from table_runtime where table_id = $1",
      [tableId],
    );
    const st = JSON.parse(rt!.state_json) as { toAct: number | null };
    if (st.toAct == null) return null;
    return (await seatMember(tableId, st.toAct)).member_id;
  }
  async function finishHand(
    tableId: string,
    humans: string[],
    idleId?: string,
  ) {
    for (let i = 0; i < 40; i++) {
      const viewer = humans[0]!;
      let view = await getTableView(tableId, viewer);
      if (!view.hand || view.hand.street === "showdown" || view.hand.street === "waiting") {
        return view;
      }
      const toAct = view.hand.toAct;
      if (toAct == null) return view;
      const actor = await seatMember(tableId, toAct);
      if (actor.is_bot || !actor.member_id) {
        await expireClock(tableId);
        view = await getTableView(tableId, viewer, { advance: true, trusted: true });
        continue;
      }
      if (idleId && actor.member_id === idleId) {
        await drainTimeBank(actor.member_id);
        await expireClock(tableId);
        await enforceActionTimeout(tableId);
        continue;
      }
      const actorView = await getTableView(tableId, actor.member_id);
      const legal = actorView.actions.map((a) => a.type);
      const type = legal.includes("check")
        ? "check"
        : legal.includes("call")
          ? "call"
          : legal.includes("fold")
            ? "fold"
            : (legal[0] as "fold");
      await playerAction(tableId, actor.member_id, type);
    }
    throw new Error("hand did not finish");
  }

  await t.test("idleHumansAfterHand ignores bots, actors, and walks", () => {
    const idle = idleHumansAfterHand({
      street: "showdown",
      toAct: null,
      seats: [
        { seat: 0, memberId: "h1", name: "H1", isBot: false, hole: [{}, {}] },
        { seat: 1, memberId: "h2", name: "H2", isBot: false, hole: [{}, {}] },
        { seat: 2, memberId: "bot_1", name: "Bot", isBot: true, hole: [{}, {}] },
      ],
      facedDecision: ["h1", "bot_1"],
      humanActed: ["h1"],
      dealtIn: [0, 1, 2],
    } as never);
    assert.deepEqual(idle, []);
    const missed = idleHumansAfterHand({
      street: "showdown",
      toAct: null,
      seats: [
        { seat: 0, memberId: "h1", name: "H1", isBot: false, hole: [{}, {}] },
        { seat: 1, memberId: "h2", name: "H2", isBot: false, hole: [{}, {}] },
        { seat: 2, memberId: "bot_1", name: "Bot", isBot: true, hole: [{}, {}] },
      ],
      facedDecision: ["h2", "bot_1"],
      humanActed: [],
      dealtIn: [0, 1, 2],
    } as never);
    assert.deepEqual(missed, ["h2"]);
  });

  await t.test("a human who acts stays in", async () => {
    const table = await makeTable();
    const a = await makePlayer("act_a");
    const b = await makePlayer("act_b");
    await sitAtTable(table, a, 0, 1000);
    await sitAtTable(table, b, 1, 1000);
    await getTableView(table, a);
    await finishHand(table, [a, b]);
    const after = await getTableView(table, a);
    assert.equal(after.hand?.street, "showdown");
    assert.equal((await seatRow(table, a)).sitting_out, false);
    assert.equal((await seatRow(table, b)).sitting_out, false);
    await skipShowdown(table);
    const nextA = await getTableView(table, a);
    const nextB = await getTableView(table, b);
    assert.equal(nextA.hand?.handNo, 2);
    assert.ok(nextA.hand?.seats.find((s) => s.seat === nextA.meSeat)?.hole.length);
    assert.ok(nextB.hand?.seats.find((s) => s.seat === nextB.meSeat)?.hole.length);
  });

  await t.test("a human who takes no action is sat out after that hand", async () => {
    const table = await makeTable();
    const a = await makePlayer("idle_a");
    const b = await makePlayer("idle_b");
    await sitAtTable(table, a, 0, 1000);
    await sitAtTable(table, b, 1, 1000);
    await getTableView(table, a);
    const idleId = (await firstToAct(table)) ?? a;
    const other = idleId === a ? b : a;
    const stackBefore = Number((await seatRow(table, idleId)).stack);
    await finishHand(table, [a, b], idleId);
    const row = await seatRow(table, idleId);
    assert.equal(row.sitting_out, true, "sat out after the hand");
    assert.equal(row.member_id, idleId, "still seated");
    assert.ok(Number(row.stack) > 0, "chips stay on the seat");
    assert.equal(row.sat_out_at, null, "auto sit-out does not start the cash-out clock");
    assert.equal((await seatRow(table, other)).sitting_out, false);
    const view = await getTableView(table, idleId);
    assert.equal(view.seats.find((s) => s.seat === view.meSeat)?.sittingOut, true);
    assert.ok(Number(view.seats.find((s) => s.seat === view.meSeat)?.stack) > 0);
    assert.ok(stackBefore > 0);
  });

  await t.test("a sat-out human is not dealt the next hand", async () => {
    const table = await makeTable();
    const a = await makePlayer("out_a");
    const b = await makePlayer("out_b");
    const c = await makePlayer("out_c");
    await sitAtTable(table, a, 0, 1000);
    await sitAtTable(table, b, 1, 1000);
    await sitDown(table, c, 2, 1000);
    await finishHand(table, [a, b]);
    await skipShowdown(table);
    await getTableView(table, a);
    const idleId = (await firstToAct(table)) ?? a;
    await finishHand(table, [a, b, c], idleId);
    assert.equal((await seatRow(table, idleId)).sitting_out, true);
    await skipShowdown(table);
    const next = await getTableView(table, idleId);
    assert.equal(next.hand?.handNo, 3);
    const live = next.hand?.seats.find((s) => s.seat === next.meSeat);
    assert.ok(!live || live.hole.length === 0, "sat-out player is not dealt in");
    assert.equal(next.seats.find((s) => s.seat === next.meSeat)?.sittingOut, true);
    const dealt = next.hand?.seats.filter((s) => s.hole.length > 0) ?? [];
    assert.equal(dealt.length, 2);
    assert.ok(!dealt.some((s) => s.seat === next.meSeat));
  });

  await t.test("tapping rejoin deals them in again", async () => {
    const table = await makeTable();
    const a = await makePlayer("back_a");
    const b = await makePlayer("back_b");
    const c = await makePlayer("back_c");
    await sitAtTable(table, a, 0, 1000);
    await sitAtTable(table, b, 1, 1000);
    await sitDown(table, c, 2, 1000);
    await finishHand(table, [a, b]);
    await skipShowdown(table);
    await getTableView(table, a);
    const idleId = (await firstToAct(table)) ?? a;
    await finishHand(table, [a, b, c], idleId);
    assert.equal((await seatRow(table, idleId)).sitting_out, true);
    await setSitOut(table, idleId, false);
    assert.equal((await seatRow(table, idleId)).sitting_out, false);
    await skipShowdown(table);
    const next = await getTableView(table, idleId);
    assert.equal(next.hand?.handNo, 3);
    const live = next.hand?.seats.find((s) => s.seat === next.meSeat);
    assert.ok(live && live.hole.length > 0, "rejoined player is dealt in");
  });

  await t.test("bot seats are unaffected", async () => {
    const table = await makeTable();
    const a = await makePlayer("bot_h");
    const b = await makePlayer("bot_h2");
    await sitAtTable(table, a, 0, 1000);
    await sitAtTable(table, b, 1, 1000);
    await finishHand(table, [a, b]);
    await addBot(table, 2);
    // Keep every seat deep enough that a bust cannot empty the table or sit a bot out.
    // A stack of 0 is sat out by the existing rule, which is not this feature.
    await sql(
      `update table_seats set stack = 10000 where table_id = $1 and member_id is not null`,
      [table],
    );
    await skipShowdown(table);
    await getTableView(table, a);
    const botSeat = (
      await sql<{ seat_no: number }>(
        `select seat_no from table_seats where table_id = $1 and is_bot`,
        [table],
      )
    )[0]!;
    let idleId = (await firstToAct(table)) ?? a;
    if (idleId !== a && idleId !== b) idleId = a;
    await finishHand(table, [a, b], idleId);
    const botAfter = await sql<{ sitting_out: boolean; stack: string; is_bot: boolean }>(
      `select sitting_out, stack, is_bot from table_seats where table_id = $1 and is_bot`,
      [table],
    );
    assert.equal(botAfter.length, 1);
    assert.equal(botAfter[0]!.sitting_out, false, "bot is not sat out");
    assert.equal(botAfter[0]!.is_bot, true);
    assert.equal((await seatRow(table, idleId)).sitting_out, true);
    await skipShowdown(table);
    const next = await getTableView(table, a);
    assert.equal(next.hand?.handNo, 3);
    const botLive = next.hand?.seats.find((s) => s.seat === botSeat.seat_no);
    assert.ok(botLive && botLive.hole.length > 0, "bot is dealt the next hand");
    const idleView = await getTableView(table, idleId);
    const idleLive = idleView.hand?.seats.find((s) => s.seat === idleView.meSeat);
    assert.ok(!idleLive || idleLive.hole.length === 0);
    assert.equal(next.seats.find((s) => s.seat === botSeat.seat_no)?.sittingOut, false);
  });

  await t.test("sitting out never undoes a leave at the same moment", async () => {
    for (let i = 0; i < 24; i++) {
      const table = await makeTable();
      const a = await makePlayer("race_a");
      const b = await makePlayer("race_b");
      await sitAtTable(table, a, 0, 1000);
      await sitAtTable(table, b, 1, 1000);
      await getTableView(table, a);
      const idleId = (await firstToAct(table)) ?? a;
      await playerAction(table, idleId, "fold", 0, { timedOut: true });
      // as if the hand has just been settled and nobody has been sat out yet
      await sql(
        "update table_runtime set state_json = (state_json::jsonb - 'idleSitOutApplied')::text where table_id = $1",
        [table],
      );
      await Promise.all([
        (async () => {
          for (let k = 0; k < i % 12; k++) await sql("select 1");
          await sitOutIdleHumans(table);
        })(),
        leaveTable(table, a),
      ]);
      const [rt] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = $1", [table]);
      const seats = (JSON.parse(rt!.state_json) as { seats?: Array<{ memberId: string }> }).seats ?? [];
      assert.ok(!seats.some((s) => s.memberId === a), "the player who left is not put back into the hand");
    }
  });

  await t.test("a reused seat does not inherit an expired sit-out timer", async () => {
    const table = await makeTable();
    const a = await makePlayer("timer_a");
    const opp = await makePlayer("timer_opp");
    const b = await makePlayer("timer_b");
    await sitAtTable(table, a, 0, 500);
    await sitAtTable(table, opp, 1, 500);
    await getTableView(table, a);
    await finishHand(table, [a, opp]);
    await setSitOut(table, a, true);
    await sql(
      `update table_seats set sat_out_at = now() - interval '16 minutes'
       where table_id = $1 and member_id = $2`,
      [table, a],
    );
    await processPendingLeaves(table);
    assert.equal((await seatMember(table, 0)).member_id, null, "the expired sit-out cashes the first player out");
    await sitAtTable(table, b, 0, 500);
    await markSeen(table, b);
    await markSeen(table, opp);
    await skipShowdown(table);
    await getTableView(table, b);
    await finishHand(table, [b, opp], b);
    const sat = await seatRow(table, b);
    assert.equal(sat.sitting_out, true, "the new player is sat out after taking no action");
    assert.equal(sat.sat_out_at, null, "the old timer is cleared");
    const stackAfterSitOut = Number(sat.stack);
    assert.ok(stackAfterSitOut > 0, "chips stay on the seat");
    await markSeen(table, b);
    await processPendingLeaves(table);
    const still = await seatRow(table, b);
    assert.equal(still.member_id, b, "the new player keeps the seat");
    assert.equal(Number(still.stack), stackAfterSitOut);
    assert.equal(still.sitting_out, true);
  });

  await t.test("automatic sit-out keeps an existing voluntary timer", async () => {
    const table = await makeTable();
    const a = await makePlayer("keep_a");
    const b = await makePlayer("keep_b");
    await sitAtTable(table, a, 0, 500);
    await sitAtTable(table, b, 1, 500);
    await getTableView(table, a);
    const idleId = (await firstToAct(table)) ?? a;
    await setSitOut(table, idleId, true);
    const before = (await seatRow(table, idleId)).sat_out_at;
    assert.ok(before, "voluntary sit-out starts the timer");
    await finishHand(table, [a, b], idleId);
    const after = await seatRow(table, idleId);
    assert.equal(after.sitting_out, true);
    assert.equal(after.sat_out_at, before, "the voluntary timer is kept");
  });

  await t.test("a queued top-up does not deal an idle player back in", async () => {
    const table = await makeTable();
    const a = await makePlayer("top_a");
    const b = await makePlayer("top_b");
    await sitAtTable(table, a, 0, 500);
    await sitAtTable(table, b, 1, 500);
    await getTableView(table, a);
    const idleId = (await firstToAct(table)) ?? a;
    await requestAddOn(table, idleId, 100);
    await finishHand(table, [a, b], idleId);
    const sat = await seatRow(table, idleId);
    assert.equal(sat.sitting_out, true);
    assert.equal(Number(sat.stack), 490, "the idle player posted the small blind");
    await skipShowdown(table);
    const next = await getTableView(table, idleId);
    const after = await seatRow(table, idleId);
    assert.equal(Number(after.stack), 590, "the queued chips are added");
    assert.equal(after.sitting_out, true, "adding chips does not count as I'm back");
    assert.equal(after.member_id, idleId, "the idle player keeps the seat");
    const live = next.hand?.seats.find((s) => s.seat === next.meSeat);
    assert.ok(!live || live.hole.length === 0, "the idle player is not dealt in");
    assert.notEqual(next.hand?.handNo, 2, "heads-up play waits until the idle player comes back");
  });
});
