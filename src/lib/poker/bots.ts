import type { Card } from "./cards";
import { potLimitMaxTo, type ActionType, type EngineState } from "./engine";
import { bestHand } from "./eval";
import { isAllInOrFold, isOmaha, isPotLimit } from "./variants";
import { BOT_PERSONAS } from "./bot-names";

/**
 * Bot personalities (the common player types):
 * TAG, LAG, Nit/Rock, Calling Station, Maniac, Old Man Coffee, Short-Stack,
 * Fish, Whale, Recreational, Regular, ABC and Shark.
 *
 * Every bot has a screen name; the name decides its personality, so a player
 * who sits with "flufbun" a few times can learn how they play. The names
 * themselves live in bot-names.ts.
 */
export type BotStyle =
  | "tag"
  | "lag"
  | "nit"
  | "station"
  | "maniac"
  | "omc"
  | "shortstack"
  | "fish"
  | "whale"
  | "rec"
  | "reg"
  | "abc"
  | "shark";

type Profile = {
  /** label shown to the admin */
  label: string;
  /** smallest pre-flop strength (0–1) it plays a hand with */
  enter: number;
  /** pre-flop strength it raises with (instead of calling) */
  raise: number;
  /** strength it re-raises with when someone already raised */
  reraise: number;
  /** after the flop: strength it bets / raises for value */
  value: number;
  /** pre-flop: chance to steal the blinds with a weak hand (×0.4) */
  bluff: number;
  /**
   * After the flop, heads-up, checked to and holding nothing: chance to bluff on
   * the flop, turn and river (Hold'em / Short Deck). With a draw on the flop or
   * turn it is twice as likely (semi-bluff). Each extra opponent cuts it a lot.
   */
  bluffs: [number, number, number];
  /** the same for Omaha (PLO 4/5/6, Hi-Lo) */
  bluffsPlo: [number, number, number];
  /** after the flop: weakest hand it still calls with */
  callFloor: number;
  /** 0 = folds to big bets, 1 = calls almost anything */
  sticky: number;
  /** bet size as a part of the pot */
  size: number;
  /** plays more hands from the button and cut-off */
  position: boolean;
  /** chance of a random silly play */
  mistakes: number;
  /** buys in for the table minimum or maximum */
  buyIn: "min" | "max";
  /** how long it thinks (ms) before acting */
  think: number;
};

export const PROFILES: Record<BotStyle, Profile> = {
  tag: { label: "Tight-Aggressive (TAG)", enter: 0.4, raise: 0.42, reraise: 0.6, value: 0.55, bluff: 0.1, bluffs: [0.175, 0.2, 0.36], bluffsPlo: [0.14, 0.25, 0.8], callFloor: 0.45, sticky: 0.25, size: 0.66, position: true, mistakes: 0, buyIn: "min", think: 650 },
  lag: { label: "Loose-Aggressive (LAG)", enter: 0.3, raise: 0.33, reraise: 0.5, value: 0.5, bluff: 0.25, bluffs: [0.3, 0.34, 0.85], bluffsPlo: [0.36, 0.95, 0.95], callFloor: 0.38, sticky: 0.35, size: 0.75, position: true, mistakes: 0, buyIn: "min", think: 500 },
  nit: { label: "Tight-Passive (Nit / Rock)", enter: 0.48, raise: 0.6, reraise: 0.75, value: 0.72, bluff: 0.02, bluffs: [0.012, 0.008, 0.015], bluffsPlo: [0.008, 0.005, 0.018], callFloor: 0.55, sticky: 0.2, size: 0.5, position: false, mistakes: 0, buyIn: "min", think: 800 },
  station: { label: "Loose-Passive (Calling Station)", enter: 0.2, raise: 0.8, reraise: 0.92, value: 0.85, bluff: 0.02, bluffs: [0.005, 0.005, 0.01], bluffsPlo: [0.005, 0.005, 0.025], callFloor: 0.14, sticky: 0.9, size: 0.5, position: false, mistakes: 0.05, buyIn: "min", think: 700 },
  maniac: { label: "Maniac", enter: 0.15, raise: 0.2, reraise: 0.33, value: 0.35, bluff: 0.35, bluffs: [0.72, 0.95, 0.95], bluffsPlo: [0.95, 0.95, 0.95], callFloor: 0.25, sticky: 0.7, size: 0.8, position: false, mistakes: 0.05, buyIn: "min", think: 350 },
  omc: { label: "Old Man Coffee", enter: 0.55, raise: 0.6, reraise: 0.75, value: 0.75, bluff: 0, bluffs: [0, 0, 0], bluffsPlo: [0, 0, 0], callFloor: 0.6, sticky: 0.15, size: 0.6, position: false, mistakes: 0, buyIn: "min", think: 1000 },
  shortstack: { label: "Short-Stack", enter: 0.42, raise: 0.42, reraise: 0.55, value: 0.5, bluff: 0.05, bluffs: [0.1, 0.1, 0.19], bluffsPlo: [0.11, 0.18, 0.38], callFloor: 0.5, sticky: 0.3, size: 1, position: true, mistakes: 0, buyIn: "min", think: 550 },
  fish: { label: "Fish / Donkey", enter: 0.2, raise: 0.55, reraise: 0.8, value: 0.6, bluff: 0.08, bluffs: [0.03, 0.04, 0.07], bluffsPlo: [0.022, 0.05, 0.16], callFloor: 0.22, sticky: 0.7, size: 0.4, position: false, mistakes: 0.15, buyIn: "min", think: 900 },
  whale: { label: "Whale", enter: 0.18, raise: 0.4, reraise: 0.62, value: 0.5, bluff: 0.15, bluffs: [0.08, 0.21, 0.4], bluffsPlo: [0.15, 0.46, 0.95], callFloor: 0.2, sticky: 0.8, size: 0.8, position: false, mistakes: 0.1, buyIn: "max", think: 600 },
  rec: { label: "Recreational", enter: 0.28, raise: 0.5, reraise: 0.72, value: 0.58, bluff: 0.08, bluffs: [0.06, 0.07, 0.19], bluffsPlo: [0.05, 0.09, 0.34], callFloor: 0.32, sticky: 0.45, size: 0.6, position: false, mistakes: 0.05, buyIn: "min", think: 750 },
  reg: { label: "Regular (Reg)", enter: 0.36, raise: 0.4, reraise: 0.6, value: 0.52, bluff: 0.14, bluffs: [0.2, 0.22, 0.43], bluffsPlo: [0.19, 0.4, 0.95], callFloor: 0.42, sticky: 0.3, size: 0.66, position: true, mistakes: 0, buyIn: "min", think: 600 },
  abc: { label: "ABC Player", enter: 0.4, raise: 0.45, reraise: 0.65, value: 0.56, bluff: 0, bluffs: [0.05, 0.05, 0.07], bluffsPlo: [0.033, 0.05, 0.13], callFloor: 0.48, sticky: 0.2, size: 0.66, position: false, mistakes: 0, buyIn: "min", think: 650 },
  shark: { label: "Pro / Shark", enter: 0.34, raise: 0.38, reraise: 0.56, value: 0.5, bluff: 0.18, bluffs: [0.3, 0.38, 0.6], bluffsPlo: [0.28, 0.74, 0.95], callFloor: 0.4, sticky: 0.35, size: 0.7, position: true, mistakes: 0, buyIn: "min", think: 600 },
};

export { BOT_PERSONAS };

const STYLE_BY_NAME = new Map(BOT_PERSONAS.map((p) => [p.name, p.style]));
const STYLES = Object.keys(PROFILES) as BotStyle[];

/** A random name not already in use (pass every name seated anywhere in the club). */
export function pickBotPersona(taken: string[], rnd: () => number = Math.random) {
  const used = new Set(taken);
  const free = BOT_PERSONAS.filter((p) => !used.has(p.name));
  const pool = free.length ? free : BOT_PERSONAS;
  return pool[Math.floor(rnd() * pool.length)]!;
}

/** Personality from the bot's name (or, for unnamed bots, its id). */
export function styleForBot(memberId: string, name?: string): BotStyle {
  const byName = name ? STYLE_BY_NAME.get(name) : undefined;
  if (byName) return byName;
  let h = 0;
  for (let i = 0; i < memberId.length; i++) h = (h * 31 + memberId.charCodeAt(i)) >>> 0;
  return STYLES[h % STYLES.length]!;
}

/** Same number for the same key on every server, so all pollers agree on the wait. */
function seeded(key: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

/**
 * How long a bot "thinks" before acting, like a person: quick folds and checks,
 * longer over a big bet or on the river, now and then a snap or a long tank.
 * Slow players (Old Man Coffee, Nit, Fish) take longer, Maniacs act fast.
 * `key` identifies this decision (hand, seat, table version) so every poll
 * gets the same answer.
 */
export function botDecisionMs(state: EngineState, seatNo: number, key: string): number {
  const seat = state.seats.find((s) => s.seat === seatNo);
  if (!seat) return 1500;
  const r = seeded(key);
  const style = styleForBot(seat.memberId, seat.name);
  const speed = PROFILES[style].think / 650; // 0.55 (maniac) … 1.55 (OMC)
  const toCall = Math.max(0, state.currentBet - seat.bet);
  const pot =
    state.pots.reduce((a, x) => a + x.amount, 0) + state.seats.reduce((a, s) => a + s.bet, 0);
  const between = (lo: number, hi: number) => lo + r() * (hi - lo);

  let ms: number;
  const preflop = state.board.length === 0;
  const bigSpot =
    toCall >= seat.stack ||
    (preflop ? toCall >= state.bb * 6 : toCall >= pot * 0.6);
  if (toCall === 0) {
    ms = between(1200, 3200); // check or bet with nothing to pay
  } else if (bigSpot) {
    ms = between(4000, 8500); // big decision: all-in, a big raise or a big bet to call
  } else if (preflop && toCall <= state.bb) {
    ms = between(900, 2600); // normal pre-flop spot: fold, call or raise the blind
  } else {
    ms = between(2000, 5000);
  }
  if (state.board.length === 5) ms *= 1.25; // the river takes a bit longer
  ms *= speed;
  const roll = r();
  if (roll < 0.1) ms = between(600, 1300); // snap decision
  else if (roll > 0.92) ms += between(3500, 7000); // tanks
  // stay well inside a player's own clock (10 s pre-flop, 15 s after)
  const cap = state.board.length === 0 ? 8500 : 13000;
  return Math.round(Math.max(600, Math.min(cap, ms)));
}

/** Open Face: placing cards takes a few seconds. */
export function ofcBotDecisionMs(key: string): number {
  const r = seeded(key);
  return Math.round(2500 + r() * 4500);
}

/* ---------------- hand strength (0 = rubbish, 1 = the nuts) ---------------- */

/** Chen-style score for two cards, scaled 0–1. */
function twoCardScore(a: Card, b: Card): number {
  const hi = Math.max(a.r, b.r);
  const lo = Math.min(a.r, b.r);
  const base = (r: number) => (r === 14 ? 10 : r === 13 ? 8 : r === 12 ? 7 : r === 11 ? 6 : r / 2);
  let s = base(hi);
  if (hi === lo) s = Math.max(5, s * 2);
  if (a.s === b.s) s += 2;
  const gap = hi - lo - 1;
  if (hi !== lo) {
    s -= gap <= 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
    if (gap <= 1 && hi < 12) s += 1;
  }
  return Math.max(0, Math.min(1, (s + 1) / 21));
}

function preflopStrength(hole: Card[], omaha: boolean): number {
  if (hole.length < 2) return 0;
  if (!omaha) return twoCardScore(hole[0]!, hole[1]!);
  // Omaha: best two-card part plus how well all the cards work together
  let best = 0;
  let sum = 0;
  let pairs = 0;
  for (let i = 0; i < hole.length; i++) {
    for (let j = i + 1; j < hole.length; j++) {
      const v = twoCardScore(hole[i]!, hole[j]!);
      best = Math.max(best, v);
      sum += v;
      pairs++;
    }
  }
  return omahaScale(Math.min(1, best * 0.55 + (sum / pairs) * 0.6), hole.length);
}

/**
 * Omaha hands score higher than Hold'em hands on the two-card scale, so the
 * same thresholds made every bot play (and raise) almost every PLO hand.
 * This curve puts an Omaha hand on the Hold'em scale so each personality plays
 * about 1.5x its Hold'em share of hands (measured on 18,000 dealt hands).
 */
const OMAHA_CURVE: Array<[number, number]> = [
  [0, 0], [0.24, 0.1], [0.293, 0.214], [0.345, 0.286], [0.407, 0.333],
  [0.483, 0.429], [0.58, 0.476], [0.78, 0.571], [0.85, 0.75], [1, 1],
];
function omahaScale(raw: number, cards: number): number {
  const x = Math.max(0, raw - (cards >= 6 ? 0.05 : cards === 5 ? 0.03 : 0));
  for (let i = 1; i < OMAHA_CURVE.length; i++) {
    const [x1, y1] = OMAHA_CURVE[i]!;
    if (x <= x1) {
      const [x0, y0] = OMAHA_CURVE[i - 1]!;
      return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return 1;
}

/** Flush draw / open-ended straight draw using at least one hole card. */
function drawBonus(hole: Card[], board: Card[]): number {
  if (board.length < 3 || board.length >= 5) return 0;
  let bonus = 0;
  for (let suit = 0; suit < 4; suit++) {
    const mine = hole.filter((c) => c.s === suit).length;
    const onBoard = board.filter((c) => c.s === suit).length;
    if (mine >= 1 && mine + onBoard === 4) bonus = Math.max(bonus, 0.18);
  }
  const ranks = new Set([...hole, ...board].map((c) => c.r));
  if (ranks.has(14)) ranks.add(1);
  for (let lo = 1; lo <= 10; lo++) {
    let run = 0;
    for (let r = lo; r < lo + 4; r++) if (ranks.has(r)) run++;
    if (run === 4 && hole.some((c) => c.r >= lo && c.r < lo + 4)) bonus = Math.max(bonus, 0.12);
  }
  return bonus;
}

function postflopStrength(state: EngineState, hole: Card[]): { made: number; draw: number } {
  const board = state.board;
  const { score } = bestHand(hole, board, state.gameType);
  const cat = score[0] ?? 0;
  const boardTop = Math.max(...board.map((c) => c.r));
  const holeRanks = hole.map((c) => c.r);
  let made: number;
  switch (cat) {
    case 0: // high card
      made = holeRanks.filter((r) => r > boardTop).length >= 2 ? 0.2 : 0.08;
      break;
    case 1: {
      const pairRank = score[1] ?? 0;
      const usesHole = holeRanks.includes(pairRank);
      if (!usesHole) made = 0.12;
      else if (holeRanks.filter((r) => r === pairRank).length >= 2 && pairRank > boardTop) made = 0.62; // overpair
      else if (pairRank >= boardTop) made = 0.52 + (Math.max(...holeRanks.filter((r) => r !== pairRank), 0) >= 11 ? 0.06 : 0);
      else made = 0.36;
      break;
    }
    case 2:
      made = 0.7;
      break;
    case 3:
      // Short Deck: three of a kind beats a straight.
      made = state.gameType === "SHORT_DECK" ? 0.85 : 0.8;
      break;
    case 4:
      made = state.gameType === "SHORT_DECK" ? 0.8 : 0.85;
      break;
    case 5:
      // Short Deck: a flush beats a full house.
      made = state.gameType === "SHORT_DECK" ? 0.94 : 0.88;
      break;
    case 6:
      made = state.gameType === "SHORT_DECK" ? 0.88 : 0.94;
      break;
    default:
      made = 0.99;
  }
  // in Omaha everyone has more; a hand is worth less unless it's very strong
  if (isOmaha(state.gameType) && made < 0.9) made = Math.max(0.05, made - 0.12);
  return { made, draw: drawBonus(hole, board) };
}

/* ------------------------------- decisions -------------------------------- */

/** `bluff`: the bot is betting or raising without a hand worth it (for tests and tuning). */
type Decision = { type: ActionType; amount?: number; bluff?: boolean };

export function decideBotAction(
  state: EngineState,
  seatNo: number,
  rnd: () => number = Math.random,
): Decision {
  const seat = state.seats.find((s) => s.seat === seatNo)!;
  const style = styleForBot(seat.memberId, seat.name);
  const p = PROFILES[style];
  const toCall = Math.max(0, state.currentBet - seat.bet);
  const stackMax = seat.bet + seat.stack;
  const pot = state.pots.reduce((a, x) => a + x.amount, 0) + state.seats.reduce((a, s) => a + s.bet, 0);
  const omaha = isOmaha(state.gameType);
  const preflop = state.board.length === 0;
  const bbs = seat.stack / Math.max(1, state.bb);

  /** Put chips in to `to` (bet if nobody has, otherwise raise), capped by the rules. */
  const putIn = (to: number): Decision => {
    let target = Math.max(to, state.currentBet > 0 ? state.currentBet + state.minRaise : seat.bet + state.bb);
    if (isPotLimit(state.gameType)) target = Math.min(target, potLimitMaxTo(state, seatNo));
    if (target >= stackMax) return { type: "allin", amount: stackMax };
    if (state.currentBet <= 0) return { type: "bet", amount: target };
    if (target < state.currentBet + state.minRaise) {
      return toCall > 0 ? { type: "call", amount: Math.min(toCall, seat.stack) } : { type: "check" };
    }
    return { type: "raise", amount: target };
  };
  const call = (): Decision =>
    toCall >= seat.stack
      ? { type: "allin", amount: stackMax }
      : { type: "call", amount: Math.min(toCall, seat.stack) };
  const checkOrFold = (): Decision => (toCall === 0 ? { type: "check" } : { type: "fold" });

  /*
   * How far the betting has gone this street: 0 nothing yet, 1 an open / a bet,
   * 2 a raise, 3 a re-raise or more. Each step needs a stronger hand to go on,
   * so bots don't keep raising each other to all-in with ordinary hands.
   */
  const streetPot = state.pots.reduce((a, x) => a + x.amount, 0);
  let level: number;
  if (preflop) {
    const x = state.currentBet / Math.max(0.01, state.bb);
    level = x <= 1 ? 1 : x < 6 ? 2 : 3;
  } else {
    const x = state.currentBet / Math.max(state.bb, streetPot);
    level = state.currentBet <= 0 ? 0 : x <= 1.2 ? 1 : x <= 4 ? 2 : 3;
  }
  /** a call that puts in 40%+ of what's left is a real commitment */
  const bigCall = toCall >= seat.stack * 0.4;

  // a little noise so the same bot doesn't play like a machine
  const noise = (rnd() - 0.5) * 0.08;
  let strength: number;
  let draw = 0;
  if (preflop) {
    strength = preflopStrength(seat.hole, omaha) + noise;
    if (p.position && isLatePosition(state, seatNo)) strength += 0.06;
  } else {
    const ps = postflopStrength(state, seat.hole);
    strength = ps.made + noise;
    draw = ps.draw;
  }

  // All-in or Fold, and the Cucurucho pot: one decision, shove or fold
  if (isAllInOrFold(state.gameType) || state.cucurucho) {
    const need = Math.max(p.enter - 0.05, 0.15);
    if (strength + draw < need) return { type: "fold" };
    if (state.cucurucho) {
      if (toCall > 0) return call();
      return seat.stack > 0 ? putIn(stackMax) : { type: "fold" };
    }
    return { type: "allin", amount: stackMax };
  }

  // the odd silly play from fish, whales and stations
  if (p.mistakes > 0 && rnd() < p.mistakes) {
    if (toCall > 0 && toCall < seat.stack * 0.5) return call();
    // calling stations call; they don't fire chips in with nothing
    if (toCall === 0 && style !== "station" && rnd() < 0.5 && seat.stack > state.bb) return { ...putIn(seat.bet + Math.round(pot * p.size)), bluff: true };
  }

  if (preflop) {
    const raised = state.currentBet > state.bb;
    // Short-stack: push or fold once 25 big blinds or less
    if (style === "shortstack" && bbs <= 25) {
      if (strength >= (raised ? p.reraise : p.raise)) return { type: "allin", amount: stackMax };
      return toCall === 0 ? { type: "check" } : { type: "fold" };
    }
    if (level >= 3) {
      // facing a 3-bet or more: only strong hands go on (maniacs a bit lighter)
      const fourBet = Math.max(p.reraise + (style === "maniac" ? 0.08 : 0.15), 0.6);
      if (strength >= fourBet) return putIn(state.currentBet * 2.5);
      const callLine = p.reraise - 0.05 + (bigCall ? 0.05 : 0);
      if (toCall === 0) return { type: "check" }; // e.g. the straddler, nothing more to pay
      if (strength >= callLine || (!bigCall && rnd() < p.sticky * 0.25)) return call();
      return { type: "fold" };
    }
    if (strength >= p.reraise && raised) {
      return putIn(state.currentBet * 3);
    }
    if (strength >= p.raise && !raised) {
      return putIn(Math.round(state.bb * (style === "maniac" || style === "whale" ? 4 : 2.5)) + (state.currentBet > state.bb ? state.currentBet : 0));
    }
    if (strength >= p.enter) {
      // facing a big raise, only call with hands near the raise line (sticky ones call more)
      const bigRaise = toCall > state.bb * 6;
      if (bigCall ? strength >= p.raise || rnd() < p.sticky * 0.2 : !bigRaise || strength >= p.raise - 0.05 || rnd() < p.sticky * 0.5) {
        return toCall === 0 ? { type: "check" } : call();
      }
    }
    // a free look from the big blind
    if (toCall === 0) return { type: "check" };
    // LAG / maniac / shark steal now and then
    if (!raised && rnd() < p.bluff * 0.4 && seat.stack > state.bb * 3) {
      return { ...putIn(Math.round(state.bb * 2.5)), bluff: true };
    }
    return { type: "fold" };
  }

  // ---------------- after the flop ----------------
  const betSize = Math.max(state.bb, Math.round(pot * p.size));
  // more players in the pot: bet only better hands and bluff less
  const opponents = Math.max(1, state.seats.filter((s) => !s.folded && s.hole.length > 0).length - 1);
  const valueLine = p.value + 0.04 * (opponents - 1);
  // realistic bluffing (Dec 2026): most real players bluff the flop most, the
  // river least, and hardly ever into several opponents
  const street = state.board.length <= 3 ? 0 : state.board.length === 4 ? 1 : 2;
  const bluffRate = Math.min(0.95, (omaha ? p.bluffsPlo : p.bluffs)[street]) / Math.pow(opponents, omaha ? 1 : 1.6);
  // a bet that would put most of the stack in is kept for strong hands (maniacs aside)
  const potControl = betSize >= seat.stack * 0.6 && strength < 0.75 && style !== "maniac";
  if (toCall === 0) {
    if (potControl) {
      // a big bet with a medium hand is avoided, but a bet with nothing can still be a bluff
      if (strength < 0.45 && rnd() < bluffRate * 0.8) return { ...putIn(seat.bet + betSize), bluff: true };
      return { type: "check" };
    }
    if (strength >= valueLine) return putIn(seat.bet + betSize);
    if (draw > 0 && street < 2 && rnd() < bluffRate * 2) return { ...putIn(seat.bet + betSize), bluff: true };
    if (rnd() < bluffRate) return { ...putIn(seat.bet + betSize), bluff: true };
    return { type: "check" };
  }

  // facing a bet: what price is it?
  const price = toCall / Math.max(1, pot + toCall);
  const raiseTo = state.currentBet + Math.max(state.minRaise, Math.round((pot + toCall) * p.size));
  // re-raising a raise needs close to the nuts
  if (strength >= (level >= 2 ? 0.9 : Math.max(p.value + 0.2, 0.8))) return putIn(raiseTo);
  if (level === 1 && strength >= valueLine && rnd() < bluffRate + 0.15) return putIn(raiseTo);
  // calling off most of the stack needs a real hand, even for loose players
  if (bigCall && strength < 0.5 && rnd() > p.sticky * 0.3) return checkOrFold();
  const needed =
    p.callFloor + price * (1 - p.sticky) * 0.6 + (level >= 2 ? 0.1 : 0) + (bigCall ? 0.1 : 0);
  if (strength + draw >= needed) return call();
  if (draw > 0 && price < 0.3 && rnd() < 0.6) return call();
  if (level === 1 && rnd() < bluffRate * 0.3 && seat.stack > toCall * 3) {
    return { ...putIn(state.currentBet + Math.max(state.minRaise, Math.round((pot + toCall) * 0.8))), bluff: true };
  }
  return checkOrFold();
}

/** Button or the seat just before it (cut-off). */
function isLatePosition(state: EngineState, seatNo: number): boolean {
  const live = state.seats
    .filter((s) => !s.sittingOut && s.hole.length > 0)
    .map((s) => s.seat)
    .sort((a, b) => a - b);
  const bi = live.indexOf(state.button);
  if (bi < 0) return seatNo === state.button;
  const cutoff = live[(bi - 1 + live.length) % live.length];
  return seatNo === state.button || seatNo === cutoff;
}
