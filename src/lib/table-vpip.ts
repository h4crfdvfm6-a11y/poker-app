import { sql } from "./db";
import { parseHistoryForStats } from "./hand-history";
import { handFlags, isCompleteHand } from "./poker/hand-stats";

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

/** The most saved hands read for one table (newest first). */
const HAND_LIMIT = 300;

/** Phone and database clocks can differ a little. */
const CLOCK_SLACK_MS = 2000;

/** One finished hand: when it was saved, when it started, and who put chips in by choice. */
export type VpipHand = { handNo: number; savedAt: number; startedAt: number | null; players: Map<string, boolean> };

/** One player's VPIP in whole %, from the hands since they sat down. Null until there are enough hands. */
export function vpipSince(hands: VpipHand[], memberId: string, since: number | null): number | null {
  let dealt = 0;
  let entered = 0;
  for (const hand of hands) {
    const vpip = hand.players.get(memberId);
    if (vpip === undefined) continue;
    if (since != null) {
      if (hand.savedAt < since) continue;
      // left during a hand and sat straight back down: that hand was saved later, but is from before
      if (hand.startedAt != null && hand.startedAt < since - CLOCK_SLACK_MS) continue;
    }
    dealt += 1;
    if (vpip) entered += 1;
  }
  return dealt >= VPIP_MIN_HANDS ? Math.round((entered / dealt) * 100) : null;
}

type Kept = { key: string; hands: VpipHand[]; result: Map<string, number | null> };
const kept = new Map<string, Kept>();
const working = new Map<string, Promise<Map<string, number | null>>>();
const MAX_TABLES = 200;

async function load(tableId: string, handNo: number, memberIds: string[], key: string) {
  const before = kept.get(tableId);
  // hand numbers only go up; if they went back the table was reset
  let hands = before && (before.hands[0]?.handNo ?? 0) <= handNo ? before.hands : [];
  const rows = await sql<{ hand_no: number; created_at: Date | string; history_json: string | null }>(
    `select f.hand_no, f.created_at, r.history_json
     from hand_fees f join hand_records r on r.hand_fee_id = f.id
     where f.table_id = $1 and f.hand_no > $2
     order by f.hand_no desc
     limit $3`,
    [tableId, hands[0]?.handNo ?? 0, HAND_LIMIT],
  );
  const fresh: VpipHand[] = [];
  for (const row of rows) {
    const record = parseHistoryForStats(row.history_json);
    const players = new Map<string, boolean>();
    if (isCompleteHand(record)) {
      for (const who of new Set(record.events.map((e) => e.memberId))) {
        const flags = who ? handFlags(record.events, who) : null;
        if (flags) players.set(who, flags.vpip);
      }
    }
    fresh.push({
      handNo: Number(row.hand_no),
      savedAt: new Date(row.created_at).getTime(),
      startedAt: record.events[0]?.at ?? null,
      players,
    });
  }
  hands = [...fresh, ...hands].slice(0, HAND_LIMIT);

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
