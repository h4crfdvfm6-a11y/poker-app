import { sql } from "./db";
import { GAME_GROUPS, gameTag, type GameGroup } from "./game-groups";

/**
 * Lists of games. Hand History shows a player their own games, and Game Data
 * shows the club's games with their results. Nothing here ever returns another
 * player's cards, a member id, or which players are bots.
 */

const cents = (n: number) => Math.round(n * 100) / 100;
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

/** One list screen holds this many games. */
export const GAMES_PAGE = 20;
/** Cash hands at the same table with a longer break than this are two games. */
export const GAME_BREAK_HOURS = 3;

export function readGroup(value: string | null | undefined): GameGroup | null {
  return GAME_GROUPS.find((g) => g === value) ?? null;
}

export function readOffset(value: string | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isInteger(n) && n > 0 && n <= 100_000 ? n : 0;
}

/** The same groups as gameGroup(), for use inside a query. */
const cashGroup = (col: string) => `case when ${col} like 'AOF%' then 'AoF' when ${col} like 'OFC%' then 'OFC'
  when ${col} = 'SHORT_DECK' then '6+' when ${col} like 'PLO%' then 'PLO' else 'NLH' end`;
const tourneyGroup = `case when t.kind = 'spin' or t.max_players <= 9 then 'SNG' else 'MTT' end`;
const rebuys = `(select count(*) from tournament_rebuys r
  where r.tournament_id = e.tournament_id and r.member_id = e.member_id)`;
/** Stopped by the club while this player was still in: no place, but a finish time. */
const wasStopped = `(t.status = 'cancelled' and e.finish_place is null and e.busted_at is not null)`;

export type MyGame = {
  key: string;
  kind: "cash" | "tournament";
  group: GameGroup;
  tag: string;
  title: string;
  /** cash games */
  sb: number;
  bb: number;
  hands: number;
  /** first and last hand, to open this game's hands */
  from: string | null;
  to: string | null;
  tableId: string | null;
  /** tournaments */
  buyIn: number;
  fee: number;
  rebuys: number;
  place: number | null;
  players: number;
  stopped: boolean;
  at: string;
  net: number;
};

/** A player's own games, newest first. */
export async function myGames(memberId: string, group: GameGroup | null, offset = 0, limit = GAMES_PAGE) {
  const rows = await sql<{
    key: string;
    kind: "cash" | "tournament";
    grp: GameGroup;
    game_type: string;
    title: string;
    sb: string;
    bb: string;
    hands: string;
    from_id: string | null;
    to_id: string | null;
    table_id: string | null;
    buy_in: string;
    fee: string;
    rebuys: string;
    place: number | null;
    players: string;
    stopped: boolean;
    at: Date | string;
    net: string;
  }>(
    `with mine as (
       select f.id, f.table_id, f.game_type, f.title, f.sb, f.bb, f.created_at, m.net,
              case when f.created_at - lag(f.created_at) over (partition by f.table_id order by f.id)
                        <= interval '${GAME_BREAK_HOURS} hours' then 0 else 1 end as starts
       from member_fees m join hand_fees f on f.id = m.hand_fee_id
       where m.member_id = $1 and m.club_id = (select club_id from members where id = $1)
     ), parts as (
       select *, sum(starts) over (partition by table_id order by id) as part from mine
     ), games as (
       select 'c' || min(id) as key, 'cash' as kind, ${cashGroup("max(game_type)")} as grp,
              max(game_type) as game_type, (array_agg(title order by id desc))[1] as title,
              (array_agg(sb order by id desc))[1] as sb, (array_agg(bb order by id desc))[1] as bb,
              count(*) as hands, min(id) as from_id, max(id) as to_id, table_id,
              0::numeric as buy_in, 0::numeric as fee, 0::bigint as rebuys, null::int as place, 0::bigint as players,
              false as stopped, max(created_at) as at, sum(net) as net
       from parts group by table_id, part
       union all
       select 't' || t.id, 'tournament', ${tourneyGroup}, t.game_type, t.title, 0, 0, 0, null, null, null,
              t.buy_in, t.fee, ${rebuys}, e.finish_place,
              (select count(*) from tournament_entries x where x.tournament_id = t.id),
              ${wasStopped}, coalesce(e.busted_at, e.registered_at),
              e.prize + e.bounties_won - (t.buy_in + t.fee) * (1 + ${rebuys})
       from tournament_entries e join tournaments t on t.id = e.tournament_id
       where e.member_id = $1 and (e.finish_place is not null or t.status = 'finished' or ${wasStopped})
     )
     select * from games where ($2::text is null or grp = $2)
     order by at desc, key desc offset $3 limit $4`,
    [memberId, group, offset, limit + 1],
  );
  const games = rows.slice(0, limit).map(
    (r): MyGame => ({
      key: r.key,
      kind: r.kind,
      group: r.grp,
      tag: r.kind === "cash" ? gameTag(r.game_type) : r.grp,
      title: r.title,
      sb: Number(r.sb),
      bb: Number(r.bb),
      hands: Number(r.hands),
      from: r.from_id == null ? null : String(r.from_id),
      to: r.to_id == null ? null : String(r.to_id),
      tableId: r.table_id,
      buyIn: Number(r.buy_in),
      fee: Number(r.fee),
      rebuys: Number(r.rebuys),
      place: r.place == null ? null : Number(r.place),
      players: Number(r.players),
      stopped: r.stopped,
      at: iso(r.at)!,
      net: cents(Number(r.net)),
    }),
  );
  return { games, more: rows.length > limit };
}

export type ClubGame = {
  id: string;
  kind: "cash" | "tournament";
  group: GameGroup;
  tag: string;
  title: string;
  running: boolean;
  stopped: boolean;
  sb: number;
  bb: number;
  buyIn: number;
  fee: number;
  /** start time while it is being played, end time after */
  at: string;
};

export type Viewer = { memberId: string | null; clubId: string; admin: boolean };

/** A private table is only listed for the club's admins and players who played there. */
const mayList = `($3::boolean or not c.is_private or exists (
  select 1 from hand_fees f join member_fees m on m.hand_fee_id = f.id
  where f.table_id = c.id and m.member_id = $2))`;

/** The club's games: the ones being played first, then the latest to end. */
export async function clubGames(v: Viewer, group: GameGroup | null, offset = 0, limit = GAMES_PAGE) {
  const rows = await sql<{
    id: string;
    kind: "cash" | "tournament";
    grp: GameGroup;
    game_type: string;
    title: string;
    running: boolean;
    stopped: boolean;
    sb: string;
    bb: string;
    buy_in: string;
    fee: string;
    at: Date | string;
  }>(
    `with games as (
       select c.id, 'cash' as kind, ${cashGroup("c.game_type")} as grp, c.game_type, c.title,
              c.status = 'open' as running, false as stopped, c.sb, c.bb, 0::numeric as buy_in, 0::numeric as fee,
              case when c.status = 'open' then c.created_at else last.created_at end as at
       from cash_tables c
       left join lateral (
         select f.created_at from hand_fees f where f.table_id = c.id order by f.hand_no desc limit 1
       ) last on true
       where c.club_id = $1 and coalesce(c.format, 'ring') <> 'tournament' and c.tournament_id is null
         and (c.status = 'open' or (c.status = 'closed' and last.created_at is not null))
         and ${mayList}
       union all
       select t.id, 'tournament', ${tourneyGroup}, t.game_type, t.title, t.status = 'running',
              t.status = 'cancelled', 0, 0, t.buy_in, t.fee,
              case when t.status = 'running' then coalesce(ft.created_at, t.created_at)
                   else coalesce(ended.at, t.created_at) end
       from tournaments t
       left join cash_tables ft on ft.id = t.table_id
       left join lateral (
         select max(e.busted_at) as at from tournament_entries e where e.tournament_id = t.id
       ) ended on true
       where t.club_id = $1 and (t.status in ('running', 'finished')
         or (t.status = 'cancelled' and exists (
           select 1 from tournament_entries e where e.tournament_id = t.id and ${wasStopped})))
     )
     select * from games where ($4::text is null or grp = $4)
     order by running desc, at desc, id desc offset $5 limit $6`,
    [v.clubId, v.memberId, v.admin, group, offset, limit + 1],
  );
  const games = rows.slice(0, limit).map(
    (r): ClubGame => ({
      id: r.id,
      kind: r.kind,
      group: r.grp,
      tag: r.kind === "cash" ? gameTag(r.game_type) : r.grp,
      title: r.title,
      running: r.running,
      stopped: r.stopped,
      sb: Number(r.sb),
      bb: Number(r.bb),
      buyIn: Number(r.buy_in),
      fee: Number(r.fee),
      at: iso(r.at)!,
    }),
  );
  return { games, more: rows.length > limit };
}

export type CashResult = {
  kind: "cash";
  hands: number;
  mine: { hands: number; net: number } | null;
  /** only for the club's owner and managers */
  players: Array<{ name: string; hands: number; net: number; me: boolean }> | null;
};
export type TournamentResultView = {
  kind: "tournament";
  prizePool: number;
  players: number;
  left: number;
  places: Array<{ place: number; name: string; prize: number; bounties: number; me: boolean }>;
  /** what the viewer got back when the club stopped it */
  gotBack: number | null;
};

/** The result of one game of the viewer's club, or null when they may not see it. */
export async function gameResult(v: Viewer, id: string): Promise<CashResult | TournamentResultView | null> {
  const [t] = await sql<{ prize_pool: string }>(
    `select t.prize_pool from tournaments t where t.id = $1 and t.club_id = $2
       and (t.status in ('running', 'finished') or (t.status = 'cancelled' and exists (
         select 1 from tournament_entries e where e.tournament_id = t.id and ${wasStopped})))`,
    [id, v.clubId],
  );
  if (t) {
    const rows = await sql<{
      member_id: string;
      name: string;
      place: number | null;
      prize: string;
      bounties: string;
      stopped: boolean;
    }>(
      `select e.member_id, m.display_name as name, e.finish_place as place, e.prize, e.bounties_won as bounties,
              ${wasStopped} as stopped
       from tournament_entries e join members m on m.id = e.member_id join tournaments t on t.id = e.tournament_id
       where e.tournament_id = $1 order by e.finish_place nulls last`,
      [id],
    );
    const mine = rows.find((r) => r.member_id === v.memberId);
    return {
      kind: "tournament",
      prizePool: Number(t.prize_pool),
      players: rows.length,
      left: rows.filter((r) => r.place == null).length,
      places: rows
        .filter((r) => r.place != null)
        .map((r) => ({
          place: Number(r.place),
          name: r.name,
          prize: Number(r.prize),
          bounties: Number(r.bounties),
          me: r.member_id === v.memberId,
        })),
      gotBack: mine?.stopped ? Number(mine.prize) : null,
    };
  }

  const [c] = await sql(
    `select 1 from cash_tables c where c.id = $4 and c.club_id = $1 and c.status in ('open', 'closed')
       and coalesce(c.format, 'ring') <> 'tournament' and c.tournament_id is null and ${mayList}`,
    [v.clubId, v.memberId, v.admin, id],
  );
  if (!c) return null;
  const [n] = await sql<{ hands: string }>("select count(*) as hands from hand_fees where table_id = $1", [id]);
  // a normal player's query only ever reads their own rows
  const rows = await sql<{ member_id: string; name: string; hands: string; net: string }>(
    `select m.member_id, coalesce(max(p.display_name), '') as name, count(*) as hands, sum(m.net) as net
     from hand_fees f join member_fees m on m.hand_fee_id = f.id left join members p on p.id = m.member_id
     where f.table_id = $1 and ($2::boolean or m.member_id = $3)
     group by m.member_id order by sum(m.net) desc`,
    [id, v.admin, v.memberId],
  );
  const line = (r: (typeof rows)[number]) => ({ hands: Number(r.hands), net: cents(Number(r.net)) });
  const mine = rows.find((r) => r.member_id === v.memberId);
  return {
    kind: "cash",
    hands: Number(n?.hands ?? 0),
    mine: mine ? line(mine) : null,
    players: v.admin ? rows.map((r) => ({ name: r.name, ...line(r), me: r.member_id === v.memberId })) : null,
  };
}
