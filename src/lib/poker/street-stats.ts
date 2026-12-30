import type { HistoryEvent } from "./engine";
import { isCompleteHand, type HandRecord } from "./hand-stats";

/**
 * Flop, turn and river numbers from structured hand history.
 * A dash is used when there are too few chances: fewer than 10.
 */

export type StreetHand = HandRecord & {
  folded?: boolean;
  net?: number;
  sawShowdown?: boolean;
  button?: number;
};

export type StreetSummary = {
  hands: number;
  skipped: number;
  steal: number | null;
  flopCbet: number | null;
  flopFold: number | null;
  flopCall: number | null;
  flopRaise: number | null;
  turnCbet: number | null;
  turnFold: number | null;
  turnCall: number | null;
  turnRaise: number | null;
  wtsd: number | null;
  wsd: number | null;
  aggression: number | null;
};

const MIN = 10;
const pct = (part: number, whole: number) =>
  whole >= MIN ? Math.round((part / whole) * 1000) / 10 : null;

function preflopRaiser(events: HistoryEvent[]) {
  let raiser: string | null = null;
  for (const e of events) {
    if (e.street !== "preflop") break;
    if (e.kind === "bet" || e.kind === "raise") raiser = e.memberId;
  }
  return raiser;
}

function lastAggressor(events: HistoryEvent[], street: HistoryEvent["street"]) {
  let raiser: string | null = null;
  for (const e of events) {
    if (e.street !== street) continue;
    if (e.kind === "bet" || e.kind === "raise") raiser = e.memberId;
  }
  return raiser;
}

function stealChance(events: HistoryEvent[], memberId: string, button?: number) {
  const blinds = events.filter((e) => e.kind === "blind");
  if (blinds.length < 2) return { chance: false, stole: false };
  const sb = blinds[0]!;
  const bb = blinds[1]!;
  const seats = [...new Set(events.map((e) => e.seat))].sort((a, b) => a - b);
  const btn = button ?? seats[seats.length - 1]!;
  const lateSeats = new Set<number>([btn, sb.seat]);
  const btnAt = seats.indexOf(btn);
  if (btnAt > 0) lateSeats.add(seats[btnAt - 1]!);
  else if (seats.length) lateSeats.add(seats[seats.length - 1]!);
  const lateIds = new Set(
    events.filter((e) => lateSeats.has(e.seat)).map((e) => e.memberId),
  );
  let foldedTo = true;
  let acted = false;
  let stole = false;
  for (const e of events) {
    if (e.street !== "preflop" || e.kind === "blind" || e.kind === "ante" || e.kind === "refund") continue;
    if (e.memberId === memberId) {
      acted = true;
      stole = foldedTo && lateIds.has(memberId) && memberId !== bb.memberId && (e.kind === "bet" || e.kind === "raise");
      break;
    }
    if (e.kind === "call" || e.kind === "bet" || e.kind === "raise") foldedTo = false;
  }
  return { chance: acted && lateIds.has(memberId) && memberId !== bb.memberId && foldedTo, stole };
}

function streetBet(events: HistoryEvent[], street: "flop" | "turn", memberId: string, raiser: string | null) {
  const onStreet = events.filter((e) => e.street === street && e.kind !== "refund");
  const firstMine = onStreet.find((e) => e.memberId === memberId);
  const betBefore = firstMine
    ? onStreet.some((e) => e.n < firstMine.n && (e.kind === "bet" || e.kind === "raise"))
    : true;
  const cbet = onStreet.find((e) => e.kind === "bet" || e.kind === "raise");
  const madeCbet = Boolean(raiser === memberId && firstMine && !betBefore && (firstMine.kind === "bet" || firstMine.kind === "raise"));
  const cbetChance = Boolean(raiser === memberId && firstMine && !betBefore);
  let faced = false;
  let fold = false;
  let call = false;
  let raise = false;
  if (cbet && cbet.memberId !== memberId && raiser === cbet.memberId) {
    const mine = onStreet.find((e) => e.memberId === memberId && e.n > cbet.n);
    if (mine) {
      faced = true;
      fold = mine.kind === "fold";
      call = mine.kind === "call";
      raise = mine.kind === "raise" || mine.kind === "bet";
    }
  }
  return { cbetChance, madeCbet, faced, fold, call, raise };
}

export function summarizeStreets(hands: StreetHand[], memberId: string): StreetSummary {
  let counted = 0;
  let skipped = 0;
  let stealOpp = 0;
  let steals = 0;
  const cbet = { flop: [0, 0], turn: [0, 0] };
  const vs = {
    flop: { fold: 0, call: 0, raise: 0, n: 0 },
    turn: { fold: 0, call: 0, raise: 0, n: 0 },
  };
  let sawFlop = 0;
  let showdown = 0;
  let wonSd = 0;
  let aggr = 0;
  let passive = 0;

  for (const hand of hands) {
    if (!isCompleteHand(hand)) {
      skipped += 1;
      continue;
    }
    if (!hand.events.some((e) => e.memberId === memberId)) continue;
    counted += 1;
    const steal = stealChance(hand.events, memberId, hand.button);
    if (steal.chance) {
      stealOpp += 1;
      if (steal.stole) steals += 1;
    }
    const flopRaiser = preflopRaiser(hand.events);
    const flop = streetBet(hand.events, "flop", memberId, flopRaiser);
    if (flop.cbetChance) {
      cbet.flop[1] += 1;
      if (flop.madeCbet) cbet.flop[0] += 1;
    }
    if (flop.faced) {
      vs.flop.n += 1;
      if (flop.fold) vs.flop.fold += 1;
      if (flop.call) vs.flop.call += 1;
      if (flop.raise) vs.flop.raise += 1;
    }
    // A turn continuation bet needs this player to have bet the flop and still be the last raiser there.
    const flopAggressor = lastAggressor(hand.events, "flop");
    if (flop.madeCbet && flopAggressor === memberId) {
      const turn = streetBet(hand.events, "turn", memberId, flopAggressor);
      if (turn.cbetChance) {
        cbet.turn[1] += 1;
        if (turn.madeCbet) cbet.turn[0] += 1;
      }
      if (turn.faced) {
        vs.turn.n += 1;
        if (turn.fold) vs.turn.fold += 1;
        if (turn.call) vs.turn.call += 1;
        if (turn.raise) vs.turn.raise += 1;
      }
    } else {
      const turn = streetBet(hand.events, "turn", memberId, flopAggressor);
      if (turn.faced) {
        vs.turn.n += 1;
        if (turn.fold) vs.turn.fold += 1;
        if (turn.call) vs.turn.call += 1;
        if (turn.raise) vs.turn.raise += 1;
      }
    }
    const foldedPre = hand.events.some((e) => e.memberId === memberId && e.street === "preflop" && e.kind === "fold");
    const foldedLater = hand.events.some(
      (e) => e.memberId === memberId && e.kind === "fold" && e.street !== "preflop",
    );
    // All-in before the flop still reaches a showdown when the board is dealt out.
    const sawTheFlop =
      !foldedPre &&
      (hand.events.some((e) => e.street === "flop" || e.street === "turn" || e.street === "river") ||
        Boolean(hand.sawShowdown));
    if (sawTheFlop) {
      sawFlop += 1;
      if (!foldedLater && hand.sawShowdown) {
        showdown += 1;
        if ((hand.net ?? 0) > 0) wonSd += 1;
      }
    }
    for (const e of hand.events) {
      if (e.memberId !== memberId) continue;
      if (e.street === "preflop" || e.street === "showdown" || e.street === "waiting") continue;
      if (e.kind === "bet" || e.kind === "raise") aggr += 1;
      if (e.kind === "call") passive += 1;
    }
  }

  const afWhole = aggr + passive;
  return {
    hands: counted,
    skipped,
    steal: pct(steals, stealOpp),
    flopCbet: pct(cbet.flop[0], cbet.flop[1]),
    flopFold: pct(vs.flop.fold, vs.flop.n),
    flopCall: pct(vs.flop.call, vs.flop.n),
    flopRaise: pct(vs.flop.raise, vs.flop.n),
    turnCbet: pct(cbet.turn[0], cbet.turn[1]),
    turnFold: pct(vs.turn.fold, vs.turn.n),
    turnCall: pct(vs.turn.call, vs.turn.n),
    turnRaise: pct(vs.turn.raise, vs.turn.n),
    wtsd: pct(showdown, sawFlop),
    wsd: pct(wonSd, showdown),
    aggression: afWhole >= MIN && passive > 0 ? Math.round((aggr / passive) * 10) / 10 : afWhole >= MIN ? aggr : null,
  };
}
