import { sql, withTransaction } from "./db";
import { id } from "./ids";
import {
  creditBotFloat,
  debitBotFloat,
  ensureClubSeeded,
  getTournament,
  listTournaments,
  num,
  rollSpinMultiplier,
  type Tournament,
} from "./club";

import { ensureRebuySchema, offerTournamentRebuys } from "./tournament-rebuy";
import { balanceTables, finishTournament, settleBusts, tablesOf, tourneyOf } from "./mtt";
import { maxSeatsFor, isGameType, type GameType } from "./poker/variants";
import { pickBotPersona } from "./poker/bots";

const BLIND_LEVELS: Array<[number, number]> = [
  [10, 20],
  [15, 30],
  [25, 50],
  [50, 100],
  [75, 150],
  [100, 200],
  [150, 300],
  [200, 400],
  [300, 600],
  [400, 800],
  [500, 1000],
  [700, 1400],
  [1000, 2000],
  [1500, 3000],
  [2000, 4000],
  [3000, 6000],
  [5000, 10000],
];

export function blindsForLevel(level: number): { sb: number; bb: number } {
  const idx = Math.min(Math.max(level, 1), BLIND_LEVELS.length) - 1;
  const [sb, bb] = BLIND_LEVELS[idx]!;
  return { sb, bb };
}

export type TournamentRuntime = Tournament & {
  table_id: string | null;
  blind_level: number;
  level_started_at: string | null;
  prize_pool: string | number;
  winner_member_id: string | null;
  /** set while the admin has the tournament paused */
  paused_at?: string | null;
};

export async function getTournamentByTable(
  tableId: string,
): Promise<TournamentRuntime | null> {
  const rows = await sql<TournamentRuntime>(
    `select t.*, coalesce(e.c, '0') as entries
     from tournaments t
     left join (
       select tournament_id, count(*)::text as c from tournament_entries group by tournament_id
     ) e on e.tournament_id = t.id
     where t.id = ${tourneyOf("$1")}
     limit 1`,
    [tableId],
  );
  return rows[0] ?? null;
}

export async function startTournament(tournamentId: string) {
  await ensureClubSeeded();
  await sql(`alter table tournaments add column if not exists bots_enabled boolean not null default false`);
  const tournament = await getTournament(tournamentId);
  if (tournament.status !== "scheduled") {
    throw new Error("Tournament already started or finished");
  }

  const level = 1;
  const { sb, bb } = blindsForLevel(level);
  /** every table of this tournament; the first is linked as tournaments.table_id */
  const tableIds: string[] = [];
  const stack = tournament.starting_stack;

  // Claim start without table_id first (FK to cash_tables) so register/unregister lose the race.
  const claimed = await sql(
    `update tournaments
     set status = 'running',
         blind_level = $2,
         level_started_at = now(),
         prize_pool = 0
     where id = $1 and status = 'scheduled'
     returning id`,
    [tournamentId, level],
  );
  if (!claimed.length) {
    throw new Error("Tournament already started or finished");
  }

  let linked = false;
  /** Overlay debited from AI float (negative); refunded on abort. */
  let spinFloatDelta = 0;
  /** Buy-in surplus to house rake after the table is linked. */
  let pendingSurplus = 0;

  const abortStart = async () => {
    // Only roll back our unfinished claim; never touch a linked live table.
    const reverted = await sql(
      `update tournaments
       set status = 'scheduled',
           table_id = null,
           blind_level = 1,
           level_started_at = null,
           prize_pool = 0,
           spin_multiplier = null
       where id = $1 and status = 'running' and table_id is null
       returning id`,
      [tournamentId],
    );
    if (!reverted.length) return;
    // Only overlay debits need reversing (surplus is deferred until link succeeds).
    if (spinFloatDelta < 0) {
      await creditBotFloat(
        -spinFloatDelta,
        `spin_abort_refund:${tournamentId}`,
        tournament.club_id,
      );
    }
    spinFloatDelta = 0;
    await sql(
      `delete from tournament_entries
       where tournament_id = $1
         and member_id in (select id from members where role = 'bot')`,
      [tournamentId],
    );
    for (const tableId of tableIds) {
      await sql(
        `delete from table_runtime
         where table_id = $1
           and not exists (select 1 from tournaments t where t.table_id = $1)`,
        [tableId],
      );
      await sql(
        `delete from table_seats
         where table_id = $1
           and not exists (select 1 from tournaments t where t.table_id = $1)`,
        [tableId],
      );
      await sql(
        `delete from cash_tables
         where id = $1
           and not exists (select 1 from tournaments t where t.table_id = $1)`,
        [tableId],
      );
    }
    await sql(
      `delete from members
       where role = 'bot'
         and id not in (select member_id from table_seats where member_id is not null)
         and id not in (select member_id from tournament_entries)`,
    );
  };

  try {
    const entries = await sql<{
      member_id: string;
      display_name: string;
      is_bot: boolean;
    }>(
      `select te.member_id, m.display_name, (m.role = 'bot') as is_bot
       from tournament_entries te
       join members m on m.id = te.member_id
       where te.tournament_id = $1
       order by te.registered_at asc`,
      [tournamentId],
    );

    const humanCount = entries.filter((entry) => !entry.is_bot).length;
    const botsWanted = Boolean((tournament as { bots_enabled?: boolean }).bots_enabled);
    if (!botsWanted && humanCount < 2) {
      throw new Error("Need at least 2 registered players to start");
    }
    if (botsWanted && humanCount < 1) {
      throw new Error("Need at least 1 registered player to start");
    }
    if (botsWanted && humanCount < tournament.max_players) {
      await sql(`alter table tournaments add column if not exists bots_enabled boolean not null default false`);
      const taken = await sql<{ display_name: string }>(
        `select display_name from table_seats where member_id is not null`,
      );
      const names = taken.map((row) => row.display_name);
      const fill = tournament.max_players - humanCount;
      for (let i = 0; i < fill; i++) {
        const persona = pickBotPersona(names);
        names.push(persona.name);
        const botId = id("bot");
        await sql(
          `insert into members (id, club_id, display_name, role, chip_balance)
           values ($1, $2, $3, 'bot', 0)`,
          [botId, tournament.club_id, persona.name],
        );
        await sql(
          `insert into tournament_entries (tournament_id, member_id) values ($1, $2)`,
          [tournamentId, botId],
        );
        entries.push({ member_id: botId, display_name: persona.name, is_bot: true });
      }
    }
    if (entries.length < 2) {
      throw new Error("Need at least 2 registered players to start");
    }
    const gameKey = (tournament as { game_type?: string }).game_type || "NLH";
    /** 9 a table (fewer for games that seat fewer) */
    const perTable = Math.min(9, maxSeatsFor((isGameType(gameKey) ? gameKey : "NLH") as GameType));
    const tableCount = Math.ceil(entries.length / perTable);
    // shuffle the seating, then deal players round the tables so they are even
    const order = [...entries];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    const groups: Array<typeof entries> = Array.from({ length: tableCount }, () => []);
    order.forEach((e, i) => groups[i % tableCount]!.push(e));
    const kind = (tournament as { kind?: string }).kind || "mtt";
    const collected = num(tournament.buy_in) * humanCount;
    // Bounty Hunters: part of every buy-in is a bounty on that player, the rest is the prize pool
    const bountyPct =
      kind === "spin" ? 0 : Math.max(0, Math.min(90, num((tournament as { bounty_pct?: number }).bounty_pct ?? 0)));
    const startBounty = Math.floor(num(tournament.buy_in) * bountyPct) / 100;
    let prizePool = collected - startBounty * humanCount;
    let spinMult: number | null = null;
    if (kind === "spin") {
      spinMult = rollSpinMultiplier();
      // Winner-take-all prize = buy_in × multiplier. Overlay above collected
      // buy-ins is funded from the club AI float (never mint unbacked chips).
      prizePool = num(tournament.buy_in) * spinMult;
      const overlay = prizePool - collected;
      if (overlay > 0) {
        try {
          await debitBotFloat(overlay, `spin_overlay:${tournamentId}`, tournament.club_id);
          spinFloatDelta = -overlay;
        } catch {
          // Float too low for this multiplier — fall back to breakeven (×seats).
          spinMult = entries.length;
          prizePool = collected;
        }
      } else if (overlay < 0) {
        // Defer house take until link succeeds so abort cannot leak float credits.
        pendingSurplus = -overlay;
      }
      await sql(`update tournaments set spin_multiplier = $2 where id = $1`, [
        tournamentId,
        spinMult,
      ]);
    }
    const gameType = gameKey;

    for (let k = 0; k < tableCount; k++) {
      const tableId = id("tbl");
      tableIds.push(tableId);
      const group = groups[k]!;
      // one table: just the players; several: full-size tables so players can be moved in
      const seats = tableCount === 1 ? group.length : perTable;
      await sql(
        `insert into cash_tables (
          id, club_id, title, game_type, format, sb, bb, seats,
          buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled, is_private, status, tournament_id
        ) values ($1,$2,$3,$4,'tournament',$5,$6,$7,$8,$8,0,0,false,false,'open',$9)`,
        [
          tableId,
          tournament.club_id,
          spinMult
            ? `${tournament.title} · ×${spinMult}`
            : tableCount === 1
              ? `${tournament.title} · final table`
              : `${tournament.title} · Table ${k + 1}`,
          gameType,
          sb,
          bb,
          seats,
          stack,
          tournamentId,
        ],
      );
      for (let i = 0; i < seats; i++) {
        const entry = group[i];
        await sql(
          `insert into table_seats (table_id, seat_no, member_id, display_name, stack, is_bot, sitting_out)
           values ($1,$2,$3,$4,$5,$6,false)`,
          [tableId, i, entry?.member_id ?? null, entry?.display_name ?? "", entry ? stack : 0, Boolean(entry?.is_bot)],
        );
      }
      await sql(
        `insert into table_runtime (table_id, hand_no, button_seat, version, phase, state_json)
         values ($1, 0, 0, 0, 'waiting', '{}')`,
        [tableId],
      );
    }

    const linkedRows = await sql(
      `update tournaments
       set table_id = $2, prize_pool = $3
       where id = $1 and status = 'running' and table_id is null
       returning id`,
      [tournamentId, tableIds[0], prizePool],
    );
    if (!linkedRows.length) {
      throw new Error("Tournament already started or finished");
    }
    linked = true;
    spinFloatDelta = 0;
    if (startBounty > 0) {
      await sql(
        `update tournament_entries set bounty = $2, bounties_won = 0
         where tournament_id = $1
           and member_id in (select id from members where role <> 'bot')`,
        [tournamentId, startBounty],
      );
    }
    if (pendingSurplus > 0) {
      await sql(
        `update club_rake
         set total_rake = total_rake + $1, updated_at = now()
         where club_id = $2`,
        [pendingSurplus, tournament.club_id],
      );
      pendingSurplus = 0;
    }

    const rows = await listTournaments(tournament.club_id);
    return rows.find((t) => t.id === tournamentId)!;
  } catch (error) {
    if (!linked) await abortStart().catch(() => undefined);
    throw error;
  }
}

export async function maybeAdvanceTournamentBlinds(tableId: string) {
  const tournament = await getTournamentByTable(tableId);
  if (!tournament || tournament.status !== "running") return null;
  if (!tournament.level_started_at) return tournament;
  // paused by the admin: the blinds clock stands still
  if (tournament.paused_at) return tournament;

  const minutes = Math.max(1, tournament.blind_minutes);
  const startedAt = new Date(tournament.level_started_at).getTime();
  const elapsed = Date.now() - startedAt;
  const levelsToAdvance = Math.floor(elapsed / (minutes * 60 * 1000));
  if (levelsToAdvance <= 0) return tournament;

  const newLevel = Math.min(
    tournament.blind_level + levelsToAdvance,
    BLIND_LEVELS.length,
  );
  if (newLevel === tournament.blind_level) return tournament;

  const advancedBy = newLevel - tournament.blind_level;
  const newStarted = new Date(
    startedAt + advancedBy * minutes * 60 * 1000,
  ).toISOString();
  const { sb, bb } = blindsForLevel(newLevel);

  await sql(
    `update tournaments
     set blind_level = $2, level_started_at = $3
     where id = $1`,
    [tournament.id, newLevel, newStarted],
  );
  // the same blinds on every table of the tournament
  await sql(
    `update cash_tables c set sb = $1, bb = $2 where ${tablesOf("$3")} or c.id = $4`,
    [sb, bb, tournament.id, tableId],
  );

  return getTournamentByTable(tableId);
}

/**
 * Between hands at a tournament table: players who are out get their place and
 * prize; the tables are balanced (or this one is broken); when one player is
 * left the tournament finishes. Returns non-null when this table must not deal
 * again (the tournament finished or this table was broken up).
 */
export async function maybeFinishTournament(tableId: string) {
  await ensureRebuySchema();
  return withTransaction(async (q) => {
    // Same lock order as rebuy: a finish and a rebuy cannot cross each other.
    const [table] = await q<{ status: string }>(
      "select status from cash_tables where id = $1 for update",
      [tableId],
    );
    if (!table || table.status !== "open") return null;
    const [runtime] = await q<{
      phase: string;
      hand_no: number;
      settled_hand_no: number;
    }>(
      "select phase, hand_no, settled_hand_no from table_runtime where table_id = $1 for update",
      [tableId],
    );
    if (
      runtime?.phase === "hand" ||
      (runtime?.phase === "showdown" &&
        runtime.settled_hand_no !== runtime.hand_no)
    )
      return null;
    const [t] = await q<TournamentRuntime & { payouts_json: string | null }>(
      `select * from tournaments where id = ${tourneyOf("$1")} for update`,
      [tableId],
    );
    if (!t || t.status !== "running") return null;
    if (
      (t.rebuy_until_level ?? 0) > 0 &&
      t.blind_level <= t.rebuy_until_level! &&
      t.kind !== "spin"
    ) {
      const pending = await q(
        "select 1 from table_seats where table_id = $1 and member_id is not null and stack <= 0 and rebuy_deadline > now() limit 1",
        [tableId],
      );
      if (pending.length) return null;
    }
    const row = {
      id: t.id,
      club_id: t.club_id,
      title: t.title,
      kind: t.kind ?? null,
      prize_pool: t.prize_pool,
      payouts_json: t.payouts_json ?? "[]",
      table_id: t.table_id,
    };
    await settleBusts(q, row, tableId);
    const [alive] = await q<{ n: number }>(
      `select count(*)::int as n from table_seats s join cash_tables c on c.id = s.table_id
       where ${tablesOf("$1")} and c.status = 'open' and s.member_id is not null
         and (s.stack > 0 or s.rebuy_deadline > now())`,
      [t.id],
    );
    if (Number(alive?.n ?? 0) <= 1) return finishTournament(q, row);
    if (await balanceTables(q, row, tableId)) {
      return { tournamentId: t.id, winnerId: null, prizePool: 0, tableClosed: true };
    }
    return null;
  });
}

export async function markBustedPlayers(tableId: string) {
  await sql(
    `update table_seats
     set sitting_out = true
     where table_id = $1 and member_id is not null and stack <= 0`,
    [tableId],
  );
  await offerTournamentRebuys(tableId);
}
