import { sql, withTransaction, type SqlFn } from "./db";
import { readOptions } from "./option-store";
import { parseHistoryForStats } from "./hand-history";
import { handFlags, isCompleteHand } from "./poker/hand-stats";
import { isOfc, isGameType, isBombPot } from "./poker/variants";

export const VPIP_WARNING_MS = 60_000;
export const minimumVpipKey = (tableId: string) => `table-vpip-warnings:${tableId}`;
type Warning = { session: string; at: number; percent: number; minimum: number };
type Warnings = Record<string, Warning>;

async function readWarnings(q: SqlFn, tableId: string): Promise<Warnings> {
  const [r] = await q<{ value: string }>("select value from app_settings where key = $1", [minimumVpipKey(tableId)]);
  return r ? JSON.parse(r.value) : {};
}

/** A bounded, current-session sample. Unknown hands do not count; forced bets alone are not voluntary entry. */
async function sample(q: SqlFn, tableId: string, memberId: string) {
  const [session] = await q<{ id: string; at: string }>(
    `select id, created_at::text as at from chip_ledger where member_id = $1 and reason = $2
     order by created_at desc, id desc limit 1`, [memberId, `table_buyin:${tableId}`],
  );
  if (!session) return null;
  const rows = await q<{ history_json: string; at: string }>(
    `select r.history_json, f.created_at::text as at from hand_fees f join hand_records r on r.hand_fee_id = f.id
     where f.table_id = $1 and f.created_at >= $2::timestamptz order by f.hand_no desc limit 300`,
    [tableId, session.at],
  );
  let hands = 0, entered = 0;
  for (const r of rows) {
    const h = parseHistoryForStats(r.history_json);
    if (!isCompleteHand(h) || (h.events[0]?.at ?? 0) < new Date(session.at).getTime() - 2000) continue;
    const flags = handFlags(h.events, memberId);
    if (flags) { hands++; if (flags.vpip) entered++; }
  }
  return { session: session.id, hands, entered };
}

async function below(q: SqlFn, tableId: string, memberId: string) {
  const [t] = await q<{ format: string; game_type: string; status: string }>("select format, game_type, status from cash_tables where id = $1", [tableId]);
  if (!t || t.status !== "open" || t.format === "tournament" || (isGameType(t.game_type) && (isOfc(t.game_type) || isBombPot(t.game_type)))) return null;
  const options = await readOptions("table", tableId, undefined, q);
  const minimum = Number(options.minimumVpip) || 0;
  if (!minimum) return null;
  const [seat] = await q("select 1 from table_seats where table_id = $1 and member_id = $2 and not is_bot", [tableId, memberId]);
  if (!seat) return null;
  const s = await sample(q, tableId, memberId);
  return s && s.hands >= Number(options.minimumVpipHands) && s.entered * 100 < minimum * s.hands
    ? { session: s.session, percent: Math.floor(s.entered * 1000 / s.hands) / 10, minimum } : null;
}

/** Rechecked inside leaveTable's transaction, after the table/runtime lock. */
export async function minimumVpipLeavePending(q: SqlFn, tableId: string, memberId: string) {
  const low = await below(q, tableId, memberId);
  const warning = (await readWarnings(q, tableId))[memberId];
  return Boolean(low && warning && warning.session === low.session && warning.at + VPIP_WARNING_MS <= Date.now());
}

/** Warn once per low-VPIP spell and session; an ordinary atomic cash-out does the removal. */
export async function enforceMinimumVpip(tableId: string) {
  if (!Number((await readOptions("table", tableId)).minimumVpip)) return;
  const due = await withTransaction(async (q) => {
    await q("select id from cash_tables where id = $1 for update", [tableId]);
    const seats = await q<{ member_id: string }>("select member_id from table_seats where table_id = $1 and member_id is not null and not is_bot", [tableId]);
    const old = await readWarnings(q, tableId);
    const next: Warnings = {};
    const due: string[] = [];
    for (const s of seats) {
      const low = await below(q, tableId, s.member_id);
      if (!low) continue;
      const was = old[s.member_id];
      const warning = was?.session === low.session ? { ...was, ...low } : { ...low, at: Date.now() };
      next[s.member_id] = warning;
      if (warning.at + VPIP_WARNING_MS <= Date.now()) due.push(s.member_id);
    }
    await q(`insert into app_settings (key, value) values ($1, $2)
      on conflict (key) do update set value = excluded.value`, [minimumVpipKey(tableId), JSON.stringify(next)]);
    return due;
  });
  const { leaveTable } = await import("./table-play");
  const { recordLeave } = await import("./seat-presence");
  for (const memberId of due) {
    try {
      await leaveTable(tableId, memberId, (q) => minimumVpipLeavePending(q, tableId, memberId), true);
      await recordLeave(tableId, memberId, "vpip");
    } catch (e) {
      if (!(e instanceof Error) || !["Wait for the hand to finish", "Leave no longer pending", "Not seated"].includes(e.message)) throw e;
    }
  }
}

/** Private to the seated viewer; never return the stored member/session map. */
export async function minimumVpipWarning(tableId: string, memberId: string | null) {
  if (!memberId || !Number((await readOptions("table", tableId)).minimumVpip)) return null;
  const low = await below(sql, tableId, memberId);
  const warning = (await readWarnings(sql, tableId))[memberId];
  if (!low || !warning || warning.session !== low.session) return null;
  return `Your VPIP is ${low.percent}%. This table requires ${low.minimum}%. If you stay below it, you will leave between hands after a one-minute warning. All your remaining chips return to your club balance.`;
}
