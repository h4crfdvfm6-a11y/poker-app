import { DEFAULT_CLUB_ID, sendChips } from "./club";
import { sql } from "./db";
import { id } from "./ids";

/** A player asks the club for chips; an owner sends them (or declines) from Admin → Requests. */

export const MAX_REQUEST = 1_000_000;

export type ChipRequest = {
  id: string;
  member_id: string;
  display_name?: string;
  chip_balance?: string;
  amount: string;
  status: string;
  sent_amount: string | null;
  created_at: string;
  handled_at: string | null;
};

export async function requestChips(memberId: string, amount: number) {
  const value = Math.round(Number(amount) * 100) / 100;
  if (!Number.isFinite(value) || value <= 0) throw new Error("Enter how many chips you'd like");
  if (value > MAX_REQUEST) throw new Error("That's too many — ask for less");
  const [m] = await sql<{ status: string; role: string }>("select status, role from members where id = $1", [
    memberId,
  ]);
  if (!m || m.status === "removed" || m.role === "system") throw new Error("Join the club first");
  const rows = await sql<ChipRequest>(
    `insert into chip_requests (id, member_id, amount) values ($1, $2, $3)
     on conflict do nothing returning *`,
    [id("creq"), memberId, value],
  );
  if (!rows.length) throw new Error("You already asked — wait for the club to answer");
  return rows[0]!;
}

/** The player's latest request (pending, or answered in the last day). */
export async function myLatestRequest(memberId: string) {
  const [row] = await sql<ChipRequest>(
    `select * from chip_requests where member_id = $1
       and (status = 'pending' or handled_at > now() - interval '1 day')
     order by created_at desc limit 1`,
    [memberId],
  );
  return row ?? null;
}

export async function cancelMyRequest(memberId: string) {
  await sql(
    `update chip_requests set status = 'cancelled', handled_at = now()
     where member_id = $1 and status = 'pending'`,
    [memberId],
  );
}

/** Requests waiting in one club. */
export async function pendingCount(clubId = DEFAULT_CLUB_ID) {
  const [row] = await sql<{ n: number }>(
    `select count(*)::int as n from chip_requests r join members m on m.id = r.member_id
     where r.status = 'pending' and m.club_id = $1`,
    [clubId],
  );
  return Number(row?.n ?? 0);
}

export async function listRequests(clubId = DEFAULT_CLUB_ID) {
  const pending = await sql<ChipRequest>(
    `select r.*, m.display_name, m.chip_balance from chip_requests r join members m on m.id = r.member_id
     where r.status = 'pending' and m.club_id = $1 order by r.created_at asc`,
    [clubId],
  );
  const recent = await sql<ChipRequest>(
    `select r.*, m.display_name, m.chip_balance from chip_requests r join members m on m.id = r.member_id
     where r.status in ('sent', 'declined') and m.club_id = $1 order by r.handled_at desc limit 20`,
    [clubId],
  );
  return { pending, recent };
}

/**
 * Send (the asked amount, or the amount the owner typed) or decline. Only one
 * owner can answer a request: whoever taps first; the other gets an error.
 */
export async function answerRequest(requestId: string, action: "send" | "decline", amount?: number) {
  if (action === "decline") {
    const rows = await sql<ChipRequest>(
      `update chip_requests set status = 'declined', handled_at = now()
       where id = $1 and status = 'pending' returning *`,
      [requestId],
    );
    if (!rows.length) throw new Error("Already answered by another owner");
    return rows[0]!;
  }
  const [req] = await sql<ChipRequest>("select * from chip_requests where id = $1", [requestId]);
  if (!req) throw new Error("Request not found");
  const value = Math.round(Number(amount ?? req.amount) * 100) / 100;
  if (!Number.isFinite(value) || value <= 0 || value > MAX_REQUEST) throw new Error("Enter an amount to send");
  // claim it first so two owners can't both pay
  const claimed = await sql<ChipRequest>(
    `update chip_requests set status = 'sent', sent_amount = $2, handled_at = now()
     where id = $1 and status = 'pending' returning *`,
    [requestId, value],
  );
  if (!claimed.length) throw new Error("Already answered by another owner");
  try {
    await sendChips(req.member_id, value, `chip_request:${requestId}`);
  } catch (error) {
    await sql(
      "update chip_requests set status = 'pending', sent_amount = null, handled_at = null where id = $1",
      [requestId],
    );
    throw error;
  }
  return claimed[0]!;
}
