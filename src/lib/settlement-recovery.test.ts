import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

/**
 * A hand that reaches showdown must settle even if the process stops before
 * rake, jackpot fees and stacks are written. A later poll finishes that work
 * once, then the next hand can start. Nobody has to leave the table.
 */
void test("an interrupted showdown recovers on the next poll and pays once", { timeout: 90_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { sitAtTable, getTableView } = await import("./table-play");
  const { recordHandFees } = await import("./club-fees");
  const { applyAction } = await import("./poker/engine");
  const { markHumanActed, noteFacedDecision } = await import("./sit-out-idle");
  await ensureClubSeeded();
  await sql("update bbjp_settings set enabled = true where club_id = $1", [DEFAULT_CLUB_ID]);

  const tableId = "recover_cash";
  const a = "recover_a";
  const b = "recover_b";
  await sql(
    `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
       rake_percent, rake_cap_bb, bbjp_enabled)
     values ($1, $2, $1, 'ring', 1, 2, 2, 100, 500, 5, 3, true)`,
    [tableId, DEFAULT_CLUB_ID],
  );
  for (const id of [a, b]) {
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', 1000)`,
      [id, DEFAULT_CLUB_ID],
    );
  }
  await sitAtTable(tableId, a, 0, 200);
  await sitAtTable(tableId, b, 1, 200);
  await getTableView(tableId, a, { advance: true });

  async function runtime() {
    const [row] = await sql<{
      hand_no: number;
      phase: string;
      settled_hand_no: number;
      economy_hand_no: number;
      state_json: string;
    }>(
      `select hand_no, phase, settled_hand_no, coalesce(economy_hand_no, 0) as economy_hand_no, state_json
       from table_runtime where table_id = $1`,
      [tableId],
    );
    return row!;
  }
  async function rake() {
    const [row] = await sql<{ total_rake: string }>("select total_rake from club_rake where club_id = $1", [
      DEFAULT_CLUB_ID,
    ]);
    return Number(row?.total_rake ?? 0);
  }
  async function jackpot() {
    const [row] = await sql<{ balance: string; backup: string }>(
      "select balance, backup from bbjp_settings where club_id = $1",
      [DEFAULT_CLUB_ID],
    );
    return Number(row?.balance ?? 0) + Number(row?.backup ?? 0);
  }
  async function stacks() {
    const rows = await sql<{ stack: string }>(
      "select stack from table_seats where table_id = $1 and member_id is not null",
      [tableId],
    );
    return rows.reduce((sum, row) => sum + Number(row.stack), 0);
  }
  async function feeRows(handNo: number) {
    const rows = await sql<{ n: string }>(
      "select count(*)::text as n from hand_fees where table_id = $1 and hand_no = $2",
      [tableId, handNo],
    );
    return Number(rows[0]?.n ?? 0);
  }
  async function economyRows(handNo: number) {
    const rows = await sql<{ n: string }>(
      "select count(*)::text as n from hand_economy where table_id = $1 and hand_no = $2",
      [tableId, handNo],
    ).catch(() => [{ n: "0" }]);
    return Number(rows[0]?.n ?? 0);
  }
  function cents(n: number) {
    return Math.round(n * 100) / 100;
  }
  async function playToShowdown() {
    const live = await runtime();
    let state = JSON.parse(live.state_json);
    let guard = 0;
    let raised = false;
    while (state.street !== "showdown" && state.toAct != null && guard++ < 30) {
      const seat = state.seats.find((s: { seat: number }) => s.seat === state.toAct);
      const toCall = state.currentBet - seat.bet;
      // Real table actions record who faced a decision and who tapped.
      // Without that, idle sit-out treats these players as having taken no action.
      noteFacedDecision(state);
      // Build a pot large enough for the jackpot fee, and leave both stacks alive.
      if (!raised && state.street === "preflop" && seat.stack > 30) {
        state = applyAction(state, seat.seat, "raise", 20);
        raised = true;
      } else {
        state = applyAction(state, seat.seat, toCall > 0 ? "call" : "check");
      }
      if (seat.memberId) markHumanActed(state, seat.memberId);
    }
    assert.equal(state.street, "showdown");
    assert.ok(state.result, "the interrupted hand has a result");
    assert.ok(
      state.seats.every((s: { stack: number }) => s.stack > 0),
      "both players still have chips for the next hand",
    );
    return state;
  }
  async function storeUnsettled(state: { handNo: number }) {
    await sql(
      `update table_runtime
       set state_json = $2, phase = 'showdown', hand_no = $3, settled_hand_no = 0, economy_hand_no = 0, version = version + 1
       where table_id = $1`,
      [tableId, JSON.stringify(state), state.handNo],
    );
  }

  // Stage 1: the showdown is stored, then the server stops before any settlement.
  const first = await playToShowdown();
  const handNo = first.handNo;
  const rakeBefore = await rake();
  const jackpotBefore = await jackpot();
  await storeUnsettled(first);

  // A seated poll recovers it. No player leaves.
  await Promise.all([
    getTableView(tableId, a, { advance: true }),
    getTableView(tableId, b, { advance: true }),
  ]);
  const recovered = await runtime();
  const rakeAfter = await rake();
  const jackpotAfter = await jackpot();
  const rakePaid = cents(rakeAfter - rakeBefore);
  const jackpotPaid = cents(jackpotAfter - jackpotBefore);
  assert.equal(recovered.settled_hand_no, handNo, "poll settles the interrupted showdown");
  assert.ok(rakePaid > 0, "recovery records the hand rake");
  assert.ok(jackpotPaid > 0, "recovery records the jackpot fee");
  assert.equal(await feeRows(handNo), 1, "one hand record");
  assert.equal(await economyRows(handNo), 1, "one money settlement");
  assert.equal(cents(await stacks()), cents(400 - rakePaid - jackpotPaid), "chips, rake and jackpot still add up");

  // Stage 2: money already moved, but the settled mark was lost and stacks were rolled back.
  await sql("update table_seats set stack = 200 where table_id = $1 and member_id is not null", [tableId]);
  await sql("update table_runtime set settled_hand_no = 0, economy_hand_no = $2 where table_id = $1", [
    tableId,
    handNo,
  ]);
  await Promise.all([
    getTableView(tableId, a, { advance: true }),
    getTableView(tableId, b, { advance: true }),
  ]);
  assert.equal(await rake(), rakeAfter, "rake is unchanged after a repeated recovery");
  assert.equal(await jackpot(), jackpotAfter, "jackpot fee is unchanged after a repeated recovery");
  assert.equal(await feeRows(handNo), 1, "hand record stays unique");
  assert.equal(await economyRows(handNo), 1);
  assert.equal((await runtime()).settled_hand_no, handNo);
  assert.equal(cents(await stacks()), cents(400 - rakePaid - jackpotPaid), "stacks are restored without paying again");

  // After the showdown pause, the next hand starts.
  const settledState = JSON.parse((await runtime()).state_json);
  settledState.endedAt = Date.now() - 10_000;
  await sql("update table_runtime set state_json = $2 where table_id = $1", [
    tableId,
    JSON.stringify(settledState),
  ]);
  await getTableView(tableId, a, { advance: true });
  const next = await runtime();
  assert.equal(next.hand_no, handNo + 1, "the next hand starts after recovery");
  assert.equal(next.phase, "hand");

  // Stage 3: the hand record was written, then settlement stopped before the money moved.
  const second = await playToShowdown();
  const secondHand = second.handNo;
  await storeUnsettled(second);
  await recordHandFees(tableId, DEFAULT_CLUB_ID, second);
  assert.equal(await feeRows(secondHand), 1);
  await getTableView(tableId, a, { advance: true });
  const afterFees = await runtime();
  assert.equal(afterFees.settled_hand_no, secondHand, "recovery finishes a hand whose record was already written");
  assert.equal(await feeRows(secondHand), 1, "the existing hand record is not written again");
  assert.ok(cents((await rake()) - rakeBefore) > rakePaid);
  assert.equal(
    cents((await stacks()) + (await rake()) - rakeBefore + (await jackpot()) - jackpotBefore),
    400,
    "second-hand chips stay conserved",
  );

  // Stage 4: the settlement claim was taken, then the process stopped before the money row.
  const settledSecond = JSON.parse((await runtime()).state_json);
  settledSecond.endedAt = Date.now() - 10_000;
  await sql("update table_runtime set state_json = $2 where table_id = $1", [
    tableId,
    JSON.stringify(settledSecond),
  ]);
  await getTableView(tableId, a, { advance: true });
  const thirdLive = await runtime();
  assert.equal(thirdLive.hand_no, secondHand + 1, "play continues after the fee-stage recovery");
  const third = await playToShowdown();
  const thirdHand = third.handNo;
  await sql(
    `update table_runtime
     set state_json = $2, phase = 'showdown', hand_no = $3, settled_hand_no = 0, economy_hand_no = $3
     where table_id = $1`,
    [tableId, JSON.stringify(third), thirdHand],
  );
  await sql("delete from hand_economy where table_id = $1 and hand_no = $2", [tableId, thirdHand]).catch(
    () => undefined,
  );
  await sql("delete from hand_fees where table_id = $1 and hand_no = $2", [tableId, thirdHand]).catch(
    () => undefined,
  );
  await getTableView(tableId, null, { advance: true, trusted: true });
  const claimed = await runtime();
  assert.equal(claimed.settled_hand_no, thirdHand, "a stuck claim still settles");
  assert.equal(
    cents((await stacks()) + (await rake()) - rakeBefore + (await jackpot()) - jackpotBefore),
    400,
    "stuck-claim chips stay conserved",
  );
  const rakeClaimed = await rake();
  const jackpotClaimed = await jackpot();
  await getTableView(tableId, a, { advance: true });
  assert.equal(await rake(), rakeClaimed, "stuck-claim recovery does not add rake twice");
  assert.equal(await jackpot(), jackpotClaimed, "stuck-claim recovery does not add the jackpot fee twice");
  assert.equal(await feeRows(thirdHand), 1);
  assert.equal(await economyRows(thirdHand), 1);
});
