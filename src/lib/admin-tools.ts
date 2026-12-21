import { sql, withTransaction } from "./db";
import { DEFAULT_CLUB_ID, num } from "./club";
import { tourneyOf } from "./mtt";

/**
 * Admin emergency tools: chip check, void a hand (everyone gets back what they
 * put in), pause / resume a tournament, and what's live right now.
 */

export type ChipCheckRow = {
  memberId: string;
  name: string;
  role: string;
  balance: number;
  ledger: number;
  /** balance − ledger: anything but 0 means chips moved without a record */
  diff: number;
  atTables: number;
};

/** Every player's club chips compared with the sum of their chip records. */
export async function chipCheck(clubId = DEFAULT_CLUB_ID) {
  const rows = await sql<{
    id: string;
    display_name: string;
    role: string;
    chip_balance: string;
    ledger: string | null;
    at_tables: string | null;
  }>(
    `select m.id, m.display_name, m.role, m.chip_balance,
            (select sum(l.amount) from chip_ledger l where l.member_id = m.id) as ledger,
            (select sum(s.stack) from table_seats s
               join cash_tables t on t.id = s.table_id
              where s.member_id = m.id and t.format = 'ring') as at_tables
     from members m
     where m.club_id = $1 and m.role in ('player', 'admin') and coalesce(m.status, 'active') <> 'removed'
     order by m.display_name`,
    [clubId],
  );
  const players: ChipCheckRow[] = rows.map((r) => {
    const balance = num(r.chip_balance);
    const ledger = num(r.ledger ?? 0);
    return {
      memberId: r.id,
      name: r.display_name,
      role: r.role,
      balance,
      ledger,
      diff: Math.round((balance - ledger) * 100) / 100,
      atTables: num(r.at_tables ?? 0),
    };
  });
  players.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.name.localeCompare(b.name));

  const [totals] = await sql<{
    balances: string | null;
    player_stacks: string | null;
    bot_stacks: string | null;
    bbjp: string | null;
    rake: string | null;
    bot_float: string | null;
  }>(
    `select
       (select sum(chip_balance) from members where club_id = $1 and role in ('player','admin')
          and coalesce(status, 'active') <> 'removed') as balances,
       (select sum(s.stack) from table_seats s join cash_tables t on t.id = s.table_id
          where t.club_id = $1 and t.format = 'ring' and s.member_id is not null and not s.is_bot) as player_stacks,
       (select sum(s.stack) from table_seats s join cash_tables t on t.id = s.table_id
          where t.club_id = $1 and t.format = 'ring' and s.member_id is not null and s.is_bot) as bot_stacks,
       (select balance + coalesce(backup, 0) + coalesce(omaha_balance, 0) + coalesce(omaha_backup, 0)
          from bbjp_settings where club_id = $1) as bbjp,
       (select total_rake from club_rake where club_id = $1) as rake,
       (select bot_float from club_rake where club_id = $1) as bot_float`,
    [clubId],
  );
  return {
    ok: players.every((p) => p.diff === 0),
    mismatches: players.filter((p) => p.diff !== 0).length,
    players,
    totals: {
      playerBalances: num(totals?.balances ?? 0),
      playerChipsAtTables: num(totals?.player_stacks ?? 0),
      botChipsAtTables: num(totals?.bot_stacks ?? 0),
      bbjp: num(totals?.bbjp ?? 0),
      clubRake: num(totals?.rake ?? 0),
      botFloat: num(totals?.bot_float ?? 0),
    },
  };
}

type LiveSeat = {
  seat: number;
  memberId: string;
  name: string;
  stack: number;
  bet?: number;
  contributed?: number;
};

/**
 * Cancel the hand being played on a table: everyone gets back exactly what
 * they put into this hand, no rake or jackpot is taken, and the table waits
 * for the next deal. One locked transaction, so it can't half-happen.
 */
export async function voidHand(tableId: string) {
  return withTransaction(async (q) => {
    const [table] = await q<{ title: string }>(
      `select title from cash_tables where id = $1 for update`,
      [tableId],
    );
    if (!table) throw new Error("Table not found");
    const [rt] = await q<{ phase: string; hand_no: number; state_json: string }>(
      `select phase, hand_no, state_json from table_runtime where table_id = $1 for update`,
      [tableId],
    );
    if (!rt || rt.phase !== "hand" || !rt.state_json || rt.state_json === "{}") {
      throw new Error("No hand is being played on this table");
    }
    const state = JSON.parse(rt.state_json) as {
      street?: string;
      handNo?: number;
      dealRound?: unknown;
      seats: LiveSeat[];
    };
    if (state.street === "showdown" || state.street === "waiting") {
      throw new Error("This hand has already finished");
    }
    const ofc = "dealRound" in state;
    const refunds: Array<{ name: string; back: number; stack: number }> = [];
    for (const s of state.seats) {
      if (!s.memberId) continue;
      // OFC settles points only at the end: nothing is in the middle yet
      const back = ofc ? 0 : Math.max(0, Number(s.contributed ?? 0), Number(s.bet ?? 0));
      const stack = Math.round((Number(s.stack || 0) + back) * 100) / 100;
      await q(
        `update table_seats set stack = $3 where table_id = $1 and seat_no = $2 and member_id = $4`,
        [tableId, s.seat, stack, s.memberId],
      );
      refunds.push({ name: s.name, back, stack });
    }
    // Table goes back to waiting; the version bump stops any in-flight action
    // or bot move from writing the cancelled hand back.
    await q(
      `update table_runtime
       set phase = 'waiting', state_json = '{}', version = version + 1,
           settled_hand_no = hand_no, updated_at = now()
       where table_id = $1`,
      [tableId],
    );
    return { table: table.title, handNo: state.handNo ?? rt.hand_no, refunds };
  });
}

/** Pause: the hand being played finishes, then no new hand and the blinds clock stops. */
export async function setTournamentPaused(tournamentId: string, paused: boolean) {
  const rows = paused
    ? await sql<{ title: string }>(
        `update tournaments set paused_at = now()
         where id = $1 and status = 'running' and paused_at is null returning title`,
        [tournamentId],
      )
    : await sql<{ title: string }>(
        // resume: the blinds clock carries on where it stopped
        `update tournaments
         set level_started_at = level_started_at + (now() - paused_at), paused_at = null
         where id = $1 and paused_at is not null returning title`,
        [tournamentId],
      );
  if (!rows.length) {
    throw new Error(paused ? "Only a running tournament can be paused" : "Tournament isn't paused");
  }
  return { title: rows[0]!.title, paused };
}

export async function isTournamentPaused(tableId: string) {
  const rows = await sql(
    `select 1 from tournaments where id = ${tourneyOf("$1")} and status = 'running' and paused_at is not null limit 1`,
    [tableId],
  );
  return rows.length > 0;
}

/** Open tables and running tournaments, for the admin Tools tab. */
export async function liveOverview(clubId = DEFAULT_CLUB_ID) {
  const tables = await sql<{
    id: string;
    title: string;
    format: string;
    phase: string | null;
    hand_no: number | null;
    players: string;
    bots: string;
  }>(
    `select t.id, t.title, t.format, r.phase, r.hand_no,
            (select count(*) from table_seats s where s.table_id = t.id and s.member_id is not null and not s.is_bot)::text as players,
            (select count(*) from table_seats s where s.table_id = t.id and s.member_id is not null and s.is_bot)::text as bots
     from cash_tables t
     left join table_runtime r on r.table_id = t.id
     where t.club_id = $1 and t.status = 'open'
     order by t.title`,
    [clubId],
  );
  const tournaments = await sql<{
    id: string;
    title: string;
    blind_level: number;
    paused_at: string | null;
    table_id: string | null;
  }>(
    `select id, title, blind_level, paused_at, table_id from tournaments
     where club_id = $1 and status = 'running' order by created_at desc`,
    [clubId],
  );
  return {
    tables: tables.map((t) => ({
      id: t.id,
      title: t.title,
      format: t.format,
      handLive: t.phase === "hand",
      handNo: Number(t.hand_no ?? 0),
      players: Number(t.players),
      bots: Number(t.bots),
    })),
    tournaments: tournaments.map((t) => ({
      id: t.id,
      title: t.title,
      level: t.blind_level,
      paused: Boolean(t.paused_at),
      tableId: t.table_id,
    })),
  };
}
