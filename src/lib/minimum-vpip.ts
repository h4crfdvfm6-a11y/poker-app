import { sql, withTransaction, type SqlFn } from "./db";
import { readOptions } from "./option-store";
import { latestVpipHand, loadVpipHands, vpipSample } from "./vpip-hands";
import { isOfc, isGameType, isBombPot } from "./poker/variants";

export const VPIP_WARNING_MS = 60_000;
export const minimumVpipKey = (tableId: string) => `table-vpip-warnings:${tableId}`;
// at=0: pending delivery. Only the affected player's table response starts the minute.
type Low = { session: string; percent: number; minimum: number };
type Warning = Low & { at: number };
type Warnings = Record<string, Warning>;
const samples = new Map<string, { key: string; lows: Map<string, Low> }>();

async function readWarnings(q: SqlFn, tableId: string): Promise<Warnings> {
  const [r] = await q<{ value: string }>("select value from app_settings where key = $1", [minimumVpipKey(tableId)]);
  const parsed = r ? JSON.parse(r.value) : {};
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid VPIP warning state");
  for (const warning of Object.values(parsed) as Warning[]) {
    if (!warning || typeof warning.session !== "string" || !Number.isFinite(warning.at) || !Number.isFinite(warning.percent) || !Number.isFinite(warning.minimum)) throw new Error("Invalid VPIP warning state");
  }
  return parsed;
}

async function writeWarnings(q: SqlFn, tableId: string, old: Warnings, next: Warnings) {
  if (JSON.stringify(old) === JSON.stringify(next)) return;
  await q(`insert into app_settings (key, value) values ($1, $2)
    on conflict (key) do update set value = excluded.value`, [minimumVpipKey(tableId), JSON.stringify(next)]);
}

/** One history read for the whole table; unchanged hands/seats/rules reuse parsed counts. */
async function below(q: SqlFn, tableId: string, fresh = false): Promise<Map<string, Low>> {
  const [t] = await q<{ format: string; game_type: string; status: string }>("select format, game_type, status from cash_tables where id = $1", [tableId]);
  if (!t || t.status !== "open" || t.format === "tournament" || (isGameType(t.game_type) && (isOfc(t.game_type) || isBombPot(t.game_type)))) return new Map();
  const options = await readOptions("table", tableId, undefined, q);
  const minimum = Number(options.minimumVpip) || 0;
  if (!minimum) return new Map();
  const seats = await q<{ member_id: string; session: string | null; at: string | null }>(
    `select s.member_id, b.id as session, b.created_at::text as at from table_seats s
     left join lateral (select id, created_at from chip_ledger where member_id = s.member_id and reason = $2
       order by created_at desc, id desc limit 1) b on true
     where s.table_id = $1 and s.member_id is not null and not s.is_bot order by s.member_id`,
    [tableId, `table_buyin:${tableId}`],
  );
  const completed = await latestVpipHand(q, tableId);
  const key = JSON.stringify([completed, minimum, options.minimumVpipHands, seats]);
  const previous = samples.get(tableId);
  if (!fresh && previous?.key === key) return previous.lows;
  const hands = await loadVpipHands(q, tableId, completed, fresh);
  const lows = new Map<string, Low>();
  for (const seat of seats) {
    if (!seat.session || !seat.at) continue;
    const s = vpipSample(hands, seat.member_id, new Date(seat.at).getTime());
    if (s.hands >= Number(options.minimumVpipHands) && s.entered * 100 < minimum * s.hands) {
      lows.set(seat.member_id, { session: seat.session, percent: Math.floor(s.entered * 1000 / s.hands) / 10, minimum });
    }
  }
  if (!fresh) {
    samples.delete(tableId);
    samples.set(tableId, { key, lows });
    if (samples.size > 200) samples.delete(samples.keys().next().value!);
  }
  return lows;
}

/** Fresh, uncached check inside leaveTable's transaction, after the table/runtime lock. */
export async function minimumVpipLeavePending(q: SqlFn, tableId: string, memberId: string) {
  const low = (await below(q, tableId, true)).get(memberId);
  const warning = (await readWarnings(q, tableId))[memberId];
  return Boolean(low && warning && warning.session === low.session && warning.at > 0 && warning.at + VPIP_WARNING_MS <= Date.now());
}

/** Warn once per low-VPIP spell and session; an ordinary atomic cash-out does the removal. */
export async function enforceMinimumVpip(tableId: string) {
  if (!Number((await readOptions("table", tableId)).minimumVpip)) return;
  const due = await withTransaction(async (q) => {
    await q("select id from cash_tables where id = $1 for update", [tableId]);
    const lows = await below(q, tableId);
    const old = await readWarnings(q, tableId);
    const next: Warnings = {};
    const due: string[] = [];
    for (const [memberId, low] of lows) {
      const was = old[memberId];
      const warning = was?.session === low.session ? { ...was, ...low } : { ...low, at: 0 };
      next[memberId] = warning;
      if (warning.at > 0 && warning.at + VPIP_WARNING_MS <= Date.now()) due.push(memberId);
    }
    await writeWarnings(q, tableId, old, next);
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

/** Private to this table's seated viewer. Other players' polls cannot start their minute. */
export async function minimumVpipWarning(tableId: string, memberId: string | null) {
  if (!memberId || !Number((await readOptions("table", tableId)).minimumVpip)) return null;
  return withTransaction(async (q) => {
    await q("select id from cash_tables where id = $1 for update", [tableId]);
    const low = (await below(q, tableId)).get(memberId);
    const old = await readWarnings(q, tableId);
    const warning = old[memberId];
    if (!low || !warning || warning.session !== low.session) return null;
    if (!warning.at) await writeWarnings(q, tableId, old, { ...old, [memberId]: { ...warning, at: Date.now() } });
    return `Your VPIP is ${low.percent}%; minimum ${low.minimum}%. Improve within one minute or leave after the hand. Your remaining chips return to your balance.`;
  });
}

/** Optional enforcement must never stop table polling or the next deal. */
export function logMinimumVpipError(error: unknown) {
  console.error("Minimum VPIP check failed", error instanceof Error ? error.message : "Unknown error");
}
