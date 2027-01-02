import type { SqlFn } from "./db";
import { parseHistoryForStats } from "./hand-history";
import { handFlags, isCompleteHand } from "./poker/hand-stats";

export type VpipHand = { handNo: number; savedAt: number; startedAt: number | null; players: Map<string, boolean> };
const LIMIT = 300;
const kept = new Map<string, { completed: number; hands: VpipHand[] }>();

/** Shared bounded history, parsed once per completed hand, rather than once per seat/poll.
 * Call inside the table lock. Cash-out uses fresh=true for its authoritative check. */
export async function loadVpipHands(q: SqlFn, tableId: string, completed: number, fresh = false): Promise<VpipHand[]> {
  const before = fresh ? undefined : kept.get(tableId);
  if (before?.completed === completed) return before.hands;
  const previous = before && before.completed <= completed ? before.hands : [];
  const rows = await q<{ hand_no: number; created_at: Date | string; history_json: string | null }>(
    `select f.hand_no, f.created_at, r.history_json
     from hand_fees f join hand_records r on r.hand_fee_id = f.id
     where f.table_id = $1 and f.hand_no > $2
     order by f.hand_no desc limit $3`,
    [tableId, previous[0]?.handNo ?? 0, LIMIT],
  );
  const added = rows.map((row) => {
    const record = parseHistoryForStats(row.history_json);
    const players = new Map<string, boolean>();
    if (isCompleteHand(record)) {
      for (const who of new Set(record.events.map((e) => e.memberId))) {
        const flags = who ? handFlags(record.events, who) : null;
        if (flags) players.set(who, flags.vpip);
      }
    }
    return { handNo: Number(row.hand_no), savedAt: new Date(row.created_at).getTime(), startedAt: record.events[0]?.at ?? null, players };
  });
  const hands = [...added, ...previous].slice(0, LIMIT);
  // Transactional fresh checks do not publish state that could later be rolled back.
  if (!fresh) {
    kept.delete(tableId);
    kept.set(tableId, { completed, hands });
    if (kept.size > 200) kept.delete(kept.keys().next().value!);
  }
  return hands;
}

export function vpipSample(hands: VpipHand[], memberId: string, since: number | null) {
  let dealt = 0, entered = 0;
  for (const hand of hands) {
    const vpip = hand.players.get(memberId);
    if (vpip === undefined || (since != null && (hand.savedAt < since || (hand.startedAt != null && hand.startedAt < since - 2000)))) continue;
    dealt++;
    if (vpip) entered++;
  }
  return { hands: dealt, entered };
}

/** Small metadata read; a running hand's number is not a completed-history version. */
export async function latestVpipHand(q: SqlFn, tableId: string) {
  const [row] = await q<{ hand_no: number }>(
    `select coalesce(max(f.hand_no), 0)::int as hand_no from hand_fees f
     join hand_records r on r.hand_fee_id = f.id where f.table_id = $1`, [tableId],
  );
  return Number(row?.hand_no ?? 0);
}
