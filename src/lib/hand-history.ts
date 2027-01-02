import { sql } from "./db";
import { serializeCards, type EngineState } from "./poker/engine";
import { sortHoleIds } from "./poker/hand-order";
import type { HistoryEvent, HistoryKind, StartStack } from "./poker/engine";
import { summarizePreflop, type PreflopSummary } from "./poker/hand-stats";
import { summarizeStreets, type StreetSummary } from "./poker/street-stats";
import { rabbitBoards } from "./poker/rabbit";
import { readOptions } from "./option-store";

/**
 * Hand history (ClubGG style). Every finished cash hand that is kept in
 * hand_fees also gets a hand_records row with the cards, the board and the
 * action log. A player only ever sees their own cards, cards that were shown
 * at a showdown, and cards a player (or bot) chose to show.
 */

/** One action in the hand, without the player's id: use the seat to match players. */
export type HistoryStep = {
  n: number;
  street: HistoryEvent["street"];
  seat: number;
  kind: HistoryKind;
  amount: number;
  allIn: boolean;
  contributed: number;
  /** main pot after this action */
  pot: number;
  /** squid chips collected so far (kept out of pot) */
  squidPot: number;
  /** when the action happened (ms); absent on old records */
  at?: number;
};

/** Version 3 adds the explicit `complete` flag. Version 2 rows have none, so they count as not complete. */
export const HISTORY_VERSION = 3;

/** The saved history JSON. `complete` is true only for a hand that has finished (state.result is set). */
export function historyPayload(state: EngineState, rabbit?: string[][] | null): string {
  return JSON.stringify({
    v: HISTORY_VERSION,
    complete: Boolean(state.result),
    startStacks: state.startStacks ?? [],
    history: state.history ?? [],
    boards: state.boards?.map((board) => serializeCards(board)),
    ...(rabbit ? { rabbit } : {}),
  });
}

export type RecordPlayer = {
  seat: number;
  memberId: string;
  name: string;
  cards: string[];
  folded: boolean;
  net: number;
  hand: string;
  shown: boolean;
};

const cents = (n: number) => Math.round(n * 100) / 100;

/** Same rule as the table: bots sometimes show after folding or winning uncontested. */
export function botShows(tableId: string, handNo: number, seat: number, uncontested: boolean) {
  let h = 0;
  for (const ch of `${tableId}:${handNo}:${seat}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 100 < (uncontested ? 8 : 2);
}

/** Who reached a real showdown, and who showed by choice (bots by the table rule). */
export function recordPlayers(tableId: string, state: EngineState, chosen: Set<number>): RecordPlayer[] {
  const dealt = new Set(state.dealtIn?.length ? state.dealtIn : state.seats.map((s) => s.seat));
  const seats = state.seats.filter((s) => dealt.has(s.seat) && (s.hole || []).length > 0);
  const live = seats.filter((s) => !s.folded);
  const showdown = live.length > 1;
  const won = new Map<number, number>();
  const label = new Map<number, string>();
  for (const w of state.result?.winners || []) {
    won.set(w.seat, (won.get(w.seat) || 0) + w.amount);
    if (w.hand) label.set(w.seat, w.hand);
  }
  return seats.map((s) => {
    const uncontested = !showdown && !s.folded;
    const shown =
      (showdown && !s.folded) ||
      chosen.has(s.seat) ||
      (s.isBot && (s.folded || uncontested) && botShows(tableId, state.handNo, s.seat, uncontested));
    return {
      seat: s.seat,
      memberId: s.memberId,
      name: s.name,
      cards: sortHoleIds(serializeCards(s.hole)),
      folded: s.folded,
      net: cents((won.get(s.seat) || 0) - (s.contributed || 0)),
      hand: label.get(s.seat) || "",
      shown,
    };
  });
}

/** Called by recordHandFees right after the hand_fees row is made. Never throws. */
export async function recordHand(handFeeId: string, tableId: string, state: EngineState) {
  try {
    const rabbit = rabbitBoards(state);
    const saveRabbit = rabbit && (await readOptions("table", tableId).catch(() => null))?.rabbitHunt === true;
    let chosen = new Set<number>();
    try {
      const rows = await sql<{ seat_no: number }>(
        `select seat_no from hand_shows where table_id = $1 and hand_no = $2 and cards <> ''`,
        [tableId, state.handNo],
      );
      chosen = new Set(rows.map((r) => Number(r.seat_no)));
    } catch {
      /* hand_shows not made yet */
    }
    await sql(
      `insert into hand_records (hand_fee_id, board, button, players_json, log_json, history_json)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (hand_fee_id) do nothing`,
      [
        handFeeId,
        serializeCards(state.board || []).join(","),
        state.button ?? 0,
        JSON.stringify(recordPlayers(tableId, state, chosen)),
        JSON.stringify((state.log || []).slice(-60)),
        historyPayload(state, saveRabbit ? rabbit : null),
      ],
    );
  } catch (error) {
    console.error("recordHand", error);
  }
}

/** A player chose to show after the hand was recorded: mark them shown. Never throws. */
export async function markShown(tableId: string, handNo: number, seat: number) {
  try {
    const [row] = await sql<{ id: string; players_json: string }>(
      `select r.hand_fee_id as id, r.players_json from hand_records r
       join hand_fees f on f.id = r.hand_fee_id
       where f.table_id = $1 and f.hand_no = $2`,
      [tableId, handNo],
    );
    if (!row) return;
    const players = JSON.parse(row.players_json) as RecordPlayer[];
    const p = players.find((x) => x.seat === seat);
    if (!p || p.shown) return;
    p.shown = true;
    // only if nothing else (such as an account deletion) changed it meanwhile
    await sql(`update hand_records set players_json = $2 where hand_fee_id = $1 and players_json = $3`, [
      row.id,
      JSON.stringify(players),
      row.players_json,
    ]);
  } catch (error) {
    console.error("markShown", error);
  }
}

export type HandSummary = {
  id: string;
  at: string;
  tableId: string;
  handNo: number;
  title: string;
  gameType: string;
  sb: number;
  bb: number;
  pot: number;
  net: number;
  cards: string[];
  board: string[];
  boards?: string[][];
};

/**
 * Your last hands, newest first (50 a page; `before` = id of the last one you have).
 * `game` keeps to one game: a table, and the ids of its first and last hand.
 */
export async function myHands(
  memberId: string,
  before?: string,
  limit = 50,
  game?: { tableId: string; from: string; to: string },
): Promise<HandSummary[]> {
  const rows = await sql<{
    id: string;
    created_at: Date | string;
    table_id: string;
    hand_no: number;
    title: string;
    game_type: string;
    sb: string;
    bb: string;
    pot: string;
    net: string;
    board: string | null;
    players_json: string | null;
    history_json: string | null;
  }>(
    `select f.id, f.created_at, f.table_id, f.hand_no, f.title, f.game_type, f.sb, f.bb, f.pot,
            m.net, r.board, r.players_json, r.history_json
     from member_fees m
     join hand_fees f on f.id = m.hand_fee_id
     left join hand_records r on r.hand_fee_id = f.id
     where m.member_id = $1 and ($2::bigint is null or f.id < $2::bigint)
       and ($4::text is null or (f.table_id = $4 and f.id between $5::bigint and $6::bigint))
     order by f.id desc
     limit $3`,
    [
      memberId,
      before && /^\d{1,18}$/.test(before) ? before : null,
      Math.min(100, Math.max(1, limit)),
      game?.tableId ?? null,
      game?.from ?? null,
      game?.to ?? null,
    ],
  );
  return rows.map((r) => {
    const players = r.players_json ? (JSON.parse(r.players_json) as RecordPlayer[]) : [];
    return {
      id: String(r.id),
      at: new Date(r.created_at).toISOString(),
      tableId: r.table_id,
      handNo: Number(r.hand_no),
      title: r.title,
      gameType: r.game_type,
      sb: Number(r.sb),
      bb: Number(r.bb),
      pot: Number(r.pot),
      net: Number(r.net),
      cards: players.find((p) => p.memberId === memberId)?.cards ?? [],
      board: r.board ? r.board.split(",").filter(Boolean) : [],
      boards: parseHistory(r.history_json).boards,
    };
  });
}

export type HandDetail = HandSummary & {
  button: number;
  players: Array<Omit<RecordPlayer, "memberId"> & { me: boolean }>;
  log: string[];
  /** Every action in order. Empty for hands saved before structured history. */
  history: HistoryStep[];
  startStacks: Array<{ seat: number; stack: number }>;
  boards?: string[][];
};

type StoredHistory = {
  v?: number;
  complete?: boolean;
  history?: HistoryEvent[];
  startStacks?: StartStack[];
  boards?: string[][];
};

/** Reads the saved JSON. Unknown versions and bad JSON give nothing. */
function readStored(raw: string | null | undefined): StoredHistory | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as StoredHistory;
    if (data.v !== 2 && data.v !== HISTORY_VERSION) return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * For the history API. Keeps the timestamp and squid pot, and never includes player ids or cards.
 * Old rows and bad JSON give an empty history.
 */
export function parseHistory(raw: string | null | undefined): {
  history: HistoryStep[];
  startStacks: Array<{ seat: number; stack: number }>;
  boards?: string[][];
} {
  const data = readStored(raw);
  if (!data) return { history: [], startStacks: [] };
  return {
    boards: data.boards,
    history: (data.history ?? []).map((e) => ({
      n: e.n,
      street: e.street,
      seat: e.seat,
      kind: e.kind,
      amount: e.amount,
      allIn: e.allIn,
      contributed: e.contributed,
      pot: e.pot,
      squidPot: e.squidPot ?? 0,
      ...(e.at != null ? { at: e.at } : {}),
    })),
    startStacks: (data.startStacks ?? []).map((x) => ({ seat: x.seat, stack: x.stack })),
  };
}

/**
 * For the server-side stats only (never sent to a client): the full events, with player ids,
 * and whether the saved record says the hand finished. Old versions count as not complete.
 */
export function parseHistoryForStats(raw: string | null | undefined): {
  complete: boolean;
  events: HistoryEvent[];
} {
  const data = readStored(raw);
  if (!data) return { complete: false, events: [] };
  return {
    complete: data.v === HISTORY_VERSION && data.complete === true,
    events: data.history ?? [],
  };
}

/** One hand, only if you played in it. Other players' cards only when shown. */
export async function handDetail(memberId: string, id: string): Promise<HandDetail | null> {
  if (!/^\d+$/.test(id)) return null;
  const [r] = await sql<{
    id: string;
    created_at: Date | string;
    table_id: string;
    hand_no: number;
    title: string;
    game_type: string;
    sb: string;
    bb: string;
    pot: string;
    net: string;
    board: string | null;
    button: number | null;
    players_json: string | null;
    log_json: string | null;
    history_json: string | null;
  }>(
    `select f.id, f.created_at, f.table_id, f.hand_no, f.title, f.game_type, f.sb, f.bb, f.pot,
            m.net, r.board, r.button, r.players_json, r.log_json, r.history_json
     from member_fees m
     join hand_fees f on f.id = m.hand_fee_id
     left join hand_records r on r.hand_fee_id = f.id
     where m.member_id = $1 and f.id = $2::bigint`,
    [memberId, id],
  );
  if (!r) return null;
  const players = r.players_json ? (JSON.parse(r.players_json) as RecordPlayer[]) : [];
  return {
    id: String(r.id),
    at: new Date(r.created_at).toISOString(),
    tableId: r.table_id,
    handNo: Number(r.hand_no),
    title: r.title,
    gameType: r.game_type,
    sb: Number(r.sb),
    bb: Number(r.bb),
    pot: Number(r.pot),
    net: Number(r.net),
    cards: players.find((p) => p.memberId === memberId)?.cards ?? [],
    board: r.board ? r.board.split(",").filter(Boolean) : [],
    button: Number(r.button ?? 0),
    log: r.log_json ? (JSON.parse(r.log_json) as string[]) : [],
    ...parseHistory(r.history_json),
    players: players.map(({ memberId: who, ...p }) => {
      const me = who === memberId;
      return { ...p, me, cards: me || p.shown ? p.cards : p.cards.map(() => "xx") };
    }),
  };
}

export type MyStats = {
  hands: number;
  won: number;
  net: number;
  fee: number;
  biggestWin: number;
  biggestLoss: number;
  games: Array<{ gameType: string; hands: number; net: number }>;
};

/** Your cash-game numbers (ClubGG "Data"): last `days` days, or all time when days is 0. */
export async function myStats(memberId: string, days: number): Promise<MyStats> {
  const since = days > 0 ? new Date(Date.now() - days * 86_400_000).toISOString() : null;
  const [t] = await sql<{
    hands: string;
    won: string;
    net: string | null;
    fee: string | null;
    best: string | null;
    worst: string | null;
  }>(
    `select count(*) as hands, count(*) filter (where m.net > 0) as won,
            sum(m.net) as net, sum(m.fee) as fee, max(m.net) as best, min(m.net) as worst
     from member_fees m
     where m.member_id = $1 and ($2::timestamptz is null or m.created_at >= $2::timestamptz)`,
    [memberId, since],
  );
  const games = await sql<{ game_type: string; hands: string; net: string }>(
    `select f.game_type, count(*) as hands, sum(m.net) as net
     from member_fees m join hand_fees f on f.id = m.hand_fee_id
     where m.member_id = $1 and ($2::timestamptz is null or m.created_at >= $2::timestamptz)
     group by f.game_type order by count(*) desc`,
    [memberId, since],
  );
  return {
    hands: Number(t?.hands ?? 0),
    won: Number(t?.won ?? 0),
    net: cents(Number(t?.net ?? 0)),
    fee: cents(Number(t?.fee ?? 0)),
    biggestWin: Math.max(0, cents(Number(t?.best ?? 0))),
    biggestLoss: Math.min(0, cents(Number(t?.worst ?? 0))),
    games: games.map((g) => ({ gameType: g.game_type, hands: Number(g.hands), net: cents(Number(g.net)) })),
  };
}

/** Cap how many saved histories one request loads (newest first). */
const PREFLOP_HAND_LIMIT = 5000;

/**
 * VPIP, PFR, 3-bet and 4-bet from stored structured history.
 * Incomplete records and hands from before structured history are skipped.
 * Only rates and counts leave this function — player ids stay on the server.
 */
export async function myPreflopRates(memberId: string, days: number): Promise<PreflopSummary> {
  const since = days > 0 ? new Date(Date.now() - days * 86_400_000).toISOString() : null;
  const rows = await sql<{ history_json: string | null }>(
    `select r.history_json
     from member_fees m
     join hand_records r on r.hand_fee_id = m.hand_fee_id
     where m.member_id = $1
       and ($2::timestamptz is null or m.created_at >= $2::timestamptz)
     order by m.hand_fee_id desc
     limit $3`,
    [memberId, since, PREFLOP_HAND_LIMIT],
  );
  const hands = rows.map((row) => parseHistoryForStats(row.history_json));
  return summarizePreflop(hands, memberId);
}

export type NotableHand = {
  id: string;
  at: string;
  net: number;
  cards: string[];
  gameType: string;
};

/** Street numbers, a game filter, and the best and worst hands of the last three months. */
export async function myStreetStats(memberId: string, days: number, gameType?: string) {
  const since = days > 0 ? new Date(Date.now() - days * 86_400_000).toISOString() : null;
  const rows = await sql<{
    history_json: string | null;
    players_json: string | null;
    net: string;
    button: number;
  }>(
    `select r.history_json, r.players_json, m.net, r.button
     from member_fees m
     join hand_fees f on f.id = m.hand_fee_id
     join hand_records r on r.hand_fee_id = m.hand_fee_id
     where m.member_id = $1
       and ($2::timestamptz is null or m.created_at >= $2::timestamptz)
       and ($3::text is null or f.game_type = $3)
     order by m.hand_fee_id desc
     limit $4`,
    [memberId, since, gameType || null, PREFLOP_HAND_LIMIT],
  );
  const hands = rows.map((row) => {
    const parsed = parseHistoryForStats(row.history_json);
    let players: Array<{ memberId: string; folded: boolean }> = [];
    try {
      players = JSON.parse(row.players_json || "[]") as Array<{ memberId: string; folded: boolean }>;
    } catch {
      players = [];
    }
    const live = players.filter((p) => !p.folded);
    const me = players.find((p) => p.memberId === memberId);
    return {
      ...parsed,
      net: Number(row.net) || 0,
      sawShowdown: Boolean(me && !me.folded && live.length > 1),
      button: Number(row.button) || 0,
    };
  });
  const streets: StreetSummary = summarizeStreets(hands, memberId);
  const preflop = summarizePreflop(hands, memberId);
  const sinceBest = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const notableSql = (order: "desc" | "asc", sign: ">" | "<") =>
    sql<{
      id: string;
      created_at: Date | string;
      net: string;
      players_json: string | null;
      game_type: string;
    }>(
      `select f.id::text as id, m.created_at, m.net, r.players_json, f.game_type
       from member_fees m
       join hand_fees f on f.id = m.hand_fee_id
       left join hand_records r on r.hand_fee_id = m.hand_fee_id
       where m.member_id = $1 and m.created_at >= $2::timestamptz
         and ($3::text is null or f.game_type = $3)
         and m.net ${sign} 0
       order by m.net ${order}
       limit 3`,
      [memberId, sinceBest, gameType || null],
    );
  const [bestRows, worstRows] = await Promise.all([notableSql("desc", ">"), notableSql("asc", "<")]);
  const pack = (row: (typeof bestRows)[number]): NotableHand => {
    let cards: string[] = [];
    try {
      const players = JSON.parse(row.players_json || "[]") as Array<{ memberId: string; cards: string[] }>;
      cards = players.find((p) => p.memberId === memberId)?.cards ?? [];
    } catch {
      cards = [];
    }
    return {
      id: String(row.id),
      at: new Date(row.created_at).toISOString(),
      net: cents(Number(row.net) || 0),
      cards,
      gameType: row.game_type,
    };
  };
  return {
    streets,
    preflop,
    best: bestRows.map(pack),
    worst: worstRows.map(pack),
  };
}
