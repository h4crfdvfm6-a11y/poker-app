import { sql } from "./db";
import { ensurePresenceSchema, playOutHand, processPendingLeaves } from "./seat-presence";
import { closeEndedTables } from "./table-length";

/**
 * A table only moves when somebody's phone asks for it. If every player closes the
 * app during a hand, the hand stops and their chips stay in it until one of them
 * comes back. So anybody who opens the lobby also finishes those hands, in the
 * background: the usual time-outs apply (check if it's free, otherwise fold), the
 * bots play on, and the players who are away get their chips back as usual.
 *
 * Cash tables only. A tournament with nobody watching waits, so that nobody loses
 * blinds while everyone is away.
 */

/** A table with somebody watching changes far more often than this. */
export const STALLED_SECONDS = 60;
/** The same time after which a player who is not seen is taken off a cash table. */
const AWAY_SECONDS = 180;
/** Each phone in the lobby asks every few seconds: one look per club is enough. */
const LOOK_EVERY_MS = 30_000;
/** Work done for one visit. Anything left is picked up by the next one. */
const TABLES_PER_VISIT = 2;
const PLAY_OUT_MS = 20_000;

/** Cash tables where nothing has moved and every person seated has gone. */
export async function stalledTables(clubId: string, limit = TABLES_PER_VISIT): Promise<string[]> {
  await ensurePresenceSchema();
  const rows = await sql<{ id: string }>(
    `select t.id
     from cash_tables t join table_runtime r on r.table_id = t.id
     where t.club_id = $1 and t.status = 'open' and coalesce(t.format, 'ring') <> 'tournament'
       and r.updated_at < now() - make_interval(secs => ${STALLED_SECONDS})
       and exists (select 1 from table_seats s
                   where s.table_id = t.id and s.member_id is not null and not s.is_bot
                     and s.last_seen_at < now() - make_interval(secs => ${AWAY_SECONDS}))
       and not exists (select 1 from table_seats s
                       where s.table_id = t.id and s.member_id is not null and not s.is_bot
                         and s.last_seen_at >= now() - make_interval(secs => ${AWAY_SECONDS}))
     order by r.updated_at
     limit $2`,
    [clubId, limit],
  );
  return rows.map((r) => r.id);
}

/** Finish the hand at each stalled table and give the players who left their chips back. */
export async function finishStalledTables(clubId: string, playOutMs = PLAY_OUT_MS) {
  let finished = 0;
  for (const tableId of await stalledTables(clubId)) {
    // Two phones doing this at once is safe: it is the same as two phones watching the table.
    if (!(await playOutHand(tableId, playOutMs))) continue;
    await processPendingLeaves(tableId);
    finished += 1;
  }
  return finished;
}

const lastLook = new Map<string, number>();
const busy = new Set<string>();

/** True when it is time to look at this club's tables again (on this server). */
export function dueForLook(clubId: string, now = Date.now()) {
  if (busy.has(clubId) || now - (lastLook.get(clubId) ?? -Infinity) < LOOK_EVERY_MS) return false;
  lastLook.set(clubId, now);
  return true;
}

/** Called on a visit to the lobby. `later` runs the work after the answer is sent, so nobody waits. */
export function tidyStalledTables(clubId: string, later: (task: () => Promise<unknown>) => void) {
  if (!dueForLook(clubId)) return;
  busy.add(clubId);
  later(async () => {
    try {
      await finishStalledTables(clubId);
      await closeEndedTables(clubId);
    } finally {
      busy.delete(clubId);
    }
  });
}
