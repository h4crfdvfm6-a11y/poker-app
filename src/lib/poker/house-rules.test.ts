import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCard } from "./cards";
import { applyAction, startHand, type EngineState } from "./engine";
import { bestHand, cmpHands, handName } from "./eval";

const C = (s: string) => parseCard(s);

const base = {
  handNo: 1,
  sb: 1,
  bb: 2,
  rakePercent: 5,
  rakeCapBb: 3,
  bbjpEnabled: false,
  bbjpTrigger: "AAAKK",
  bbjpRakeShare: 25,
};

function seats(stacks: number[]) {
  return stacks.map((stack, i) => ({
    seat: i + 1,
    memberId: `m${i + 1}`,
    name: `P${i + 1}`,
    stack,
  }));
}

function chips(state: EngineState) {
  const stacks = state.seats.reduce((sum, seat) => sum + seat.stack, 0);
  return Math.round((stacks + (state.result?.rake ?? 0) + (state.result?.bbjpFee ?? 0)) * 100) / 100;
}

/** Royal-flush board so every live Hold'em hand ties. Deck pops from the end. */
function forceRoyalBoard(state: EngineState, holes: string[]) {
  state.seats.forEach((seat, i) => {
    seat.hole = [C(holes[i * 2]!), C(holes[i * 2 + 1]!)];
  });
  state.deck = ["As", "9h", "Ks", "9c", "Qs", "Js", "Ts", "9d"].map(C);
}

function playToShowdown(state: EngineState) {
  let guard = 0;
  while (state.street !== "showdown" && state.toAct != null) {
    const seat = state.seats.find((s) => s.seat === state.toAct)!;
    const toCall = state.currentBet - seat.bet;
    applyAction(state, seat.seat, toCall > 0 ? "call" : "check");
    assert.ok(++guard < 40, "hand never finished");
  }
}

test("Short Deck showdown: three of a kind beats a straight", () => {
  const state = startHand(seats([100, 100]), {
    ...base,
    button: 1,
    rakePercent: 0,
    gameType: "SHORT_DECK",
  });
  // Heads-up: seat 1 is button/SB. After the deal we overwrite cards.
  state.seats.find((s) => s.seat === 1)!.hole = [C("Ah"), C("Ad")];
  state.seats.find((s) => s.seat === 2)!.hole = [C("Ts"), C("Jh")];
  // burn, flop 9h Qd Kc, burn, turn Ac, burn, river 6d — pops from the end
  state.deck = ["6d", "8h", "Ac", "7c", "Kc", "Qd", "9h", "6c"].map(C);
  playToShowdown(state);
  const winner = state.result!.winners[0]!;
  assert.equal(winner.seat, 1);
  assert.equal(winner.hand, "Three of a Kind");
  const trips = bestHand([C("Ah"), C("Ad")], state.board, "SHORT_DECK");
  const straight = bestHand([C("Ts"), C("Jh")], state.board, "SHORT_DECK");
  assert.equal(handName(trips.score), "Three of a Kind");
  assert.equal(handName(straight.score), "Straight");
  assert.ok(cmpHands(trips.score, straight.score, "SHORT_DECK") > 0);
});

test("NLH showdown: a straight still beats three of a kind", () => {
  const state = startHand(seats([100, 100]), {
    ...base,
    button: 1,
    rakePercent: 0,
    gameType: "NLH",
  });
  state.seats.find((s) => s.seat === 1)!.hole = [C("Ah"), C("Ad")];
  state.seats.find((s) => s.seat === 2)!.hole = [C("Ts"), C("Jh")];
  // burn, flop 9h Qd Kc, burn, turn Ac, burn, river 2d — pops from the end
  state.deck = ["2d", "8h", "Ac", "3c", "Kc", "Qd", "9h", "6d"].map(C);
  playToShowdown(state);
  const winner = state.result!.winners[0]!;
  assert.equal(winner.seat, 2);
  assert.equal(winner.hand, "Straight");
});

test("split pot odd chip goes to the first tied player left of the button", () => {
  const state = startHand(seats([10, 10, 10]), {
    ...base,
    sb: 0.01,
    bb: 0.02,
    rakePercent: 0,
    button: 1,
  });
  forceRoyalBoard(state, ["2c", "3d", "4c", "5d", "7c", "8d"]);
  // Button raises to 0.05, SB folds (0.01), BB calls. Pot = 0.11, two-way split.
  applyAction(state, 1, "raise", 0.05);
  applyAction(state, 2, "fold");
  applyAction(state, 3, "call");
  playToShowdown(state);
  const paid = new Map(state.result!.winners.map((w) => [w.seat, w.amount]));
  assert.equal(paid.get(3), 0.06, "BB is first tied player left of the button");
  assert.equal(paid.get(1), 0.05);
  assert.equal(paid.has(2), false);
  assert.equal(chips(state), 30);
});

test("three-way split pays leftover pennies from the first tied seat left of the button", () => {
  const state = startHand(seats([10, 10, 10, 10]), {
    ...base,
    rakePercent: 0,
    button: 1,
  });
  forceRoyalBoard(state, ["2c", "3d", "4c", "5d", "7c", "8d", "Tc", "Jd"]);
  // UTG (seat 4) calls, button calls, SB calls, BB checks. Then UTG folds on the flop.
  applyAction(state, 4, "call");
  applyAction(state, 1, "call");
  applyAction(state, 2, "call");
  applyAction(state, 3, "check");
  assert.equal(state.street, "flop");
  applyAction(state, 2, "fold");
  playToShowdown(state);
  // Pot 8: seats 1, 3 and 4 chop. 8 / 3 = 2.66 remainder 0.02.
  // Left of button: seat 2 (folded), seat 3, seat 4, seat 1.
  const paid = new Map(state.result!.winners.map((w) => [w.seat, w.amount]));
  assert.equal(paid.get(3), 2.67);
  assert.equal(paid.get(4), 2.67);
  assert.equal(paid.get(1), 2.66);
  assert.equal(chips(state), 40);
});

test("side pot odd chip also goes left of the button", () => {
  const state = startHand(
    [
      { seat: 1, memberId: "a", name: "A", stack: 5 },
      { seat: 2, memberId: "b", name: "B", stack: 10 },
      { seat: 3, memberId: "c", name: "C", stack: 10 },
      { seat: 4, memberId: "d", name: "D", stack: 10 },
    ],
    { ...base, rakePercent: 0, button: 1 },
  );
  forceRoyalBoard(state, ["2c", "3d", "4c", "5d", "7c", "8d", "Tc", "Jd"]);
  applyAction(state, 4, "allin");
  applyAction(state, 1, "allin");
  applyAction(state, 2, "allin");
  applyAction(state, 3, "allin");
  assert.equal(state.street, "showdown");
  // Main pot 20.00 (four-way), side pot 15.00 (seats 2–4). Royal board: everyone ties.
  const paid = new Map(state.result!.winners.map((w) => [w.seat, w.amount]));
  assert.equal(paid.get(1), 5);
  assert.equal(paid.get(2), 10);
  assert.equal(paid.get(3), 10);
  assert.equal(paid.get(4), 10);
  assert.equal(chips(state), 35);

  // Side pot with a folded player's chips: 6.03 split between seats 2 and 4.
  const odd = startHand(
    [
      { seat: 1, memberId: "a", name: "A", stack: 5 },
      { seat: 2, memberId: "b", name: "B", stack: 20 },
      { seat: 3, memberId: "c", name: "C", stack: 20 },
      { seat: 4, memberId: "d", name: "D", stack: 20 },
    ],
    { ...base, rakePercent: 0, button: 1, handNo: 2 },
  );
  forceRoyalBoard(odd, ["2c", "3d", "4c", "5d", "7c", "8d", "Tc", "Jd"]);
  applyAction(odd, 4, "call");
  applyAction(odd, 1, "allin");
  applyAction(odd, 2, "call");
  applyAction(odd, 3, "call");
  applyAction(odd, 4, "call");
  applyAction(odd, 2, "bet", 2.01);
  applyAction(odd, 3, "call");
  applyAction(odd, 4, "raise", 4.02);
  applyAction(odd, 2, "call");
  applyAction(odd, 3, "fold");
  playToShowdown(odd);
  const oddPaid = new Map(odd.result!.winners.map((w) => [w.seat, w.amount]));
  // Main 20 / 3 = 6.66 remainder 0.02 to seats 2 and 4.
  // Side 6.03 / 2 = 3.01 remainder 0.01 to seat 2, first of those two left of the button.
  assert.equal(oddPaid.get(1), 6.66);
  assert.equal(oddPaid.get(2), 11.7);
  assert.equal(oddPaid.get(4), 11.69);
  assert.equal(oddPaid.has(3), false);
  assert.equal(chips(odd), 65);
});

test("Hi-Lo split pots give each odd chip to the first tied player left of the button", () => {
  const state = startHand(
    [
      { seat: 1, memberId: "a", name: "A", stack: 10 },
      { seat: 2, memberId: "b", name: "B", stack: 10 },
      { seat: 3, memberId: "c", name: "C", stack: 10 },
    ],
    { ...base, sb: 0.01, bb: 0.02, rakePercent: 0, button: 1, gameType: "PLO_HILO" },
  );
  // Both chop the wheel high and the A2345 low. Seat 2 folds after posting 0.01.
  state.seats.find((s) => s.seat === 1)!.hole = [C("Ac"), C("5c"), C("Kh"), C("Qd")];
  state.seats.find((s) => s.seat === 2)!.hole = [C("9s"), C("9h"), C("Td"), C("Jc")];
  state.seats.find((s) => s.seat === 3)!.hole = [C("Ad"), C("5d"), C("Ks"), C("Qh")];
  // burn + flop 2c 3d 4h, burn + 8s, burn + 9c
  state.deck = ["9c", "7h", "8s", "6d", "4h", "3d", "2c", "Jh"].map(C);
  applyAction(state, 1, "raise", 0.05);
  applyAction(state, 2, "fold");
  applyAction(state, 3, "call");
  playToShowdown(state);
  // Pot 0.11. High half 0.06 (extra half-penny to high), low half 0.05.
  // Two-way high: 0.03 each. Two-way low: 0.02 and 0.03, odd chip to seat 3.
  const paid = new Map(state.result!.winners.map((w) => [w.seat, w.amount]));
  assert.equal(paid.get(3), 0.06);
  assert.equal(paid.get(1), 0.05);
  assert.equal(chips(state), 30);
});

test("no rake and no jackpot fee when the hand ends before the flop", () => {
  const state = startHand(seats([1000, 1000, 1000]), {
    ...base,
    button: 1,
    bbjpEnabled: true,
    rakePercent: 5,
    rakeCapBb: 3,
    bbjpRakeShare: 25,
  });
  applyAction(state, 1, "raise", 200);
  applyAction(state, 2, "call");
  applyAction(state, 3, "raise", 400);
  applyAction(state, 1, "fold");
  applyAction(state, 2, "fold");
  assert.equal(state.street, "showdown");
  assert.equal(state.board.length, 0);
  assert.equal(state.result!.rake, 0);
  assert.equal(state.result!.bbjpFee, 0);
  assert.equal(chips(state), 3000);
});

test("rake is still taken when the flop is dealt", () => {
  const state = startHand(seats([200, 200]), {
    ...base,
    button: 1,
    rakePercent: 5,
    rakeCapBb: 3,
    bbjpEnabled: true,
    bbjpRakeShare: 25,
  });
  applyAction(state, 1, "allin");
  applyAction(state, 2, "call");
  assert.equal(state.street, "showdown");
  assert.equal(state.board.length, 5);
  assert.ok((state.result!.rake ?? 0) + (state.result!.bbjpFee ?? 0) > 0);
  assert.equal(chips(state), 400);
});
