import assert from "node:assert/strict";
import { test } from "node:test";
import type { HistoryEvent, HistoryKind } from "./engine";
import { applyAction, startHand } from "./engine";
import { handFlags, isCompleteHand, summarizePreflop, type HandRecord } from "./hand-stats";
import { applyStraddles } from "./straddle";

function ev(seat: number, kind: HistoryKind, street: HistoryEvent["street"] = "preflop"): HistoryEvent {
  return {
    n: 0,
    street,
    seat,
    memberId: `p${seat}`,
    kind,
    amount: 0,
    allIn: false,
    contributed: 0,
    pot: 0,
    squidPot: 0,
  };
}

/** A stored record for a finished hand. */
function rec(events: HistoryEvent[], complete = true): HandRecord {
  return { complete, events };
}

/** Numbers each hand's events from 0, as the engine does. */
function hand(...events: HistoryEvent[]): HistoryEvent[] {
  return events.map((e, i) => ({ ...e, n: i }));
}

test("VPIP, PFR and 3-Bet from three hands for p1", () => {
  const hands: HistoryEvent[][] = [
    // p0 opens, p1 3-bets, p2 folds
    hand(ev(1, "blind"), ev(2, "blind"), ev(0, "raise"), ev(1, "raise"), ev(2, "fold")),
    // p0 opens, p1 folds to the raise
    hand(ev(1, "blind"), ev(2, "blind"), ev(0, "raise"), ev(1, "fold")),
    // p0 limps, p1 checks his option
    hand(ev(1, "blind"), ev(2, "blind"), ev(0, "call"), ev(1, "check")),
    // p1 is not in this hand at all
    hand(ev(0, "blind"), ev(2, "fold")),
  ];
  const s = summarizePreflop(hands.map((h) => rec(h)), "p1");
  assert.equal(s.hands, 3);
  assert.equal(s.vpip, 33.3); // only the 3-bet hand
  assert.equal(s.pfr, 33.3);
  assert.equal(s.threeBetOpportunities, 2); // the first two hands faced a raise
  assert.equal(s.threeBet, 50); // 1 of 2
});

test("blinds and antes are not voluntary", () => {
  const hands: HistoryEvent[][] = [hand(ev(1, "ante"), ev(1, "blind"), ev(0, "fold"))];
  const s = summarizePreflop(hands.map((h) => rec(h)), "p1");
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
  const s = summarizePreflop([rec(state.history!)], "p0");
  assert.equal(s.vpip, 100);
  assert.equal(s.pfr, 100);
  const sb = summarizePreflop([rec(state.history!)], "p1");
  assert.equal(sb.vpip, 100);
  assert.equal(sb.pfr, 0);
  const bb = summarizePreflop([rec(state.history!)], "p2");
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

test("a 4-bet is not counted as a 3-bet", () => {
  // p0 opens, p1 3-bets, p0 4-bets, p1 folds
  const h = hand(ev(1, "blind"), ev(2, "blind"), ev(0, "raise"), ev(1, "raise"), ev(0, "raise"), ev(1, "fold"));
  const f = handFlags(h, "p1")!;
  assert.equal(f.threeBet, true);
  assert.equal(f.fourBet, false);
  const f0 = handFlags(h, "p0")!;
  assert.equal(f0.threeBet, false); // p0 made the third raise, a 4-bet
  assert.equal(f0.fourBet, true);
  assert.equal(f0.fourBetOpportunity, true); // p0 faced the 3-bet before its 4-bet
  const f1 = handFlags(h, "p1")!;
  assert.equal(f1.fourBetOpportunity, false); // p1 faced the 4-bet, not a 3-bet: no 4-bet chance
});

test("a 3-bet opportunity counts a raise that came in after the player's first action", () => {
  // p0 limps first, p2 raises, p0 folds to it: p0 had a chance to 3-bet
  const h = hand(ev(1, "blind"), ev(2, "blind"), ev(0, "call"), ev(1, "fold"), ev(2, "raise"), ev(0, "fold"));
  const f = handFlags(h, "p0")!;
  assert.equal(f.threeBetOpportunity, true);
  assert.equal(f.threeBet, false);
});

test("a hand with no history, or a history with a gap, is skipped by the stats", () => {
  const good = hand(ev(1, "blind"), ev(2, "blind"), ev(0, "raise"), ev(1, "call"));
  const gap = [ev(1, "blind"), ev(2, "blind"), ev(0, "raise")].map((e, i) => ({ ...e, n: i * 2 }));
  const s = summarizePreflop([rec(good), rec(gap), rec([])], "p1");
  assert.equal(s.hands, 1);
  assert.equal(s.skipped, 2);
});

test("a truncated record is skipped even if it only has the opening blinds", () => {
  // the record never says the hand finished, so the blinds alone are not enough
  const truncated = hand(ev(1, "blind"), ev(2, "blind"));
  assert.equal(isCompleteHand(rec(truncated, false)), false);
  const s = summarizePreflop([rec(truncated, false)], "p1");
  assert.equal(s.hands, 0);
  assert.equal(s.skipped, 1);
});

test("a finished hand where everyone is all-in after the blinds still counts", () => {
  // automatic all-in: no actions after the blinds, but the hand did finish
  const allIn = hand(ev(1, "blind"), ev(2, "blind"));
  assert.equal(isCompleteHand(rec(allIn, true)), true);
  const s = summarizePreflop([rec(allIn, true)], "p1");
  assert.equal(s.hands, 1);
  assert.equal(s.skipped, 0);
});

test("facing an existing 3-bet is a 4-bet opportunity, not a 3-bet opportunity", () => {
  // p0 opens, p1 3-bets, p0 faces the 3-bet and folds
  const h = hand(ev(1, "blind"), ev(2, "blind"), ev(0, "raise"), ev(1, "raise"), ev(0, "fold"));
  const f0 = handFlags(h, "p0")!;
  assert.equal(f0.threeBetOpportunity, false);
  assert.equal(f0.fourBetOpportunity, true);
  assert.equal(f0.fourBet, false);
});

test("a short all-in that does not reopen betting is not a 3-bet chance for a player who already acted", () => {
  // p0 limps, p1 shoves short, p0 can only call or fold — no 3-bet chance
  const state = startHand(
    [
      { seat: 0, memberId: "p0", name: "P0", stack: 500, isBot: false, sittingOut: false },
      { seat: 1, memberId: "p1", name: "P1", stack: 35, isBot: false, sittingOut: false },
      { seat: 2, memberId: "p2", name: "P2", stack: 500, isBot: false, sittingOut: false },
    ],
    { handNo: 3, button: 0, sb: 10, bb: 20, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType: "NLH" },
  );
  applyAction(state, 0, "call");
  applyAction(state, 1, "allin");
  applyAction(state, 2, "fold");
  applyAction(state, 0, "call");
  const f0 = handFlags(state.history!, "p0")!;
  assert.equal(f0.threeBetOpportunity, false);
  assert.equal(f0.threeBet, false);
  assert.equal(f0.vpip, true);
  // the big blind had not acted yet, so they still get a 3-bet chance against the short shove
  const f2 = handFlags(state.history!, "p2")!;
  assert.equal(f2.threeBetOpportunity, true);
});

test("a short raise that does not reopen betting gives no 4-bet chance to a player who already acted", () => {
  // p0 opens, p1 3-bets all-in short of a full raise, p0 can only call or fold
  const state = startHand(
    [
      { seat: 0, memberId: "p0", name: "P0", stack: 500, isBot: false, sittingOut: false },
      { seat: 1, memberId: "p1", name: "P1", stack: 70, isBot: false, sittingOut: false },
      { seat: 2, memberId: "p2", name: "P2", stack: 500, isBot: false, sittingOut: false },
    ],
    { handNo: 4, button: 0, sb: 10, bb: 20, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType: "NLH" },
  );
  applyAction(state, 0, "raise", 60);
  applyAction(state, 1, "allin"); // to 70: raise by 10, less than minRaise 40
  applyAction(state, 2, "fold");
  applyAction(state, 0, "call");
  const f0 = handFlags(state.history!, "p0")!;
  assert.equal(f0.fourBetOpportunity, false);
  assert.equal(f0.fourBet, false);
});

test("a fold that returns uncalled chips keeps the pot from before the refund", () => {
  const state = startHand(
    [
      { seat: 0, memberId: "p0", name: "P0", stack: 500, isBot: false, sittingOut: false },
      { seat: 1, memberId: "p1", name: "P1", stack: 500, isBot: false, sittingOut: false },
    ],
    { handNo: 5, button: 0, sb: 10, bb: 20, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType: "NLH" },
  );
  applyAction(state, 0, "raise", 100);
  applyAction(state, 1, "fold");
  const fold = state.history!.find((e) => e.kind === "fold")!;
  const refund = state.history!.find((e) => e.kind === "refund")!;
  assert.equal(fold.pot, 120); // SB raised to 100, BB 20 still in, before the refund
  assert.equal(refund.amount, 80);
  assert.equal(refund.pot, 40);
});

test("a straddle alone is not VPIP or PFR; a later call still counts", () => {
  const state = startHand(
    [0, 1, 2, 3].map((seat) => ({
      seat,
      memberId: `p${seat}`,
      name: `P${seat}`,
      stack: 500,
      isBot: false,
      sittingOut: false,
    })),
    { handNo: 6, button: 0, sb: 10, bb: 20, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType: "NLH" },
  );
  applyStraddles(state, { straddle: true, straddleSeats: [3], mississippi: false, mississippiSeats: [] });
  const onlyStraddle = handFlags(state.history!, "p3")!;
  assert.equal(onlyStraddle.vpip, false);
  assert.equal(onlyStraddle.pfr, false);
  // action starts left of the straddler (seat 0); seat 0 opens, straddler calls
  applyAction(state, 0, "raise", 80);
  applyAction(state, 1, "fold");
  applyAction(state, 2, "fold");
  applyAction(state, 3, "call");
  const afterCall = handFlags(state.history!, "p3")!;
  assert.equal(afterCall.vpip, true);
  assert.equal(afterCall.pfr, false);
});
