import type { Card } from "./cards";
import { potLimitMaxTo, type ActionType, type EngineState } from "./engine";
import { bestHand } from "./eval";
import { isAllInOrFold, isOmaha, isPotLimit } from "./variants";

/**
 * Bot personalities (the common player types):
 * TAG, LAG, Nit/Rock, Calling Station, Maniac, Old Man Coffee, Short-Stack,
 * Fish, Whale, Recreational, Regular, ABC and Shark.
 *
 * Every bot has a screen name; the name decides its personality, so a player
 * who sits with "Emma1985" a few times can learn how she plays.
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
  /** chance to bet or raise with nothing (bluff), or with a draw ×2 */
  bluff: number;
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
  tag: { label: "Tight-Aggressive (TAG)", enter: 0.4, raise: 0.42, reraise: 0.6, value: 0.55, bluff: 0.1, callFloor: 0.45, sticky: 0.25, size: 0.66, position: true, mistakes: 0, buyIn: "min", think: 650 },
  lag: { label: "Loose-Aggressive (LAG)", enter: 0.3, raise: 0.33, reraise: 0.5, value: 0.5, bluff: 0.25, callFloor: 0.38, sticky: 0.35, size: 0.75, position: true, mistakes: 0, buyIn: "min", think: 500 },
  nit: { label: "Tight-Passive (Nit / Rock)", enter: 0.48, raise: 0.6, reraise: 0.75, value: 0.72, bluff: 0.02, callFloor: 0.55, sticky: 0.2, size: 0.5, position: false, mistakes: 0, buyIn: "min", think: 800 },
  station: { label: "Loose-Passive (Calling Station)", enter: 0.2, raise: 0.8, reraise: 0.92, value: 0.85, bluff: 0.02, callFloor: 0.14, sticky: 0.9, size: 0.5, position: false, mistakes: 0.05, buyIn: "min", think: 700 },
  maniac: { label: "Maniac", enter: 0.15, raise: 0.2, reraise: 0.33, value: 0.35, bluff: 0.45, callFloor: 0.25, sticky: 0.7, size: 1, position: false, mistakes: 0.05, buyIn: "min", think: 350 },
  omc: { label: "Old Man Coffee", enter: 0.55, raise: 0.6, reraise: 0.75, value: 0.75, bluff: 0, callFloor: 0.6, sticky: 0.15, size: 0.6, position: false, mistakes: 0, buyIn: "min", think: 1000 },
  shortstack: { label: "Short-Stack", enter: 0.42, raise: 0.42, reraise: 0.55, value: 0.5, bluff: 0.05, callFloor: 0.5, sticky: 0.3, size: 1, position: true, mistakes: 0, buyIn: "min", think: 550 },
  fish: { label: "Fish / Donkey", enter: 0.2, raise: 0.55, reraise: 0.8, value: 0.6, bluff: 0.08, callFloor: 0.22, sticky: 0.7, size: 0.4, position: false, mistakes: 0.15, buyIn: "min", think: 900 },
  whale: { label: "Whale", enter: 0.18, raise: 0.4, reraise: 0.62, value: 0.5, bluff: 0.2, callFloor: 0.2, sticky: 0.8, size: 1.1, position: false, mistakes: 0.1, buyIn: "max", think: 600 },
  rec: { label: "Recreational", enter: 0.28, raise: 0.5, reraise: 0.72, value: 0.58, bluff: 0.08, callFloor: 0.32, sticky: 0.45, size: 0.6, position: false, mistakes: 0.05, buyIn: "min", think: 750 },
  reg: { label: "Regular (Reg)", enter: 0.36, raise: 0.4, reraise: 0.6, value: 0.52, bluff: 0.14, callFloor: 0.42, sticky: 0.3, size: 0.66, position: true, mistakes: 0, buyIn: "min", think: 600 },
  abc: { label: "ABC Player", enter: 0.4, raise: 0.45, reraise: 0.65, value: 0.56, bluff: 0, callFloor: 0.48, sticky: 0.2, size: 0.66, position: false, mistakes: 0, buyIn: "min", think: 650 },
  shark: { label: "Pro / Shark", enter: 0.34, raise: 0.38, reraise: 0.56, value: 0.5, bluff: 0.18, callFloor: 0.4, sticky: 0.35, size: 0.7, position: true, mistakes: 0, buyIn: "min", think: 600 },
};

/**
 * 200 player names: ordinary screen names (first name + initial or year),
 * men and women. Each one has a fixed personality; a name is never used at
 * two tables at the same time.
 */
export const BOT_PERSONAS: Array<{ name: string; style: BotStyle }> = [
  { name: "Barry58", style: "rec" },
  { name: "Gary_P", style: "abc" },
  { name: "Joe_S", style: "whale" },
  { name: "Olivia1996", style: "tag" },
  { name: "Derek_S", style: "omc" },
  { name: "Owen_H", style: "reg" },
  { name: "KateM", style: "rec" },
  { name: "Angela_P", style: "station" },
  { name: "Dean84", style: "fish" },
  { name: "Tomasz_W", style: "fish" },
  { name: "Jenny_W", style: "rec" },
  { name: "Kenny_D", style: "reg" },
  { name: "JohnnyR77", style: "rec" },
  { name: "Carlos_M", style: "maniac" },
  { name: "Tunde_A", style: "tag" },
  { name: "DaveH82", style: "abc" },
  { name: "Josh1997", style: "maniac" },
  { name: "Dylan_P", style: "nit" },
  { name: "Neil_R", style: "nit" },
  { name: "Alison_W", style: "station" },
  { name: "Mike_T73", style: "omc" },
  { name: "Gav1985", style: "omc" },
  { name: "Kelly1987", style: "shortstack" },
  { name: "Jordan1974", style: "shark" },
  { name: "Wayne_S", style: "station" },
  { name: "Andre_L", style: "lag" },
  { name: "Carl1976", style: "omc" },
  { name: "Tom1990", style: "tag" },
  { name: "Emma_L", style: "abc" },
  { name: "Sue_B", style: "lag" },
  { name: "Rob1982", style: "lag" },
  { name: "Lynn_S", style: "station" },
  { name: "Tracy1972", style: "whale" },
  { name: "Jackie1964", style: "maniac" },
  { name: "Molly_T", style: "maniac" },
  { name: "Karen_L", style: "maniac" },
  { name: "Pam_H", style: "reg" },
  { name: "Tina1977", style: "shark" },
  { name: "Hassan_K", style: "abc" },
  { name: "Harry_W", style: "tag" },
  { name: "Graham_H", style: "tag" },
  { name: "Carol_D", style: "tag" },
  { name: "PaulT37", style: "reg" },
  { name: "Hannah1993", style: "whale" },
  { name: "Sam1987", style: "shark" },
  { name: "Nuno_S", style: "shortstack" },
  { name: "Clive_W", style: "abc" },
  { name: "Carly1988", style: "omc" },
  { name: "Stevie88", style: "shark" },
  { name: "PaulG", style: "whale" },
  { name: "Claire_B", style: "nit" },
  { name: "Ellie_P", style: "abc" },
  { name: "Rhys_D", style: "whale" },
  { name: "Freya1997", style: "whale" },
  { name: "Danielle_S", style: "fish" },
  { name: "Terry1965", style: "lag" },
  { name: "Gill_R", style: "omc" },
  { name: "Diego1991", style: "shark" },
  { name: "Kieran_M", style: "station" },
  { name: "Kyle1996", style: "shortstack" },
  { name: "Priya_S", style: "tag" },
  { name: "Jon_E", style: "nit" },
  { name: "Fatima1992", style: "nit" },
  { name: "Pete1969", style: "omc" },
  { name: "George1989", style: "maniac" },
  { name: "Aaron1994", style: "tag" },
  { name: "Sharon_K", style: "shortstack" },
  { name: "Andy1979", style: "fish" },
  { name: "Callum_S", style: "whale" },
  { name: "Pedro_A", style: "abc" },
  { name: "Will_S", style: "whale" },
  { name: "Jade_W", style: "lag" },
  { name: "Zoe1989", style: "nit" },
  { name: "Trevor_B", style: "omc" },
  { name: "IanW", style: "maniac" },
  { name: "Becky_D", style: "fish" },
  { name: "Reece_M", style: "tag" },
  { name: "Nadia_K", style: "station" },
  { name: "Emma1985", style: "rec" },
  { name: "Jamie1995", style: "abc" },
  { name: "Raj1986", style: "whale" },
  { name: "MarkB", style: "rec" },
  { name: "Ewan_M", style: "nit" },
  { name: "Charlie_R", style: "station" },
  { name: "Nicola_H", style: "lag" },
  { name: "Helen1975", style: "station" },
  { name: "Holly_J", style: "fish" },
  { name: "Laura_K", style: "abc" },
  { name: "Colin_M", style: "lag" },
  { name: "Chris1988", style: "tag" },
  { name: "SarahK", style: "shortstack" },
  { name: "Ella_C", style: "omc" },
  { name: "Glen_R", style: "omc" },
  { name: "Amir_S", style: "shark" },
  { name: "Ana1990", style: "nit" },
  { name: "Aisha_K", style: "reg" },
  { name: "MikeD", style: "tag" },
  { name: "Mo_Khan", style: "lag" },
  { name: "Abbie_R", style: "maniac" },
  { name: "Amanda1980", style: "omc" },
  { name: "Daisy1994", style: "reg" },
  { name: "Adam_P", style: "reg" },
  { name: "Shaun_T", style: "reg" },
  { name: "Louise_G", style: "lag" },
  { name: "Ben_A92", style: "omc" },
  { name: "Gareth1978", style: "shortstack" },
  { name: "Yasmin_A", style: "shark" },
  { name: "Femi_O", style: "fish" },
  { name: "Ali1988", style: "lag" },
  { name: "Tyler_J", style: "lag" },
  { name: "Laura1990", style: "whale" },
  { name: "Roy1959", style: "whale" },
  { name: "SteveM", style: "nit" },
  { name: "Kim_B", style: "abc" },
  { name: "Julie_R", style: "tag" },
  { name: "Kev_O", style: "whale" },
  { name: "Luke_M", style: "shortstack" },
  { name: "Matty_K", style: "fish" },
  { name: "Phil_G", style: "shark" },
  { name: "Connor_B", style: "rec" },
  { name: "Piotr1983", style: "rec" },
  { name: "Michelle79", style: "fish" },
  { name: "Rosie_K", style: "rec" },
  { name: "Frank_G", style: "shortstack" },
  { name: "Wendy1966", style: "rec" },
  { name: "Paige1995", style: "maniac" },
  { name: "Sofia1991", style: "lag" },
  { name: "Mick1970", style: "nit" },
  { name: "Rachel_S", style: "rec" },
  { name: "Jo_M", style: "whale" },
  { name: "Danny1990", style: "shortstack" },
  { name: "Marco1980", style: "reg" },
  { name: "Rebecca_W", style: "shark" },
  { name: "Luca_R", style: "rec" },
  { name: "Ray1963", style: "station" },
  { name: "Nathan_C", style: "whale" },
  { name: "Gary64", style: "reg" },
  { name: "LisaJ82", style: "fish" },
  { name: "Keith_P", style: "rec" },
  { name: "Mark1976", style: "tag" },
  { name: "Vicky1986", style: "shark" },
  { name: "Gemma_T", style: "shortstack" },
  { name: "Liam_D", style: "maniac" },
  { name: "Grace_M", style: "station" },
  { name: "Tasha_L", style: "fish" },
  { name: "Craig_L", style: "maniac" },
  { name: "Sophie_W", style: "shark" },
  { name: "Ines_P", style: "station" },
  { name: "Dan_W", style: "nit" },
  { name: "Jack1993", style: "station" },
  { name: "Debbie1968", style: "lag" },
  { name: "Leanne1984", style: "station" },
  { name: "Scott_D", style: "lag" },
  { name: "OllieT", style: "shortstack" },
  { name: "Megan_R", style: "shark" },
  { name: "Bill_H", style: "shark" },
  { name: "Jess_T", style: "station" },
  { name: "Darren1983", style: "omc" },
  { name: "Lucy_A", style: "maniac" },
  { name: "Alan_F", style: "rec" },
  { name: "Bev1962", style: "reg" },
  { name: "Kwame1985", style: "maniac" },
  { name: "Martin_B", style: "lag" },
  { name: "Amy1991", style: "nit" },
  { name: "RobS", style: "tag" },
  { name: "Sean_O", style: "fish" },
  { name: "Mandy_R", style: "omc" },
  { name: "SarahB84", style: "shortstack" },
  { name: "Mia1998", style: "omc" },
  { name: "Natalie_C", style: "reg" },
  { name: "Ruth1970", style: "maniac" },
  { name: "Elena_M", style: "shortstack" },
  { name: "Linda_F", style: "whale" },
  { name: "Maria_G", style: "tag" },
  { name: "Paddy1972", style: "station" },
  { name: "Jason_T", style: "fish" },
  { name: "Katie_H", style: "shortstack" },
  { name: "NickyB", style: "omc" },
  { name: "Steph_C", style: "nit" },
  { name: "Chloe_B", style: "fish" },
  { name: "Tony_M66", style: "nit" },
  { name: "Dimitri_K", style: "maniac" },
  { name: "Simon1971", style: "maniac" },
  { name: "Alex_T", style: "shark" },
  { name: "Davey_B", style: "abc" },
  { name: "RichC", style: "fish" },
  { name: "Tom_W", style: "lag" },
  { name: "Ross1984", style: "abc" },
  { name: "Donna_P", style: "abc" },
  { name: "JamesF", style: "shortstack" },
  { name: "Kirsty_M", style: "abc" },
  { name: "Ethan_B", style: "whale" },
  { name: "Ryan_J", style: "tag" },
  { name: "Sam_Jones", style: "shortstack" },
  { name: "MattH", style: "reg" },
  { name: "Lee_K91", style: "station" },
  { name: "Mei_L", style: "fish" },
  { name: "Lewis1992", style: "nit" },
  { name: "Stuart1981", style: "nit" },
  { name: "Brian1967", style: "reg" },
];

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

export function botThinkMs(style: BotStyle): number {
  return PROFILES[style].think + Math.floor(Math.random() * 500);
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
  return Math.min(1, best * 0.55 + (sum / pairs) * 0.6);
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
      made = 0.8;
      break;
    case 4:
      made = 0.85;
      break;
    case 5:
      made = 0.88;
      break;
    case 6:
      made = 0.94;
      break;
    default:
      made = 0.99;
  }
  // in Omaha everyone has more; a hand is worth less unless it's very strong
  if (isOmaha(state.gameType) && made < 0.9) made = Math.max(0.05, made - 0.12);
  return { made, draw: drawBonus(hole, board) };
}

/* ------------------------------- decisions -------------------------------- */

type Decision = { type: ActionType; amount?: number };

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
    if (toCall === 0 && rnd() < 0.5 && seat.stack > state.bb) return putIn(seat.bet + Math.round(pot * p.size));
  }

  if (preflop) {
    const raised = state.currentBet > state.bb;
    // Short-stack: push or fold once 25 big blinds or less
    if (style === "shortstack" && bbs <= 25) {
      if (strength >= (raised ? p.reraise : p.raise)) return { type: "allin", amount: stackMax };
      return toCall === 0 ? { type: "check" } : { type: "fold" };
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
      if (!bigRaise || strength >= p.raise - 0.05 || rnd() < p.sticky * 0.5) {
        return toCall === 0 ? { type: "check" } : call();
      }
    }
    // a free look from the big blind
    if (toCall === 0) return { type: "check" };
    // LAG / maniac / shark steal now and then
    if (!raised && rnd() < p.bluff * 0.4 && seat.stack > state.bb * 3) {
      return putIn(Math.round(state.bb * 2.5));
    }
    return { type: "fold" };
  }

  // ---------------- after the flop ----------------
  const betSize = Math.max(state.bb, Math.round(pot * p.size));
  if (toCall === 0) {
    if (strength >= p.value) return putIn(seat.bet + betSize);
    if (draw > 0 && rnd() < p.bluff * 2) return putIn(seat.bet + betSize);
    if (rnd() < p.bluff) return putIn(seat.bet + betSize);
    return { type: "check" };
  }

  // facing a bet: what price is it?
  const price = toCall / Math.max(1, pot + toCall);
  if (strength >= Math.max(p.value + 0.2, 0.8)) {
    return putIn(state.currentBet + Math.max(state.minRaise, Math.round((pot + toCall) * p.size)));
  }
  if (strength >= p.value && rnd() < p.bluff + 0.15) {
    return putIn(state.currentBet + Math.max(state.minRaise, Math.round((pot + toCall) * p.size)));
  }
  const needed = p.callFloor + price * (1 - p.sticky) * 0.6;
  if (strength + draw >= needed) return call();
  if (draw > 0 && price < 0.3 && rnd() < 0.6) return call();
  if (rnd() < p.bluff * 0.3 && seat.stack > toCall * 3) {
    return putIn(state.currentBet + Math.max(state.minRaise, Math.round((pot + toCall) * 0.8)));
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
