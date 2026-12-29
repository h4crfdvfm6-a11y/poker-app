import assert from "node:assert/strict";
import test from "node:test";
import { applyAction, foldSeatNow, settleRunVote, startHand, voteRunMore, type EngineState } from "./engine";

const opts = {
  handNo: 1,
  button: 1,
  sb: 1,
  bb: 2,
  rakePercent: 5,
  rakeCapBb: 3,
  bbjpEnabled: false,
  bbjpTrigger: "AAAKK",
  runMore: true,
};

function chips(state: EngineState) {
  const stacks = state.seats.reduce((sum, seat) => sum + seat.stack, 0);
  return Math.round((stacks + (state.result?.rake ?? 0) + (state.result?.bbjpFee ?? 0)) * 100) / 100;
}

function allInHand(runMore = true) {
  const state = startHand(
    [
      { seat: 1, memberId: "a", name: "Ann", stack: 20 },
      { seat: 2, memberId: "b", name: "Bob", stack: 20 },
    ],
    { ...opts, runMore },
  );
  applyAction(state, state.toAct!, "allin");
  applyAction(state, state.toAct!, "call");
  return state;
}

test("the choice is offered when one player still has chips behind", () => {
  const state = startHand(
    [
      { seat: 1, memberId: "a", name: "Ann", stack: 50 },
      { seat: 2, memberId: "b", name: "Bob", stack: 20 },
    ],
    opts,
  );
  applyAction(state, state.toAct!, "allin");
  applyAction(state, state.toAct!, "call");
  assert.ok(state.runVote);
  assert.equal(state.street === "showdown", false);
  const cover = state.seats.find((s) => s.stack > 0)!;
  foldSeatNow(state, cover.seat);
  assert.equal(cover.folded, false);
  assert.ok(state.runVote);
});

test("run more stays off unless the table turns it on", () => {
  const state = allInHand(false);
  assert.equal(state.runVote, undefined);
  assert.equal(state.street, "showdown");
  assert.equal(state.board.length, 5);
});

test("all-in players must agree, or the board is dealt once", () => {
  const state = allInHand(true);
  assert.ok(state.runVote);
  assert.equal(state.street === "showdown", false);
  voteRunMore(state, 1, 2);
  voteRunMore(state, 2, 1);
  assert.equal(state.street, "showdown");
  assert.equal(state.boards, undefined);
  assert.equal(state.board.length, 5);
  assert.equal(chips(state), 40);
});

test("agreeing twice deals two boards from the same deck and takes rake once", () => {
  const state = allInHand(true);
  const before = state.deck.length;
  voteRunMore(state, 1, 2);
  voteRunMore(state, 2, 2);
  assert.equal(state.street, "showdown");
  assert.equal(state.boards?.length, 2);
  assert.equal(state.boards![0]!.length, 5);
  assert.equal(state.boards![1]!.length, 5);
  assert.notDeepEqual(
    state.boards![0]!.map((c) => `${c.r}${c.s}`),
    state.boards![1]!.map((c) => `${c.r}${c.s}`),
  );
  assert.ok(state.deck.length < before);
  assert.ok((state.result?.rake ?? 0) > 0);
  assert.equal(chips(state), 40);
  const paid = state.result!.winners.reduce((sum, w) => sum + w.amount, 0);
  assert.equal(Math.round((paid + (state.result!.rake ?? 0) + (state.result!.bbjpFee ?? 0)) * 100) / 100, 40);
});

test("a late vote deals the board once", () => {
  const state = allInHand(true);
  state.runVote!.deadline = Date.now() - 1;
  settleRunVote(state);
  assert.equal(state.street, "showdown");
  assert.equal(state.boards, undefined);
  assert.equal(chips(state), 40);
});

test("bots answer a run vote straight away", () => {
  const state = startHand(
    [
      { seat: 1, memberId: "a", name: "Ann", stack: 20, isBot: true },
      { seat: 2, memberId: "b", name: "Bot", stack: 20, isBot: true },
    ],
    opts,
  );
  applyAction(state, state.toAct!, "allin");
  applyAction(state, state.toAct!, "call");
  assert.ok(state.runVote);
  settleRunVote(state);
  assert.equal(state.street, "showdown");
  assert.equal(state.boards?.length, 2);
  assert.equal(chips(state), 40);
});

void test("leaving, closing the app, or voiding does not fold a run choice", { timeout: 120_000 }, async (t) => {
  process.env.DATABASE_URL = "";
  const { sql, closeDatabase } = await import("../db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID, createTable } = await import("../club");
  const { saveOptions } = await import("../option-store");
  const { TABLE_OPTIONS } = await import("../play-options");
  const play = await import("../table-play");
  const { voidHand } = await import("../admin-tools");
  const { markSeen } = await import("../seat-presence");
  await ensureClubSeeded();
  await sql(
    `insert into members (id, club_id, display_name, role, chip_balance) values
     ('rm_a', $1, 'Ann', 'player', 500), ('rm_b', $1, 'Bob', 'player', 500)`,
    [DEFAULT_CLUB_ID],
  );
  const table = await createTable({
    title: "Run more",
    sb: 1,
    bb: 2,
    seats: 6,
    buyinMin: 20,
    buyinMax: 80,
    rakePercent: 0,
    rakeCapBb: 0,
    bbjpEnabled: false,
    isPrivate: false,
    gameType: "NLH",
    clubId: DEFAULT_CLUB_ID,
  } as never);
  await saveOptions("table", table.id, DEFAULT_CLUB_ID, { runMore: true }, TABLE_OPTIONS);
  await play.sitAtTable(table.id, "rm_a", 0, 50);
  await play.sitAtTable(table.id, "rm_b", 1, 20);
  let view = await play.getTableView(table.id, "rm_a");
  const actor = view.hand?.toAct === view.meSeat ? "rm_a" : "rm_b";
  const other = actor === "rm_a" ? "rm_b" : "rm_a";
  await play.playerAction(table.id, actor, "allin");
  view = await play.playerAction(table.id, other, "call");
  assert.ok(view.hand?.runVote, "the choice is open");
  await play.foldLeavingPlayer(table.id, "rm_a");
  await markSeen(table.id, "rm_a");
  const still = await play.getTableView(table.id, "rm_a");
  assert.ok(still.hand?.runVote, "leaving or looking away does not end the choice");
  assert.equal(still.hand?.seats.find((s) => s.memberId === "rm_a")?.folded, false);
  await voidHand(table.id);
  const after = await play.getTableView(table.id, "rm_a", { advance: true });
  assert.equal(after.hand?.runVote ?? null, null);
});

test("stress: many agreed double runs keep every chip", () => {
  for (let i = 0; i < 40; i++) {
    const stacks = [12 + (i % 7), 18, 9 + (i % 5)];
    const state = startHand(
      stacks.map((stack, seat) => ({
        seat: seat + 1,
        memberId: `m${seat}`,
        name: `P${seat}`,
        stack,
        isBot: true,
      })),
      { ...opts, handNo: i + 1, button: (i % 3) + 1 },
    );
    let guard = 0;
    while (state.street !== "showdown" && guard++ < 30) {
      if (state.runVote) {
        settleRunVote(state);
        continue;
      }
      if (state.toAct == null) break;
      applyAction(state, state.toAct, "allin");
    }
    assert.equal(state.street, "showdown", `hand ${i} finished`);
    const start = stacks.reduce((a, b) => a + b, 0);
    assert.equal(chips(state), start);
  }
});
