import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCard } from "./cards";
import { applyAction, startHand, type EngineState } from "./engine";
import { OMAHA_BBJP_TRIGGER } from "./eval";
import type { GameType } from "./variants";

/* Bad Beat Jackpot: every losing hand at showdown is checked (issue #189). */

const C = (s: string) => parseCard(s);

/** Deal, swap in these hole cards and board, and play the hand out with calls and checks (or all in). */
function play(
  holes: string[][],
  board: string[],
  opts: { trigger?: string; gameType?: GameType; stacks?: number[]; allIn?: boolean } = {},
): EngineState {
  const gameType = opts.gameType ?? "NLH";
  const state = startHand(
    holes.map((_, i) => ({ seat: i + 1, memberId: `m${i + 1}`, name: `P${i + 1}`, stack: opts.stacks?.[i] ?? 100 })),
    {
      handNo: 1,
      button: 1,
      sb: 1,
      bb: 2,
      rakePercent: 5,
      rakeCapBb: 3,
      bbjpEnabled: true,
      bbjpTrigger: opts.trigger ?? "22233",
      bbjpRakeShare: 25,
      gameType,
    },
  );
  holes.forEach((hole, i) => {
    state.seats.find((s) => s.seat === i + 1)!.hole = hole.map(C);
  });
  // The deck pops from the end, with a burn card before the flop, turn and river.
  const used = new Set([...holes.flat(), ...board]);
  const burn = ["2c", "3c", "4c", "5c", "6c", "8c", "9c", "2h", "3h"].filter((c) => !used.has(c)).slice(0, 3);
  const [f1, f2, f3, turn, river] = board as [string, string, string, string, string];
  state.deck = [river, burn[2]!, turn, burn[1]!, f3, f2, f1, burn[0]!].map(C);
  let guard = 0;
  while (state.street !== "showdown" && state.toAct != null) {
    const seat = state.seats.find((s) => s.seat === state.toAct)!;
    const toCall = state.currentBet - seat.bet;
    if (opts.allIn && seat.stack > 0) applyAction(state, seat.seat, "allin");
    // one bet on the flop makes the pot 10 big blinds or more
    else if (state.street === "flop" && state.currentBet === 0) applyAction(state, seat.seat, "bet", 8);
    else applyAction(state, seat.seat, toCall > 0 ? "call" : "check");
    assert.ok(++guard < 60, "hand never finished");
  }
  assert.equal(state.street, "showdown");
  assert.deepEqual(state.board, board.map(C), "the test board was dealt");
  return state;
}

const BOARD = ["Qs", "Qh", "Qd", "Js", "Ts"];
const ROYAL = ["As", "Ks"];
const QUADS_ONE_CARD = ["Qc", "2d"]; // four queens with the board's jack: only one hole card plays
const QUEENS_FULL_OF_ACES = ["Ah", "Ad"];

void test("a qualifying hand that finishes third wins the jackpot", () => {
  const state = play([ROYAL, QUADS_ONE_CARD, QUEENS_FULL_OF_ACES, ["3d", "4d"]], BOARD);
  const hit = state.result!.bbjpHit!;
  assert.ok(hit, "the third-best hand qualifies");
  assert.equal(hit.loserSeat, 3);
  assert.equal(hit.winnerSeat, 1);
  assert.equal(hit.loserHand, "Full House");
  assert.deepEqual([...hit.others].sort(), [2, 4]);
  assert.deepEqual([hit.loserShare, hit.winnerShare, hit.othersShare], [0.5, 0.25, 0.25]);
});

void test("the third-best hand still has to be strong enough", () => {
  const state = play([ROYAL, QUADS_ONE_CARD, QUEENS_FULL_OF_ACES, ["3d", "4d"]], BOARD, { trigger: "AAAKK" });
  assert.equal(state.result!.bbjpHit, undefined);
});

void test("with two qualifying losing hands the strongest one counts, once", () => {
  const board = ["Qs", "Js", "Ts", "Qh", "2h"];
  // seat 2: jacks full, seat 3: four queens. The stronger one sits later.
  const state = play([ROYAL, ["Jh", "Jd"], ["Qc", "Qd"], ["3d", "4d"]], board);
  const hit = state.result!.bbjpHit!;
  assert.equal(hit.loserSeat, 3);
  assert.equal(hit.loserHand, "Four of a Kind");
  assert.deepEqual([...hit.others].sort(), [2, 4]);
  assert.equal(state.log.filter((l) => l.startsWith("BBJP trigger")).length, 1);
});

void test("side pots: the losing hand is judged on the whole table", () => {
  const board = ["Qs", "Js", "Ts", "Qh", "2h"];
  // The short stack has the best hand and wins only the main pot; four queens wins the side pots.
  const stacks = [20, 60, 100, 80];
  const state = play([ROYAL, ["Jh", "Jd"], ["Qc", "Qd"], ["3d", "4d"]], board, { stacks, allIn: true });
  assert.ok(state.pots.length > 1, "there are side pots");
  const hit = state.result!.bbjpHit!;
  assert.equal(hit.winnerSeat, 1);
  assert.equal(hit.loserSeat, 3);
  const after = state.seats.reduce((sum, s) => sum + s.stack, 0) + state.result!.rake + state.result!.bbjpFee;
  assert.equal(Math.round(after * 100) / 100, 260);
});

void test("two players tie for the best hand and a third loses with a qualifying one", () => {
  const board = ["Ac", "Ad", "Qs", "7h", "2s"];
  const state = play([["Ah", "Qd"], ["As", "Qh"], ["7c", "7d"], ["3d", "4d"]], board);
  const hit = state.result!.bbjpHit!;
  assert.equal(hit.loserSeat, 3);
  assert.ok([1, 2].includes(hit.winnerSeat));
});

void test("no jackpot when every strong hand ties", () => {
  const tie = play([["Ah", "Qd"], ["As", "Qh"], ["3c", "4c"], ["3d", "4d"]], ["Ac", "Ad", "Qs", "7h", "2s"]);
  assert.equal(tie.result!.bbjpHit, undefined);
});

void test("Omaha: the strongest losing hand of Four of a Kind or better counts", () => {
  const board = ["Qs", "Js", "Ts", "Qh", "Jh"];
  const state = play(
    [["As", "Ks", "3d", "4d"], ["Jc", "Jd", "5d", "6d"], ["Qc", "Qd", "7d", "8d"], ["2d", "3s", "5h", "6h"]],
    board,
    { gameType: "PLO", trigger: OMAHA_BBJP_TRIGGER },
  );
  const hit = state.result!.bbjpHit!;
  assert.equal(hit.loserSeat, 3);
  assert.equal(hit.winnerSeat, 1);
  assert.equal(hit.loserHand, "Four of a Kind");
});
