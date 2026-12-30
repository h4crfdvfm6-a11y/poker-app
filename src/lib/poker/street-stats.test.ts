import assert from "node:assert/strict";
import test from "node:test";
import type { HistoryEvent } from "./engine";
import { summarizeStreets, type StreetHand } from "./street-stats";

const SEAT: Record<string, number> = { sb: 1, bb: 2, utg: 3, btn: 3 };

const ev = (
  n: number,
  street: HistoryEvent["street"],
  memberId: string,
  kind: HistoryEvent["kind"],
): HistoryEvent => ({
  n,
  street,
  seat: SEAT[memberId] ?? 1,
  memberId,
  kind,
  amount: kind === "fold" || kind === "check" ? 0 : 2,
  allIn: false,
  contributed: 2,
  pot: 4,
  squidPot: 0,
});

function hand(events: HistoryEvent[], extra: Partial<StreetHand> = {}): StreetHand {
  return { complete: true, events, sawShowdown: false, net: 0, button: 3, ...extra };
}

function many(make: () => StreetHand, n = 10) {
  return Array.from({ length: n }, make);
}

test("too few hands show a dash", () => {
  const events = [
    ev(0, "preflop", "sb", "blind"),
    ev(1, "preflop", "bb", "blind"),
    ev(2, "preflop", "btn", "raise"),
    ev(3, "preflop", "sb", "fold"),
    ev(4, "preflop", "bb", "fold"),
  ];
  const summary = summarizeStreets([hand(events)], "btn");
  assert.equal(summary.steal, null);
});

test("a button raise after folds is an attempt to steal", () => {
  const events = [
    ev(0, "preflop", "sb", "blind"),
    ev(1, "preflop", "bb", "blind"),
    ev(2, "preflop", "btn", "raise"),
    ev(3, "preflop", "sb", "fold"),
    ev(4, "preflop", "bb", "fold"),
  ];
  const summary = summarizeStreets(many(() => hand(events)), "btn");
  assert.equal(summary.steal, 100);
});

test("a continuation-bet chance needs the raiser to act before anyone else bets", () => {
  const events = [
    ev(0, "preflop", "sb", "blind"),
    ev(1, "preflop", "bb", "blind"),
    ev(2, "preflop", "sb", "raise"),
    ev(3, "preflop", "bb", "call"),
    ev(4, "flop", "bb", "bet"),
    ev(5, "flop", "sb", "fold"),
  ];
  const summary = summarizeStreets(many(() => hand(events), 12), "sb");
  assert.equal(summary.flopCbet, null);
});

test("the preflop raiser betting the flop is a continuation bet", () => {
  const events = [
    ev(0, "preflop", "sb", "blind"),
    ev(1, "preflop", "bb", "blind"),
    ev(2, "preflop", "sb", "raise"),
    ev(3, "preflop", "bb", "call"),
    ev(4, "flop", "bb", "check"),
    ev(5, "flop", "sb", "bet"),
    ev(6, "flop", "bb", "fold"),
  ];
  const raiser = summarizeStreets(many(() => hand(events)), "sb");
  assert.equal(raiser.flopCbet, 100);
  const caller = summarizeStreets(many(() => hand(events)), "bb");
  assert.equal(caller.flopFold, 100);
  assert.equal(caller.flopCall, 0);
});

test("an all-in call still counts as a call against a continuation bet", () => {
  const events = [
    ev(0, "preflop", "sb", "blind"),
    ev(1, "preflop", "bb", "blind"),
    ev(2, "preflop", "sb", "raise"),
    ev(3, "preflop", "bb", "call"),
    ev(4, "flop", "bb", "check"),
    ev(5, "flop", "sb", "bet"),
    { ...ev(6, "flop", "bb", "call"), allIn: true },
  ];
  const summary = summarizeStreets(many(() => hand(events, { sawShowdown: true, net: 4 })), "bb");
  assert.equal(summary.flopCall, 100);
});

test("a multi-way pot counts a fold against the continuation bet", () => {
  const events = [
    ev(0, "preflop", "sb", "blind"),
    ev(1, "preflop", "bb", "blind"),
    ev(2, "preflop", "utg", "call"),
    ev(3, "preflop", "sb", "raise"),
    ev(4, "preflop", "bb", "call"),
    ev(5, "preflop", "utg", "call"),
    ev(6, "flop", "sb", "bet"),
    ev(7, "flop", "bb", "fold"),
    ev(8, "flop", "utg", "call"),
  ];
  const summary = summarizeStreets(many(() => hand(events)), "bb");
  assert.equal(summary.flopFold, 100);
});

const pre = [
  ev(0, "preflop", "sb", "blind"),
  ev(1, "preflop", "bb", "blind"),
  ev(2, "preflop", "sb", "raise"),
  ev(3, "preflop", "bb", "call"),
];

test("a turn continuation bet needs the flop continuation bet first", () => {
  const checkedFlop = [
    ...pre,
    ev(4, "flop", "sb", "check"),
    ev(5, "flop", "bb", "check"),
    ev(6, "turn", "sb", "bet"),
    ev(7, "turn", "bb", "fold"),
  ];
  assert.equal(summarizeStreets(many(() => hand(checkedFlop)), "sb").turnCbet, null);
  assert.equal(summarizeStreets(many(() => hand(checkedFlop)), "bb").turnFold, null);
  const betBoth = [
    ...pre,
    ev(4, "flop", "sb", "bet"),
    ev(5, "flop", "bb", "call"),
    ev(6, "turn", "sb", "bet"),
    ev(7, "turn", "bb", "fold"),
  ];
  assert.equal(summarizeStreets(many(() => hand(betBoth)), "sb").turnCbet, 100);
  assert.equal(summarizeStreets(many(() => hand(betBoth)), "bb").turnFold, 100);
});

test("no turn continuation bet when somebody else raised last on the flop", () => {
  const events = [
    ...pre,
    ev(4, "flop", "sb", "bet"),
    ev(5, "flop", "bb", "raise"),
    ev(6, "flop", "sb", "call"),
    ev(7, "turn", "sb", "bet"),
    ev(8, "turn", "bb", "fold"),
  ];
  assert.equal(summarizeStreets(many(() => hand(events)), "sb").turnCbet, null);
});

test("an all-in before the flop counts as a showdown", () => {
  const events = [...pre.slice(0, 2), { ...ev(2, "preflop", "sb", "raise"), allIn: true }, { ...ev(3, "preflop", "bb", "call"), allIn: true }];
  const won = many(() => hand(events, { sawShowdown: true, net: 20 }), 6);
  const lost = many(() => hand(events, { sawShowdown: true, net: -20 }), 6);
  const summary = summarizeStreets([...won, ...lost], "sb");
  assert.equal(summary.wtsd, 100);
  assert.equal(summary.wsd, 50);
});

test("showdown, win at showdown, and aggression", () => {
  const events = [
    ev(0, "preflop", "sb", "blind"),
    ev(1, "preflop", "bb", "blind"),
    ev(2, "preflop", "sb", "call"),
    ev(3, "preflop", "bb", "check"),
    ev(4, "flop", "sb", "bet"),
    ev(5, "flop", "bb", "call"),
    ev(6, "turn", "sb", "check"),
    ev(7, "turn", "bb", "check"),
    ev(8, "river", "sb", "check"),
    ev(9, "river", "bb", "check"),
  ];
  const summary = summarizeStreets(many(() => hand(events, { sawShowdown: true, net: 3 })), "sb");
  assert.equal(summary.wtsd, 100);
  assert.equal(summary.wsd, 100);
  assert.equal(summary.aggression, 10);
});

test("hands saved before the full history are left out", () => {
  const summary = summarizeStreets([{ complete: false, events: [] }], "sb");
  assert.equal(summary.hands, 0);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.steal, null);
});
