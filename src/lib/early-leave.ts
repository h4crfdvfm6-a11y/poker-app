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

/** Hands this player was dealt here since they sat down. Stops counting at 10. */
async function handsSince(q: SqlFn, tableId: string, memberId: string, since: Date | string) {
  const [row] = await q<{ n: string | number }>(
    `select count(*) as n from (
       select 1 from hand_fees f join hand_records r on r.hand_fee_id = f.id
       where f.table_id = $1 and f.created_at >= $2::timestamptz and r.players_json::jsonb @> $3::jsonb
       limit ${EARLY_HANDS}) h`,
    [tableId, new Date(since).toISOString(), JSON.stringify([{ memberId }])],
  );
  return Number(row?.n ?? 0);
}

/** How many more hands were needed when leaving at `at` (null = now). 0 = free to go. */
async function handsShort(q: SqlFn, tableId: string, memberId: string, at: Date | string | null) {
  const when = at ? new Date(at).toISOString() : null;
  const [sat] = await q<{ created_at: Date | string }>(
    `select created_at from chip_ledger
     where member_id = $1 and reason = $2 and created_at <= coalesce($3::timestamptz, now())
     order by created_at desc limit 1`,
    [memberId, `table_buyin:${tableId}`, when],
  );
  if (!sat) return 0;
  const [live] = await q<{ playing: boolean }>(
    `select exists (select 1 from hand_fees where table_id = $1
       and created_at > coalesce($2::timestamptz, now()) - make_interval(mins => ${QUIET_MINUTES})) as playing`,
    [tableId, when],
  );
  if (!live?.playing) return 0;
  return Math.max(0, EARLY_HANDS - (await handsSince(q, tableId, memberId, sat.created_at)));
}

const ruled = (gameType: string) => !(isGameType(gameType) && (isAllInOrFold(gameType) || isOfc(gameType)));

/** For the Leave question: hands still to play before leaving is free. 0 = no wait. */
export async function handsBeforeLeaving(tableId: string, memberId: string): Promise<number> {
  const [table] = await sql<{ game_type: string | null }>(
    `select t.game_type from cash_tables t join table_seats s on s.table_id = t.id
     where t.id = $1 and s.member_id = $2 and not s.is_bot and t.status = 'open'
       and coalesce(t.format, 'ring') <> 'tournament'`,
    [tableId, memberId],
  );
  if (!table || !ruled(table.game_type || "NLH")) return 0;
  if ((await readOptions("table", tableId)).earlyLeave !== true) return 0;
  return handsShort(sql, tableId, memberId, null);
}

/** Seconds before this player can sit down at this table, after leaving the same game and blinds early. */
export async function earlyLeaveWait(tableId: string, memberId: string, q: SqlFn = sql): Promise<number> {
  const left = await q<{ id: string; game_type: string | null; at: Date | string; seconds: string | number }>(
    `select t.id, t.game_type, l.created_at as at,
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
    if ((await handsShort(q, t.id, memberId, t.at)) > 0) return Math.max(1, Math.ceil(num(t.seconds)));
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
