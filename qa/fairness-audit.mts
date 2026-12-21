/**
 * Independent Shark Club fairness audit runner.
 * Reads the engine; does not modify production code.
 */
import { writeFileSync } from "node:fs";
import { freshDeck, shortDeck, shuffle, cardId, type Card } from "../src/lib/poker/cards.ts";
import {
  startHand,
  applyAction,
  type EngineState,
} from "../src/lib/poker/engine.ts";
import {
  bestHand,
  bestOmaha,
  bestOmahaLow,
  bestOfSeven,
  cmpHands,
  cmpLowScore,
  evaluateFive,
  evaluateFiveShortDeck,
  evaluateLowEight,
  handName,
  type HandScore,
} from "../src/lib/poker/eval.ts";
import { decideBotAction } from "../src/lib/poker/bots.ts";
import { autoPayouts, effectivePayouts } from "../src/lib/payouts.ts";
import type { GameType } from "../src/lib/poker/variants.ts";

const OUT = new URL("./fairness-results.json", import.meta.url).pathname;

function chiSquare(counts: number[], expected: number) {
  let x = 0;
  for (const c of counts) {
    const d = c - expected;
    x += (d * d) / expected;
  }
  return x;
}

/** Wilson–Hilferty chi-square survival approximation. */
function chiSquareP(chi: number, df: number) {
  if (df <= 0) return 1;
  const z =
    (Math.pow(chi / df, 1 / 3) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df));
  // survival of standard normal via erfc approximation
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p =
    d *
    t *
    (0.3193815 +
      t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? p : 1 - p;
}

function idOf(c: Card) {
  return `${c.r}-${c.s}`;
}

const optsBase = {
  handNo: 1,
  button: 1,
  sb: 1,
  bb: 2,
  rakePercent: 5,
  rakeCapBb: 3,
  bbjpEnabled: false,
  bbjpTrigger: "AAAKK",
};

function seatsFor(n: number, botMask: boolean[], stackFn?: (i: number) => number) {
  return Array.from({ length: n }, (_, i) => ({
    seat: i + 1,
    memberId: `m${i}`,
    name: `P${i}`,
    stack: stackFn ? stackFn(i) : 100,
    isBot: botMask[i] ?? false,
  }));
}

type DealStats = {
  hands: number;
  duplicates: number;
  incomplete: number;
  seatCardChi: number[];
  seatCardP: number[];
  seatRankChi: number[];
  seatAceRate: number[];
  humanAce: number;
  botAce: number;
  humanCards: number;
  botCards: number;
  boardChi: number;
  boardP: number;
  maxSeatDevPct: number;
  elapsedMs: number;
};

function dealDistribution(
  hands: number,
  game: GameType,
  n: number,
  botMask: boolean[],
  stackFn?: (i: number) => number,
  extra?: Partial<typeof optsBase>,
): DealStats {
  const holes = game === "PLO" || game === "PLO_HILO" ? 4 : game === "PLO5" ? 5 : game === "PLO6" ? 6 : 2;
  const deckSize = game === "SHORT_DECK" ? 36 : 52;
  const seatCard = Array.from({ length: n }, () => new Array(deckSize).fill(0));
  const boardCount = new Array(deckSize).fill(0);
  let duplicates = 0;
  let incomplete = 0;
  let humanAce = 0;
  let botAce = 0;
  let humanCards = 0;
  let botCards = 0;
  const cardIndex = (c: Card) => (game === "SHORT_DECK" ? (c.s * 9 + (c.r - 6)) : c.s * 13 + (c.r - 2));
  const t0 = Date.now();
  for (let h = 0; h < hands; h++) {
    const state = startHand(seatsFor(n, botMask, stackFn), {
      ...optsBase,
      ...extra,
      handNo: h + 1,
      button: 1 + (h % n),
      gameType: game,
    });
    const seen = new Set<string>();
    let dealt = 0;
    for (let s = 0; s < n; s++) {
      const seat = state.seats[s]!;
      if (seat.hole.length !== holes) incomplete++;
      for (const c of seat.hole) {
        const id = idOf(c);
        if (seen.has(id)) duplicates++;
        seen.add(id);
        seatCard[s]![cardIndex(c)]++;
        dealt++;
        if (c.r === 14) {
          if (seat.isBot) botAce++;
          else humanAce++;
        }
        if (seat.isBot) botCards++;
        else humanCards++;
      }
    }
    // community cards are not dealt at start for normal games; check remaining deck integrity
    const rest = [...state.deck, ...state.board];
    for (const c of rest) {
      const id = idOf(c);
      if (seen.has(id)) duplicates++;
      seen.add(id);
    }
    if (seen.size !== deckSize) incomplete++;
    void dealt;
  }
  const expected = (hands * holes) / deckSize;
  const seatCardChi = seatCard.map((counts) => chiSquare(counts, expected));
  const seatCardP = seatCardChi.map((chi) => chiSquareP(chi, deckSize - 1));
  const seatRankChi = seatCard.map((counts) => {
    const ranks = new Array(game === "SHORT_DECK" ? 9 : 13).fill(0);
    for (let i = 0; i < counts.length; i++) ranks[i % ranks.length] += counts[i]!;
    const exp = (hands * holes) / ranks.length;
    return chiSquare(ranks, exp);
  });
  const seatAceRate = seatCard.map((counts) => {
    const aceStart = game === "SHORT_DECK" ? 8 : 12;
    const stride = game === "SHORT_DECK" ? 9 : 13;
    let aces = 0;
    let total = 0;
    for (let s = 0; s < 4; s++) aces += counts[s * stride + aceStart]!;
    for (const c of counts) total += c;
    return aces / total;
  });
  let maxSeatDevPct = 0;
  for (const counts of seatCard) {
    for (const c of counts) {
      maxSeatDevPct = Math.max(maxSeatDevPct, Math.abs(c - expected) / expected);
    }
  }
  return {
    hands,
    duplicates,
    incomplete,
    seatCardChi,
    seatCardP,
    seatRankChi,
    seatAceRate,
    humanAce,
    botAce,
    humanCards,
    botCards,
    boardChi: 0,
    boardP: 1,
    maxSeatDevPct,
    elapsedMs: Date.now() - t0,
  };
}

function shufflePositionTest(hands: number) {
  const deckSize = 52;
  const pos = Array.from({ length: deckSize }, () => new Array(deckSize).fill(0));
  let bad = 0;
  const t0 = Date.now();
  for (let h = 0; h < hands; h++) {
    const d = shuffle(freshDeck());
    const seen = new Set<string>();
    if (d.length !== 52) bad++;
    for (let i = 0; i < d.length; i++) {
      const c = d[i]!;
      const id = idOf(c);
      if (seen.has(id) || c.r < 2 || c.r > 14 || c.s < 0 || c.s > 3) bad++;
      seen.add(id);
      pos[i]![c.s * 13 + (c.r - 2)]++;
    }
    if (seen.size !== 52) bad++;
  }
  const expected = hands / deckSize;
  const chis = pos.map((counts) => chiSquare(counts, expected));
  const worst = Math.max(...chis);
  const worstPos = chis.indexOf(worst);
  return {
    hands,
    bad,
    worstChi: worst,
    worstPos,
    worstP: chiSquareP(worst, 51),
    medianChi: [...chis].sort((a, b) => a - b)[26],
    elapsedMs: Date.now() - t0,
    positionsOver001: chis.filter((chi) => chiSquareP(chi, 51) < 0.001).length,
  };
}

/** Independent 5-card evaluator. Returns a comparable score array. */
function refFive(cards: Card[], short = false): HandScore {
  const ranks = cards.map((c) => c.r).sort((a, b) => b - a);
  const flush = cards.every((c) => c.s === cards[0]!.s);
  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) || 0) + 1);
  const byCount = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const uniq = [...new Set(ranks)];
  const straightHigh = () => {
    const set = new Set(ranks);
    if (short) {
      if ([14, 6, 7, 8, 9].every((r) => set.has(r))) return 9;
      for (let high = 14; high >= 10; high--) {
        if ([0, 1, 2, 3, 4].every((i) => set.has(high - i))) return high;
      }
      return null;
    }
    if (set.has(14)) set.add(1);
    for (let high = 14; high >= 5; high--) {
      let ok = true;
      for (let i = 0; i < 5; i++) {
        const need = high - i === 1 ? 1 : high - i;
        if (!set.has(need)) ok = false;
      }
      if (ok) return high;
    }
    return null;
  };
  const sh = uniq.length >= 5 || true ? straightHigh() : null;
  if (flush && sh != null) return [8, sh];
  if (byCount[0]![1] === 4) return [7, byCount[0]![0], byCount[1]![0]];
  const full = byCount[0]![1] === 3 && byCount[1]?.[1] === 2;
  if (short && flush) return [5, ...ranks];
  if (full) return [6, byCount[0]![0], byCount[1]![0]];
  if (!short && flush) return [5, ...ranks];
  if (sh != null) return [4, sh];
  if (byCount[0]![1] === 3) return [3, byCount[0]![0], ...byCount.slice(1).map((x) => x[0])];
  if (byCount[0]![1] === 2 && byCount[1]?.[1] === 2) {
    const hi = Math.max(byCount[0]![0], byCount[1]![0]);
    const lo = Math.min(byCount[0]![0], byCount[1]![0]);
    const k = byCount.find((x) => x[1] === 1)![0];
    return [2, hi, lo, k];
  }
  if (byCount[0]![1] === 2) return [1, byCount[0]![0], ...byCount.filter((x) => x[1] === 1).map((x) => x[0])];
  return [0, ...ranks];
}

function cmp(a: HandScore, b: HandScore) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av > bv ? 1 : -1;
  }
  return 0;
}

function cmpShort(a: HandScore, b: HandScore) {
  const map = (s: HandScore) => (s[0] === 5 ? [6, ...s.slice(1)] : s[0] === 6 ? [5, ...s.slice(1)] : s);
  return cmp(map(a), map(b));
}

function combos<T>(arr: T[], k: number): T[][] {
  const out: T[][] = [];
  const rec = (start: number, acc: T[]) => {
    if (acc.length === k) {
      out.push(acc.slice());
      return;
    }
    for (let i = start; i < arr.length; i++) {
      acc.push(arr[i]!);
      rec(i + 1, acc);
      acc.pop();
    }
  };
  rec(0, []);
  return out;
}

function refBestHoldem(hole: Card[], board: Card[], short = false) {
  let best: HandScore | null = null;
  for (const five of combos([...hole, ...board], 5)) {
    const score = refFive(five, short);
    if (!best || (short ? cmpShort(score, best) : cmp(score, best)) > 0) best = score;
  }
  return best!;
}

function refBestOmaha(hole: Card[], board: Card[]) {
  let best: HandScore | null = null;
  for (const h of combos(hole, 2)) {
    for (const b of combos(board, 3)) {
      const score = refFive([...h, ...b]);
      if (!best || cmp(score, best) > 0) best = score;
    }
  }
  return best!;
}

function refLow(hole: Card[], board: Card[]) {
  let best: HandScore | null = null;
  for (const h of combos(hole, 2)) {
    for (const b of combos(board, 3)) {
      const five = [...h, ...b];
      const lows = five.map((c) => (c.r === 14 ? 1 : c.r));
      if (lows.some((r) => r > 8) || new Set(lows).size !== 5) continue;
      const score = [...lows].sort((a, b) => b - a);
      if (!best || cmpLowScore(score, best) > 0) best = score;
    }
  }
  return best;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function evalAudit(samples: number) {
  const mismatches: string[] = [];
  const constructed: Array<{ name: string; ok: boolean; detail: string }> = [];
  const C = (r: number, s: number): Card => ({ r, s });

  // Exhaustive category checks on constructed 5-card hands
  const royal = [C(14, 0), C(13, 0), C(12, 0), C(11, 0), C(10, 0)];
  const wheel = [C(14, 1), C(2, 2), C(3, 3), C(4, 0), C(5, 1)];
  const flush = [C(14, 2), C(11, 2), C(9, 2), C(4, 2), C(2, 2)];
  const boat = [C(14, 0), C(14, 1), C(14, 2), C(9, 0), C(9, 1)];
  const trips = [C(8, 0), C(8, 1), C(8, 2), C(14, 3), C(2, 0)];
  const straight = [C(9, 0), C(8, 1), C(7, 2), C(6, 3), C(5, 0)];
  constructed.push({
    name: "NLH royal beats wheel",
    ok: cmp(evaluateFive(royal), evaluateFive(wheel)) > 0 && handName(evaluateFive(wheel)) === "Straight",
    detail: `${handName(evaluateFive(royal))} vs ${handName(evaluateFive(wheel))}`,
  });
  constructed.push({
    name: "NLH full house beats flush",
    ok: cmp(evaluateFive(boat), evaluateFive(flush)) > 0,
    detail: `${handName(evaluateFive(boat))} vs ${handName(evaluateFive(flush))}`,
  });
  constructed.push({
    name: "NLH straight beats trips",
    ok: cmp(evaluateFive(straight), evaluateFive(trips)) > 0,
    detail: `${handName(evaluateFive(straight))} vs ${handName(evaluateFive(trips))}`,
  });
  const sdFlush = evaluateFiveShortDeck(flush);
  const sdBoat = evaluateFiveShortDeck(boat);
  constructed.push({
    name: "Short deck flush beats full house",
    ok: cmpHands(sdFlush, sdBoat, "SHORT_DECK") > 0,
    detail: `${handName(sdFlush)} vs ${handName(sdBoat)}`,
  });
  const sdTrips = evaluateFiveShortDeck(trips);
  const sdStraight = evaluateFiveShortDeck([C(10, 0), C(9, 1), C(8, 2), C(7, 3), C(6, 0)]);
  constructed.push({
    name: "Short deck engine ranks straight above trips",
    ok: cmpHands(sdStraight, sdTrips, "SHORT_DECK") > 0,
    detail: `engine ${handName(sdStraight)} vs ${handName(sdTrips)}; many 6+ rooms rank trips above a straight`,
  });
  const sdWheel = evaluateFiveShortDeck([C(14, 0), C(6, 1), C(7, 2), C(8, 3), C(9, 0)]);
  constructed.push({
    name: "Short deck A-6-7-8-9 is a straight",
    ok: handName(sdWheel) === "Straight",
    detail: handName(sdWheel),
  });

  // Omaha must ignore a third hole card
  const omahaHole = [C(14, 0), C(14, 1), C(13, 2), C(2, 3)];
  const omahaBoard = [C(14, 2), C(7, 0), C(8, 1), C(9, 2), C(3, 0)];
  const om = bestOmaha(omahaHole, omahaBoard);
  constructed.push({
    name: "PLO uses exactly two hole cards",
    ok: handName(om.score) === "Three of a Kind",
    detail: handName(om.score),
  });
  const plo5 = bestHand([...omahaHole, C(4, 0)], omahaBoard, "PLO5");
  constructed.push({
    name: "PLO5 still uses exactly two hole cards",
    ok: handName(plo5.score) !== "Four of a Kind",
    detail: handName(plo5.score),
  });
  const plo6 = bestHand([...omahaHole, C(4, 0), C(5, 1)], omahaBoard, "PLO6");
  constructed.push({
    name: "PLO6 still uses exactly two hole cards",
    ok: handName(plo6.score) !== "Four of a Kind" && handName(plo6.score) !== "Straight",
    detail: handName(plo6.score),
  });
  const low = bestOmahaLow(
    [C(14, 0), C(2, 1), C(13, 2), C(12, 3)],
    [C(3, 0), C(4, 1), C(5, 2), C(9, 3), C(11, 0)],
  );
  constructed.push({
    name: "Hi-Lo A2345 qualifies",
    ok: !!low.score && low.score.join(",") === "5,4,3,2,1",
    detail: low.score ? low.score.join(",") : "none",
  });
  const noLow = bestOmahaLow(
    [C(14, 0), C(9, 1), C(13, 2), C(12, 3)],
    [C(10, 0), C(11, 1), C(8, 2), C(7, 3), C(6, 0)],
  );
  constructed.push({
    name: "Hi-Lo rejects a 9-high low",
    ok: noLow.score == null,
    detail: noLow.score ? noLow.score.join(",") : "none",
  });
  const pairedLow = evaluateLowEight([C(14, 0), C(2, 1), C(2, 2), C(3, 3), C(4, 0)]);
  constructed.push({
    name: "Hi-Lo paired cards do not qualify",
    ok: pairedLow == null,
    detail: pairedLow ? pairedLow.join(",") : "none",
  });

  const rng = mulberry32(20261221);
  let checked = 0;
  let bad = 0;
  for (let i = 0; i < samples; i++) {
    const deck = shuffle(freshDeck(), rng);
    const hole = deck.slice(0, 2);
    const board = deck.slice(2, 7);
    const engine = bestOfSeven(hole, board).score;
    const ref = refBestHoldem(hole, board);
    checked++;
    if (cmp(engine, ref) !== 0 || handName(engine) !== handName(ref)) {
      bad++;
      if (mismatches.length < 8) {
        mismatches.push(`NLH ${hole.map(cardId)} | ${board.map(cardId)} engine ${engine} ref ${ref}`);
      }
    }
  }
  let omahaBad = 0;
  let omahaChecked = 0;
  for (const [label, nHole, game] of [
    ["PLO", 4, "PLO"],
    ["PLO5", 5, "PLO5"],
    ["PLO6", 6, "PLO6"],
  ] as const) {
    for (let i = 0; i < samples; i++) {
      const deck = shuffle(freshDeck(), rng);
      const hole = deck.slice(0, nHole);
      const board = deck.slice(nHole, nHole + 5);
      const engine = bestHand(hole, board, game).score;
      const ref = refBestOmaha(hole, board);
      omahaChecked++;
      if (cmp(engine, ref) !== 0) {
        omahaBad++;
        if (mismatches.length < 12) {
          mismatches.push(`${label} ${hole.map(cardId)} | ${board.map(cardId)} engine ${engine} ref ${ref}`);
        }
      }
    }
  }
  let lowBad = 0;
  let lowChecked = 0;
  for (let i = 0; i < samples; i++) {
    const deck = shuffle(freshDeck(), rng);
    const hole = deck.slice(0, 4);
    const board = deck.slice(4, 9);
    const engine = bestOmahaLow(hole, board).score;
    const ref = refLow(hole, board);
    lowChecked++;
    const same = (engine == null && ref == null) || (engine != null && ref != null && cmpLowScore(engine, ref) === 0 && engine.join() === ref.join());
    if (!same) {
      lowBad++;
      if (mismatches.length < 16) mismatches.push(`LOW ${hole.map(cardId)} | ${board.map(cardId)}`);
    }
  }
  let sdBad = 0;
  for (let i = 0; i < samples; i++) {
    const deck = shuffle(shortDeck(), rng);
    const hole = deck.slice(0, 2);
    const board = deck.slice(2, 7);
    const engine = bestHand(hole, board, "SHORT_DECK").score;
    const ref = refBestHoldem(hole, board, true);
    if (cmpHands(engine, ref, "SHORT_DECK") !== 0 && !(cmpShort(engine, ref) === 0)) {
      // compare using short-deck order of categories
      const engOrder = engine[0] === 5 ? 6 : engine[0] === 6 ? 5 : engine[0];
      const refOrder = ref[0] === 5 ? 6 : ref[0] === 6 ? 5 : ref[0];
      if (engOrder !== refOrder || engine.slice(1).join() !== ref.slice(1).join()) {
        sdBad++;
        if (mismatches.length < 20) mismatches.push(`SD ${hole.map(cardId)} | ${board.map(cardId)} ${engine} ${ref}`);
      }
    }
  }

  return { constructed, nlhChecked: checked, nlhBad: bad, omahaChecked, omahaBad, lowChecked, lowBad, sdChecked: samples, sdBad, mismatches };
}

function cents(n: number) {
  return Math.round(n * 100) / 100;
}

function randomAction(state: EngineState, r: () => number): ["fold" | "check" | "call" | "raise" | "allin", number] {
  const seat = state.seats.find((s) => s.seat === state.toAct)!;
  const toCall = Math.max(0, state.currentBet - seat.bet);
  if (state.gameType === "AOF_NLH" || state.gameType === "AOF_PLO") {
    return r() < 0.35 ? ["fold", 0] : ["allin", 0];
  }
  const roll = r();
  if (toCall > 0 && roll < 0.18) return ["fold", 0];
  if (toCall === 0 && roll < 0.45) return ["check", 0];
  if (roll < 0.72) return toCall > 0 ? ["call", 0] : ["check", 0];
  if (roll < 0.9 && seat.stack > toCall) {
    const target = state.currentBet > 0 ? state.currentBet + state.minRaise : seat.bet + state.bb;
    return ["raise", Math.min(seat.bet + seat.stack, target)];
  }
  return ["allin", 0];
}

function chipStress(handsPerGame: number) {
  const games: GameType[] = ["NLH", "PLO", "PLO5", "PLO6", "PLO_HILO", "SHORT_DECK", "AOF_NLH", "BOMB_NLH"];
  const failures: string[] = [];
  let played = 0;
  let maxUncalled = 0;
  const t0 = Date.now();
  let seed = 1;
  for (const game of games) {
    const maxSeats = game === "PLO6" ? 6 : game === "PLO5" ? 7 : 9;
    for (let i = 0; i < handsPerGame; i++) {
      const r = mulberry32(seed++);
      const n = 2 + Math.floor(r() * (maxSeats - 1));
      const bb = 2;
      const seats = Array.from({ length: n }, (_, k) => ({
        seat: k + 1,
        memberId: `m${k}`,
        name: `P${k}`,
        stack: cents(r() < 0.4 ? bb * (0.4 + r() * 6) : bb * (15 + r() * 80)),
        isBot: k % 2 === 0,
      }));
      const before = seats.reduce((a, s) => a + s.stack, 0);
      const state = startHand(seats, {
        ...optsBase,
        handNo: seed,
        button: 1 + Math.floor(r() * n),
        rakePercent: [0, 5, 10][Math.floor(r() * 3)]!,
        bbjpEnabled: r() < 0.5,
        bbjpRakeShare: 25,
        gameType: game,
      });
      const ids = [...state.deck, ...state.board, ...state.seats.flatMap((s) => s.hole)].map(idOf);
      if (new Set(ids).size !== ids.length) failures.push(`dup deal ${game} ${seed}`);
      let steps = 0;
      while (state.street !== "showdown" && state.street !== "waiting") {
        if (state.toAct == null) {
          failures.push(`nobody to act ${game} ${seed}`);
          break;
        }
        const [type, amount] = randomAction(state, r);
        try {
          applyAction(state, state.toAct, type, amount);
        } catch {
          const actor = state.seats.find((s) => s.seat === state.toAct)!;
          if (state.gameType === "AOF_NLH" || state.gameType === "AOF_PLO") applyAction(state, state.toAct, "fold");
          else applyAction(state, state.toAct, actor.bet < state.currentBet ? "fold" : "check");
        }
        if (++steps > 400) {
          failures.push(`unterminated ${game} ${seed}`);
          break;
        }
      }
      if (state.street === "waiting") continue;
      played++;
      const res = state.result;
      if (!res) {
        failures.push(`no result ${game} ${seed}`);
        continue;
      }
      const after = state.seats.reduce((a, s) => a + s.stack, 0);
      if (Math.abs(before - (after + res.rake + res.bbjpFee)) > 0.001) {
        failures.push(`chips ${game} ${seed}: ${before} vs ${after}+${res.rake}+${res.bbjpFee}`);
      }
      for (const s of state.seats) {
        if (s.stack < -0.001) failures.push(`negative ${game} ${seed}`);
        if (Math.abs(s.stack - cents(s.stack)) > 1e-9) failures.push(`fractional ${game} ${seed} ${s.stack}`);
      }
      const contrib = state.seats.map((s) => s.contributed).sort((a, b) => b - a);
      const gap = (contrib[0] ?? 0) - (contrib[1] ?? 0);
      maxUncalled = Math.max(maxUncalled, gap);
      if (gap > 0.001) failures.push(`uncalled ${game} ${seed} gap ${gap}`);
      const all = [...state.deck, ...state.board, ...state.seats.flatMap((s) => s.hole)].map(idOf);
      if (new Set(all).size !== all.length) failures.push(`dup end ${game} ${seed}`);
      if (failures.length > 20) break;
    }
    if (failures.length > 20) break;
  }
  return { played, failures, maxUncalled, elapsedMs: Date.now() - t0 };
}

function constructedMoney() {
  const notes: Array<{ name: string; ok: boolean; detail: string }> = [];
  // uncalled raise
  {
    const s = startHand(
      [1, 2, 3].map((n) => ({ seat: n, memberId: `m${n}`, name: `P${n}`, stack: 100 })),
      { ...optsBase, button: 1, rakePercent: 5 },
    );
    applyAction(s, 1, "raise", 20);
    applyAction(s, 2, "fold");
    applyAction(s, 3, "fold");
    const total = s.seats.reduce((a, x) => a + x.stack, 0) + (s.result?.rake ?? 0) + (s.result?.bbjpFee ?? 0);
    notes.push({
      name: "Uncalled raise returned",
      ok: Math.abs(total - 300) < 1e-9 && (s.result?.rake ?? 0) <= 0.25 + 1e-9,
      detail: `chips ${total}, rake ${s.result?.rake}, winner stack ${s.seats.find((x) => x.seat === 1)!.stack}`,
    });
  }
  // three-way side pots
  {
    let bad = 0;
    for (let k = 0; k < 400; k++) {
      const s = startHand(
        [
          { seat: 1, memberId: "a", name: "A", stack: 10 },
          { seat: 2, memberId: "b", name: "B", stack: 40 },
          { seat: 3, memberId: "c", name: "C", stack: 100 },
        ],
        { ...optsBase, rakePercent: 0, handNo: k, button: 3 },
      );
      let guard = 0;
      while (s.street !== "showdown") {
        applyAction(s, s.toAct!, "allin");
        if (++guard > 10) break;
      }
      const pay = new Map(s.result!.winners.map((w) => [w.seat, w.amount]));
      const total = s.seats.reduce((a, x) => a + x.stack, 0);
      if (Math.abs(total - 150) > 1e-9) bad++;
      if ((pay.get(1) ?? 0) > 30 + 1e-9) bad++;
      if ((pay.get(2) ?? 0) > 90 + 1e-9) bad++;
      if (s.seats.find((x) => x.seat === 3)!.stack < 60 - 1e-9) bad++;
    }
    notes.push({ name: "Three-way all-in side pots", ok: bad === 0, detail: `${bad} violations in 400 hands` });
  }
  // odd split
  {
    const s = startHand(
      [1, 2, 3].map((n) => ({ seat: n, memberId: `m${n}`, name: `P${n}`, stack: 10.01 })),
      { ...optsBase, sb: 0.01, bb: 0.02, rakePercent: 0, button: 1 },
    );
    const hole = ["2c", "3d", "4c", "5d", "7c", "8d"].map((id) => {
      const ranks = "23456789TJQKA";
      const suits = "cdhs";
      return { r: ranks.indexOf(id[0]!) + 2, s: suits.indexOf(id[1]!) };
    });
    s.seats.forEach((x, i) => (x.hole = [hole[i * 2]!, hole[i * 2 + 1]!]));
    s.deck = ["As", "9h", "Ks", "9c", "Qs", "Js", "Ts", "9d"].map((id) => {
      const ranks = "23456789TJQKA";
      const suits = "cdhs";
      return { r: ranks.indexOf(id[0]!) + 2, s: suits.indexOf(id[1]!) };
    });
    while (s.street !== "showdown") applyAction(s, s.toAct!, "allin");
    const total = s.seats.reduce((a, x) => a + x.stack, 0);
    const amounts = s.result!.winners.map((w) => w.amount);
    notes.push({
      name: "Three-way split conserves odd pennies",
      ok: Math.abs(total - 30.03) < 1e-9 && Math.max(...amounts) - Math.min(...amounts) <= 0.010001,
      detail: `total ${total}, shares ${amounts.join(", ")}`,
    });
  }
  // rake cap once
  {
    const s = startHand(
      [
        { seat: 1, memberId: "a", name: "A", stack: 200 },
        { seat: 2, memberId: "b", name: "B", stack: 200 },
      ],
      { ...optsBase, rakePercent: 10, rakeCapBb: 3, button: 1 },
    );
    while (s.street !== "showdown" && s.street !== "waiting") {
      const seat = s.seats.find((x) => x.seat === s.toAct)!;
      if (seat.bet < s.currentBet) applyAction(s, s.toAct!, "call");
      else if (s.street === "preflop" && s.currentBet <= s.bb) applyAction(s, s.toAct!, "raise", 40);
      else applyAction(s, s.toAct!, "check");
    }
    const pot = 80;
    notes.push({
      name: "Rake cap is applied to the hand",
      ok: (s.result?.rake ?? 99) <= 6 + 1e-9,
      detail: `rake ${s.result?.rake}, bbjp ${s.result?.bbjpFee}, pot target about ${pot}`,
    });
  }
  // jackpot fee comes out of rake when share is set
  {
    const s = startHand(
      [
        { seat: 1, memberId: "a", name: "A", stack: 200 },
        { seat: 2, memberId: "b", name: "B", stack: 200 },
      ],
      { ...optsBase, rakePercent: 10, rakeCapBb: 3, button: 1, bbjpEnabled: true, bbjpRakeShare: 25 },
    );
    while (s.street !== "showdown" && s.street !== "waiting") {
      const seat = s.seats.find((x) => x.seat === s.toAct)!;
      if (seat.bet < s.currentBet) applyAction(s, s.toAct!, "call");
      else if (s.street === "preflop" && s.currentBet <= s.bb) applyAction(s, s.toAct!, "raise", 40);
      else applyAction(s, s.toAct!, "check");
    }
    const rake = s.result?.rake ?? 0;
    const fee = s.result?.bbjpFee ?? 0;
    notes.push({
      name: "Jackpot share is taken from rake, not added on top",
      ok: fee > 0 && Math.abs(rake + fee - Math.min(6, Math.floor(80 * 0.1 * 100) / 100)) < 0.021,
      detail: `rake ${rake}, bbjpFee ${fee}, sum ${rake + fee}`,
    });
  }
  return notes;
}

function botInfoAudit(trials: number) {
  let changedByHidden = 0;
  let changedByOwn = 0;
  let compared = 0;
  for (let i = 0; i < trials; i++) {
    const state = startHand(
      seatsFor(6, [false, true, true, false, true, false]),
      { ...optsBase, handNo: i + 1, button: 1 + (i % 6) },
    );
    const seatNo = state.toAct!;
    const seq = mulberry32(1000 + i);
    const first = decideBotAction(state, seatNo, seq);
    // mutate opponents' holes and the undealt deck
    for (const s of state.seats) {
      if (s.seat === seatNo) continue;
      s.hole = s.hole.map((c) => ({ r: c.r === 14 ? 2 : 14, s: (c.s + 1) % 4 }));
    }
    state.deck = state.deck.map((c) => ({ r: 16 - c.r, s: 3 - c.s }));
    const seq2 = mulberry32(1000 + i);
    const second = decideBotAction(state, seatNo, seq2);
    compared++;
    if (first.type !== second.type || first.amount !== second.amount) changedByHidden++;
    // changing own hole should be able to change a decision
    const own = state.seats.find((s) => s.seat === seatNo)!;
    own.hole = [
      { r: 14, s: 0 },
      { r: 14, s: 1 },
    ];
    const seq3 = mulberry32(1000 + i);
    const third = decideBotAction(state, seatNo, seq3);
    if (first.type !== third.type || first.amount !== third.amount) changedByOwn++;
  }
  return { compared, changedByHidden, changedByOwn };
}

function tournamentMath() {
  const rows: Array<{ players: number; pool: number; paid: number; places: number[]; ok: boolean }> = [];
  for (const players of [2, 4, 7, 9, 12, 18, 20, 27, 36, 54, 80]) {
    for (const pool of [10, 33.33, 100, 250.55, 1000.01]) {
      const pcts = effectivePayouts({ players, payoutsJson: "[]" });
      const places: number[] = [];
      let paid = 0;
      for (let place = pcts.length; place >= 2; place--) {
        let amount = Math.floor(pool * pcts[place - 1]!) / 100;
        amount = Math.max(0, Math.min(amount, pool - paid));
        places[place - 1] = amount;
        paid = Math.round((paid + amount) * 100) / 100;
      }
      const winner = Math.max(0, Math.round((pool - paid) * 100) / 100);
      places[0] = winner;
      paid = Math.round((paid + winner) * 100) / 100;
      rows.push({ players, pool, paid, places, ok: Math.abs(paid - pool) < 0.001 });
    }
  }
  // bounty penny example
  const bountyCases = [];
  for (const bounty of [1, 1.01, 2.5, 10.33]) {
    for (const n of [1, 2, 3]) {
      const share = Math.floor((bounty / n) * 100) / 100;
      let distributed = 0;
      for (let i = 0; i < n; i++) {
        const cash = Math.floor((share / 2) * 100) / 100;
        const head = Math.round((share - cash) * 100) / 100;
        distributed += cash + head;
      }
      distributed = Math.round(distributed * 100) / 100;
      bountyCases.push({ bounty, knockers: n, distributed, lost: Math.round((bounty - distributed) * 100) / 100 });
    }
  }
  return {
    autoSample: autoPayouts(20),
    rows,
    allPoolsBalance: rows.every((r) => r.ok),
    bountyCases,
    bountyLeaks: bountyCases.filter((c) => Math.abs(c.lost) > 0.001),
  };
}

function boardDistribution(hands: number) {
  const counts = Array.from({ length: 5 }, () => new Array(52).fill(0));
  let duplicates = 0;
  const t0 = Date.now();
  for (let h = 0; h < hands; h++) {
    const state = startHand(seatsFor(6, [false, true, false, true, false, true]), {
      ...optsBase,
      handNo: h + 1,
      button: 1 + (h % 6),
      rakePercent: 0,
    });
    let guard = 0;
    while (state.street !== "showdown") {
      applyAction(state, state.toAct!, "allin");
      if (++guard > 12) break;
    }
    const seen = new Set<string>();
    for (const c of [...state.board, ...state.seats.flatMap((s) => s.hole), ...state.deck]) {
      const id = idOf(c);
      if (seen.has(id)) duplicates++;
      seen.add(id);
    }
    state.board.forEach((c, i) => {
      counts[i]![c.s * 13 + (c.r - 2)]++;
    });
  }
  const expected = hands / 52;
  const chi = counts.map((row) => chiSquare(row, expected));
  return {
    hands,
    duplicates,
    streetChi: chi,
    streetP: chi.map((x) => chiSquareP(x, 51)),
    elapsedMs: Date.now() - t0,
  };
}

function independenceTest(hands: number) {
  // Same shuffle path with very different stacks, jackpot flags, and hand numbers.
  const low = dealDistribution(hands, "NLH", 6, [false, false, false, true, true, true], (i) => (i === 0 ? 2 : 500), {
    bbjpEnabled: false,
    handNo: 1,
  });
  const high = dealDistribution(hands, "NLH", 6, [true, true, true, false, false, false], (i) => (i === 0 ? 5000 : 2), {
    bbjpEnabled: true,
    bbjpRakeShare: 25,
  });
  return {
    handsEach: hands,
    lowStackSeatAce: low.seatAceRate[0],
    highStackSeatAce: high.seatAceRate[0],
    lowDuplicates: low.duplicates,
    highDuplicates: high.duplicates,
    lowSeatP: low.seatCardP,
    highSeatP: high.seatCardP,
  };
}

async function main() {
  const started = new Date().toISOString();
  console.log("shuffle 1,000,000");
  const shuffle1m = shufflePositionTest(1_000_000);
  console.log(shuffle1m);

  console.log("NLH 9-max 1,000,000 deals");
  const nlh = dealDistribution(1_000_000, "NLH", 9, [false, true, false, true, false, true, false, true, false]);
  console.log({ duplicates: nlh.duplicates, incomplete: nlh.incomplete, p: nlh.seatCardP, ace: nlh.seatAceRate, ms: nlh.elapsedMs });

  console.log("variant deals");
  const variants = {
    PLO: dealDistribution(200_000, "PLO", 6, [false, true, false, true, false, true]),
    PLO5: dealDistribution(200_000, "PLO5", 7, [true, false, true, false, true, false, true]),
    PLO6: dealDistribution(200_000, "PLO6", 6, [false, false, true, true, false, true]),
    PLO_HILO: dealDistribution(100_000, "PLO_HILO", 6, [false, true, false, true, false, true]),
    SHORT_DECK: dealDistribution(200_000, "SHORT_DECK", 6, [true, false, true, false, true, false]),
  };
  for (const [k, v] of Object.entries(variants)) {
    console.log(k, { duplicates: v.duplicates, incomplete: v.incomplete, minP: Math.min(...v.seatCardP), ms: v.elapsedMs });
  }

  console.log("evaluation");
  const evaluation = evalAudit(40_000);
  console.log({
    nlhBad: evaluation.nlhBad,
    omahaBad: evaluation.omahaBad,
    lowBad: evaluation.lowBad,
    sdBad: evaluation.sdBad,
    constructed: evaluation.constructed,
  });

  console.log("chips");
  const chips = chipStress(4000);
  console.log({ played: chips.played, failures: chips.failures.slice(0, 10), ms: chips.elapsedMs });

  const money = constructedMoney();
  console.log(money);

  const bots = botInfoAudit(5000);
  console.log(bots);

  const tourney = tournamentMath();
  console.log({ allPoolsBalance: tourney.allPoolsBalance, bountyLeaks: tourney.bountyLeaks });

  console.log("board distribution");
  const board = boardDistribution(250_000);
  console.log(board);

  console.log("independence");
  const independence = independenceTest(150_000);
  console.log(independence);

  const result = {
    started,
    finished: new Date().toISOString(),
    commit: "74421130e37f0b571f2e7738ba8d328fc43d9e64",
    shuffle1m,
    nlh,
    variants: Object.fromEntries(
      Object.entries(variants).map(([k, v]) => [
        k,
        {
          hands: v.hands,
          duplicates: v.duplicates,
          incomplete: v.incomplete,
          seatCardP: v.seatCardP,
          seatAceRate: v.seatAceRate,
          humanAceRate: v.humanCards ? v.humanAce / v.humanCards : 0,
          botAceRate: v.botCards ? v.botAce / v.botCards : 0,
          maxSeatDevPct: v.maxSeatDevPct,
          elapsedMs: v.elapsedMs,
        },
      ]),
    ),
    nlhHumanAceRate: nlh.humanAce / nlh.humanCards,
    nlhBotAceRate: nlh.botAce / nlh.botCards,
    evaluation,
    chips,
    money,
    bots,
    tourney,
    board,
    independence,
  };
  writeFileSync(OUT, JSON.stringify(result, null, 2));
  console.log("wrote", OUT);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
