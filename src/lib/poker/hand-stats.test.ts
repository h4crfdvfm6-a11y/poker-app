import assert from "node:assert/strict";
import { test } from "node:test";
import type { HistoryEvent, HistoryKind } from "./engine";
import { applyAction, startHand } from "./engine";
import { handFlags, summarizePreflop } from "./hand-stats";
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
  const s = summarizePreflop(hands, "p1");
  assert.equal(s.hands, 3);
  assert.equal(s.vpip, 33.3); // only the 3-bet hand
  assert.equal(s.pfr, 33.3);
  assert.equal(s.threeBetOpportunities, 2); // the first two hands faced a raise
  assert.equal(s.threeBet, 50); // 1 of 2
});

test("blinds and antes are not voluntary", () => {
  const hands: HistoryEvent[][] = [hand(ev(1, "ante"), ev(1, "blind"), ev(0, "fold"))];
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
  assert.equal(f1.fourBetOpportunity, true); // p1 faced a 3-bet when it was their turn to act again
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
  const s = summarizePreflop([good, gap, []], "p1");
  assert.equal(s.hands, 1);
  assert.equal(s.skipped, 2);
});
