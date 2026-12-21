import assert from "node:assert/strict";
import { test } from "node:test";
import type { HistoryEvent, HistoryKind } from "./engine";
import { applyAction, startHand } from "./engine";
import { summarizePreflop } from "./hand-stats";
import { applyStraddles } from "./straddle";

let n = 0;
function ev(seat: number, kind: HistoryKind, street: HistoryEvent["street"] = "preflop"): HistoryEvent {
  n += 1;
  return {
    n: n - 1,
    street,
    seat,
    memberId: `p${seat}`,
    kind,
    amount: 0,
    allIn: false,
    contributed: 0,
    pot: 0,
  };
}

test("VPIP, PFR and 3-Bet from three hands for p1", () => {
  const hands: HistoryEvent[][] = [
    // p0 opens, p1 3-bets, p2 folds
    [ev(1, "blind"), ev(2, "blind"), ev(0, "raise"), ev(1, "raise"), ev(2, "fold")],
    // p0 opens, p1 folds to the raise
    [ev(1, "blind"), ev(2, "blind"), ev(0, "raise"), ev(1, "fold")],
    // p0 limps, p1 checks his option
    [ev(1, "blind"), ev(2, "blind"), ev(0, "call"), ev(1, "check")],
    // p1 is not in this hand at all
    [ev(0, "blind"), ev(2, "fold")],
  ];
  const s = summarizePreflop(hands, "p1");
  assert.equal(s.hands, 3);
  assert.equal(s.vpip, 33.3); // only the 3-bet hand
  assert.equal(s.pfr, 33.3);
  assert.equal(s.threeBetOpportunities, 2); // the first two hands faced a raise
  assert.equal(s.threeBet, 50); // 1 of 2
});

test("blinds and antes are not voluntary", () => {
  const hands: HistoryEvent[][] = [[ev(1, "ante"), ev(1, "blind"), ev(0, "fold")]];
  const s = summarizePreflop(hands, "p1");
  assert.equal(s.vpip, 0);
  assert.equal(s.pfr, 0);
  assert.equal(s.threeBet, null); // no chance to 3-bet
});

test("a real engine hand gives the same flags as the events", () => {
  const state = startHand(
    [0, 1, 2].map((seat) => ({ seat, memberId: `p${seat}`, name: `P${seat}`, stack: 500, isBot: false, sittingOut: false })),
    { handNo: 1, button: 0, sb: 10, bb: 20, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType: "NLH" },
  );
  // button (p0) opens to 60, SB calls, BB folds
  applyAction(state, 0, "raise", 60);
  applyAction(state, 1, "call");
  applyAction(state, 2, "fold");
  const s = summarizePreflop([state.history!], "p0");
  assert.equal(s.vpip, 100);
  assert.equal(s.pfr, 100);
  const sb = summarizePreflop([state.history!], "p1");
  assert.equal(sb.vpip, 100);
  assert.equal(sb.pfr, 0);
  const bb = summarizePreflop([state.history!], "p2");
  assert.equal(bb.vpip, 0);
});

test("a straddle is recorded as a blind, so the pot and contributions add up", () => {
  const state = startHand(
    [0, 1, 2, 3].map((seat) => ({ seat, memberId: `p${seat}`, name: `P${seat}`, stack: 500, isBot: false, sittingOut: false })),
    { handNo: 2, button: 0, sb: 10, bb: 20, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType: "NLH" },
  );
  applyStraddles(state, { straddle: true, straddleSeats: [3], mississippi: false, mississippiSeats: [] });
  const straddle = state.history!.find((e) => e.seat === 3);
  assert.equal(straddle?.kind, "blind");
  assert.equal(straddle?.amount, 40);
  const last = state.history![state.history!.length - 1]!;
  assert.equal(last.pot, state.seats.reduce((a, s) => a + s.contributed, 0));
});
