import { sql, type SqlFn } from "./db";
import { foldLeavingPlayer, getTableView, leaveTable } from "./table-play";

/**
 * Players leave cash tables when they go back to the lobby (or sit somewhere
 * else), and a seated player we haven't heard from for AWAY_SECONDS is taken
 * off too. Mid-hand they're marked to leave and go as soon as the hand ends;
 * their chips go back to their club balance.
 */
// generous: a phone that switches app or locks for a minute shouldn't lose its seat
const AWAY_SECONDS = 180;

export type LeaveReason = "lobby" | "away" | "sitout" | "ended" | "vpip";

/** Why a player was taken off a table, so their screen can tell them. */
export async function recordLeave(tableId: string, memberId: string, reason: LeaveReason) {
  await sql(
    `create table if not exists seat_leaves (
       table_id text not null, member_id text not null, reason text not null,
       created_at timestamptz not null default now(), primary key (table_id, member_id))`,
  );
  await sql(
    `insert into seat_leaves (table_id, member_id, reason) values ($1, $2, $3)
     on conflict (table_id, member_id) do update set reason = excluded.reason, created_at = now()`,
    [tableId, memberId, reason],
  );
}

/** The reason this player was taken off this table in the last 10 minutes (if any). */
export async function recentLeave(tableId: string, memberId: string) {
  try {
    const [row] = await sql<{ reason: LeaveReason; at: string }>(
      `select reason, created_at::text as at from seat_leaves
       where table_id = $1 and member_id = $2 and created_at > now() - interval '10 minutes'`,
      [tableId, memberId],
    );
    return row ?? null;
  } catch {
    return null; // table not created yet: nobody has been taken off
  }
}

let ready: Promise<void> | null = null;
export function ensurePresenceSchema() {
  ready ??= (async () => {
    // only alter when something is missing: ALTER TABLE locks the whole table
    const [have] = await sql<{ n: string | number }>(
      `select count(*) as n from information_schema.columns
       where table_name = 'table_seats' and column_name in ('last_seen_at', 'leave_requested', 'sat_out_at')`,
    );
    if (Number(have?.n ?? 0) >= 3) return;
    await sql(`alter table table_seats add column if not exists last_seen_at timestamptz`);
    await sql(
      `alter table table_seats add column if not exists leave_requested boolean not null default false`,
    );
    await sql(`alter table table_seats add column if not exists sat_out_at timestamptz`);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

export const MAX_TABLES = 4;

export async function tablesFull(memberId: string, tableId: string) {
  const seated = await mySeatedTables(memberId);
  return !seated.some((t) => t.table_id === tableId) && seated.length >= MAX_TABLES;
}

/** Tables this player is sitting at, cash or tournament. `leaving`: they said leave, and the hand is still going. */
export async function mySeatedTables(memberId: string) {
  await ensurePresenceSchema();
  return sql<{ table_id: string; title: string; format: string; leaving: boolean }>(
    `select s.table_id, t.title, coalesce(t.format, 'ring') as format, s.leave_requested as leaving
     from table_seats s join cash_tables t on t.id = s.table_id
     where s.member_id = $1 and not s.is_bot and t.status = 'open'
     order by t.title`,
    [memberId],
  );
}

/**
 * The lobby stops showing a table as soon as the player says leave, so nothing
 * asks for it any more. This moves its hand on until their chips are back.
 */
export async function keepLeavingTablesMoving(tableIds: string[]) {
  const { enforceActionTimeout } = await import("./action-timeout");
  for (const id of tableIds) {
    await processPendingLeaves(id).catch(() => undefined);
    await enforceActionTimeout(id).catch(() => undefined);
    await getTableView(id, null, { advance: true, trusted: true }).catch(() => undefined);
    await processPendingLeaves(id).catch(() => undefined);
  }
}

/** Keep the player's other tables moving while they look at one of them. */
export async function keepOtherTablesMoving(memberId: string, exceptTableId: string) {
  const tables = await mySeatedTables(memberId);
  if (tables.length < 2) return;
  const { enforceActionTimeout } = await import("./action-timeout");
  const { getTableView } = await import("./table-play");
  const { manageTestBots } = await import("./test-bots");
  for (const table of tables) {
    if (table.table_id === exceptTableId) continue;
    await enforceActionTimeout(table.table_id).catch(() => undefined);
    await processPendingLeaves(table.table_id).catch(() => undefined);
    await manageTestBots(table.table_id, memberId).catch(() => undefined);
    await getTableView(table.table_id, memberId, { advance: true }).catch(() => undefined);
  }
}

/** The player is looking at this table right now. Other tables they sit at stay seen too. */
export async function markSeen(tableId: string, memberId: string) {
  await ensurePresenceSchema();
  // A leave stays requested even if the player is still looking at the table.
  await sql(
    `update table_seats set last_seen_at = now()
     where member_id = $1 and not is_bot`,
    [memberId],
  );
  void tableId;
}

/** Empty seats start clean, so the next player doesn't inherit a leave flag. */
async function resetEmptySeats(tableId: string) {
  await sql(
    `update table_seats set leave_requested = false, last_seen_at = null
     where table_id = $1 and member_id is null and (leave_requested or last_seen_at is not null)`,
    [tableId],
  );
}

async function isBetweenHands(tableId: string) {
  const [r] = await sql<{ state_json: string }>(
    `select state_json from table_runtime where table_id = $1`,
    [tableId],
  );
  if (!r?.state_json || r.state_json === "{}") return true;
  const street = (JSON.parse(r.state_json) as { street?: string }).street;
  return !street || street === "waiting" || street === "showdown";
}

/**
 * Finish the hand that's running at a table nobody may be watching: the
 * leaving player is checked/folded at once and the bots play out the rest.
 * Without this a bots-only table would stay frozen mid-hand (tables only move
 * when someone looks at them) and the player's chips would never come back.
 */
export async function playOutHand(tableId: string, maxMs = 10_000) {
  const { enforceActionTimeout } = await import("./action-timeout");
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    if (await isBetweenHands(tableId)) return true;
    await enforceActionTimeout(tableId).catch(() => undefined);
    if (await isBetweenHands(tableId)) return true;
    await getTableView(tableId, null, { advance: true, trusted: true }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 150));
  }
  return isBetweenHands(tableId);
}

async function tryLeave(tableId: string, memberId: string) {
  try {
    await leaveTable(tableId, memberId);
    await recordLeave(tableId, memberId, "lobby").catch(() => undefined);
    await resetEmptySeats(tableId);
    return "left" as const;
  } catch (error) {
    const msg = error instanceof Error ? error.message : "";
    if (msg.includes("Not seated")) return "not-seated" as const;
    return null;
  }
}

/**
 * Leave now. Between hands the seat is emptied straight away.
 * During a hand the player is folded, then taken off as soon as that hand ends.
 */
export async function requestLeave(tableId: string, memberId: string) {
  await ensurePresenceSchema();
  const now = await tryLeave(tableId, memberId);
  if (now) return now;
  await sql(
    `update table_seats set leave_requested = true where table_id = $1 and member_id = $2`,
    [tableId, memberId],
  );
  await foldLeavingPlayer(tableId, memberId).catch(() => undefined);
  const foldedOut = await tryLeave(tableId, memberId);
  if (foldedOut) return foldedOut;
  // The hand is still going. The lobby finishes the cash-out when it ends,
  // so Leave does not wait here for everyone else to act.
  return "after-hand" as const;
}

/** Finish a leave that is waiting for the current hand, without blocking the player. */
export async function finishLeave(tableId: string, memberId: string) {
  await foldLeavingPlayer(tableId, memberId).catch(() => undefined);
  if (await tryLeave(tableId, memberId)) return;
  if (await playOutHand(tableId, 60_000)) await tryLeave(tableId, memberId);
}

/** Cash tables (not tournaments) this player is sitting at. */
async function seatedTables(memberId: string) {
  return sql<{ table_id: string }>(
    `select s.table_id from table_seats s
     join cash_tables t on t.id = s.table_id
     where s.member_id = $1 and not s.is_bot and coalesce(t.format, 'ring') <> 'tournament'`,
    [memberId],
  );
}

/** Back in the lobby (or sitting elsewhere): leave every other cash table. */
export async function leaveAllTables(memberId: string, exceptTableId?: string) {
  await ensurePresenceSchema();
  for (const r of await seatedTables(memberId)) {
    if (r.table_id === exceptTableId) continue;
    await requestLeave(r.table_id, memberId).catch(() => undefined);
    await finishLeave(r.table_id, memberId).catch(() => undefined);
  }
}

const finishing = new Set<string>();

/**
 * Back in the lobby without waiting: leave every table that is between hands
 * straight away; a table still mid-hand is marked so the player goes the
 * moment it ends, and its hand is played out in the background (`later`).
 * Returns how many tables are still finishing a hand.
 */
export async function leaveAllTablesQuick(
  memberId: string,
  later: (task: () => Promise<unknown>) => void,
) {
  await ensurePresenceSchema();
  let pending = 0;
  for (const r of await seatedTables(memberId)) {
    if (await tryLeave(r.table_id, memberId)) continue;
    pending++;
    await sql(
      `update table_seats set leave_requested = true
       where table_id = $1 and member_id = $2`,
      [r.table_id, memberId],
    );
    // Leave may already be marked from the table button. Still finish the hand,
    // otherwise a bots-only table freezes and the chips never come back.
    if (finishing.has(r.table_id)) continue;
    finishing.add(r.table_id);
    later(async () => {
      try {
        await foldLeavingPlayer(r.table_id, memberId).catch(() => undefined);
        if (await tryLeave(r.table_id, memberId)) return;
        if (await playOutHand(r.table_id, 60_000)) await tryLeave(r.table_id, memberId);
      } finally {
        finishing.delete(r.table_id);
      }
    });
  }
  return pending;
}

/** True if this player still has chips sitting on another table. */
export async function chipsOnOtherTable(memberId: string, tableId: string) {
  return (await seatedTables(memberId)).some((r) => r.table_id !== tableId);
}

/**
 * Sit out from the next hand (or come back). Cash tables only: in a
 * tournament your blinds keep being posted, so there is no sitting out.
 * A player sat out for 15 minutes (7 on All-in or Fold tables) leaves the
 * table and their chips go back to their club balance.
 */
export const SIT_OUT_MINUTES = 15;
export const SIT_OUT_MINUTES_AOF = 7;

export async function setSitOut(tableId: string, memberId: string, out: boolean) {
  await ensurePresenceSchema();
  const rows = await sql<{ seat_no: number }>(
    `update table_seats s
     set sitting_out = $3::boolean,
         sat_out_at = case when $3::boolean then (case when s.sitting_out then coalesce(s.sat_out_at, now()) else now() end) else null end
     from cash_tables t
     where s.table_id = $1 and s.member_id = $2 and t.id = s.table_id
       and coalesce(t.format, 'ring') <> 'tournament'
     returning s.seat_no`,
    [tableId, memberId, out],
  );
  if (!rows.length) throw new Error("You can only sit out at a cash table you're seated at");
}

/** Use the same rules for the initial scan and the locked check at cash-out. */
function pendingLeaves(q: SqlFn, tableId: string, memberId?: string) {
  return q<{ member_id: string; reason: LeaveReason }>(
    `select s.member_id,
            case when s.leave_requested then 'lobby'
                 when s.last_seen_at < now() - interval '${AWAY_SECONDS} seconds' then 'away'
                 else 'sitout' end as reason
     from table_seats s
     join cash_tables t on t.id = s.table_id
     where s.table_id = $1 and s.member_id is not null and not s.is_bot
       and (
         s.leave_requested
         or (
           coalesce(t.format, 'ring') <> 'tournament'
           and (
             s.last_seen_at < now() - interval '${AWAY_SECONDS} seconds'
             or (s.sitting_out and s.sat_out_at < now() - make_interval(mins =>
                   case when t.game_type like 'AOF%' then ${SIT_OUT_MINUTES_AOF} else ${SIT_OUT_MINUTES} end))
           )
         )
       )
       ${memberId === undefined ? "" : "and s.member_id = $2 for update of s"}`,
    memberId === undefined ? [tableId] : [tableId, memberId],
  );
}

/** On every table poll: take off players who asked to leave, went away or sat out too long. */
export async function processPendingLeaves(tableId: string) {
  await ensurePresenceSchema();
  const rows = await pendingLeaves(sql, tableId);
  let left = false;
  for (const r of rows) {
    if (r.reason === "lobby") {
      await foldLeavingPlayer(tableId, r.member_id).catch(() => undefined);
    }
    try {
      await leaveTable(tableId, r.member_id, async (q) => {
        const [current] = await pendingLeaves(q, tableId, r.member_id);
        return current?.reason === r.reason;
      });
      left = true;
      await recordLeave(tableId, r.member_id, r.reason).catch(() => undefined);
    } catch {
      // The hand is still running or the player returned. Scan again on the next poll.
    }
  }
  if (left) await resetEmptySeats(tableId);
}

/** Has the player to act asked to leave (then the timer acts for them at once)? */
export async function wantsToLeave(tableId: string, memberId: string) {
  await ensurePresenceSchema();
  const [r] = await sql<{ leave_requested: boolean }>(
    `select leave_requested from table_seats where table_id = $1 and member_id = $2`,
    [tableId, memberId],
  );
  return Boolean(r?.leave_requested);
}
