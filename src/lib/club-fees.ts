import { sql } from "./db";
import type { EngineState } from "./poker/engine";

/**
 * ClubGG-style club money records (play chips, for practice).
 * Every finished cash hand keeps its rake ("fee") and how much of that fee each
 * player paid, in proportion to what they put in the pot, plus their win or loss.
 * Club Data, Club Admin and the Members list read from these records.
 */

const cents = (n: number) => Math.round(n * 100) / 100;

export type MemberShare = { memberId: string; fee: number; net: number };

/** Split one hand's fee between the players who put chips in, and work out their win/loss. */
export function splitHandFees(state: EngineState): {
  pot: number;
  rake: number;
  jackpot: number;
  shares: MemberShare[];
} {
  const rake = cents(state.result?.rake || 0);
  const jackpot = cents(state.result?.bbjpFee || 0);
  const fee = cents(rake + jackpot);
  const seats = (state.seats || []).filter((s) => (s.contributed || 0) > 0);
  const pot = cents(seats.reduce((a, s) => a + (s.contributed || 0), 0));
  const won = new Map<number, number>();
  for (const w of state.result?.winners || []) won.set(w.seat, (won.get(w.seat) || 0) + w.amount);

  const shares: MemberShare[] = [];
  let given = 0;
  seats.forEach((s, i) => {
    const part =
      i === seats.length - 1 ? cents(fee - given) : pot > 0 ? cents((fee * s.contributed) / pot) : 0;
    given = cents(given + part);
    if (!s.memberId) return; // a seat with no club member behind it
    shares.push({
      memberId: s.memberId,
      fee: Math.max(0, part),
      net: cents((won.get(s.seat) || 0) - s.contributed),
    });
  });
  return { pot, rake, jackpot, shares };
}

/** Save one finished cash hand (tournament tables are skipped). Never breaks play. */
export async function recordHandFees(tableId: string, clubId: string, state: EngineState) {
  try {
    if (!state?.result || !Array.isArray(state.seats)) return;
    const { pot, rake, jackpot, shares } = splitHandFees(state);
    if (pot <= 0) return;
    const [row] = await sql<{ id: string }>(
      `insert into hand_fees (club_id, table_id, hand_no, game_type, title, sb, bb, buyin, pot, rake, jackpot)
       select $1, t.id, $3, t.game_type, t.title, t.sb, t.bb, t.buyin_max, $4, $5, $6
       from cash_tables t
       where t.id = $2 and t.format <> 'tournament' and t.tournament_id is null
       on conflict (table_id, hand_no) do nothing
       returning id`,
      [clubId, tableId, state.handNo, pot, rake, jackpot],
    );
    if (!row) return;
    for (const s of shares) {
      await sql(
        `insert into member_fees (hand_fee_id, club_id, member_id, fee, net)
         values ($1, $2, $3, $4, $5)
         on conflict do nothing`,
        [row.id, clubId, s.memberId, s.fee, s.net],
      );
    }
  } catch (error) {
    console.error("recordHandFees", error);
  }
}

/** ClubGG's game groups on the Club Admin page. */
export const GAME_GROUPS = ["NLH", "PLO", "6+", "AoF", "OFC", "SNG", "MTT"] as const;
export type GameGroup = (typeof GAME_GROUPS)[number];

export function gameGroup(gameType: string): GameGroup {
  if (gameType.startsWith("AOF")) return "AoF";
  if (gameType.startsWith("OFC")) return "OFC";
  if (gameType === "SHORT_DECK") return "6+";
  if (gameType.startsWith("PLO")) return "PLO";
  return "NLH";
}

/** The short label on the coloured strip of a game card (NLH, PLO, PLO5 …). */
export function gameTag(gameType: string): string {
  switch (gameType) {
    case "SHORT_DECK":
      return "6+";
    case "PLO_HILO":
      return "PLO8";
    case "AOF_NLH":
    case "AOF_PLO":
      return "AoF";
    case "BOMB_NLH":
      return "NLH";
    case "OFC_PINEAPPLE":
    case "OFC_JOKER_ULTIMATE":
      return "OFC";
    default:
      return gameType;
  }
}

const DAY_MS = 86_400_000;

/** "YYYY-MM-DD" in UTC. */
export function utcDay(d: Date) {
  return d.toISOString().slice(0, 10);
}

export type ClubDataGame = {
  tableId: string;
  title: string;
  gameType: string;
  tag: string;
  sb: number;
  bb: number;
  buyin: number;
  hands: number;
  fee: number;
  pnl: number;
  startedAt: string;
  running: boolean;
};

/**
 * Club Data: the games played in a date range (UTC), day by day.
 * days = 1, 7 or 14, ending on `end` (YYYY-MM-DD, default today).
 * Profit & Loss is the players' total win/loss — minus the fees, like ClubGG.
 */
export async function clubData(clubId: string, days: number, end?: string) {
  const span = [1, 7, 14].includes(days) ? days : 1;
  const endDay = /^\d{4}-\d{2}-\d{2}$/.test(end || "") ? end! : utcDay(new Date());
  const to = new Date(`${endDay}T00:00:00Z`).getTime() + DAY_MS;
  const from = to - span * DAY_MS;
  const rows = await sql<{
    day: string;
    table_id: string;
    title: string;
    game_type: string;
    sb: string;
    bb: string;
    buyin: string;
    hands: string;
    fee: string;
    started: Date | string;
    running: boolean;
  }>(
    `select to_char(h.created_at at time zone 'UTC', 'YYYY-MM-DD') as day,
            h.table_id, max(h.title) as title, max(h.game_type) as game_type,
            max(h.sb) as sb, max(h.bb) as bb, max(h.buyin) as buyin,
            count(*) as hands, coalesce(sum(h.rake + h.jackpot), 0) as fee,
            min(h.created_at) as started,
            coalesce(bool_or(t.status = 'open'), false) as running
     from hand_fees h
     left join cash_tables t on t.id = h.table_id
     where h.club_id = $1 and h.created_at >= $2 and h.created_at < $3
     group by 1, h.table_id
     order by 1 desc, min(h.created_at)`,
    [clubId, new Date(from), new Date(to)],
  );
  const nets = await sql<{ day: string; table_id: string; net: string }>(
    `select to_char(h.created_at at time zone 'UTC', 'YYYY-MM-DD') as day, h.table_id,
            coalesce(sum(m.net), 0) as net
     from hand_fees h join member_fees m on m.hand_fee_id = h.id
     where h.club_id = $1 and h.created_at >= $2 and h.created_at < $3
     group by 1, h.table_id`,
    [clubId, new Date(from), new Date(to)],
  );
  const netOf = new Map(nets.map((n) => [`${n.day}|${n.table_id}`, Number(n.net)]));
  const byDay = new Map<string, ClubDataGame[]>();
  let fee = 0;
  let pnl = 0;
  for (const r of rows) {
    const game: ClubDataGame = {
      tableId: r.table_id,
      title: r.title,
      gameType: r.game_type,
      tag: gameTag(r.game_type),
      sb: Number(r.sb),
      bb: Number(r.bb),
      buyin: Number(r.buyin),
      hands: Number(r.hands),
      fee: cents(Number(r.fee)),
      pnl: cents(netOf.get(`${r.day}|${r.table_id}`) || 0),
      startedAt: new Date(r.started).toISOString(),
      running: Boolean(r.running),
    };
    fee += game.fee;
    pnl += game.pnl;
    const list = byDay.get(r.day) ?? [];
    list.push(game);
    byDay.set(r.day, list);
  }
  return {
    from: utcDay(new Date(from)),
    to: endDay,
    days: span,
    games: rows.length,
    fee: cents(fee),
    pnl: cents(pnl),
    byDay: [...byDay.entries()].map(([day, games]) => ({ day, games })),
  };
}

export type GroupStats = { games: number; hands: number; fee: number; jackpot: number; revenue: number };

/** Club Admin: all-time totals for each game group, and the date the club opened. */
export async function clubAdminStats(clubId: string) {
  const rows = await sql<{ game_type: string; games: string; hands: string; rake: string; jackpot: string }>(
    `select game_type, count(distinct table_id) as games, count(*) as hands,
            coalesce(sum(rake), 0) as rake, coalesce(sum(jackpot), 0) as jackpot
     from hand_fees where club_id = $1 group by game_type`,
    [clubId],
  );
  const groups = Object.fromEntries(
    GAME_GROUPS.map((g) => [g, { games: 0, hands: 0, fee: 0, jackpot: 0, revenue: 0 } as GroupStats]),
  ) as Record<GameGroup, GroupStats>;
  for (const r of rows) {
    const g = groups[gameGroup(r.game_type)];
    g.games += Number(r.games);
    g.hands += Number(r.hands);
    g.fee = cents(g.fee + Number(r.rake) + Number(r.jackpot));
    g.jackpot = cents(g.jackpot + Number(r.jackpot));
    g.revenue = cents(g.revenue + Number(r.rake));
  }
  const tours = await sql<{ kind: string; games: string; fee: string }>(
    `select t.kind, count(distinct t.id) as games,
            coalesce(sum(case when e.member_id is not null then t.fee else 0 end), 0) as fee
     from tournaments t
     left join tournament_entries e on e.tournament_id = t.id
     where t.club_id = $1 and t.status <> 'scheduled' and t.status <> 'cancelled'
     group by t.kind`,
    [clubId],
  );
  for (const t of tours) {
    const g = groups[t.kind === "mtt" ? "MTT" : "SNG"];
    g.games += Number(t.games);
    g.fee = cents(g.fee + Number(t.fee));
    g.revenue = cents(g.revenue + Number(t.fee));
  }
  const [club] = await sql<{ created_at: Date | string }>(`select created_at from clubs where id = $1`, [clubId]);
  return {
    joinDate: club ? utcDay(new Date(club.created_at)) : null,
    groups,
  };
}

/** Each member's total fee and win/loss in a club (all time), for the Members list. */
export async function memberFeeTotals(clubId: string) {
  const rows = await sql<{ member_id: string; fee: string; net: string; hands: string }>(
    `select member_id, coalesce(sum(fee), 0) as fee, coalesce(sum(net), 0) as net, count(*) as hands
     from member_fees where club_id = $1 group by member_id`,
    [clubId],
  );
  return new Map(
    rows.map((r) => [r.member_id, { fee: cents(Number(r.fee)), net: cents(Number(r.net)), hands: Number(r.hands) }]),
  );
}
