import assert from "node:assert/strict";
import test from "node:test";
import { miniTable, waitsFor, type MiniView } from "./mini-table";

const view = (over: Partial<MiniView> = {}, hand: Partial<NonNullable<MiniView["hand"]>> = {}): MiniView => ({
  meSeat: 1,
  seats: [{ seat: 0, stack: 90 }, { seat: 1, stack: 100 }],
  actions: [],
  hand: {
    street: "flop",
    toAct: 0,
    pot: 30,
    board: ["Ah", "Td", "2c"],
    seats: [
      { seat: 0, memberId: "other", stack: 80, folded: false, allIn: false, hole: ["xx", "xx"] },
      { seat: 1, memberId: "me", stack: 85, folded: false, allIn: false, hole: ["Ks", "Qs"] },
    ],
    ...hand,
  },
  ...over,
});
const me = (over: object) => [{ seat: 1, memberId: "me", stack: 85, folded: false, allIn: false, hole: ["Ks", "Qs"], ...over }];
const labels = (v: MiniView) => miniTable(v).buttons.map((b) => b.label);

void test("only fold, check and call, and only on your turn", () => {
  assert.deepEqual(labels(view()), []);
  const facing = view(
    { actions: [{ type: "fold" }, { type: "call", amount: 20 }, { type: "raise" }, { type: "allin", amount: 85 }], actionMsLeft: 8200 },
    { toAct: 1 },
  );
  const mini = miniTable(facing);
  assert.deepEqual([mini.status, mini.seconds, mini.myTurn], ["Your turn", 9, true]);
  assert.deepEqual(mini.buttons, [
    { kind: "act", type: "fold", label: "Fold" },
    { kind: "act", type: "call", label: "Call", amount: 20 },
  ]);
  assert.deepEqual(mini.cards, ["Ks", "Qs"]);
  // free to check: no fold button, and the table for a bet
  assert.deepEqual(labels(view({ actions: [{ type: "fold" }, { type: "check" }, { type: "bet" }] }, { toAct: 1 })), ["Check", "Open"]);
  // going all-in is never one small tap
  assert.deepEqual(labels(view({ actions: [{ type: "fold" }, { type: "allin", amount: 85 }] }, { toAct: 1 })), ["Fold", "Open"]);
});

void test("Open Face and the run-it choice open the full table", () => {
  const ofc = miniTable(view({}, { mode: "ofc", toAct: 1 }));
  assert.deepEqual([ofc.status, ofc.cards, ofc.buttons], ["Your turn", [], [{ kind: "open", label: "Open" }]]);
  const vote = (votes: Record<string, number>) => miniTable(view({}, { toAct: null, runVote: { votes }, seats: me({ allIn: true }) }));
  assert.equal(vote({}).status, "Your choice");
  assert.equal(vote({ "1": 2 }).status, "All-in", "votes are kept by seat number");
  assert.equal(vote({ "0": 2 }).status, "Your choice", "somebody else has chosen");
});

void test("what it says when there is nothing to do", () => {
  const status = (v: MiniView) => miniTable(v).status;
  assert.equal(status(view()), "Playing");
  assert.equal(status(view({}, { seats: me({ folded: true }) })), "Folded");
  assert.equal(status(view({}, { seats: me({ allIn: true }) })), "All-in");
  assert.equal(status(view({}, { seats: [] })), "Next hand");
  assert.equal(status(view({}, { street: "showdown" })), "Hand over");
  assert.equal(status(view({ hand: null })), "Waiting");
  const out = view({ hand: null, seats: [{ seat: 1, stack: 100, sittingOut: true }] });
  assert.deepEqual([status(out), labels(out)], ["Sitting out", ["I'm back"]]);
  assert.deepEqual(labels({ ...out, tournament: { status: "running" } }), ["Open"]);
  // still listed in the hand, but without cards
  const sat = view({ seats: [{ seat: 1, stack: 100, sittingOut: true }] }, { seats: me({ hole: [] }) });
  assert.deepEqual([status(sat), labels(sat)], ["Sitting out", ["I'm back"]]);
  assert.equal(status(view({}, { seats: me({ hole: [] }) })), "Next hand");
  // two boards on a bomb pot
  assert.equal(miniTable(view({}, { boards: [["Ah"], ["2c"]] })).boards.length, 2);
});

void test("a table waits for you on your turn and for your run-it choice", async () => {
  assert.equal(waitsFor({ toAct: 1, seats: me({}) }, "me"), true);
  assert.equal(waitsFor({ toAct: 0, seats: me({}) }, "me"), false);
  assert.equal(waitsFor({ toAct: 1, seats: me({}) }, "watcher"), false);
  for (const nothing of [null, {}, { seats: [] }]) assert.equal(waitsFor(nothing, "me"), false);

  // a real hand from the engine, all-in on the flop or before
  const { applyAction, startHand, voteRunMore } = await import("./poker/engine");
  const state = startHand(
    ["me", "other", "third"].map((memberId, seat) => ({ seat, memberId, name: memberId, stack: 100 })),
    { handNo: 1, button: 0, sb: 1, bb: 2, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", runMore: true },
  );
  for (let i = 0; i < 6 && !state.runVote; i++) {
    const who = state.seats.find((s) => s.seat === state.toAct)!;
    applyAction(state, who.seat, who.memberId === "third" ? "fold" : "allin");
  }
  assert.ok(state.runVote);
  assert.equal(state.toAct, null);
  assert.equal(waitsFor(state, "me"), true);
  assert.equal(waitsFor(state, "other"), true);
  assert.equal(waitsFor(state, "third"), false, "folded");
  voteRunMore(state, state.seats.find((s) => s.memberId === "me")!.seat, 2);
  assert.equal(waitsFor(state, "me"), false, "already chosen");
  assert.equal(waitsFor(state, "other"), true);
});
