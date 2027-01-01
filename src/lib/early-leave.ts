import { num } from "./club";
import { sql, type SqlFn } from "./db";
import { readManyOptions, readOptions } from "./option-store";
import { optionDefs } from "./play-options";
import { isAllInOrFold, isGameType, isOfc } from "./poker/variants";
import { EARLY_HANDS, EARLY_WAIT_MINUTES } from "./table-rules";

/**
 * Cash tables where leaving before 10 hands means a 5 minute wait ("Wait after
 * leaving early" in play-options.ts). The owner asked for it on 1 January 2027.
 * Off by default, and never in All-in or Fold or Open Face.
 *
 * Nothing extra is saved. The chip records say when a player sat down and left,
 * and the saved hands say how many they were dealt. Leaving is never blocked:
 * only sitting down again at the same game and blinds in this club is.
 *
 * It doesn't count when the table wasn't playing (no hand finished there in the
 * last 3 minutes), when a player lost everything, or when the club closes the table.
 */
const QUIET_MINUTES = 3;

/**
 * How many more hands were needed when leaving at `at` (null = asking now, still
 * seated). 0 = free to go. Times stay as the database's own text, so nothing is rounded.
 *
 * While asking, the hand being played counts too: the player is in it, and it is
 * finished before they can leave. What happened at the table after `at` never
 * matters, so nobody gets a wait they weren't warned about.
 */
async function handsShort(q: SqlFn, table: { id: string; club_id: string }, memberId: string, at: string | null) {
  const [sat] = await q<{ at: string }>(
    `select created_at::text as at from chip_ledger
     where member_id = $1 and reason = $2 and created_at <= coalesce($3::timestamptz, now())
     order by chip_ledger.created_at desc limit 1`,
    [memberId, `table_buyin:${table.id}`, at],
  );
  if (!sat) return 0;
  const current = at ? null : await unsavedHand(q, table.id, memberId);
  // club_id is there for the index on (club_id, created_at)
  const [live] = await q<{ playing: boolean }>(
    `select exists (select 1 from hand_fees where club_id = $1 and table_id = $2
       and created_at > coalesce($3::timestamptz, now()) - make_interval(mins => ${QUIET_MINUTES})
       and created_at <= coalesce($3::timestamptz, now())) as playing`,
    [table.club_id, table.id, at],
  );
  if (!live?.playing && !current) return 0;
  // only hands with this player in them, and they can't be dealt one after leaving: no end time needed
  const [row] = await q<{ n: string | number }>(
    `select count(*) as n from (
       select 1 from hand_fees f join hand_records r on r.hand_fee_id = f.id
       where f.club_id = $1 and f.table_id = $2 and f.created_at >= $3::timestamptz
         and r.players_json::jsonb @> $4::jsonb
       limit ${EARLY_HANDS}) h`,
    [table.club_id, table.id, sat.at, JSON.stringify([{ memberId }])],
  );
  return Math.max(0, EARLY_HANDS - Number(row?.n ?? 0) - (current?.dealtIn ? 1 : 0));
}

/** The hand at the table that isn't in the saved hands yet, and whether this player was dealt in. */
async function unsavedHand(q: SqlFn, tableId: string, memberId: string) {
  const [row] = await q<{ state_json: string }>(
    `select r.state_json from table_runtime r
     where r.table_id = $1 and (r.phase = 'hand' or (r.phase = 'showdown' and r.settled_hand_no <> r.hand_no))
       and not exists (select 1 from hand_fees f where f.table_id = r.table_id and f.hand_no = r.hand_no)`,
    [tableId],
  );
  if (!row?.state_json || row.state_json === "{}") return null;
  const state = JSON.parse(row.state_json) as { seats?: Array<{ memberId?: string; hole?: unknown[] }> };
  return { dealtIn: Boolean(state.seats?.some((s) => s.memberId === memberId && s.hole?.length)) };
}

const ruled = (gameType: string) => !(isGameType(gameType) && (isAllInOrFold(gameType) || isOfc(gameType)));

/** For the Leave question: hands still to play before leaving is free. 0 = no wait. */
export async function handsBeforeLeaving(tableId: string, memberId: string): Promise<number> {
  const [table] = await sql<{ id: string; club_id: string; game_type: string | null }>(
    `select t.id, t.club_id, t.game_type from cash_tables t join table_seats s on s.table_id = t.id
     where t.id = $1 and s.member_id = $2 and not s.is_bot and t.status = 'open'
       and coalesce(t.format, 'ring') <> 'tournament'`,
    [tableId, memberId],
  );
  if (!table || !ruled(table.game_type || "NLH")) return 0;
  if ((await readOptions("table", tableId)).earlyLeave !== true) return 0;
  return handsShort(sql, table, memberId, null);
}

/** Seconds before this player can sit down at this table, after leaving the same game and blinds early. */
export async function earlyLeaveWait(tableId: string, memberId: string, q: SqlFn = sql): Promise<number> {
  const left = await q<{ id: string; club_id: string; game_type: string | null; at: string; seconds: string | number }>(
    `select t.id, t.club_id, t.game_type, l.created_at::text as at,
            extract(epoch from l.created_at + make_interval(mins => ${EARLY_WAIT_MINUTES}) - now()) as seconds
     from chip_ledger l
     join cash_tables t on t.id = substr(l.reason, length('table_cashout:') + 1)
     join cash_tables here on here.id = $2
     where l.member_id = $1 and l.reason like 'table\\_cashout:%' and l.created_at > now() - make_interval(mins => ${EARLY_WAIT_MINUTES})
       and t.club_id = here.club_id and t.sb = here.sb and t.bb = here.bb
       and coalesce(t.game_type, 'NLH') = coalesce(here.game_type, 'NLH')
       and coalesce(t.format, 'ring') <> 'tournament' and coalesce(here.format, 'ring') <> 'tournament'
     order by l.created_at desc`,
    [memberId, tableId],
  );
  if (!left.length) return 0;
  const options = await readManyOptions("table", left.map((t) => t.id), optionDefs("table"), q);
  for (const t of left) {
    if (options.get(t.id)?.earlyLeave !== true || !ruled(t.game_type || "NLH")) continue;
    if ((await handsShort(q, t, memberId, t.at)) > 0) return Math.max(1, Math.ceil(num(t.seconds)));
  }
  return 0;
}

/** Refuse to sit down while the wait runs. */
export async function checkEarlyLeave(tableId: string, memberId: string, q: SqlFn = sql) {
  const seconds = await earlyLeaveWait(tableId, memberId, q);
  if (!seconds) return;
  const minutes = Math.ceil(seconds / 60);
  throw new Error(
    `You left a table with these blinds before ${EARLY_HANDS} hands. You can sit here in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
  );
}
