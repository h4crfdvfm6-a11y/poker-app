import { closeTable } from "./club";
import { sql, withTransaction } from "./db";
import { readManyOptions, readOptions } from "./option-store";

/**
 * Cash tables with a table length ("Table length" in play-options.ts).
 *
 * When the time is up no new hand is dealt. The hand being played is finished and
 * settled, then the table closes the same way as when an admin closes it: every
 * player's chips go back to their club balance and the bots' chips to the bot fund.
 * All times are the database's clock, so every phone and server agrees.
 */

/** Same pause as before a new deal, so everyone sees who won the last hand. */
const RESULT_PAUSE_MS = 3000;

/** True when this table should deal no more hands. */
export async function tableTimeUp(tableId: string): Promise<boolean> {
  const options = await readOptions("table", tableId);
  const hours = Number(options.tableHours) || 0;
  if (hours <= 0) return false;
  const [row] = await sql<{ up: boolean; people: string | number }>(
    `select now() >= t.created_at + make_interval(secs => $2::float8) as up,
            (select count(*) from table_seats s
             where s.table_id = t.id and s.member_id is not null and not s.is_bot) as people
     from cash_tables t
     where t.id = $1 and coalesce(t.format, 'ring') <> 'tournament'`,
    [tableId, hours * 3600],
  );
  if (!row?.up) return false;
  return !(options.autoExtend === true && Number(row.people) >= 2);
}

/** Close the table if its time is up and no hand is being played. True when it was closed. */
export async function closeIfTimeUp(tableId: string): Promise<boolean> {
  if (!(await tableTimeUp(tableId))) return false;
  const people = await withTransaction(async (q) => {
    const [open] = await q("select 1 from cash_tables where id = $1 and status = 'open' for update", [tableId]);
    if (!open) return null;
    const [hand] = await q<{ phase: string; hand_no: number; settled_hand_no: number; state_json: string }>(
      "select phase, hand_no, settled_hand_no, state_json from table_runtime where table_id = $1 for update",
      [tableId],
    );
    if (hand?.phase === "hand") return null;
    if (hand?.phase === "showdown") {
      if (hand.settled_hand_no !== hand.hand_no) return null;
      const { endedAt } = JSON.parse(hand.state_json || "{}") as { endedAt?: number | null };
      if (endedAt && Date.now() - endedAt <= RESULT_PAUSE_MS) return null;
    }
    // a deal another phone is preparing right now is for the old version, so it can't be saved
    await q("update table_runtime set version = version + 1 where table_id = $1", [tableId]);
    return q<{ member_id: string }>(
      "select member_id from table_seats where table_id = $1 and member_id is not null and not is_bot",
      [tableId],
    );
  });
  if (!people) return false;
  const { recordLeave } = await import("./seat-presence");
  for (const p of people) await recordLeave(tableId, p.member_id, "ended").catch(() => undefined);
  await closeTable(tableId);
  return true;
}

/**
 * Tables nobody is looking at: called from the lobby in the background. Also
 * finishes paying a table whose closing was cut short (a server that stopped).
 */
export async function closeEndedTables(clubId: string): Promise<number> {
  const tables = await sql<{ id: string; status: string }>(
    `select t.id, t.status from cash_tables t
     where t.club_id = $1 and coalesce(t.format, 'ring') <> 'tournament'
       and (t.status = 'open'
         or (t.status = 'closed'
           and exists (select 1 from table_seats s where s.table_id = t.id and s.member_id is not null)
           and exists (select 1 from table_runtime r
                       where r.table_id = t.id and r.updated_at < now() - interval '60 seconds')))`,
    [clubId],
  );
  const options = await readManyOptions("table", tables.map((t) => t.id));
  let closed = 0;
  for (const t of tables) {
    if (!(Number(options.get(t.id)?.tableHours) > 0)) continue;
    if (t.status === "closed") await closeTable(t.id);
    else if (!(await closeIfTimeUp(t.id))) continue;
    closed += 1;
  }
  return closed;
}
