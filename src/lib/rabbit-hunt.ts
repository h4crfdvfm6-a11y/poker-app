import { sql } from "./db";
import { readOptions } from "./option-store";

/**
 * Only the last few hands are offered. Every phone at the table asks about once a
 * second, so this must never look through a table's whole saved history.
 */
const RECENT_HANDS = 20;

type Saved = { v?: number; complete?: boolean; rabbit?: string[][] };

/** No live state/deck is ever returned. Records exist only for finished cash hands. */
async function savedRabbit(tableId: string, memberId: string | null, handNo?: number) {
  if (!memberId || (handNo !== undefined && (!Number.isSafeInteger(handNo) || handNo < 1))) return null;
  if (!(await readOptions("table", tableId)).rabbitHunt) return null;
  const [row] = await sql<{ hand_no: number; history_json: string }>(
    `select f.hand_no, r.history_json
     from hand_records r join hand_fees f on f.id = r.hand_fee_id
     join cash_tables t on t.id = f.table_id and t.club_id = f.club_id
     join members m on m.id = $2 and m.club_id = f.club_id and m.status <> 'removed'
     join member_fees mf on mf.hand_fee_id = f.id and mf.member_id = m.id
     join table_runtime rt on rt.table_id = t.id
     where f.table_id = $1 and coalesce(t.format, 'ring') <> 'tournament'
       and t.tournament_id is null
       and ($3::int is null or f.hand_no = $3)
       and f.hand_no > rt.hand_no - ${RECENT_HANDS}
       and (rt.hand_no > f.hand_no or
            (rt.hand_no = f.hand_no and rt.phase = 'showdown' and rt.settled_hand_no = f.hand_no))
       and r.history_json::jsonb ->> 'complete' = 'true'
       and r.history_json::jsonb -> 'rabbit' is not null
       and exists (select 1 from jsonb_array_elements(r.players_json::jsonb) p
                   where p ->> 'memberId' = $2 and jsonb_array_length(p -> 'cards') > 0)
     order by f.hand_no desc limit 1`,
    [tableId, memberId, handNo ?? null],
  );
  if (!row) return null;
  const saved = JSON.parse(row.history_json) as Saved;
  const boards = saved.rabbit;
  if (saved.v !== 3 || saved.complete !== true || !Array.isArray(boards) ||
      boards.length < 1 || boards.length > 2 ||
      boards.some((b) => !Array.isArray(b) || b.length !== 5 || b.some((c) => !/^[2-9TJQKA][cdhs]$/.test(c)))) return null;
  return { handNo: Number(row.hand_no), boards };
}

/** The regular table poll advertises the hand number, never the unrequested cards. */
export async function rabbitOffer(tableId: string, memberId: string | null) {
  const saved = await savedRabbit(tableId, memberId);
  return saved ? { handNo: saved.handNo } : null;
}

export async function requestRabbit(tableId: string, memberId: string, handNo: number) {
  const saved = await savedRabbit(tableId, memberId, handNo);
  if (!saved) throw new Error("Rabbit hunt is not available for this finished hand");
  return saved;
}
