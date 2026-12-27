import { withTransaction } from "./db";
import { id } from "./ids";
import { closeTable, finishTournament, settleBusts, tablesOf } from "./mtt";
import { effectivePayouts } from "./payouts";
import { shareWhatIsLeft } from "./stop-refunds";
import { ensureRebuySchema } from "./tournament-rebuy";

type Tx = Parameters<Parameters<typeof withTransaction>[0]>[0];

const num = (v: unknown) => Number(v ?? 0) || 0;
const cents = (n: number) => Math.round(n * 100) / 100;

export type StopResult = {
  title: string;
  /** it was already down to one player, so it finished normally instead */
  finished: boolean;
  /** still in when it was stopped, bots included */
  players: number;
  toPlayers: number;
  toBotFund: number;
  /** entry fees given back, already counted in toPlayers */
  feesBack: number;
};

/** Chips by player at a table whose hand is dropped: what they had, with their bets back. */
function chipsInHand(stateJson: string): Map<string, number> {
  const out = new Map<string, number>();
  try {
    const st = JSON.parse(stateJson || "{}") as {
      street?: string;
      seats?: Array<{ memberId?: string; stack?: number; contributed?: number; bet?: number }>;
    };
    for (const s of st.seats ?? []) {
      if (!s.memberId) continue;
      // at the showdown the pot has already gone to the winners' stacks
      const back = st.street === "showdown" ? 0 : Math.max(0, num(s.contributed), num(s.bet));
      out.set(s.memberId, num(s.stack) + back);
    }
  } catch {
    /* no hand to read: the seats have the chips */
  }
  return out;
}

/**
 * Stop a tournament that is being played. Prizes and bounties already paid stay
 * paid, a hand in progress is dropped, and what is left is shared as explained
 * in stop-refunds.ts. The bounty on your own head is yours. A bot's part goes
 * to the club's bot fund. Players still in get their entry fees back from the
 * club's rake.
 */
export async function stopRunningTournament(tournamentId: string): Promise<StopResult> {
  await ensureRebuySchema();
  for (let attempt = 1; ; attempt++) {
    try {
      return await withTransaction((q) => stop(q, tournamentId));
    } catch (error) {
      // Two tables settling at this moment can make the database pick a loser: nothing was changed, try again.
      const deadlock = (error as { code?: string } | null)?.code === "40P01";
      if (!deadlock || attempt >= 3) throw error;
    }
  }
}

async function stop(q: Tx, tournamentId: string): Promise<StopResult> {
  // Same lock order as a finish or a rebuy: tables, their hands, then the tournament.
  const tables = await q<{ id: string }>(
    `select c.id from cash_tables c where ${tablesOf("$1")} and c.status = 'open' order by c.id for update`,
    [tournamentId],
  );
  const ids = tables.map((x) => x.id);
  const hands = await q<{ table_id: string; phase: string; hand_no: number; settled_hand_no: number; state_json: string }>(
    `select table_id, phase, hand_no, settled_hand_no, state_json from table_runtime
     where table_id = any($1) order by table_id for update`,
    [ids],
  );
  const [t] = await q<{
    id: string;
    club_id: string;
    title: string;
    kind: string | null;
    status: string;
    buy_in: string;
    fee: string;
    bounty_pct: number | null;
    prize_pool: string | number;
    payouts_json: string | null;
    table_id: string | null;
    just_started: boolean;
  }>(
    `select *, (blind_level = 1 and level_started_at > now() - interval '10 seconds') as just_started
     from tournaments where id = $1 for update`,
    [tournamentId],
  );
  if (!t) throw new Error("Tournament not found");
  if (t.status !== "running") throw new Error("Only a tournament that is being played can be stopped");
  // The start puts out tables and bounties step by step: let it finish first.
  if (!t.table_id || t.just_started) throw new Error("This tournament has only just started. Try again in 10 seconds.");

  // Players knocked out in a hand that is over get their place, prize and bounty first.
  // The time to decide on a rebuy ends now.
  const inHand = new Map<string, number>();
  for (const h of hands) {
    if (h.phase === "hand" || (h.phase === "showdown" && h.settled_hand_no !== h.hand_no)) {
      for (const [m, chips] of chipsInHand(h.state_json)) inHand.set(m, chips);
      continue;
    }
    await q("update table_seats set rebuy_deadline = null where table_id = $1", [h.table_id]);
    await settleBusts(q, t, h.table_id);
  }

  const still = await q<{ member_id: string; bounty: string; is_bot: boolean; rebuys: number; stack: string }>(
    `select e.member_id, e.bounty, (m.role = 'bot') as is_bot,
            (select max(s.stack) from table_seats s where s.table_id = any($2) and s.member_id = e.member_id) as stack,
            (select count(*)::int from tournament_rebuys r
             where r.tournament_id = e.tournament_id and r.member_id = e.member_id) as rebuys
     from tournament_entries e join members m on m.id = e.member_id
     where e.tournament_id = $1 and e.finish_place is null
       and exists (select 1 from table_seats s where s.table_id = any($2) and s.member_id = e.member_id)
     order by e.member_id`,
    [t.id, ids],
  );
  // Without this, finishing would close the tournament and pay nobody.
  if (!still.length) throw new Error("No player is left at a table, so there is nobody to pay. Nothing was changed.");
  if (still.length === 1) {
    // A hand that was never settled may not have put the winner's chips on the seat yet, and a winner needs chips.
    const last = still[0]!;
    await q("update table_seats set stack = $3 where table_id = any($1) and member_id = $2", [
      ids,
      last.member_id,
      Math.max(1, inHand.get(last.member_id) ?? 0, num(last.stack)),
    ]);
    await finishTournament(q, t);
    return { title: t.title, finished: true, players: still.length, toPlayers: 0, toBotFund: 0, feesBack: 0 };
  }

  const [paid] = await q<{ paid: string | null }>(
    "select sum(prize) as paid from tournament_entries where tournament_id = $1",
    [t.id],
  );
  let left = Math.max(0, cents(num(t.prize_pool) - num(paid?.paid)));
  let toBotFund = 0;
  const [club] = await q<{ total_rake: string }>("select total_rake from club_rake where club_id = $1 for update", [
    t.club_id,
  ]);
  /** never take more out of the club's rake than is there */
  let rake = Math.max(0, num(club?.total_rake));
  let fromRake = 0;
  const takeRake = (want: number) => {
    const got = cents(Math.min(want, rake));
    rake = cents(rake - got);
    fromRake = cents(fromRake + got);
    return got;
  };
  const bountyPct = t.kind === "spin" ? 0 : Math.max(0, Math.min(90, num(t.bounty_pct)));
  const intoPool = cents(num(t.buy_in) - Math.floor(num(t.buy_in) * bountyPct) / 100);

  if (t.kind === "spin") {
    // Undo the multiplier, so only the buy-ins are shared: chips the bot fund
    // added go back to it, and buy-ins the club took come back from its rake.
    const [n] = await q<{ n: number }>(
      `select count(*)::int as n from tournament_entries e join members m on m.id = e.member_id
       where e.tournament_id = $1 and m.role <> 'bot'`,
      [t.id],
    );
    const buyIns = cents(num(t.buy_in) * num(n?.n));
    if (left > buyIns) {
      toBotFund = cents(left - buyIns);
      left = buyIns;
    } else if (left < buyIns) {
      left = cents(left + takeRake(cents(buyIns - left)));
    }
  }

  // A player who left the tournament gave up their place. The bounty still on their head joins what is left.
  const gone = await q<{ bounty: string }>(
    `with g as (
       select member_id, bounty from tournament_entries
       where tournament_id = $1 and finish_place is null and bounty > 0 and not (member_id = any($2)))
     update tournament_entries e set bounty = 0 from g
     where e.tournament_id = $1 and e.member_id = g.member_id returning g.bounty`,
    [t.id, still.map((p) => p.member_id)],
  );
  left = cents(left + gone.reduce((a, g) => a + num(g.bounty), 0));

  // In the prize places once somebody is out and everyone still in is sure of a prize.
  const [all] = await q<{ n: number }>(
    "select count(*)::int as n from tournament_entries where tournament_id = $1",
    [t.id],
  );
  const pcts = effectivePayouts({ kind: t.kind, payoutsJson: t.payouts_json, players: num(all?.n) });
  const inPrizes = still.length < num(all?.n) && still.length <= pcts.length;
  const lowestPrize = inPrizes ? Math.floor(num(t.prize_pool) * pcts[still.length - 1]!) / 100 : null;

  const shares = shareWhatIsLeft(
    left,
    still.map((p) => ({
      memberId: p.member_id,
      paid: p.is_bot ? 0 : cents(intoPool * (1 + num(p.rebuys))),
      chips: inHand.get(p.member_id) ?? num(p.stack),
    })),
    lowestPrize,
  );
  // One fee for the entry and one for each rebuy.
  const fees = new Map(
    still.map((p) => [p.member_id, p.is_bot ? 0 : takeRake(cents(num(t.fee) * (1 + num(p.rebuys))))]),
  );
  const feesBack = cents([...fees.values()].reduce((a, b) => a + b, 0));
  if (fromRake > 0) {
    await q("update club_rake set total_rake = total_rake - $1, updated_at = now() where club_id = $2", [
      fromRake,
      t.club_id,
    ]);
  }

  let toPlayers = 0;
  for (const p of still) {
    const amount = cents((shares.get(p.member_id) ?? 0) + num(p.bounty) + (fees.get(p.member_id) ?? 0));
    // No finishing place, but a finish time: that is how a stopped entry is recognised.
    await q(
      `update tournament_entries set prize = $3, bounty = 0, busted_at = now()
       where tournament_id = $1 and member_id = $2`,
      [t.id, p.member_id, amount],
    );
    if (amount <= 0) continue;
    if (p.is_bot) {
      toBotFund = cents(toBotFund + amount);
      continue;
    }
    toPlayers = cents(toPlayers + amount);
    await q("update members set chip_balance = chip_balance + $2 where id = $1", [p.member_id, amount]);
    await q(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
       values ($1,$2,$3,$4,$5,'admin')`,
      [id("led"), t.club_id, p.member_id, amount, `mtt_stopped:${t.id}`],
    );
  }
  if (toBotFund > 0) {
    await q("update club_rake set bot_float = bot_float + $1, updated_at = now() where club_id = $2", [
      toBotFund,
      t.club_id,
    ]);
  }

  await q("update tournaments set status = 'cancelled', paused_at = null where id = $1", [t.id]);
  for (const tableId of ids) await closeTable(q, tableId);
  return { title: t.title, finished: false, players: still.length, toPlayers, toBotFund, feesBack };
}
