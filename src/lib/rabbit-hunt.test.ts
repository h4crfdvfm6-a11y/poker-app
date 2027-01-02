import assert from "node:assert/strict";
import test from "node:test";
import { applyAction, startHand, type EngineState } from "./poker/engine";
import { cardId } from "./poker/cards";
import { rabbitBoards } from "./poker/rabbit";
import { TABLE_OPTIONS, withDefaults } from "./play-options";

process.env.DATABASE_URL = "";
process.env.TEST_BOTS = "0";

function hand(handNo = 1, extra = {}) {
  return startHand([
    { seat: 0, memberId: "rabbit_a", name: "A", stack: 500 },
    { seat: 1, memberId: "rabbit_b", name: "B", stack: 500 },
  ], { handNo, button: 0, sb: 1, bb: 2, rakePercent: 0, rakeCapBb: 0,
    bbjpEnabled: false, bbjpTrigger: "AAAKK", ...extra });
}

function reach(state: EngineState, street: string) {
  for (let i = 0; state.street !== street && i < 20; i++) {
    const actor = state.seats.find((s) => s.seat === state.toAct)!;
    applyAction(state, state.toAct!, state.currentBet > actor.bet ? "call" : "check");
  }
  assert.equal(state.street, street);
}

test("off by default; active hands, run votes and real showdowns have no rabbit board", () => {
  assert.equal(withDefaults(TABLE_OPTIONS, {}).rabbitHunt, false);
  const state = hand();
  for (const street of ["preflop", "flop", "turn", "river"]) {
    reach(state, street);
    assert.equal(rabbitBoards(state), null, street);
  }
  reach(state, "showdown");
  assert.equal(rabbitBoards(state), null);
  const vote = hand(2, { runMore: true });
  applyAction(vote, vote.toAct!, "allin");
  applyAction(vote, vote.toAct!, "call");
  assert.ok(vote.runVote);
  assert.equal(rabbitBoards(vote), null);
});

test("burn order on preflop, flop and turn; repeat taps never draw or change chips", () => {
  for (const street of ["preflop", "flop", "turn"]) {
    const state = hand();
    reach(state, street);
    const deck = [...state.deck];
    const prefix = state.board.map(cardId);
    const expected = [...prefix];
    while (expected.length < 5) {
      deck.pop();
      const n = expected.length === 0 ? 3 : 1;
      for (let i = 0; i < n; i++) expected.push(cardId(deck.pop()!));
    }
    applyAction(state, state.toAct!, "fold");
    const before = JSON.stringify(state);
    assert.deepEqual(rabbitBoards(state), [expected]);
    assert.deepEqual(rabbitBoards(state), [expected]);
    assert.equal(JSON.stringify(state), before, "no live mutation, timer or payout change");
    assert.equal(new Set(expected).size, 5);
    assert.ok(state.seats.every((s) => s.hole.every((c) => !expected.includes(cardId(c)))));
    const unsettled = structuredClone(state);
    unsettled.result = null;
    assert.equal(rabbitBoards(unsettled), null);
  }
});

test("double bomb board uses its reserved deck, and supports Omaha and short deck", () => {
  for (const gameType of ["NLH", "PLO6", "SHORT_DECK"] as const) {
    const state = hand(1, { gameType });
    applyAction(state, state.toAct!, "fold");
    assert.equal(rabbitBoards(state)?.[0]?.length, 5);
  }
  const state = hand(1, { bombAnte: 2, doubleBoard: true });
  assert.equal(state.street, "flop");
  applyAction(state, state.toAct!, "fold");
  const before = JSON.stringify(state);
  const boards = rabbitBoards(state)!;
  assert.equal(boards.length, 2);
  assert.deepEqual(boards[0]!.slice(0, 3), state.board.map(cardId));
  assert.deepEqual(boards[1]!.slice(0, 3), state.boards![1]!.map(cardId));
  assert.equal(new Set(boards.flat()).size, 10);
  assert.equal(JSON.stringify(state), before);
});

test("finished records: participant and club boundaries, no live-hand leak, no history leak", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const { getTableView } = await import("./table-play");
  const { recordHandFees } = await import("./club-fees");
  const { handDetail } = await import("./hand-history");
  const { saveOptions } = await import("./option-store");
  const { rabbitOffer, requestRabbit } = await import("./rabbit-hunt");
  await club.ensureClubSeeded();
  const clubId = club.DEFAULT_CLUB_ID;
  for (const memberId of ["rabbit_a", "rabbit_b", "rabbit_spectator"]) {
    await sql("insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', 10000)", [memberId, clubId]);
  }
  const table = await club.createTable({ title: "Rabbit", sb: 1, bb: 2, seats: 6, buyinMin: 100,
    buyinMax: 400, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, isPrivate: true, gameType: "NLH", clubId } as never);
  await getTableView(table.id, null, { trusted: true });
  const runtime = async (state: EngineState, settled = state.handNo) => {
    await sql("update table_runtime set hand_no = $2, phase = $3, state_json = $4, settled_hand_no = $5 where table_id = $1",
      [table.id, state.handNo, state.street === "showdown" ? "showdown" : "hand", JSON.stringify(state), settled]);
  };
  const save = async (state: EngineState) => {
    await runtime(state);
    await recordHandFees(table.id, clubId, state);
  };
  const off = hand(1);
  applyAction(off, off.toAct!, "fold");
  await save(off);
  await assert.rejects(requestRabbit(table.id, "rabbit_a", 1), /not available/);
  await saveOptions("table", table.id, clubId, { rabbitHunt: true });
  await assert.rejects(requestRabbit(table.id, "rabbit_a", 1), /not available/, "turning on cannot reconstruct old hands");
  const active = hand(2);
  await runtime(active, 1);
  await recordHandFees(table.id, clubId, active);
  assert.equal(await rabbitOffer(table.id, "rabbit_a"), null);
  await assert.rejects(requestRabbit(table.id, "rabbit_a", 2), /not available/, "not even a dealt-in player gets cards mid-hand");
  reach(active, "flop");
  applyAction(active, active.toAct!, "fold");
  await save(active);
  assert.deepEqual(await rabbitOffer(table.id, "rabbit_a"), { handNo: 2 }, "poll never includes cards");
  const result = await requestRabbit(table.id, "rabbit_a", 2);
  assert.deepEqual(result, { handNo: 2, boards: rabbitBoards(active) });
  assert.deepEqual(await requestRabbit(table.id, "rabbit_b", 2), result, "folded players are eligible");
  await assert.rejects(requestRabbit(table.id, "rabbit_spectator", 2), /not available/);
  await assert.rejects(requestRabbit(table.id, "missing", 2), /not available/);
  assert.equal(await rabbitOffer(table.id, null), null);
  for (const n of [0, -1, 2.1, NaN, 2147483648]) {
    await assert.rejects(requestRabbit(table.id, "rabbit_a", n));
  }
  const [fee] = await sql<{ id: string }>("select id from hand_fees where table_id = $1 and hand_no = 2", [table.id]);
  const detail = await handDetail("rabbit_a", String(fee!.id));
  assert.ok(detail);
  assert.equal(Object.hasOwn(detail!, "rabbit"), false, "hand history API does not spread stored rabbit cards");
  const before = await sql("select * from table_runtime where table_id = $1", [table.id]);
  await Promise.all(Array.from({ length: 8 }, () => requestRabbit(table.id, "rabbit_a", 2)));
  assert.deepEqual(await sql("select * from table_runtime where table_id = $1", [table.id]), before);
  await runtime(active, 1);
  await assert.rejects(requestRabbit(table.id, "rabbit_a", 2), /not available/, "settlement must finish too");
  const next = hand(3);
  await runtime(next, 2);
  assert.deepEqual(await requestRabbit(table.id, "rabbit_a", 2), result, "old board stays available without delaying next deal");
  await assert.rejects(requestRabbit(table.id, "rabbit_a", 3), /not available/);
  // only the last 20 hands, so a busy table never looks through its whole history
  await sql("update table_runtime set hand_no = 21 where table_id = $1", [table.id]);
  assert.deepEqual(await rabbitOffer(table.id, "rabbit_a"), { handNo: 2 });
  await sql("update table_runtime set hand_no = 22 where table_id = $1", [table.id]);
  assert.equal(await rabbitOffer(table.id, "rabbit_a"), null);
  await runtime(next, 2);
  await sql("update members set status = 'removed' where id = 'rabbit_a'");
  await assert.rejects(requestRabbit(table.id, "rabbit_a", 2), /not available/);
  await sql("update members set status = 'active' where id = 'rabbit_a'");
  await sql("insert into clubs (id, name, invite_code) values ('rabbit_other', 'Other club', 'RABBIT_OTHER')");
  await sql("update cash_tables set club_id = 'rabbit_other' where id = $1", [table.id]);
  await assert.rejects(requestRabbit(table.id, "rabbit_a", 2), /not available/);
  await sql("update cash_tables set club_id = $2, format = 'tournament' where id = $1", [table.id, clubId]);
  await assert.rejects(requestRabbit(table.id, "rabbit_a", 2), /not available/);
  await sql("update cash_tables set format = 'ring' where id = $1", [table.id]);
  await saveOptions("table", table.id, clubId, { rabbitHunt: false });
  await assert.rejects(requestRabbit(table.id, "rabbit_a", 2), /not available/);
});
