import { gbp } from "./money";
import { sql, withTransaction } from "./db";
import { id } from "./ids";
import { DEFAULT_CLUB_ID, num } from "./club";
import { checkEarlyLeave } from "./early-leave";
import { returnStack } from "./return-stack";
import { getTableView, sitAtTable } from "./table-play";

/**
 * Take a seat at a cash table at any time. During a hand the seat is taken
 * and paid for straight away, and the player is dealt in from the next hand
 * (the hand being played only has the players it started with).
 * Seat + payment + chip record happen together or not at all.
 */
export async function sitDown(tableId: string, memberId: string, seatNo: number, buyIn: number) {
  const seatRows = await sql<{ seat_no: number }>(
    "select seat_no from table_seats where table_id = $1 limit 1",
    [tableId],
  );
  // a table nobody has opened yet: the normal way sets it up
  if (!seatRows.length) {
    await checkEarlyLeave(tableId, memberId);
    return sitAtTable(tableId, memberId, seatNo, buyIn);
  }

  const [table] = await sql<{
    status: string;
    format: string;
    seats: number;
    buyin_min: string;
    buyin_max: string;
  }>("select status, format, seats, buyin_min, buyin_max from cash_tables where id = $1", [tableId]);
  if (!table) throw new Error("Table not found");
  if (table.status !== "open") throw new Error("Table not open");
  if (table.format === "tournament") throw new Error("Tournament seats are assigned at start");
  if (!Number.isInteger(seatNo) || seatNo < 0 || seatNo >= table.seats) throw new Error("Invalid seat");
  if (!(buyIn >= num(table.buyin_min))) {
    throw new Error(`Buy-in must be ${gbp(table.buyin_min)}–${gbp(table.buyin_max)}`);
  }

  await withTransaction(async (q) => {
    const [open] = await q<{ status: string; club_id: string }>(
      "select status, club_id from cash_tables where id = $1 for update",
      [tableId],
    );
    if (!open || open.status !== "open") throw new Error("Table not open");
    const already = await q(
      "select 1 from table_seats where table_id = $1 and member_id = $2",
      [tableId, memberId],
    );
    if (already.length) throw new Error("Already seated");
    const [member] = await q<{ display_name: string; chip_balance: string; club_id: string; status: string }>(
      "select display_name, chip_balance, club_id, status from members where id = $1 for update",
      [memberId],
    );
    if (!member) throw new Error("Player not found");
    if (member.status === "removed") throw new Error("You are no longer in this club");
    if (member.club_id !== open.club_id) throw new Error("This table belongs to another club");
    // left the same game and blinds before 10 hands: 5 minutes first
    await checkEarlyLeave(tableId, memberId, q);
    // back soon after leaving with a win: at least the same chips, even above the table maximum.
    // Checked here, with the player locked, so two taps or a leave at the same moment can't slip past.
    const back = await returnStack(tableId, memberId, q);
    if (back && buyIn < back.need) {
      throw new Error(`You left this table with ${gbp(back.left)}. You need at least ${gbp(back.need)} to sit down again for now.`);
    }
    if (buyIn > Math.max(num(table.buyin_max), back?.need ?? 0)) {
      throw new Error(`Buy-in must be ${gbp(back?.need ?? table.buyin_min)}–${gbp(Math.max(num(table.buyin_max), back?.need ?? 0))}`);
    }
    if (num(member.chip_balance) < buyIn) throw new Error("Not enough club chips");
    const claimed = await q(
      `update table_seats
       set member_id = $3, display_name = $4, stack = $5, is_bot = false, sitting_out = false
       where table_id = $1 and seat_no = $2 and member_id is null
       returning seat_no`,
      [tableId, seatNo, memberId, member.display_name, buyIn],
    );
    if (!claimed.length) throw new Error("Seat taken");
    const paid = await q(
      `update members set chip_balance = chip_balance - $2
       where id = $1 and chip_balance >= $2 returning id`,
      [memberId, buyIn],
    );
    if (!paid.length) throw new Error("Not enough club chips");
    await q(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
       values ($1, $2, $3, $4, $5, 'player')`,
      [id("led"), member.club_id || DEFAULT_CLUB_ID, memberId, -buyIn, `table_buyin:${tableId}`],
    );
  });
  return getTableView(tableId, memberId);
}
