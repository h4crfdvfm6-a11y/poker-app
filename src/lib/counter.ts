import { gbp } from "./money";
import { sql, withTransaction } from "./db";
import { id } from "./ids";

/**
 * Counter (ClubGG style, play chips only). The club has its own chip balance:
 * the table fees (rake) of its cash games come in, owners can top it up, and
 * owners/managers Send Out chips to members or Claim Back chips from them.
 * Every move is kept in counter_trades (Trade Record) and the chip ledger.
 */

export const COUNTER_MAX = 10_000_000;
const cents = (n: number) => Math.round(n * 100) / 100;

export type Trade = {
  id: string;
  at: string;
  kind: "send" | "claim" | "topup";
  amount: number;
  memberId: string | null;
  memberName: string | null;
  by: string;
};

function cleanAmount(amount: number) {
  const a = cents(Number(amount));
  if (!Number.isFinite(a) || a <= 0) throw new Error("Type an amount above 0");
  if (a > COUNTER_MAX) throw new Error(`The most at once is ${gbp(COUNTER_MAX)}`);
  return a;
}

/** Club balance, chips held by members, fees in the last 7 days, waiting chip requests. */
export async function counterSummary(clubId: string) {
  const [c] = await sql<{ counter_balance: string }>(`select counter_balance from clubs where id = $1`, [clubId]);
  const [m] = await sql<{ total: string | null; players: string }>(
    `select sum(chip_balance) as total, count(*) as players from members
     where club_id = $1 and status <> 'removed' and role not in ('bot', 'system')`,
    [clubId],
  );
  const [f] = await sql<{ fee: string | null }>(
    `select sum(rake) as fee from hand_fees where club_id = $1 and created_at >= now() - interval '7 days'`,
    [clubId],
  );
  let requests = 0;
  try {
    const [r] = await sql<{ n: string }>(
      `select count(*) as n from chip_requests q join members m on m.id = q.member_id
       where m.club_id = $1 and q.status = 'pending'`,
      [clubId],
    );
    requests = Number(r?.n ?? 0);
  } catch {
    /* no chip requests table yet */
  }
  return {
    balance: Number(c?.counter_balance ?? 0),
    memberChips: Number(m?.total ?? 0),
    players: Number(m?.players ?? 0),
    fees7d: cents(Number(f?.fee ?? 0)),
    requests,
  };
}

/** Owners add play chips to the club's balance. */
export async function topUp(clubId: string, amount: number, by: string) {
  const a = cleanAmount(amount);
  return withTransaction(async (q) => {
    const [row] = await q<{ counter_balance: string }>(
      `update clubs set counter_balance = counter_balance + $2 where id = $1 returning counter_balance`,
      [clubId, a],
    );
    if (!row) throw new Error("Club not found");
    if (Number(row.counter_balance) > COUNTER_MAX * 10) throw new Error("The club balance is already very high");
    await q(`insert into counter_trades (club_id, member_id, kind, amount, by_name) values ($1, null, 'topup', $2, $3)`, [
      clubId,
      a,
      by,
    ]);
    return Number(row.counter_balance);
  });
}

/** Send the same amount to each chosen member, from the club's balance. All or nothing. */
export async function sendOut(clubId: string, memberIds: string[], amount: number, by: string) {
  const a = cleanAmount(amount);
  const ids = [...new Set(memberIds.map(String))].slice(0, 500);
  if (!ids.length) throw new Error("Tick at least one player");
  return withTransaction(async (q) => {
    const [club] = await q<{ counter_balance: string }>(
      `select counter_balance from clubs where id = $1 for update`,
      [clubId],
    );
    if (!club) throw new Error("Club not found");
    const need = cents(a * ids.length);
    if (Number(club.counter_balance) < need) throw new Error("The club balance is too low for that");
    const members = await q<{ id: string }>(
      `select id from members where club_id = $1 and id = any($2::text[])
       and status <> 'removed' and role not in ('bot', 'system') for update`,
      [clubId, ids],
    );
    if (members.length !== ids.length) throw new Error("One of those players isn't in this club");
    await q(`update clubs set counter_balance = counter_balance - $2 where id = $1`, [clubId, need]);
    for (const m of members) {
      await q(`update members set chip_balance = chip_balance + $2 where id = $1`, [m.id, a]);
      await q(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by) values ($1, $2, $3, $4, 'counter_send', $5)`,
        [id("led"), clubId, m.id, a, by || "admin"],
      );
      await q(`insert into counter_trades (club_id, member_id, kind, amount, by_name) values ($1, $2, 'send', $3, $4)`, [
        clubId,
        m.id,
        a,
        by,
      ]);
    }
    return { sent: members.length, total: need };
  });
}

/**
 * Claim chips back into the club's balance. With an amount, each chosen member
 * gives that much (or all they have if less); with "all", everything they hold.
 * Chips on a table are not touched.
 */
export async function claimBack(clubId: string, memberIds: string[], amount: number | "all", by: string) {
  const a = amount === "all" ? null : cleanAmount(amount);
  const ids = [...new Set(memberIds.map(String))].slice(0, 500);
  if (!ids.length) throw new Error("Tick at least one player");
  return withTransaction(async (q) => {
    await q(`select id from clubs where id = $1 for update`, [clubId]);
    const members = await q<{ id: string; chip_balance: string }>(
      `select id, chip_balance from members where club_id = $1 and id = any($2::text[])
       and status <> 'removed' and role not in ('bot', 'system') for update`,
      [clubId, ids],
    );
    if (members.length !== ids.length) throw new Error("One of those players isn't in this club");
    let total = 0;
    let claimed = 0;
    for (const m of members) {
      const take = cents(Math.min(Number(m.chip_balance), a ?? Number(m.chip_balance)));
      if (take <= 0) continue;
      await q(`update members set chip_balance = chip_balance - $2 where id = $1`, [m.id, take]);
      await q(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by) values ($1, $2, $3, $4, 'counter_claim', $5)`,
        [id("led"), clubId, m.id, -take, by || "admin"],
      );
      await q(`insert into counter_trades (club_id, member_id, kind, amount, by_name) values ($1, $2, 'claim', $3, $4)`, [
        clubId,
        m.id,
        take,
        by,
      ]);
      total = cents(total + take);
      claimed++;
    }
    if (total > 0) await q(`update clubs set counter_balance = counter_balance + $2 where id = $1`, [clubId, total]);
    return { claimed, total };
  });
}

/** Trade Record: the last 200 moves, newest first. */
export async function tradeRecord(clubId: string): Promise<Trade[]> {
  const rows = await sql<{
    id: string;
    created_at: Date | string;
    kind: Trade["kind"];
    amount: string;
    member_id: string | null;
    display_name: string | null;
    by_name: string;
  }>(
    `select t.id, t.created_at, t.kind, t.amount, t.member_id, m.display_name, t.by_name
     from counter_trades t left join members m on m.id = t.member_id
     where t.club_id = $1 order by t.id desc limit 200`,
    [clubId],
  );
  return rows.map((r) => ({
    id: String(r.id),
    at: new Date(r.created_at).toISOString(),
    kind: r.kind,
    amount: Number(r.amount),
    memberId: r.member_id,
    memberName: r.display_name,
    by: r.by_name,
  }));
}

/** The club's fee from a finished cash hand goes into its balance. Never throws. */
export async function creditFee(clubId: string, rake: number) {
  if (!(rake > 0)) return;
  try {
    await sql(`update clubs set counter_balance = counter_balance + $2 where id = $1`, [clubId, cents(rake)]);
  } catch (error) {
    console.error("creditFee", error);
  }
}
