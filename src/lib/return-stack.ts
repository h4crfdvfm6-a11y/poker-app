import { num } from "./club";
import { sql, type SqlFn } from "./db";
import { optionDefs } from "./play-options";
import { readOptions } from "./option-store";
import type { ReturnStack } from "./table-rules";

/**
 * Cash tables where a player can't leave with a win and come straight back with
 * less ("Hours to come back with the same chips" in play-options.ts). Off by default.
 *
 * What a player left with is the last chip record for this table: a cash-out means
 * they left with those chips. A buy-in after it means they have already come back,
 * so a player who returned and then lost everything owes nothing.
 * Times are the database's clock. Leaving is never blocked.
 */
export async function returnStack(tableId: string, memberId: string, q: SqlFn = sql): Promise<ReturnStack | null> {
  const hours = Number((await readOptions("table", tableId, optionDefs("table"), q)).returnHours) || 0;
  if (hours <= 0) return null;
  const cashout = `table_cashout:${tableId}`;
  const [last] = await q<{
    reason: string;
    amount: string;
    until: Date | string;
    active: boolean;
    chip_balance: string;
    buyin_min: string;
  }>(
    `select l.reason, l.amount, m.chip_balance, t.buyin_min,
            l.created_at + make_interval(secs => $5::float8) as until,
            l.created_at + make_interval(secs => $5::float8) > now() as active
     from chip_ledger l
     join members m on m.id = l.member_id
     join cash_tables t on t.id = $1
     where l.member_id = $2 and l.reason in ($3, $4) and coalesce(t.format, 'ring') <> 'tournament'
     order by l.created_at desc
     limit 1`,
    [tableId, memberId, cashout, `table_buyin:${tableId}`, hours * 3600],
  );
  if (!last || last.reason !== cashout || !last.active) return null;
  const left = num(last.amount);
  const min = num(last.buyin_min);
  // no more than the ordinary minimum: nothing special to ask for
  if (left <= min) return null;
  const balance = num(last.chip_balance);
  return {
    left,
    need: Math.max(min, Math.min(left, balance)),
    until: new Date(last.until).toISOString(),
  };
}
