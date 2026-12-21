import { DEFAULT_CLUB_ID, getTournament, num } from "./club";
import { sql, withTransaction } from "./db";
import { id } from "./ids";

/**
 * Cancel a tournament that hasn't started: everyone who registered gets their
 * buy-in and fee back, and the fee comes back out of the club's rake.
 */
export async function cancelScheduledTournament(tournamentId: string) {
  const tournament = await getTournament(tournamentId);
  const refund = num(tournament.buy_in) + num(tournament.fee);
  const refunded = await withTransaction(async (q) => {
    const claimed = await q(
      `update tournaments set status = 'cancelled' where id = $1 and status = 'scheduled' returning id`,
      [tournamentId],
    );
    if (!claimed.length) throw new Error("Only a tournament that hasn't started can be cancelled");

    const entries = await q<{ member_id: string }>(
      `delete from tournament_entries where tournament_id = $1 returning member_id`,
      [tournamentId],
    );
    for (const e of entries) {
      if (refund <= 0) continue;
      await q("update members set chip_balance = chip_balance + $2 where id = $1", [
        e.member_id,
        refund,
      ]);
      await q(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
         values ($1, $2, $3, $4, $5, 'system')`,
        [
          id("led"),
          tournament.club_id || DEFAULT_CLUB_ID,
          e.member_id,
          refund,
          `mtt_cancel:${tournamentId}`,
        ],
      );
    }
    const fees = num(tournament.fee) * entries.length;
    if (fees > 0) {
      await q(
        `update club_rake set total_rake = greatest(total_rake - $1, 0), updated_at = now() where club_id = $2`,
        [fees, tournament.club_id || DEFAULT_CLUB_ID],
      );
    }
    return entries.length;
  });
  return { refunded };
}
