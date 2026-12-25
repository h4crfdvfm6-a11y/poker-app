import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCard } from "./cards";
import {
  bestHand,
  bestOmaha,
  bestOmahaLow,
  cmpScoreShortDeck,
  evaluateFive,
  evaluateFiveShortDeck,
  handName,
  meetsBbjpTrigger,
} from "./eval";
import { describeMadeHand, detectPremium } from "./hand-display";

const C = (s: string) => parseCard(s);

test("NLH flush beats straight", () => {
  const { score } = bestHand(
    [C("Ah"), C("Kh")],
    [C("Qh"), C("Jh"), C("2h"), C("9c"), C("8d")],
    "NLH",
  );
  assert.equal(handName(score), "Flush");
});

test("Omaha must use exactly two hole cards", () => {
  // Board has three aces; hole has no ace — Omaha trips, not quads.
  const omaha = bestOmaha(
    [C("Kd"), C("Qc"), C("Jh"), C("9s")],
    [C("Ah"), C("Ad"), C("Ac"), C("2s"), C("3d")],
  );
  assert.equal(handName(omaha.score), "Three of a Kind");
  const nlh = bestHand(
    [C("Kd"), C("Qc")],
    [C("Ah"), C("Ad"), C("Ac"), C("2s"), C("3d")],
    "NLH",
  );
  assert.equal(handName(nlh.score), "Three of a Kind");
});

test("Short deck flush beats full house for ranking", () => {
  const flush = evaluateFiveShortDeck([
    C("As"),
    C("Ks"),
    C("Qs"),
    C("Js"),
    C("9s"),
  ]);
  const fh = evaluateFiveShortDeck([C("Ah"), C("Ad"), C("Ac"), C("Kh"), C("Kd")]);
  assert.equal(handName(flush), "Flush");
  assert.equal(handName(fh), "Full House");
  assert.ok(cmpScoreShortDeck(flush, fh) > 0);
  assert.equal(meetsBbjpTrigger(flush, "AAAKK"), false);
  assert.equal(meetsBbjpTrigger(fh, "AAAKK"), true);
});

test("Short deck three of a kind beats a straight", () => {
  const trips = evaluateFiveShortDeck([C("Ah"), C("Ad"), C("Ac"), C("Ks"), C("9d")]);
  const straight = evaluateFiveShortDeck([C("Ts"), C("Jh"), C("Qd"), C("Kc"), C("Ah")]);
  assert.equal(handName(trips), "Three of a Kind");
  assert.equal(handName(straight), "Straight");
  assert.ok(cmpScoreShortDeck(trips, straight) > 0);

  const tripsBest = bestHand(
    [C("Ah"), C("Ad")],
    [C("Ac"), C("Ks"), C("9d"), C("8c"), C("7h")],
    "SHORT_DECK",
  );
  const straightBest = bestHand(
    [C("Ts"), C("Jh")],
    [C("Qd"), C("Kc"), C("9h"), C("8s"), C("2d")],
    "SHORT_DECK",
  );
  assert.equal(handName(tripsBest.score), "Three of a Kind");
  assert.equal(handName(straightBest.score), "Straight");
  assert.ok(cmpScoreShortDeck(tripsBest.score, straightBest.score) > 0);
});

test("NLH straight still beats three of a kind", () => {
  const trips = evaluateFive([C("Ah"), C("Ad"), C("Ac"), C("Ks"), C("9d")]);
  const straight = evaluateFive([C("Ts"), C("Jh"), C("Qd"), C("Kc"), C("Ah")]);
  assert.equal(handName(trips), "Three of a Kind");
  assert.equal(handName(straight), "Straight");
  assert.ok(straight[0]! > trips[0]!);
  const nlhTrips = bestHand(
    [C("Ah"), C("Ad")],
    [C("Ac"), C("Ks"), C("9d"), C("8c"), C("2h")],
    "NLH",
  );
  const nlhStraight = bestHand(
    [C("Ts"), C("Jh")],
    [C("Qd"), C("Kc"), C("9h"), C("3s"), C("2d")],
    "NLH",
  );
  assert.equal(handName(nlhTrips.score), "Three of a Kind");
  assert.equal(handName(nlhStraight.score), "Straight");
  assert.ok(nlhStraight.score[0]! > nlhTrips.score[0]!);
});

test("PLO hi-lo qualifies A2345", () => {
  const low = bestOmahaLow(
    [C("As"), C("2d"), C("Kh"), C("Qc")],
    [C("3c"), C("4h"), C("5d"), C("Kd"), C("Qs")],
  );
  assert.ok(low.score);
  assert.deepEqual(low.score, [5, 4, 3, 2, 1]);
});

test("premium and hand display", () => {
  assert.equal(detectPremium([C("As"), C("Ah")]), "AA");
  assert.equal(detectPremium([C("As"), C("Kh")]), "AK");
  const made = describeMadeHand(["As", "Ah"], ["Kd", "Kc", "2s"], "NLH");
  assert.equal(made?.label, "TWO PAIR");
});

test("BBJP ladder: full houses below Aces full, quads always", () => {
  const kkkaa = evaluateFive([C("Kh"), C("Kd"), C("Kc"), C("Ah"), C("Ad")]);
  const aaa22 = evaluateFive([C("Ah"), C("Ad"), C("Ac"), C("2h"), C("2d")]);
  const quads = evaluateFive([C("2h"), C("2d"), C("2c"), C("2s"), C("Ad")]);
  assert.equal(meetsBbjpTrigger(kkkaa, "AAA22"), false);
  assert.equal(meetsBbjpTrigger(kkkaa, "KKKAA"), true);
  assert.equal(meetsBbjpTrigger(aaa22, "AAA1010"), false);
  assert.equal(meetsBbjpTrigger(aaa22, "22233"), true);
  assert.equal(meetsBbjpTrigger(quads, "AAAKK"), true);
});
