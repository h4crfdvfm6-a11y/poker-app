import { withTransaction } from "./db";
import { id } from "./ids";
import { DEFAULT_CLUB_ID } from "./club";

const HOUSE_MEMBER_ID = "mem_fa_house";
/** The bot fund a new club starts with. */
export const START_BOT_FLOAT = 250000;

const num = (v: unknown) => Number(v ?? 0) || 0;
const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Admin: clean start before a test. One player (by name) keeps their chips,
 * plus any chips they have sitting at a cash table and any tournament they're
 * registered for but hasn't started. Everyone else goes to 0. Every table
 * closes, every open tournament is cancelled, the club rake and the bad beat
 * jackpot go to 0 and the bot fund goes back to its starting amount. Every
 * change is written to the chip records, so the chip check stays clean.
 */
export async function resetClubForTest(keepName: string) {
  const name = keepName.trim();
  if (!name) throw new Error("Type the name of the player who keeps their chips");
  return withTransaction(async (q) => {
    const keepers = await q<{ id: string; display_name: string; chip_balance: string }>(
      `select id, display_name, chip_balance from members
       where club_id = $1 and role in ('player', 'admin') and coalesce(status, 'active') <> 'removed'
         and lower(trim(display_name)) = lower($2)
       for update`,
      [DEFAULT_CLUB_ID, name],
    );
    if (keepers.length === 0) throw new Error(`No player called "${name}"`);
    if (keepers.length > 1) throw new Error(`${keepers.length} players are called "${name}" — rename one first`);
    const keeper = keepers[0]!;

    const credit = async (amount: number, reason: string) => {
      const a = round2(amount);
      if (a <= 0) return 0;
      await q("update members set chip_balance = chip_balance + $2 where id = $1", [keeper.id, a]);
      await q(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
         values ($1,$2,$3,$4,$5,'admin')`,
        [id("led"), DEFAULT_CLUB_ID, keeper.id, a, reason],
      );
      return a;
    };

    // 1. the keeper's chips at cash tables come back to their balance
    let backFromTables = 0;
    const seats = await q<{ table_id: string; seat_no: number; stack: string; phase: string | null; state_json: string | null }>(
      `select s.table_id, s.seat_no, s.stack, r.phase, r.state_json
       from table_seats s join cash_tables c on c.id = s.table_id
       left join table_runtime r on r.table_id = s.table_id
       where s.member_id = $1 and c.status = 'open' and coalesce(c.format, 'ring') <> 'tournament'`,
      [keeper.id],
    );
    for (const s of seats) {
      let amount = num(s.stack);
      if (s.phase === "hand" && s.state_json && s.state_json !== "{}") {
        try {
          const st = JSON.parse(s.state_json) as {
            seats?: Array<{ memberId: string; stack?: number; contributed?: number; bet?: number }>;
          };
          const live = st.seats?.find((x) => x.memberId === keeper.id);
          // a hand in play is cancelled for them: what they put in comes back too
          if (live) amount = num(live.stack) + Math.max(0, num(live.contributed), num(live.bet));
        } catch {
          /* keep the seat stack */
        }
      }
      backFromTables += await credit(amount, `test_reset_cashout:${s.table_id}`);
    }

    // 2. tournaments they registered for that haven't started: buy-in + fee back
    let refunds = 0;
    const regs = await q<{ id: string; buy_in: string; fee: string }>(
      `select t.id, t.buy_in, t.fee from tournaments t
       join tournament_entries e on e.tournament_id = t.id and e.member_id = $1
       where t.club_id = $2 and t.status = 'scheduled'`,
      [keeper.id, DEFAULT_CLUB_ID],
    );
    for (const r of regs) refunds += await credit(num(r.buy_in) + num(r.fee), `test_reset_refund:${r.id}`);

    // 3. everyone else to 0 (with a chip record for each)
    const others = await q<{ id: string; chip_balance: string }>(
      `select id, chip_balance from members
       where club_id = $1 and role in ('player', 'admin') and id <> $2 and chip_balance <> 0
       for update`,
      [DEFAULT_CLUB_ID, keeper.id],
    );
    let removed = 0;
    for (const m of others) {
      const bal = num(m.chip_balance);
      removed = round2(removed + bal);
      await q(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
         values ($1,$2,$3,$4,'test_reset','admin')`,
        [id("led"), DEFAULT_CLUB_ID, m.id, -bal],
      );
      await q("update members set chip_balance = 0 where id = $1", [m.id]);
    }

    // 4. open tournaments cancelled, every table closed and emptied
    const cancelled = await q(
      `update tournaments set status = 'cancelled'
       where club_id = $1 and status in ('scheduled', 'running') returning id`,
      [DEFAULT_CLUB_ID],
    );
    const closed = await q<{ id: string }>(
      "update cash_tables set status = 'closed' where club_id = $1 and status = 'open' returning id",
      [DEFAULT_CLUB_ID],
    );
    for (const t of closed) {
      await q(
        `update table_seats set member_id = null, display_name = '', stack = 0, is_bot = false,
         sitting_out = false where table_id = $1`,
        [t.id],
      );
      await q(
        `update table_runtime set phase = 'finished', state_json = '{}', version = version + 1,
         updated_at = now() where table_id = $1`,
        [t.id],
      );
    }
    await q(
      `delete from table_addons
       where table_id in (select id from cash_tables where club_id = $1)`,
      [DEFAULT_CLUB_ID],
    );

    // 5. club totals: rake 0, jackpot 0 (ladder back to the top), bot fund to its start
    await q("update club_rake set total_rake = 0, updated_at = now() where club_id = $1", [DEFAULT_CLUB_ID]);
    await q(
      `update bbjp_settings set balance = 0, backup = 0, omaha_balance = 0, omaha_backup = 0,
       cycle_collections = 0, ladder_base_idx = 0,
       ladder_base_balance = 0, updated_at = now() where club_id = $1`,
      [DEFAULT_CLUB_ID],
    );
    const [fl] = await q<{ bot_float: string }>("select bot_float from club_rake where club_id = $1", [
      DEFAULT_CLUB_ID,
    ]);
    const floatDiff = round2(START_BOT_FLOAT - num(fl?.bot_float));
    if (floatDiff !== 0) {
      await q("update club_rake set bot_float = $2 where club_id = $1", [DEFAULT_CLUB_ID, START_BOT_FLOAT]);
      await q(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
         select $1,$2,$3,$4,'test_reset_bot_fund','admin' where exists (select 1 from members where id = $3)`,
        [id("led"), DEFAULT_CLUB_ID, HOUSE_MEMBER_ID, floatDiff],
      );
    }

    const [after] = await q<{ chip_balance: string }>("select chip_balance from members where id = $1", [keeper.id]);
    return {
      keeper: keeper.display_name,
      keeperBalance: num(after?.chip_balance),
      backFromTables,
      refunds,
      playersReset: others.length,
      chipsRemoved: removed,
      tablesClosed: closed.length,
      tournamentsCancelled: cancelled.length,
    };
  });
}
