import { ensureHouseMember, houseMemberId } from "./club";
import { sql } from "./db";
import { id } from "./ids";
import { effectivePayouts, readPayoutInput } from "./payouts";
import { isGameType, maxSeatsFor, type GameType } from "./poker/variants";

/**
 * Multi-table tournaments: which tournament a table belongs to, paying the
 * places, moving players to balance the tables and breaking tables as players
 * bust, until everyone left is at the final table.
 */

type Q = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;

/** SQL for "the tournament of table $n" (older tables only have tournaments.table_id). */
export function tourneyOf(param = "$1") {
  return `(select coalesce(c.tournament_id, (select x.id from tournaments x where x.table_id = c.id limit 1))
           from cash_tables c where c.id = ${param})`;
}

/** SQL condition on cash_tables `c`: belongs to tournament $n. */
export function tablesOf(param = "$1") {
  return `(c.tournament_id = ${param} or c.id = (select x.table_id from tournaments x where x.id = ${param}))`;
}

const num = (v: unknown) => Number(v ?? 0) || 0;

/** 9 a table (fewer for games that seat fewer) */
export function seatsPerTable(gameType: string | null | undefined): number {
  return Math.min(9, maxSeatsFor((gameType && isGameType(gameType) ? gameType : "NLH") as GameType));
}

/** Open one table of a tournament, with these players in its first seats. */
export async function openTournamentTable(
  q: Q,
  input: {
    /** made by the caller when it must be known before the table exists */
    tableId?: string;
    tournamentId: string;
    clubId: string;
    title: string;
    gameType: string;
    sb: number;
    bb: number;
    seats: number;
    stack: number;
    players: Array<{ member_id: string; display_name: string; is_bot: boolean }>;
  },
): Promise<string> {
  const tableId = input.tableId ?? id("tbl");
  await q(
    `insert into cash_tables (
      id, club_id, title, game_type, format, sb, bb, seats,
      buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled, is_private, status, tournament_id
    ) values ($1,$2,$3,$4,'tournament',$5,$6,$7,$8,$8,0,0,false,false,'open',$9)`,
    [tableId, input.clubId, input.title, input.gameType, input.sb, input.bb, input.seats, input.stack, input.tournamentId],
  );
  for (let i = 0; i < input.seats; i++) {
    const p = input.players[i];
    await q(
      `insert into table_seats (table_id, seat_no, member_id, display_name, stack, is_bot, sitting_out)
       values ($1,$2,$3,$4,$5,$6,false)`,
      [tableId, i, p?.member_id ?? null, p?.display_name ?? "", p ? input.stack : 0, Boolean(p?.is_bot)],
    );
  }
  await q(
    `insert into table_runtime (table_id, hand_no, button_seat, version, phase, state_json)
     values ($1, 0, 0, 0, 'waiting', '{}')`,
    [tableId],
  );
  return tableId;
}

type TournamentRow = {
  id: string;
  club_id: string;
  title: string;
  kind: string | null;
  prize_pool: string | number;
  payouts_json: string | null;
  table_id: string | null;
};

async function payPlace(
  q: Q,
  t: TournamentRow,
  memberId: string,
  isBot: boolean,
  place: number,
  amount: number,
) {
  await q(
    `update tournament_entries set finish_place = $3, prize = $4, busted_at = now()
     where tournament_id = $1 and member_id = $2`,
    [t.id, memberId, place, amount],
  );
  if (amount > 0 && !isBot) {
    await q("update members set chip_balance = chip_balance + $2 where id = $1", [memberId, amount]);
    await q(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
       values ($1,$2,$3,$4,$5,'system')`,
      [id("led"), t.club_id, memberId, amount, `mtt_prize:${t.id}:${place}`],
    );
  } else if (amount > 0 && isBot) {
    // A bot's prize stays in the club, in the bot fund.
    await q(
      `update club_rake set bot_float = bot_float + $1, updated_at = now() where club_id = $2`,
      [amount, t.club_id],
    );
  }
}

async function paidSoFar(q: Q, tournamentId: string) {
  const [row] = await q<{ paid: string | null }>(
    "select sum(prize) as paid from tournament_entries where tournament_id = $1",
    [tournamentId],
  );
  return num(row?.paid);
}

async function entrantCount(q: Q, tournamentId: string) {
  const [row] = await q<{ n: number }>(
    "select count(*)::int as n from tournament_entries where tournament_id = $1",
    [tournamentId],
  );
  return Number(row?.n ?? 0);
}

/**
 * Players on this table who are out (no chips, no rebuy waiting) get their
 * finishing place and prize and leave the table. Several out in the same hand:
 * the one who started the hand with more chips finishes higher.
 */
export async function settleBusts(q: Q, t: TournamentRow, tableId: string) {
  const busted = await q<{ member_id: string; is_bot: boolean }>(
    `select s.member_id, s.is_bot from table_seats s
     join tournament_entries e on e.tournament_id = $2 and e.member_id = s.member_id
     where s.table_id = $1 and s.member_id is not null and s.stack <= 0
       and (s.rebuy_deadline is null or s.rebuy_deadline <= now())
       and e.finish_place is null`,
    [tableId, t.id],
  );
  if (!busted.length) return;
  // chips each had at the start of the last hand (what they put in, as they ended on 0)
  const [rt] = await q<{ state_json: string }>(
    "select state_json from table_runtime where table_id = $1",
    [tableId],
  );
  const started = new Map<string, number>();
  try {
    const st = JSON.parse(rt?.state_json || "{}") as { seats?: Array<{ memberId: string; contributed?: number }> };
    for (const s of st.seats ?? []) started.set(s.memberId, num(s.contributed));
  } catch {
    /* no hand */
  }
  busted.sort((a, b) => (started.get(b.member_id) ?? 0) - (started.get(a.member_id) ?? 0));
  await payBounties(q, t, busted.map((b) => b.member_id), rt?.state_json);
  // places count down from the number of players not placed yet, so two tables
  // settling at nearly the same time never give out the same place
  const [unplaced] = await q<{ n: number }>(
    "select count(*)::int as n from tournament_entries where tournament_id = $1 and finish_place is null",
    [t.id],
  );
  const worst = Number(unplaced?.n ?? 0);
  const pcts = effectivePayouts({
    kind: t.kind,
    payoutsJson: t.payouts_json,
    players: await entrantCount(q, t.id),
  });
  const pool = num(t.prize_pool);
  for (let i = 0; i < busted.length; i++) {
    const b = busted[i]!;
    const place = worst - (busted.length - 1 - i);
    let amount = 0;
    if (place > 1 && place <= pcts.length) {
      amount = Math.floor(pool * pcts[place - 1]! ) / 100;
      amount = Math.max(0, Math.min(amount, pool - (await paidSoFar(q, t.id))));
    }
    await payPlace(q, t, b.member_id, b.is_bot, place, amount);
    await q(
      `update table_seats set member_id = null, display_name = '', stack = 0, is_bot = false,
       sitting_out = false, rebuy_deadline = null where table_id = $1 and member_id = $2`,
      [tableId, b.member_id],
    );
  }
}

/** The winner gets what is left of the prize pool; every table closes. */
export async function finishTournament(q: Q, t: TournamentRow) {
  const [winner] = await q<{ member_id: string; is_bot: boolean }>(
    `select s.member_id, s.is_bot from table_seats s join cash_tables c on c.id = s.table_id
     where ${tablesOf("$1")} and c.status = 'open' and s.member_id is not null and s.stack > 0
     order by s.stack desc limit 1`,
    [t.id],
  );
  const winnerId = winner?.member_id ?? null;
  // Bounty Hunters: the winner also collects the bounty on their own head
  if (winner) await creditBounty(q, t, winner.member_id, winner.is_bot, null);
  const pool = num(t.prize_pool);
  const left = Math.max(0, Math.round((pool - (await paidSoFar(q, t.id))) * 100) / 100);
  if (winner) await payPlace(q, t, winner.member_id, winner.is_bot, 1, left);
  await q("update tournaments set status = 'finished', winner_member_id = $2 where id = $1", [
    t.id,
    winnerId,
  ]);
  const tables = await q<{ id: string }>(
    `select c.id from cash_tables c where ${tablesOf("$1")} and c.status = 'open'`,
    [t.id],
  );
  for (const tb of tables) await closeTable(q, tb.id);
  return { tournamentId: t.id, winnerId, prizePool: left };
}

/** Pay a bounty amount in club chips (a bot's goes to the club's bot fund). `amount` null = their whole own bounty. */
async function creditBounty(q: Q, t: TournamentRow, memberId: string, isBot: boolean, amount: number | null) {
  let pay = amount;
  if (pay == null) {
    const [me] = await q<{ bounty: string }>(
      "select bounty from tournament_entries where tournament_id = $1 and member_id = $2",
      [t.id, memberId],
    );
    pay = num(me?.bounty);
    await q("update tournament_entries set bounty = 0 where tournament_id = $1 and member_id = $2", [
      t.id,
      memberId,
    ]);
  }
  pay = Math.round(pay * 100) / 100;
  if (pay <= 0) return;
  await q(
    "update tournament_entries set bounties_won = bounties_won + $3 where tournament_id = $1 and member_id = $2",
    [t.id, memberId, pay],
  );
  if (isBot) {
    // Same as creditBotFloat, but inside this transaction: the fund and its line in the chip log.
    await ensureHouseMember(t.club_id, q);
    await q("update club_rake set bot_float = bot_float + $1, updated_at = now() where club_id = $2", [
      pay,
      t.club_id,
    ]);
  } else {
    await q("update members set chip_balance = chip_balance + $2 where id = $1", [memberId, pay]);
  }
  await q(
    `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
     values ($1,$2,$3,$4,$5,'system')`,
    [id("led"), t.club_id, isBot ? houseMemberId(t.club_id) : memberId, pay, `mtt_bounty:${t.id}`],
  );
}

export type BountyShare = {
  memberId: string;
  /** paid now, in club chips */
  cash: number;
  /** added to the winner's own bounty */
  progressive: number;
};

/**
 * Split one bounty in whole cents. Knockers are ordered by member id so the
 * same winners always receive the same remainder pennies. Each share is then
 * halved; an odd cent stays on the winner's bounty.
 */
export function splitBounty(bounty: number, knockerIds: string[]): BountyShare[] {
  const ids = [...new Set(knockerIds.filter(Boolean))].sort();
  const cents = Math.round(Number(bounty) * 100);
  if (!ids.length || cents <= 0) return [];
  const base = Math.floor(cents / ids.length);
  let remainder = cents % ids.length;
  return ids.map((memberId) => {
    const share = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
    const cashCents = Math.floor(share / 2);
    return {
      memberId,
      cash: cashCents / 100,
      progressive: (share - cashCents) / 100,
    };
  });
}

/**
 * Bounty Hunters (progressive knockout): whoever knocks a player out wins their
 * bounty — half paid straight away in club chips, half added to their own
 * bounty. Several winners of that hand share it.
 */
async function payBounties(q: Q, t: TournamentRow, bustedIds: string[], stateJson: string | undefined) {
  if (!bustedIds.length) return;
  const heads = await q<{ member_id: string; bounty: string }>(
    `select member_id, bounty from tournament_entries
     where tournament_id = $1 and member_id = any($2) and bounty > 0`,
    [t.id, bustedIds],
  );
  if (!heads.length) return;
  let knockers: string[] = [];
  try {
    const st = JSON.parse(stateJson || "{}") as {
      seats?: Array<{ seat: number; memberId: string }>;
      result?: { winners?: Array<{ seat: number; amount: number }> };
    };
    const bySeat = new Map((st.seats ?? []).map((s) => [s.seat, s.memberId]));
    knockers = [
      ...new Set(
        (st.result?.winners ?? [])
          .filter((w) => (w.amount ?? 0) > 0)
          .map((w) => bySeat.get(w.seat))
          .filter((m): m is string => Boolean(m) && !bustedIds.includes(m!)),
      ),
    ];
  } catch {
    /* no hand to read */
  }
  const bots = new Map(
    (
      await q<{ member_id: string; is_bot: boolean }>(
        `select s.member_id, s.is_bot from table_seats s join cash_tables c on c.id = s.table_id
         where ${tablesOf("$1")} and s.member_id = any($2)`,
        [t.id, knockers],
      )
    ).map((r) => [r.member_id, r.is_bot]),
  );
  for (const h of heads) {
    const bounty = num(h.bounty);
    await q("update tournament_entries set bounty = 0 where tournament_id = $1 and member_id = $2", [
      t.id,
      h.member_id,
    ]);
    if (!knockers.length) {
      // Nobody to award it to: keep the chips in the prize pool.
      await q("update tournaments set prize_pool = prize_pool + $2 where id = $1", [t.id, bounty]);
      t.prize_pool = num(t.prize_pool) + bounty;
      continue;
    }
    for (const share of splitBounty(bounty, knockers)) {
      await creditBounty(q, t, share.memberId, bots.get(share.memberId) ?? false, share.cash);
      await q(
        "update tournament_entries set bounty = bounty + $3 where tournament_id = $1 and member_id = $2",
        [t.id, share.memberId, share.progressive],
      );
    }
  }
}

export async function closeTable(q: Q, tableId: string) {
  await q("update cash_tables set status = 'closed' where id = $1", [tableId]);
  await q(
    `update table_seats set member_id = null, display_name = '', stack = 0, is_bot = false,
     sitting_out = false, rebuy_deadline = null where table_id = $1`,
    [tableId],
  );
  await q(
    `update table_runtime set phase = 'finished', state_json = '{}', version = version + 1,
     updated_at = now() where table_id = $1`,
    [tableId],
  );
}

/** Put a player in a free seat at another table of the tournament. */
async function seatAt(
  q: Q,
  destId: string,
  p: { member_id: string; display_name: string; stack: string | number; is_bot: boolean },
) {
  const [free] = await q<{ seat_no: number }>(
    `select seat_no from table_seats where table_id = $1 and member_id is null order by seat_no limit 1`,
    [destId],
  );
  if (!free) return false;
  const moved = await q(
    `update table_seats set member_id = $3, display_name = $4, stack = $5, is_bot = $6,
     sitting_out = false, rebuy_deadline = null
     where table_id = $1 and seat_no = $2 and member_id is null returning seat_no`,
    [destId, free.seat_no, p.member_id, p.display_name, p.stack, p.is_bot],
  );
  return moved.length > 0;
}

/**
 * Between hands at this table: break it if the players left fit on fewer
 * tables (it must be the smallest), or send one player to the shortest table
 * when this one has 2 or more extra. Returns true when this table was closed.
 */
export async function balanceTables(q: Q, t: TournamentRow, tableId: string): Promise<boolean> {
  const tables = await q<{ id: string; seats: number; n: number }>(
    `select c.id, c.seats,
       (select count(*)::int from table_seats s where s.table_id = c.id and s.member_id is not null) as n
     from cash_tables c where ${tablesOf("$1")} and c.status = 'open' order by c.id`,
    [t.id],
  );
  if (tables.length <= 1) return false;
  const me = tables.find((x) => x.id === tableId);
  if (!me) return false;
  const size = Math.max(...tables.map((x) => x.seats));
  const total = tables.reduce((a, x) => a + x.n, 0);
  const byCount = [...tables].sort((a, b) => a.n - b.n || (a.id < b.id ? 1 : -1));

  const players = await q<{
    seat_no: number;
    member_id: string;
    display_name: string;
    stack: string;
    is_bot: boolean;
  }>(
    `select seat_no, member_id, display_name, stack, is_bot from table_seats
     where table_id = $1 and member_id is not null order by seat_no`,
    [tableId],
  );

  // break this table: everyone fits on the other tables
  if (total <= (tables.length - 1) * size && byCount[0]!.id === tableId) {
    const others = tables.filter((x) => x.id !== tableId).map((x) => ({ ...x }));
    for (const p of players) {
      others.sort((a, b) => a.n - b.n);
      const dest = others.find((x) => x.n < x.seats);
      if (!dest || !(await seatAt(q, dest.id, p))) {
        throw new Error("Could not move every player off this table");
      }
      dest.n++;
      await q("update table_seats set member_id = null, display_name = '', stack = 0, is_bot = false where table_id = $1 and member_id = $2", [tableId, p.member_id]);
    }
    await closeTable(q, tableId);
    const left = others.sort((a, b) => b.n - a.n);
    if (t.table_id === tableId || left.length === 1) {
      await q("update tournaments set table_id = $2 where id = $1", [t.id, left[0]!.id]);
    }
    if (left.length === 1) {
      await q("update cash_tables set title = $2 where id = $1", [left[0]!.id, `${t.title} · final table`]);
    }
    return true;
  }

  // move one player to the shortest table (the one who would be big blind next)
  const shortest = byCount[0]!;
  if (shortest.id !== tableId && me.n - shortest.n >= 2) {
    const [rt] = await q<{ button_seat: number }>(
      "select button_seat from table_runtime where table_id = $1",
      [tableId],
    );
    const live = players.filter((p) => num(p.stack) > 0);
    if (live.length) {
      const button = Number(rt?.button_seat ?? 0);
      const order = [...live.filter((p) => p.seat_no > button), ...live.filter((p) => p.seat_no <= button)];
      const pick = order[Math.min(2, order.length - 1)]!;
      if (await seatAt(q, shortest.id, pick)) {
        await q(
          "update table_seats set member_id = null, display_name = '', stack = 0, is_bot = false where table_id = $1 and member_id = $2",
          [tableId, pick.member_id],
        );
      }
    }
  }
  return false;
}

/** Admin: set (or clear, for automatic) the payout percentages before or during a tournament. */
export async function setTournamentPayouts(tournamentId: string, input: unknown, q: Q = sql) {
  const pcts = readPayoutInput(input);
  const rows = await q(
    `update tournaments set payouts_json = $2
     where id = $1 and status in ('scheduled', 'running') and kind <> 'spin' returning id`,
    [tournamentId, JSON.stringify(pcts ?? [])],
  );
  if (!rows.length) throw new Error("Payouts can only be changed before or during a Sit & Go / multi-table tournament");
  return pcts;
}

/** Each player's finishing place and prize (for the admin and the table screen). */
export async function tournamentResults(tournamentId: string) {
  return sql<{ member_id: string; display_name: string; finish_place: number; prize: string }>(
    `select e.member_id, m.display_name, e.finish_place, e.prize
     from tournament_entries e join members m on m.id = e.member_id
     where e.tournament_id = $1 and e.finish_place is not null order by e.finish_place`,
    [tournamentId],
  );
}

/**
 * For the table screen: if this player was moved off `tableId`, the table they
 * play at now; and once they are out, their finishing place and prize.
 * `tournament` is false for tables outside a tournament.
 */
export async function movedTableFor(tableId: string, memberId: string | null) {
  const none = { tournament: false, running: false, movedTo: null as string | null, result: null as TournamentResult | null, stopped: null as TournamentStopped | null };
  const [t] = await sql<{ id: string; status: string; title: string }>(
    `select id, status, title from tournaments where id = ${tourneyOf("$1")}`,
    [tableId],
  );
  if (!t) return none;
  const out = { ...none, tournament: true, running: t.status === "running" };
  if (!memberId) return out;
  const [me] = await sql<{ finish_place: number | null; prize: string; busted_at: string | null; players: number }>(
    `select e.finish_place, e.prize, e.busted_at,
       (select count(*)::int from tournament_entries x where x.tournament_id = e.tournament_id) as players
     from tournament_entries e where e.tournament_id = $1 and e.member_id = $2`,
    [t.id, memberId],
  );
  if (me?.finish_place) {
    out.result = { place: Number(me.finish_place), prize: Number(me.prize) || 0, players: Number(me.players), title: t.title };
    return out;
  }
  // stopped by the club: `prize` holds what this player got back (see tournament-stop.ts)
  if (t.status === "cancelled" && me?.busted_at) {
    out.stopped = { title: t.title, refund: Number(me.prize) || 0 };
    return out;
  }
  if (t.status !== "running") return out;
  const [moved] = await sql<{ table_id: string }>(
    `select s.table_id from table_seats s join cash_tables c on c.id = s.table_id
     where s.member_id = $1 and c.tournament_id = $2 and c.status = 'open' and s.table_id <> $3
       and not exists (select 1 from table_seats h where h.table_id = $3 and h.member_id = $1)
     limit 1`,
    [memberId, t.id, tableId],
  );
  out.movedTo = moved?.table_id ?? null;
  return out;
}

/** The tournament was stopped by the club while this player was still in: what they got back. */
export type TournamentStopped = { title: string; refund: number };

export type TournamentResult = { place: number; prize: number; players: number; title: string };
