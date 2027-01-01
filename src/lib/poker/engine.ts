import { Card, cardId, freshDeck, shortDeck, shuffle } from "./cards";
import {
  bestHand,
  bestOmahaLow,
  cmpHands,
  cmpLowScore,
  handName,
  meetsBbjpTrigger,
  qualifiesBbjpHoleUse,
  type HandScore,
} from "./eval";
import {
  holeCardCount,
  isAllInOrFold,
  isBombPot,
  isHiLo,
  isPotLimit,
  type GameType,
} from "./variants";

export type Street = "preflop" | "flop" | "turn" | "river" | "showdown" | "waiting";

export type EngineSeat = {
  seat: number;
  memberId: string;
  name: string;
  stack: number;
  bet: number;
  hole: Card[];
  folded: boolean;
  allIn: boolean;
  sittingOut: boolean;
  isBot: boolean;
  contributed: number;
};

export type SidePot = { amount: number; eligible: number[] };

export type HandResult = {
  winners: Array<{ seat: number; amount: number; hand?: string }>;
  rake: number;
  bbjpFee: number;
  /** pot of 10 big blinds or more: counts towards the jackpot ladder */
  bbjpQualified?: boolean;
  bbjpHit?: {
    loserSeat: number;
    winnerSeat: number;
    loserShare: number;
    winnerShare: number;
    othersShare: number;
    others: number[];
    /** e.g. "Full House" / "Four of a Kind", for the winners list */
    loserHand?: string;
    winnerHand?: string;
    /** filled in by table-play once the jackpot is paid (shown on the table card) */
    pool?: number;
    loserName?: string;
    winnerName?: string;
  };
};

/** What happened, in order, for hand history. Contains no hole cards. */
export type HistoryKind = "blind" | "ante" | "fold" | "check" | "call" | "bet" | "raise" | "refund";

export type HistoryEvent = {
  /** position in the hand, 0-based; never reset, never skipped */
  n: number;
  street: Street;
  seat: number;
  memberId: string;
  kind: HistoryKind;
  /** chips this action put into the pot */
  amount: number;
  /** the seat is all-in after this action */
  allIn: boolean;
  /** everything this seat has put in this hand, after this action */
  contributed: number;
  /** total of everyone's contributions this hand (the main pot), after this action */
  pot: number;
  /** Squid chips collected this hand. Kept apart from the main pot. */
  squidPot: number;
  /**
   * Whether betting is still open after this action. False after a short all-in that
   * did not reopen. Absent on older saved hands (treated as open).
   */
  bettingOpen?: boolean;
  /**
   * When the action happened (ms). Set by the table code after each action, never by the
   * engine, so engine results stay the same for the same cards and actions.
   */
  at?: number;
};

export type StartStack = { seat: number; memberId: string; stack: number };

export type EngineState = {
  /** Full action sequence for hand history. Optional so hands saved before it existed still load. */
  history?: HistoryEvent[];
  /** Stacks at the start of the hand, before blinds and antes. */
  startStacks?: StartStack[];
  handNo: number;
  street: Street;
  deck: Card[];
  board: Card[];
  seats: EngineSeat[];
  button: number;
  sb: number;
  bb: number;
  toAct: number | null;
  currentBet: number;
  minRaise: number;
  pots: SidePot[];
  streetCommitted: number;
  acted: number[];
  lastAggressor: number | null;
  /** Seats that straddled this hand (see straddle.ts), for the label on the table. */
  straddles?: number[];
  /** False after a short all-in: players who already acted may call or fold, not re-raise. */
  bettingOpen: boolean;
  result: HandResult | null;
  log: string[];
  rakePercent: number;
  rakeCapBb: number;
  bbjpEnabled: boolean;
  bbjpTrigger: string;
  /**
   * % of the rake that goes into the Bad Beat Jackpot (admin setting).
   * Missing on hands dealt before this setting existed: old fixed ½ BB fee.
   */
  bbjpRakeShare?: number;
  dealtIn: number[];
  endedAt: number | null;
  gameType: GameType;
  /** ClubGG Cucurucho: ante → flop → pot-or-fold → runout. */
  cucurucho: boolean;
  /** Chips taken for Squid ante this hand (not in the main pot). */
  squidCollected: number;
  /** Squid pot paid into a winner's stack this hand (avoid closeTable double-pay). */
  squidPaidOut: number;
  /** Cash table option: all-in players may agree to run the rest of the board more than once. */
  runMore?: boolean;
  /** Waiting for every all-in player to choose how many times to run the board. */
  runVote?: {
    deadline: number;
    votes: Record<string, 1 | 2 | 3>;
    prefix: Card[];
  };
  /** Every board of this hand. The first board is also `board`. */
  boards?: Card[][];
  doubleBoard?: boolean;
  /** Cards set aside for the second board, dealt street by street. */
  secondDeck?: Card[];
};

function contenders(state: EngineState) {
  return state.seats.filter((s) => !s.folded && !s.sittingOut && s.hole.length);
}

function canAct(s: EngineSeat) {
  return !s.folded && !s.allIn && !s.sittingOut && s.hole.length > 0 && s.stack > 0;
}

function nextSeat(state: EngineState, from: number, pred: (s: EngineSeat) => boolean) {
  const ordered = [...state.seats].sort((a, b) => a.seat - b.seat);
  if (!ordered.length) return null;
  const at = ordered.findIndex((s) => s.seat === from);
  const start = at >= 0 ? (at + 1) % ordered.length : ordered.findIndex((s) => s.seat > from);
  const fromIdx = start >= 0 ? start : 0;
  for (let i = 0; i < ordered.length; i++) {
    const s = ordered[(fromIdx + i) % ordered.length]!;
    if (pred(s)) return s.seat;
  }
  return null;
}

function pushLog(state: EngineState, msg: string) {
  state.log = [...state.log.slice(-40), msg];
}

/** Money is pounds and pence: keep stacks and bets on whole pennies (no 1.0000000000000002). */
function cents(n: number) {
  return Math.round(n * 100) / 100;
}

function takeFromStack(seat: EngineSeat, amount: number): number {
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Bad bet size");
  const pay = cents(Math.min(seat.stack, amount));
  seat.stack = cents(seat.stack - pay);
  seat.bet = cents(seat.bet + pay);
  seat.contributed = cents(seat.contributed + pay);
  if (seat.stack <= 0) {
    seat.stack = 0;
    seat.allIn = true;
  }
  return pay;
}

/** Return chips nobody else could call, so a later fold cannot delete them. */
function returnUncalled(state: EngineState) {
  const amounts = state.seats.map((s) => s.contributed).filter((n) => n > 0);
  if (!amounts.length) return;
  const sorted = [...amounts].sort((a, b) => b - a);
  const matched = sorted.length >= 2 ? sorted[1]! : 0;
  for (const seat of state.seats) {
    if (seat.contributed <= matched) continue;
    const back = Math.round((seat.contributed - matched) * 100) / 100;
    seat.contributed = matched;
    seat.stack = Math.round((seat.stack + back) * 100) / 100;
    if (seat.bet > matched) seat.bet = matched;
    if (seat.stack > 0) seat.allIn = false;
    recordEvent(state, seat, "refund", back);
  }
}

function buildPots(state: EngineState): SidePot[] {
  const levels = [
    ...new Set(
      state.seats.filter((s) => s.contributed > 0).map((s) => s.contributed),
    ),
  ].sort((a, b) => a - b);
  const pots: SidePot[] = [];
  let prev = 0;
  for (const level of levels) {
    const eligible = state.seats
      .filter((s) => s.contributed >= level && !s.folded)
      .map((s) => s.seat);
    const contributors = state.seats.filter((s) => s.contributed >= level);
    const amount = (level - prev) * contributors.length;
    if (amount > 0 && eligible.length) pots.push({ amount, eligible });
    else if (amount > 0) {
      // Dead chips from players who folded still belong to whoever is left in the hand.
      const live = contenders(state).map((s) => s.seat);
      pots.push({ amount, eligible: live.length ? live : contributors.map((s) => s.seat) });
    }
    prev = level;
  }
  if (!pots.length) {
    const total = state.seats.reduce((a, s) => a + s.contributed, 0);
    if (total > 0) {
      pots.push({
        amount: total,
        eligible: contenders(state).map((s) => s.seat),
      });
    }
  }
  return pots;
}

function totalPot(state: EngineState) {
  return (
    state.seats.reduce((a, s) => a + s.contributed, 0) ||
    state.pots.reduce((a, p) => a + p.amount, 0)
  );
}

export function publicPot(state: EngineState) {
  const streetBets = state.seats.reduce((a, s) => a + s.bet, 0);
  return state.pots.reduce((a, p) => a + p.amount, 0) + streetBets;
}

function collectBets(state: EngineState) {
  returnUncalled(state);
  // bets already in contributed; clear street bets into pots snapshot
  state.pots = buildPots(state);
  for (const s of state.seats) s.bet = 0;
  state.currentBet = 0;
  state.streetCommitted = 0;
  state.acted = [];
  state.lastAggressor = null;
  state.bettingOpen = true;
}

function dealStreet(deck: Card[], n: number, board: Card[]) {
  if (n === 3 || n === 1) deck.pop(); // burn
  for (let i = 0; i < n; i++) board.push(deck.pop()!);
}

function dealBoard(state: EngineState, n: number) {
  dealStreet(state.deck, n, state.board);
  if (!state.doubleBoard || !state.secondDeck) return;
  const second = state.boards?.[1] ?? [];
  dealStreet(state.secondDeck, n, second);
  state.boards = [
    state.board.map((c) => ({ ...c })),
    second.map((c) => ({ ...c })),
  ];
}

/** Log the second board after the street line, so Hand History files it on that street. */
function logSecondBoard(state: EngineState) {
  const second = state.boards?.[1];
  if (!state.doubleBoard || !second?.length) return;
  const line = `Second board ${second.map(cardId).join(" ")}`;
  if (state.log.at(-1) !== line) pushLog(state, line);
}

/** Set the second board aside before any street, so a full table never runs short. */
function reserveSecondBoard(state: EngineState) {
  if (!state.doubleBoard) return;
  // Each board needs a burn and five cards. PLO6 with six players leaves exactly 16.
  if (state.deck.length < 16) {
    state.doubleBoard = false;
    pushLog(state, "Not enough cards for a second board. This hand uses one board.");
    return;
  }
  const reserved: Card[] = [];
  for (let i = 0; i < 8; i++) reserved.push(state.deck.pop()!);
  state.secondDeck = reserved;
  state.boards = [[], []];
}

function everyoneMatched(state: EngineState) {
  const active = state.seats.filter(canAct);
  if (!active.length) return true;
  return active.every(
    (s) => s.bet === state.currentBet && state.acted.includes(s.seat),
  );
}

function onlyOneContender(state: EngineState) {
  return contenders(state).length <= 1;
}

const RUN_VOTE_MS = 15_000;

function cardsNeededToFinish(boardLen: number) {
  if (boardLen >= 5) return 0;
  if (boardLen === 0) return 8; // burn+flop, burn+turn, burn+river
  if (boardLen === 3) return 4;
  if (boardLen === 4) return 2;
  return 8;
}

function bettingIsOverForRunMore(state: EngineState) {
  const live = contenders(state);
  // Betting is over when at most one player left still has chips behind.
  return live.length >= 2 && live.filter((s) => s.stack > 0 && !s.allIn).length <= 1;
}

function dealBoardOut(state: EngineState) {
  while (state.board.length < 5) {
    if (state.board.length === 0) {
      state.street = "flop";
      dealBoard(state, 3);
    } else if (state.board.length === 3) {
      state.street = "turn";
      dealBoard(state, 1);
    } else if (state.board.length === 4) {
      state.street = "river";
      dealBoard(state, 1);
    } else break;
  }
}

/** Deal remaining board streets and go to showdown (all-in runout). */
function runOutBoardToShowdown(state: EngineState) {
  if (
    state.runMore &&
    !state.doubleBoard &&
    !state.runVote &&
    state.board.length < 5 &&
    bettingIsOverForRunMore(state) &&
    state.deck.length >= cardsNeededToFinish(state.board.length)
  ) {
    state.runVote = {
      deadline: Date.now() + RUN_VOTE_MS,
      votes: {},
      prefix: state.board.map((c) => ({ ...c })),
    };
    state.toAct = null;
    pushLog(state, "All-in: choose to run the board once, twice or three times");
    return;
  }
  dealBoardOut(state);
  showdown(state);
}

function agreedRuns(state: EngineState): 1 | 2 | 3 | null {
  const vote = state.runVote;
  if (!vote) return null;
  const live = contenders(state);
  if (!live.every((s) => vote.votes[String(s.seat)])) return null;
  const choices = live.map((s) => vote.votes[String(s.seat)]!);
  if (choices.every((n) => n === 2)) return 2;
  if (choices.every((n) => n === 3)) return 3;
  return 1;
}

/** One all-in player chooses how many times to run the rest of the board. */
export function voteRunMore(state: EngineState, seatNo: number, runs: number): EngineState {
  if (!state.runVote) throw new Error("No run choice now");
  if (runs !== 1 && runs !== 2 && runs !== 3) throw new Error("Choose once, twice or three times");
  const seat = state.seats.find((s) => s.seat === seatNo);
  if (!seat || seat.folded || !contenders(state).some((s) => s.seat === seatNo)) {
    throw new Error("Only a player still in the hand can choose");
  }
  state.runVote.votes[String(seatNo)] = runs;
  pushLog(state, `${seat.name} chooses to run ${runs === 1 ? "once" : runs === 2 ? "twice" : "three times"}`);
  const agreed = agreedRuns(state);
  if (agreed) finishRunVote(state, agreed);
  return state;
}

/** Bots answer at once. A vote that runs out of time deals the board once. */
export function settleRunVote(state: EngineState, now = Date.now()): EngineState {
  if (!state.runVote || state.street === "showdown") return state;
  for (const seat of contenders(state)) {
    if (seat.isBot && !state.runVote.votes[String(seat.seat)]) {
      state.runVote.votes[String(seat.seat)] = 2;
      pushLog(state, `${seat.name} chooses to run twice`);
    }
  }
  const agreed = agreedRuns(state);
  if (agreed) finishRunVote(state, agreed);
  else if (now >= state.runVote.deadline) finishRunVote(state, 1);
  return state;
}

function finishRunVote(state: EngineState, runs: 1 | 2 | 3) {
  const prefix = state.runVote?.prefix ?? state.board;
  state.runVote = undefined;
  const need = cardsNeededToFinish(prefix.length);
  if (runs > 1 && state.deck.length < need * runs) runs = 1;
  const boards: Card[][] = [];
  for (let i = 0; i < runs; i++) {
    state.board = prefix.map((c) => ({ ...c }));
    dealBoardOut(state);
    boards.push(state.board.map((c) => ({ ...c })));
    pushLog(state, `Board ${i + 1}: ${state.board.map(cardId).join(" ")}`);
  }
  state.boards = boards.length > 1 ? boards : undefined;
  state.board = boards[0] ?? state.board;
  showdown(state);
}

function advanceStreet(state: EngineState) {
  collectBets(state);
  if (onlyOneContender(state)) {
    finishUncontested(state);
    return;
  }
  const actorsLeft = state.seats.filter(canAct);
  if (state.street === "preflop") {
    state.street = "flop";
    dealBoard(state, 3);
  } else if (state.street === "flop") {
    if (state.cucurucho) {
      // Pot-or-fold flop only — turn and river run out with no more betting.
      state.street = "turn";
      dealBoard(state, 1);
      state.street = "river";
      dealBoard(state, 1);
      pushLog(
        state,
        `CUCURUCHO runout ${state.board.map(cardId).join(" ")}`,
      );
      showdown(state);
      return;
    }
    state.street = "turn";
    dealBoard(state, 1);
  } else if (state.street === "turn") {
    state.street = "river";
    dealBoard(state, 1);
  } else if (state.street === "river") {
    showdown(state);
    return;
  }
  state.minRaise = state.bb;
  // One player still able to bet cannot bet against an all-in opponent.
  if (actorsLeft.length < 2) {
    runOutBoardToShowdown(state);
    return;
  }
  const first = nextSeat(state, state.button, canAct);
  state.toAct = first;
  state.acted = [];
  state.bettingOpen = true;
  pushLog(state, `${state.street.toUpperCase()} ${state.board.map(cardId).join(" ")}`);
  logSecondBoard(state);
}

function finishUncontested(state: EngineState) {
  const winner = contenders(state)[0];
  if (!winner) {
    state.street = "waiting";
    state.toAct = null;
    return;
  }
  collectBets(state);
  const pot = state.pots.reduce((a, p) => a + p.amount, 0);
  const { net, rake, bbjpFee } = takeFees(state, pot);
  winner.stack += net;
  state.result = {
    winners: [{ seat: winner.seat, amount: net }],
    rake,
    bbjpFee,
    bbjpQualified: state.bbjpEnabled && pot >= state.bb * 10,
  };
  state.street = "showdown";
  state.toAct = null;
  state.endedAt = Date.now();
  pushLog(state, `${winner.name} wins ${net} uncontested`);
}

/**
 * Admin's "% of the rake that goes to the BBJP". The club code sets it every
 * time it reads the jackpot settings (always right before a new hand is dealt),
 * and each hand keeps its own copy in its state.
 */
let defaultBbjpRakeShare: number | undefined;
export function setDefaultBbjpRakeShare(pct: number | undefined) {
  defaultBbjpRakeShare = pct;
}

function takeFees(state: EngineState, pot: number) {
  // No flop, no drop: a hand that ends before the flop pays no rake and no jackpot fee.
  if (state.board.length === 0) {
    return { net: pot, rake: 0, bbjpFee: 0 };
  }
  let remaining = pot;
  const cap = state.rakeCapBb * state.bb;
  if (state.bbjpRakeShare != null) {
    // Rake = table % of the pot, capped at the table's big-blind cap. On pots of
    // 10 big blinds or more (the ones that count for the jackpot) the admin's share
    // of that rake goes to the Bad Beat Jackpot; the rest is club rake.
    const totalRake = Math.min(
      remaining,
      Math.min(cap, Math.floor(remaining * (state.rakePercent / 100) * 100) / 100),
    );
    const share = Math.max(0, Math.min(100, state.bbjpRakeShare));
    const bbjpFee =
      state.bbjpEnabled && totalPot(state) >= state.bb * 10
        ? Math.floor(totalRake * (share / 100) * 100) / 100
        : 0;
    remaining -= totalRake;
    return { net: Math.max(0, remaining), rake: totalRake - bbjpFee, bbjpFee };
  }
  // older hands: fixed ½ big blind from pots of 10 big blinds or more
  let bbjpFee = 0;
  if (state.bbjpEnabled && pot >= state.bb * 10) {
    bbjpFee = Math.min(remaining, Math.round(state.bb * 0.5 * 100) / 100);
    remaining -= bbjpFee;
  }
  const rake = Math.min(
    remaining,
    Math.min(cap, Math.floor(remaining * (state.rakePercent / 100) * 100) / 100),
  );
  remaining -= rake;
  return { net: Math.max(0, remaining), rake, bbjpFee };
}

/** Seat numbers clockwise, starting with the first seat left of the button. */
function seatsLeftOfButton(state: EngineState): number[] {
  const ordered = [...state.seats].sort((a, b) => a.seat - b.seat).map((s) => s.seat);
  if (!ordered.length) return [];
  const at = ordered.findIndex((s) => s === state.button);
  const start = at >= 0 ? (at + 1) % ordered.length : 0;
  const out: number[] = [];
  for (let i = 0; i < ordered.length; i++) {
    out.push(ordered[(start + i) % ordered.length]!);
  }
  return out;
}

function orderWinnersLeftOfButton(
  state: EngineState,
  potWinners: Array<{ seat: EngineSeat; score: HandScore; label: string }>,
) {
  const rank = new Map(seatsLeftOfButton(state).map((seat, i) => [seat, i]));
  return [...potWinners].sort(
    (a, b) => (rank.get(a.seat.seat) ?? 99) - (rank.get(b.seat.seat) ?? 99),
  );
}

function payWinners(
  state: EngineState,
  potWinners: Array<{ seat: EngineSeat; score: HandScore; label: string }>,
  net: number,
  winnersOut: HandResult["winners"],
) {
  if (!potWinners.length || net <= 0) return;
  const ordered = orderWinnersLeftOfButton(state, potWinners);
  const netCents = Math.round(net * 100);
  const share = Math.floor(netCents / ordered.length);
  let extra = netCents - share * ordered.length;
  for (const w of ordered) {
    const centsWon = share + (extra > 0 ? 1 : 0);
    if (extra > 0) extra -= 1;
    const amount = centsWon / 100;
    w.seat.stack = cents(w.seat.stack + amount);
    winnersOut.push({
      seat: w.seat.seat,
      amount,
      hand: w.label,
    });
  }
}

function evaluateBoard(state: EngineState, board: Card[]) {
  const evaluated = contenders(state).map((s) => {
    const best = bestHand(s.hole, board, state.gameType);
    const low = isHiLo(state.gameType)
      ? bestOmahaLow(s.hole, board)
      : { score: null as HandScore | null, cards: [] as typeof s.hole };
    return { seat: s, ...best, lowScore: low.score };
  });
  evaluated.sort((a, b) => cmpHands(b.score, a.score, state.gameType));
  return evaluated;
}

function showdown(state: EngineState) {
  collectBets(state);
  state.street = "showdown";
  state.toAct = null;
  // A run-out may deal the river without a RIVER line. Keep the finished second board in the log.
  if ((state.boards?.[1]?.length ?? 0) === 5) {
    const line = `Second board ${state.boards![1]!.map(cardId).join(" ")}`;
    if (!state.log.includes(line)) pushLog(state, line);
  }
  const boards = state.boards?.length ? state.boards : [state.board];
  const evaluatedByBoard = boards.map((board) => evaluateBoard(state, board));
  const evaluated = evaluatedByBoard[0]!;

  const winnersOut: HandResult["winners"] = [];
  let totalRake = 0;
  let totalBbjpFee = 0;

  // One rake and one cap for the whole hand, then split across side pots.
  const potTotal = state.pots.reduce((sum, pot) => sum + pot.amount, 0);
  const handFees = takeFees(state, potTotal);
  totalRake = handFees.rake;
  totalBbjpFee = handFees.bbjpFee;
  const feeTotal = handFees.rake + handFees.bbjpFee;
  let feeLeft = feeTotal;

  for (let potIndex = 0; potIndex < state.pots.length; potIndex++) {
    const pot = state.pots[potIndex]!;
    const feeShare =
      potIndex === state.pots.length - 1 || potTotal <= 0
        ? feeLeft
        : Math.min(feeLeft, Math.round(((feeTotal * pot.amount) / potTotal) * 100) / 100);
    feeLeft = Math.round((feeLeft - feeShare) * 100) / 100;
    const net = Math.max(0, Math.round((pot.amount - feeShare) * 100) / 100);
    const runs = boards.length;
    const netCents = Math.round(net * 100);
    const base = Math.floor(netCents / runs);
    let extra = netCents - base * runs;

    for (let run = 0; run < runs; run++) {
    const runNet = (base + (extra > 0 ? 1 : 0)) / 100;
    if (extra > 0) extra -= 1;
    const evaluatedRun = evaluatedByBoard[run]!;
    const eligible = evaluatedRun.filter((e) => pot.eligible.includes(e.seat.seat));
    if (!eligible.length) continue;
    let best: HandScore | null = null;
    for (const e of eligible) {
      if (!best || cmpHands(e.score, best, state.gameType) > 0) best = e.score;
    }
    const highWinners = eligible.filter(
      (e) => cmpHands(e.score, best!, state.gameType) === 0,
    );
    const net = runNet;

    if (isHiLo(state.gameType)) {
      const lowEligible = eligible.filter((e) => e.lowScore);
      let bestLow: HandScore | null = null;
      for (const e of lowEligible) {
        if (!bestLow || cmpLowScore(e.lowScore!, bestLow) > 0) {
          bestLow = e.lowScore!;
        }
      }
      const lowWinners = bestLow
        ? lowEligible.filter((e) => cmpLowScore(e.lowScore!, bestLow!) === 0)
        : [];
      if (lowWinners.length) {
        const half = Math.floor((net / 2) * 100) / 100;
        const highHalf = net - half;
        payWinners(
          state,
          highWinners.map((w) => ({
            seat: w.seat,
            score: w.score,
            label: `${handName(w.score)} (high)`,
          })),
          highHalf,
          winnersOut,
        );
        payWinners(
          state,
          lowWinners.map((w) => ({
            seat: w.seat,
            score: w.lowScore!,
            label: "Low",
          })),
          half,
          winnersOut,
        );
      } else {
        payWinners(
          state,
          highWinners.map((w) => ({
            seat: w.seat,
            score: w.score,
            label: `${handName(w.score)} (scoop)`,
          })),
          net,
          winnersOut,
        );
      }
    } else {
      payWinners(
        state,
        highWinners.map((w) => ({
          seat: w.seat,
          score: w.score,
          label: handName(w.score),
        })),
        net,
        winnersOut,
      );
    }
    }
  }

  // merge winner lines
  const merged = new Map<number, { seat: number; amount: number; hand?: string }>();
  for (const w of winnersOut) {
    const prev = merged.get(w.seat);
    if (prev) prev.amount += w.amount;
    else merged.set(w.seat, { ...w });
  }

  const result: HandResult = {
    winners: [...merged.values()],
    rake: totalRake,
    bbjpFee: totalBbjpFee,
    bbjpQualified: state.bbjpEnabled && totalPot(state) >= state.bb * 10,
  };

  // BBJP hit detection
  if (
    state.bbjpEnabled &&
    state.dealtIn.length >= 4 &&
    totalPot(state) >= state.bb * 10 &&
    evaluated.length >= 2
  ) {
    const winner = evaluated[0]!;
    // Any losing hand can win it, not only the second best. Strongest first, so if
    // several qualify the strongest one is the losing hand, and it is paid once.
    const loser = evaluated.find(
      (e) =>
        cmpHands(winner.score, e.score, state.gameType) > 0 &&
        meetsBbjpTrigger(e.score, state.bbjpTrigger) &&
        qualifiesBbjpHoleUse(e.seat.hole, e.cards, state.gameType),
    );
    if (loser && qualifiesBbjpHoleUse(winner.seat.hole, winner.cards, state.gameType)) {
      // payout amounts applied by table-play using club pool; record shares
      result.bbjpHit = {
        loserSeat: loser.seat.seat,
        winnerSeat: winner.seat.seat,
        loserShare: 0.5,
        winnerShare: 0.25,
        othersShare: 0.25,
        others: state.dealtIn.filter(
          (s) => s !== loser.seat.seat && s !== winner.seat.seat,
        ),
        loserHand: handName(loser.score),
        winnerHand: handName(winner.score),
      };
      pushLog(
        state,
        `BBJP trigger: ${loser.seat.name} (${handName(loser.score)}) loses to ${winner.seat.name}`,
      );
    }
  }

  state.result = result;
  state.endedAt = Date.now();
  for (const w of result.winners) {
    const seat = state.seats.find((s) => s.seat === w.seat)!;
    pushLog(state, `${seat.name} wins ${w.amount}${w.hand ? ` (${w.hand})` : ""}`);
  }
}

export function startHand(
  seatsIn: Array<{
    seat: number;
    memberId: string;
    name: string;
    stack: number;
    isBot?: boolean;
    sittingOut?: boolean;
  }>,
  opts: {
    handNo: number;
    button: number;
    sb: number;
    bb: number;
    rakePercent: number;
    rakeCapBb: number;
    bbjpEnabled: boolean;
    bbjpTrigger: string;
    /** % of the rake that goes to the Bad Beat Jackpot */
    bbjpRakeShare?: number;
    gameType?: GameType;
    /** Cash table ante: every player in the hand puts this in the pot, on top of the blinds. */
    ante?: number;
    /** Optional Squid ante taken after blinds / bomb ante. */
    squidAnte?: number;
    /** Cucurucho ante (>0 triggers ante → flop → pot-or-fold). */
    cucuruchoAnte?: number;
    /** Cash tables only: offer to run the board more than once when betting is over. */
    runMore?: boolean;
    /** Cash bomb pot on a normal Hold'em or Omaha table: ante, no preflop betting. */
    bombAnte?: number;
    /** Deal a second board on a bomb pot. Each board's best hand wins half the pot. */
    doubleBoard?: boolean;

  },
): EngineState {
  const gameType: GameType = opts.gameType ?? "NLH";
  const seats: EngineSeat[] = seatsIn.map((s) => ({
    seat: s.seat,
    memberId: s.memberId,
    name: s.name,
    stack: s.stack,
    bet: 0,
    hole: [],
    folded: false,
    allIn: false,
    sittingOut: Boolean(s.sittingOut) || s.stack <= 0,
    isBot: Boolean(s.isBot),
    contributed: 0,
  }));

  const cucuruchoAnte = Math.max(0, opts.cucuruchoAnte || 0);
  const state: EngineState = {
    handNo: opts.handNo,
    street: "preflop",
    deck: shuffle(gameType === "SHORT_DECK" ? shortDeck() : freshDeck()),
    board: [],
    seats,
    button: opts.button,
    sb: opts.sb,
    bb: opts.bb,
    toAct: null,
    currentBet: 0,
    minRaise: opts.bb,
    pots: [],
    streetCommitted: 0,
    acted: [],
    lastAggressor: null,
    bettingOpen: true,
    result: null,
    log: [],
    rakePercent: opts.rakePercent,
    rakeCapBb: opts.rakeCapBb,
    bbjpEnabled: opts.bbjpEnabled,
    bbjpTrigger: opts.bbjpTrigger,
    bbjpRakeShare: opts.bbjpRakeShare ?? defaultBbjpRakeShare,
    dealtIn: [],
    endedAt: null,
    gameType,
    cucurucho: cucuruchoAnte > 0,
    squidCollected: 0,
    squidPaidOut: 0,
    runMore: Boolean(opts.runMore),
    history: [],
    startStacks: seats.map((s) => ({ seat: s.seat, memberId: s.memberId, stack: s.stack })),
  };

  const active = seats.filter((s) => !s.sittingOut && s.stack > 0);
  if (active.length < 2) {
    state.street = "waiting";
    return state;
  }

  // deal first so bomb/cucurucho antes still see hole cards
  const holes = holeCardCount(gameType);
  for (let i = 0; i < holes; i++) {
    for (const s of active) {
      s.hole.push(state.deck.pop()!);
    }
  }
  state.dealtIn = active.map((s) => s.seat);
  state.doubleBoard = Boolean(opts.doubleBoard);
  reserveSecondBoard(state);

  const squidAnte = Math.max(0, opts.squidAnte || 0);

  if (state.cucurucho) {
    for (const s of active) {
      takeFromStack(s, cucuruchoAnte);
      recordEvent(state, s, "ante", s.bet);
    }
    collectBets(state);
    state.street = "flop";
    dealBoard(state, 3);
    state.currentBet = 0;
    state.minRaise = opts.bb;
    state.acted = [];
    pushLog(
      state,
      `Hand #${opts.handNo} · CUCURUCHO ante ${cucuruchoAnte} · flop ${state.board.map(cardId).join(" ")}`,
    );
    logSecondBoard(state);
    if (!state.seats.some(canAct)) {
      runOutBoardToShowdown(state);
      return state;
    }
    state.toAct = nextSeat(state, state.button, canAct);
    return state;
  }

  const bombAnte = Math.max(0, opts.bombAnte || 0);

  if (isBombPot(gameType) || bombAnte > 0) {
    // Everyone antes; no preflop betting — start on the flop.
    // The existing bomb-pot game still antes 1 BB. A scheduled bomb pot uses the club's ante.
    const ante = isBombPot(gameType) ? opts.bb : bombAnte;
    for (const s of active) {
      takeFromStack(s, ante);
      recordEvent(state, s, "ante", s.bet);
    }
    collectBets(state);
    state.street = "flop";
    dealBoard(state, 3);
    state.currentBet = 0;
    state.minRaise = opts.bb;
    state.acted = [];
    pushLog(
      state,
      `Hand #${opts.handNo} · BOMB — ante ${ante}, flop ${state.board.map(cardId).join(" ")}`,
    );
    logSecondBoard(state);
    takeSquidAnte(state, squidAnte);
    // Short stacks that shoved the ante: run out turn/river immediately.
    if (!state.seats.some(canAct)) {
      runOutBoardToShowdown(state);
      return state;
    }
    state.toAct = nextSeat(state, state.button, canAct);
    return state;
  }

  // blinds: heads-up button posts SB
  const isHu = active.length === 2;
  const sbSeat = isHu
    ? state.button
    : nextSeat(state, state.button, (s) => !s.sittingOut && s.stack > 0)!;
  const bbSeat = nextSeat(state, sbSeat, (s) => !s.sittingOut && s.stack > 0)!;
  if (sbSeat == null || bbSeat == null) {
    state.street = "waiting";
    return state;
  }

  const sbPlayer = state.seats.find((s) => s.seat === sbSeat)!;
  const bbPlayer = state.seats.find((s) => s.seat === bbSeat)!;
  takeFromStack(sbPlayer, opts.sb);
  recordEvent(state, sbPlayer, "blind", sbPlayer.bet, state.street, { bettingOpen: true });
  takeFromStack(bbPlayer, opts.bb);
  recordEvent(state, bbPlayer, "blind", bbPlayer.bet, state.street, { bettingOpen: true });
  state.currentBet = Math.max(sbPlayer.bet, bbPlayer.bet);
  state.minRaise = opts.bb;

  takeAnte(state, Math.max(0, opts.ante || 0));
  takeSquidAnte(state, squidAnte);

  if (!state.seats.some(canAct)) {
    // Everyone all-in after blinds + antes — run it out.
    advanceStreet(state);
    return state;
  }

  state.toAct = nextSeat(state, bbSeat, canAct);
  state.acted = [];
  pushLog(
    state,
    `Hand #${opts.handNo} · ${gameType} — SB ${sbPlayer.name}, BB ${bbPlayer.name}`,
  );
  return state;
}

/**
 * The table's ante. It goes in the main pot but is not part of anyone's bet, so
 * the price to call stays the same. Taken after the blinds, so a short stack
 * posts its blind first. Side pots come from everything each player has put in.
 */
function takeAnte(state: EngineState, ante: number) {
  if (ante <= 0) return;
  let collected = 0;
  for (const s of state.seats) {
    if (!s.hole.length || s.stack <= 0) continue;
    const bet = s.bet;
    const pay = takeFromStack(s, ante);
    s.bet = bet;
    collected = cents(collected + pay);
    recordEvent(state, s, "ante", pay);
  }
  // In the middle from the start, so the pot on screen and pot-limit bets include it.
  state.pots = [{ amount: collected, eligible: contenders(state).map((s) => s.seat) }];
  pushLog(state, `Ante ${ante} · pot +${collected}`);
}

/** Squid ante after blinds/bomb so short stacks still post into the main pot. */
function takeSquidAnte(state: EngineState, ante: number) {
  if (ante <= 0) return;
  let collected = 0;
  for (const s of state.seats) {
    if (!s.hole.length || s.sittingOut || s.folded) continue;
    if (s.stack <= 0) continue; // already all-in on blinds/bomb
    const pay = Math.min(s.stack, ante);
    if (pay <= 0) continue;
    s.stack -= pay;
    if (s.stack <= 0) {
      s.stack = 0;
      s.allIn = true;
    }
    collected += pay;
    // Squid chips sit outside the main pot. Each payment shows the running squid total.
    state.squidCollected = collected;
    recordEvent(state, s, "ante", pay);
  }
  state.squidCollected = collected;
  if (collected > 0) {
    pushLog(state, `Squid ante ${ante} · pot +${collected}`);
  }
}

/** Pot-limit: max total bet-to = seat.bet + toCall + (pot including toCall). */
export function potLimitMaxTo(state: EngineState, seatNo: number): number {
  const seat = state.seats.find((s) => s.seat === seatNo);
  if (!seat) return 0;
  const toCall = Math.max(0, state.currentBet - seat.bet);
  const pot = publicPot(state);
  const maxRaiseBy = pot + toCall;
  return Math.min(seat.bet + seat.stack, seat.bet + toCall + maxRaiseBy);
}

export type ActionType = "fold" | "check" | "call" | "bet" | "raise" | "allin";

/**
 * Fold a seat even when it is not that seat's turn. Used when a player leaves
 * during a hand: their chips already in the pot stay there, and the hand ends
 * if only one player is left.
 */
export function foldSeatNow(state: EngineState, seatNo: number): EngineState {
  if (state.street === "waiting" || state.street === "showdown") return state;
  // The run choice is open and the bets are already matched, so leaving does not fold the hand.
  if (state.runVote) return state;
  const seat = state.seats.find((s) => s.seat === seatNo);
  // An all-in player has no decision left, so leaving does not fold their hand.
  if (!seat || seat.folded || seat.allIn || seat.sittingOut || !seat.hole.length) return state;
  const wasTurn = state.toAct === seatNo;
  const streetBefore = state.street;
  seat.folded = true;
  pushLog(state, `${seat.name} folds`);
  if (!state.acted.includes(seatNo)) state.acted.push(seatNo);
  recordEvent(state, seat, "fold", 0, streetBefore, { bettingOpen: state.bettingOpen });

  if (onlyOneContender(state)) {
    finishUncontested(state);
    return state;
  }
  if (everyoneMatched(state) || !state.seats.some(canAct)) {
    advanceStreet(state);
    return state;
  }
  if (wasTurn) state.toAct = nextSeat(state, seatNo, canAct);
  return state;
}

/** Records one betting action in state.history, then leaves the betting rules to applyActionCore. */
export function applyAction(
  state: EngineState,
  seatNo: number,
  type: ActionType,
  amount = 0,
): EngineState {
  const before = state.seats.find((s) => s.seat === seatNo);
  const contributedBefore = before?.contributed ?? 0;
  const foldedBefore = before?.folded ?? false;
  const streetBefore = state.street;
  const currentBefore = state.currentBet;
  const potBefore = cents(state.seats.reduce((a, s) => a + s.contributed, 0));
  const openBefore = state.bettingOpen;
  const historyBefore = state.history?.length ?? 0;
  const result = applyActionCore(state, seatNo, type, amount);
  const seat = result.seats.find((s) => s.seat === seatNo);
  if (!seat) return result;
  const delta = cents(seat.contributed - contributedBefore);
  let kind: HistoryKind;
  if (seat.folded && !foldedBefore) kind = "fold";
  else if (delta <= 0) kind = "check";
  else if (currentBefore <= 0) kind = "bet";
  else if (result.currentBet > currentBefore) kind = "raise";
  else kind = "call";
  // Refunds are written while the action settles the hand, so pull them out, record the
  // action first, then add the refunds. The log then reads: fold, then the chips returned.
  // The fold keeps the pot as it was before the refund.
  const all = result.history ?? [];
  const added = all.slice(historyBefore);
  const refunds = added.filter((e) => e.kind === "refund");
  if (refunds.length) result.history = [...all.slice(0, historyBefore), ...added.filter((e) => e.kind !== "refund")];
  // collectBets resets bettingOpen to true when the hand ends; keep the street's value.
  const openAfter =
    kind === "bet" || kind === "raise"
      ? result.street === streetBefore
        ? result.bettingOpen
        : openBefore
      : openBefore;
  const potAfterAction = refunds.length ? cents(potBefore + Math.max(0, delta)) : undefined;
  recordEvent(result, seat, kind, delta, streetBefore, {
    pot: potAfterAction,
    bettingOpen: openAfter,
  });
  if (refunds.length) {
    for (const r of refunds) result.history!.push(r);
    result.history!.forEach((e, i) => {
      e.n = i;
    });
  }
  return result;
}

/** Records a blind or straddle that was posted outside startHand (see straddle.ts). */
export function recordPost(state: EngineState, seat: EngineSeat, kind: "blind" | "ante") {
  recordEvent(state, seat, kind, seat.bet, state.street, { bettingOpen: state.bettingOpen });
}

function recordEvent(
  state: EngineState,
  seat: EngineSeat,
  kind: HistoryKind,
  amount: number,
  street: Street = state.street,
  extra: { pot?: number; bettingOpen?: boolean } = {},
) {
  if (!state.history) state.history = [];
  state.history.push({
    n: state.history.length,
    street,
    seat: seat.seat,
    memberId: seat.memberId,
    kind,
    amount: cents(amount),
    allIn: seat.allIn,
    contributed: seat.contributed,
    pot: extra.pot ?? cents(state.seats.reduce((a, s) => a + s.contributed, 0)),
    squidPot: cents(state.squidCollected || 0),
    ...(extra.bettingOpen != null ? { bettingOpen: extra.bettingOpen } : {}),
  });
}

/** Table code calls this after each action with the time it happened; only unstamped events are touched. */
export function stampHistory(state: EngineState, at: number) {
  for (const e of state.history ?? []) {
    if (e.at == null) e.at = at;
  }
}

function applyActionCore(
  state: EngineState,
  seatNo: number,
  type: ActionType,
  amount = 0,
): EngineState {
  if (state.street === "waiting" || state.street === "showdown" || state.runVote) {
    throw new Error("No action now");
  }
  if (state.toAct !== seatNo) throw new Error("Not your turn");
  const seat = state.seats.find((s) => s.seat === seatNo);
  if (!seat || !canAct(seat)) throw new Error("Cannot act");
  if (isAllInOrFold(state.gameType) && type !== "fold" && type !== "allin") {
    throw new Error("All-in or Fold: only fold or all-in");
  }

  const toCall = Math.max(0, state.currentBet - seat.bet);
  // A player who already acted may only call or fold after a short all-in.
  if (
    state.bettingOpen === false &&
    state.acted.includes(seatNo) &&
    (type === "bet" || type === "raise" || (type === "allin" && seat.bet + seat.stack > state.currentBet))
  ) {
    type = toCall > 0 ? "call" : "check";
  }

  let reopened = false;

  if (state.cucurucho) {
    // Pot or fold only — no checks, limps, or raises.
    if (type === "fold") {
      seat.folded = true;
      pushLog(state, `${seat.name} folds`);
    } else if (type === "bet" && state.currentBet === 0) {
      const potBet = Math.max(state.bb, publicPot(state));
      const target = Math.min(seat.bet + seat.stack, seat.bet + potBet);
      const need = target - seat.bet;
      if (need <= 0) throw new Error("Bad pot bet");
      takeFromStack(seat, need);
      state.currentBet = seat.bet;
      state.lastAggressor = seatNo;
      reopened = true;
      pushLog(state, `${seat.name} pots ${seat.bet}`);
    } else if (
      (type === "call" || type === "allin") &&
      state.currentBet > 0
    ) {
      const need = Math.min(seat.stack, toCall);
      if (need <= 0) throw new Error("Nothing to call");
      takeFromStack(seat, need);
      if (seat.bet > state.currentBet) {
        state.currentBet = seat.bet;
        state.lastAggressor = seatNo;
        reopened = true;
      }
      pushLog(
        state,
        need >= toCall
          ? `${seat.name} calls ${need}`
          : `${seat.name} all-in ${seat.bet}`,
      );
    } else if (type === "allin" && state.currentBet === 0) {
      // Short of a full pot — shove remaining.
      takeFromStack(seat, seat.stack);
      state.currentBet = Math.max(state.currentBet, seat.bet);
      state.lastAggressor = seatNo;
      reopened = true;
      pushLog(state, `${seat.name} all-in ${seat.bet}`);
    } else {
      throw new Error("Cucurucho: pot or fold only");
    }
  } else if (type === "fold") {
    seat.folded = true;
    pushLog(state, `${seat.name} folds`);
  } else if (type === "check") {
    if (toCall > 0) throw new Error("Cannot check");
    pushLog(state, `${seat.name} checks`);
  } else if (type === "call") {
    if (toCall <= 0) throw new Error("Nothing to call");
    takeFromStack(seat, toCall);
    pushLog(state, `${seat.name} calls ${toCall}`);
  } else if (type === "bet" || type === "raise") {
    if (type === "bet" && state.currentBet > 0) throw new Error("Use raise");
    if (type === "raise" && state.currentBet <= 0) throw new Error("Use bet");
    if (!Number.isFinite(amount)) throw new Error("Bad bet size");
    const target = cents(amount);
    let need = cents(target - seat.bet);
    if (need <= 0 || need > seat.stack + 0.001) throw new Error("Bad bet size");
    need = Math.min(need, seat.stack);
    if (isPotLimit(state.gameType)) {
      const maxTo = potLimitMaxTo(state, seatNo);
      if (target > maxTo + 1e-9 && need < seat.stack) {
        throw new Error(`Pot-limit max ${maxTo}`);
      }
    }
    const raiseBy = cents(target - state.currentBet);
    if (state.currentBet > 0 && raiseBy < state.minRaise - 0.001 && need < seat.stack) {
      throw new Error(`Min raise ${state.minRaise}`);
    }
    takeFromStack(seat, need);
    if (target > state.currentBet) {
      const raiseBy = cents(target - state.currentBet);
      const fullRaise = state.currentBet <= 0 ? target >= state.bb - 0.001 : raiseBy >= state.minRaise - 0.001;
      if (fullRaise) {
        state.minRaise = Math.max(state.minRaise, raiseBy);
        state.lastAggressor = seatNo;
        state.bettingOpen = true;
        reopened = true;
      } else {
        state.bettingOpen = false;
      }
      state.currentBet = target;
    }
    pushLog(state, `${seat.name} ${type}s to ${target}`);
  } else if (type === "allin") {
    takeFromStack(seat, seat.stack);
    if (seat.bet > state.currentBet) {
      const raiseBy = cents(seat.bet - state.currentBet);
      // A short all-in raises the price to call, but does not reopen betting.
      if (raiseBy >= state.minRaise - 0.001) {
        state.minRaise = raiseBy;
        state.lastAggressor = seatNo;
        state.bettingOpen = true;
        reopened = true;
      } else {
        state.bettingOpen = false;
      }
      state.currentBet = seat.bet;
    }
    pushLog(state, `${seat.name} all-in ${seat.bet}`);
  } else {
    throw new Error("Unknown action");
  }

  if (reopened) state.acted = [seatNo];
  else if (!state.acted.includes(seatNo)) state.acted.push(seatNo);

  if (onlyOneContender(state)) {
    finishUncontested(state);
    return state;
  }

  if (everyoneMatched(state) || !state.seats.some(canAct)) {
    advanceStreet(state);
    return state;
  }

  state.toAct = nextSeat(state, seatNo, canAct);
  return state;
}

export function serializeCards(cards: Card[]) {
  return cards.map(cardId);
}

export function nextButton(seats: EngineSeat[], button: number) {
  const ordered = [...seats].sort((a, b) => a.seat - b.seat);
  if (!ordered.length) return button;
  const at = ordered.findIndex((s) => s.seat === button);
  const start = at >= 0 ? (at + 1) % ordered.length : ordered.findIndex((s) => s.seat > button);
  const fromIdx = start >= 0 ? start : 0;
  for (let i = 0; i < ordered.length; i++) {
    const s = ordered[(fromIdx + i) % ordered.length]!;
    if (!s.sittingOut && s.stack > 0) return s.seat;
  }
  return button;
}
