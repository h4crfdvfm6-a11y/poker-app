import { sql } from "./db";
import { latestVpipHand, loadVpipHands, vpipSample, type VpipHand } from "./vpip-hands";
export type { VpipHand } from "./vpip-hands";

/**
 * How often each player at a cash table chooses to put chips in (VPIP), for the
 * hands at this table since they sat down. Read from the saved hand history.
 *
 * The table is asked for about once a second by every phone, so the answer is kept
 * in memory and the database is asked again only when a new hand starts or someone
 * sits down or leaves. Then only the hands not read yet are loaded.
 * Only the finished number leaves this file: no player ids, cards or hand counts.
 */

/** Fewer hands than this says little about a player, so the table shows a dash. */
export const VPIP_MIN_HANDS = 10;

/** One player's VPIP in whole %, from the hands since they sat down. Null until there are enough hands. */
export function vpipSince(hands: VpipHand[], memberId: string, since: number | null): number | null {
  const { hands: dealt, entered } = vpipSample(hands, memberId, since);
  return dealt >= VPIP_MIN_HANDS ? Math.round((entered / dealt) * 100) : null;
}

type Kept = { key: string; hands: VpipHand[]; result: Map<string, number | null> };
const kept = new Map<string, Kept>();
const working = new Map<string, Promise<Map<string, number | null>>>();
const MAX_TABLES = 200;

async function load(tableId: string, handNo: number, memberIds: string[], key: string) {
  const hands = await loadVpipHands(sql, tableId, await latestVpipHand(sql, tableId));

  // the last time each player bought in here; a bot is a new member each time it sits, so it has none
  const sat = await sql<{ member_id: string; at: Date | string }>(
    `select member_id, max(created_at) as at from chip_ledger
     where member_id = any($1::text[]) and reason = $2
     group by member_id`,
    [memberIds, `table_buyin:${tableId}`],
  );
  const since = new Map(sat.map((s) => [s.member_id, new Date(s.at).getTime()]));
  const result = new Map(memberIds.map((m) => [m, vpipSince(hands, m, since.get(m) ?? null)]));
  kept.delete(tableId);
  kept.set(tableId, { key, hands, result });
  if (kept.size > MAX_TABLES) kept.delete(kept.keys().next().value!);
  return result;
}

/** VPIP by member id for the players seated now. Server side only: never send the ids to a phone. */
export async function tableVpip(
  tableId: string,
  handNo: number,
  memberIds: string[],
): Promise<Map<string, number | null>> {
  if (!memberIds.length) return new Map();
  const key = `${handNo}|${[...memberIds].sort().join(",")}`;
  const have = kept.get(tableId);
  if (have?.key === key) return have.result;
  const job = `${tableId}|${key}`;
  let running = working.get(job);
  if (!running) {
    running = load(tableId, handNo, memberIds, key).finally(() => working.delete(job));
    working.set(job, running);
  }
  return running;
}
