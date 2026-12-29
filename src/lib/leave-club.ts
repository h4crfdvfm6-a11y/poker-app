import { writeAdminLog } from "./admin-audit";
import { sql, withTransaction } from "./db";
import { id } from "./ids";

/**
 * A player leaves one club. Same chip handling as an admin removing them:
 * the membership is marked removed and any chips left are taken out of play,
 * with a chip record. The account and the player's other clubs stay.
 */
export async function leaveClub(memberId: string, accountId: string) {
  return withTransaction(async (q) => {
    const [me] = await q<{
      id: string;
      club_id: string;
      role: string;
      status: string;
      display_name: string;
      chip_balance: string | number;
      account_id: string | null;
    }>(
      `select id, club_id, role, status, display_name, chip_balance, account_id
       from members where id = $1 for update`,
      [memberId],
    );
    if (!me || me.account_id !== accountId || me.status === "removed") {
      throw new Error("You are not in that club");
    }
    if (me.role === "owner") throw new Error("The club owner can't leave their own club");
    if (me.role === "bot" || me.role === "system") throw new Error("This account can't leave here");

    const [seat] = await q<{ title: string }>(
      `select t.title from table_seats s join cash_tables t on t.id = s.table_id
       where s.member_id = $1 limit 1`,
      [memberId],
    );
    if (seat) throw new Error(`You're still sitting at ${seat.title}. Leave the table first.`);

    const [entry] = await q<{ title: string }>(
      `select t.title from tournament_entries e join tournaments t on t.id = e.tournament_id
       where e.member_id = $1 and t.status in ('scheduled', 'running') limit 1`,
      [memberId],
    );
    if (entry) throw new Error(`You're entered in ${entry.title}. Leave that tournament first.`);

    const balance = Number(me.chip_balance) || 0;
    const changed = await q<{ id: string }>(
      `update members set status = 'removed', chip_balance = 0
       where id = $1 and status <> 'removed' returning id`,
      [memberId],
    );
    if (!changed.length) throw new Error("You are not in that club");
    if (balance !== 0) {
      await q(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
         values ($1, $2, $3, $4, 'player_left_club', 'player')`,
        [id("led"), me.club_id, memberId, -balance],
      );
    }
    await writeAdminLog(q, "Player left", me.display_name, me.club_id);

    const [next] = await q<{ id: string }>(
      `select id from members where account_id = $1 and status <> 'removed' order by id limit 1`,
      [accountId],
    );
    return { clubId: me.club_id, chips: balance, nextMemberId: next?.id ?? null };
  });
}
