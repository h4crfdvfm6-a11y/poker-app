import { randomBytes } from "node:crypto";
import { LADDER, handFromBalance, ladderIndex } from "./bbjp-ladder";
import { sql, withTransaction, type SqlFn } from "./db";
import { id } from "./ids";
import {
  gameTypeLabel,
  isGameType,
  maxSeatsFor,
  type GameType,
} from "./poker/variants";
import { setDefaultBbjpRakeShare } from "./poker/engine";
import { ensureOnce, hasColumns } from "./schema-once";
import { ensureRebuySchema } from "./tournament-rebuy";
import { ensureTablePlaySchema } from "./table-schema";

export const DEFAULT_CLUB_ID = "club_fa_poker";
/** players per club (owner: Shark Club alone plans ~200) */
const MAX_CLUB_MEMBERS = 1000;
const MAX_JOINS_PER_WINDOW = 12;
const JOIN_WINDOW_MINUTES = 30;
/** chips a new player gets when they join with the invite code (owner: none, the admin gives chips) */
const WELCOME_CHIPS = 0;

function clubInviteCode(): string {
  const fromEnv = process.env.CLUB_INVITE?.trim();
  if (fromEnv) return fromEnv.slice(0, 32);
  return randomBytes(4).toString("hex").toUpperCase();
}

export type Member = {
  id: string;
  club_id: string;
  display_name: string;
  role: string;
  chip_balance: string | number;
  status: string;
  created_at: string;
};

export type CashTable = {
  id: string;
  club_id: string;
  title: string;
  game_type: string;
  format: string;
  sb: string | number;
  bb: string | number;
  seats: number;
  buyin_min: string | number;
  buyin_max: string | number;
  rake_percent: string | number;
  rake_cap_bb: string | number;
  bbjp_enabled: boolean;
  is_private: boolean;
  status: string;
  created_at: string;
  squid_enabled?: boolean;
  squid_target?: number;
  cucurucho_enabled?: boolean;
  cucurucho_ante_bb?: string | number;
  cucurucho_every_hands?: number;
  bots_enabled?: boolean;
};

export type Tournament = {
  rebuy_until_level?: number;
  id: string;
  club_id: string;
  title: string;
  buy_in: string | number;
  fee: string | number;
  starting_stack: number;
  max_players: number;
  blind_minutes: number;
  status: string;
  starts_at: string | null;
  created_at: string;
  entries?: number;
  table_id?: string | null;
  blind_level?: number;
  level_started_at?: string | null;
  prize_pool?: string | number;
  winner_member_id?: string | null;
  kind?: string;
  spin_multiplier?: string | number | null;
  game_type?: string;
};

/** Once the club is known to exist, later calls on this server skip the check. */
let clubSeeded = false;

export async function ensureClubSeeded() {
  if (clubSeeded) return;
  const existing = await sql<{ id: string }>(
    "select id from clubs where id = $1",
    [DEFAULT_CLUB_ID],
  );
  if (existing.length) {
    // Ensure schema only — never refill bot_float (that would mint chips).
    await ensureBotFloatColumn();
    clubSeeded = true;
    return;
  }

  await sql(
    "insert into clubs (id, name, invite_code) values ($1, $2, $3)",
    [DEFAULT_CLUB_ID, "FA Poker Club", clubInviteCode()],
  );
  await sql(
    `insert into bbjp_settings (club_id, balance, enabled, trigger_hand, cycle_collections)
     values ($1, 0, false, $2, 0)`,
    [DEFAULT_CLUB_ID, "AAAKK"],
  );
  await sql(
    "insert into club_rake (club_id, total_rake, bot_float) values ($1, 0, 250000)",
    [DEFAULT_CLUB_ID],
  );

  const adminId = id("mem");
  await sql(
    `insert into members (id, club_id, display_name, role, chip_balance)
     values ($1, $2, $3, 'admin', 100000)`,
    [adminId, DEFAULT_CLUB_ID, "Club Admin"],
  );
  await sql(
    `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
     values ($1, $2, $3, 100000, 'seed', 'system')`,
    [id("led"), DEFAULT_CLUB_ID, adminId],
  );
}

export function num(v: string | number): number {
  return typeof v === "number" ? v : Number(v);
}

export async function getOverview(clubId = DEFAULT_CLUB_ID) {
  await ensureClubSeeded();
  const envInvite = process.env.CLUB_INVITE?.trim();
  // the CLUB_INVITE setting is Shark Club's invite only
  if (envInvite && clubId === DEFAULT_CLUB_ID) {
    // only writes when the invite actually changed
    await sql("update clubs set invite_code = $1 where id = $2 and invite_code <> $1", [
      envInvite.slice(0, 32),
      clubId,
    ]);
  }
  const [club] = await sql<{ name: string; invite_code: string }>(
    "select name, invite_code from clubs where id = $1",
    [clubId],
  );
  const members = await sql<{ c: string }>(
    "select count(*)::text as c from members where club_id = $1 and status = 'active'",
    [clubId],
  );
  const tables = await sql<{ c: string }>(
    "select count(*)::text as c from cash_tables where club_id = $1 and status = 'open'",
    [clubId],
  );
  const tournaments = await sql<{ c: string }>(
    "select count(*)::text as c from tournaments where club_id = $1 and status in ('scheduled','running')",
    [clubId],
  );
  const bbjp = await getBbjp(clubId);
  await ensureBotFloatColumn();
  const [rake] = await sql<{ total_rake: string; bot_float: string | number }>(
    "select total_rake, bot_float from club_rake where club_id = $1",
    [clubId],
  );
  return {
    club,
    members: Number(members[0]?.c ?? 0),
    openTables: Number(tables[0]?.c ?? 0),
    activeTournaments: Number(tournaments[0]?.c ?? 0),
    bbjp: {
      balance: bbjp.balance,
      enabled: bbjp.enabled,
      trigger_hand: bbjp.trigger_hand,
      cycle_collections: bbjp.cycle_collections,
      minimum_hand: bbjp.minimum_hand,
    },
    totalRake: num(rake?.total_rake ?? 0),
    botFloat: num(rake?.bot_float ?? 0),
  };
}

export async function listMembers(clubId = DEFAULT_CLUB_ID) {
  await ensureClubSeeded();
  return sql<Member>(
    `select * from members where club_id = $1 order by created_at asc`,
    [clubId],
  );
}

export async function addMember(displayName: string, startingChips = 0, clubId = DEFAULT_CLUB_ID) {
  await ensureClubSeeded();
  const memberId = id("mem");
  await sql(
    `insert into members (id, club_id, display_name, role, chip_balance)
     values ($1, $2, $3, 'player', $4)`,
    [memberId, clubId, displayName.trim(), startingChips],
  );
  if (startingChips > 0) {
    await sql(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
       values ($1, $2, $3, $4, 'welcome', 'admin')`,
      [id("led"), clubId, memberId, startingChips],
    );
  }
  const [member] = await sql<Member>("select * from members where id = $1", [
    memberId,
  ]);
  return member;
}

const HOUSE_MEMBER_ID = "mem_fa_house";

/** Each club has its own "Club House" ledger account for bot money (Shark Club keeps the original id). */
export function houseMemberId(clubId = DEFAULT_CLUB_ID) {
  return clubId === DEFAULT_CLUB_ID ? HOUSE_MEMBER_ID : `mem_house_${clubId}`;
}

/** `q` runs it inside a transaction that is already open. */
export async function ensureHouseMember(clubId = DEFAULT_CLUB_ID, q: typeof sql = sql) {
  await q(
    `insert into members (id, club_id, display_name, role, chip_balance, status)
     values ($1, $2, 'Club House', 'system', 0, 'active')
     on conflict (id) do nothing`,
    [houseMemberId(clubId), clubId],
  );
}

/** The club a table belongs to. */
export async function tableClubId(tableId: string): Promise<string> {
  const rows = await sql<{ club_id: string }>("select club_id from cash_tables where id = $1", [tableId]);
  return rows[0]?.club_id ?? DEFAULT_CLUB_ID;
}

async function ensureBotFloatColumn() {
  await ensureOnce("bot-float-column", async () => {
    if (await hasColumns([["club_rake", "bot_float"]])) return;
    await sql(
      `alter table club_rake add column if not exists bot_float numeric(14, 2) not null default 0`,
    );
  });
}

/** Debit club AI bankroll when seating a bot (prevents unbacked chip minting). */
export async function debitBotFloat(amount: number, reason: string, clubId = DEFAULT_CLUB_ID) {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Bot float debit must be positive");
  }
  await ensureClubSeeded();
  await ensureHouseMember(clubId);
  await ensureBotFloatColumn();
  const updated = await sql<{ bot_float: string | number }>(
    `update club_rake
     set bot_float = bot_float - $1, updated_at = now()
     where club_id = $2 and bot_float >= $1
     returning bot_float`,
    [amount, clubId],
  );
  if (!updated.length) {
    throw new Error("Club AI float is empty — ask an admin to top it up");
  }
  await sql(
    `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
     values ($1, $2, $3, $4, $5, 'system')`,
    [id("led"), clubId, houseMemberId(clubId), -amount, reason],
  );
  return num(updated[0]!.bot_float);
}

/** Return remaining bot stack to the club AI bankroll. */
export async function creditBotFloat(amount: number, reason: string, clubId = DEFAULT_CLUB_ID) {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  await ensureClubSeeded();
  await ensureHouseMember(clubId);
  await ensureBotFloatColumn();
  await sql(
    `update club_rake
     set bot_float = bot_float + $1, updated_at = now()
     where club_id = $2`,
    [amount, clubId],
  );
  await sql(
    `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
     values ($1, $2, $3, $4, $5, 'system')`,
    [id("led"), clubId, houseMemberId(clubId), amount, reason],
  );
  return amount;
}

export async function getBotFloat(clubId = DEFAULT_CLUB_ID) {
  await ensureClubSeeded();
  await ensureBotFloatColumn();
  const rows = await sql<{ bot_float: string | number }>(
    `select bot_float from club_rake where club_id = $1`,
    [clubId],
  );
  return num(rows[0]?.bot_float ?? 0);
}

export async function topUpBotFloat(amount: number, clubId = DEFAULT_CLUB_ID) {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Amount must be positive");
  }
  return creditBotFloat(amount, "bot_float_topup", clubId);
}

export async function sendChips(
  memberId: string,
  amount: number,
  reason = "admin_send",
) {
  if (!Number.isFinite(amount) || amount === 0) {
    throw new Error("Amount must be a non-zero number");
  }
  await ensureClubSeeded();
  return withTransaction(async (q) => {
    const updated = await q<Member>(
      `update members
       set chip_balance = chip_balance + $1
       where id = $2
         and chip_balance + $1 >= 0
       returning *`,
      [amount, memberId],
    );
    if (!updated.length) {
      const [member] = await q<Member>("select * from members where id = $1", [
        memberId,
      ]);
      if (!member) throw new Error("Player not found");
      throw new Error("Insufficient chips");
    }
    await q(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
       values ($1, $2, $3, $4, $5, 'admin')`,
      [id("led"), updated[0]!.club_id || DEFAULT_CLUB_ID, memberId, amount, reason],
    );
    return updated[0]!;
  });
}

export async function listTables(clubId = DEFAULT_CLUB_ID) {
  await ensureClubSeeded();
  return sql<CashTable>(
    `select * from cash_tables
     where club_id = $1 and format = 'ring'
     order by created_at desc`,
    [clubId],
  );
}

export async function listPublicTables(clubId = DEFAULT_CLUB_ID) {
  await ensureClubSeeded();
  return sql<CashTable>(
    `select * from cash_tables
     where club_id = $1 and format = 'ring' and is_private = false
     order by created_at desc`,
    [clubId],
  );
}

export async function createTable(input: {
  title: string;
  gameType?: string;
  sb: number;
  bb: number;
  seats: number;
  buyinMin: number;
  buyinMax: number;
  rakePercent: number;
  rakeCapBb: number;
  bbjpEnabled: boolean;
  isPrivate: boolean;
  squidEnabled?: boolean;
  squidTarget?: number;
  cucuruchoEnabled?: boolean;
  cucuruchoAnteBb?: number;
  cucuruchoEveryHands?: number;
  /** When false, this cash table is never filled with bots. Default true. */
  botsEnabled?: boolean;
  clubId?: string;
},
  /** more settings to save in the same step: if this fails, no table is opened. Only use `q` in it. */
  also?: (q: SqlFn, tableId: string) => Promise<void>,
) {
  await ensureClubSeeded();
  if (input.rakePercent < 0 || input.rakePercent > 20) {
    throw new Error("Rake percent must be between 0 and 20");
  }
  await ensureTablePlaySchema();
  await sql(`alter table cash_tables add column if not exists bots_enabled boolean not null default true`);
  const requested = input.gameType ?? "NLH";
  if (!isGameType(requested)) throw new Error("Unknown game");
  const gameType = requested as GameType;
  // one deck: PLO6 ≤6, PLO5 ≤7, OFC Pineapple ≤3, everything else ≤9
  const maxSeats = maxSeatsFor(gameType);
  const seats = Math.max(2, Math.min(maxSeats, Math.floor(input.seats) || 6));
  const squidTarget = Math.max(1, Math.min(9, Math.floor(input.squidTarget ?? 3) || 3));
  const cucuruchoAnteBb = Math.max(
    1,
    Math.min(100, Number(input.cucuruchoAnteBb ?? 5) || 5),
  );
  const cucuruchoEveryHands = Math.max(
    1,
    Math.min(100, Math.floor(input.cucuruchoEveryHands ?? 1) || 1),
  );
  const tableId = id("tbl");
  const title =
    input.title.trim() || `${gameTypeLabel(gameType)} ${input.sb}/${input.bb}`;
  await withTransaction(async (q) => {
    await q(
      `insert into cash_tables (
        id, club_id, title, game_type, format, sb, bb, seats,
        buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled, is_private,
        squid_enabled, squid_target,
        cucurucho_enabled, cucurucho_ante_bb, cucurucho_every_hands, bots_enabled, status
      ) values ($1,$2,$3,$4,'ring',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'open')`,
      [
        tableId,
        input.clubId ?? DEFAULT_CLUB_ID,
        title,
        gameType,
        input.sb,
        input.bb,
        seats,
        input.buyinMin,
        input.buyinMax,
        input.rakePercent,
        input.rakeCapBb,
        input.bbjpEnabled,
        input.isPrivate,
        false, // club v1: no Squid side pots
        squidTarget,
        false, // club v1: no Cucurucho
        cucuruchoAnteBb,
        cucuruchoEveryHands,
        input.botsEnabled !== false,
      ],
    );
    await also?.(q, tableId);
  });
  const [table] = await sql<CashTable>("select * from cash_tables where id = $1", [
    tableId,
  ]);
  return table;
}

/** Close a table. With `clubId`, only a table of that club (club admins). */
export async function closeTable(tableId: string, clubId?: string) {
  await ensureClubSeeded();
  await ensureTablePlaySchema();

  // Claim open→closed, or re-enter when closed still has seated players (retry
  // after a mid-payout failure). Sit requires status=open so this blocks new buy-ins.
  const claimed = await sql<{ id: string; format: string }>(
    `update cash_tables t
     set status = 'closed'
     where t.id = $1
       and ($2::text is null or t.club_id = $2)
       and (
         t.status = 'open'
         or (
           t.status = 'closed'
           and exists (
             select 1 from table_seats s
             where s.table_id = t.id and s.member_id is not null
           )
         )
       )
     returning t.id, t.format, t.club_id`,
    [tableId, clubId ?? null],
  );
  if (!claimed.length) return;
  const tableClub = (claimed[0] as { club_id?: string }).club_id ?? DEFAULT_CLUB_ID;
  const isTournament = claimed[0]!.format === "tournament";

  type RuntimeSeat = {
    memberId?: string;
    stack?: number;
    bet?: number;
    /** Total chips put into the pot this hand (includes current-street bet). */
    contributed?: number;
    isBot?: boolean;
  };
  type RuntimeState = {
    street?: string;
    seats?: RuntimeSeat[];
    pots?: Array<{ amount: number }>;
    squidCollected?: number;
    squidPaidOut?: number;
  };

  // Freeze runtime in one shot: capture state/squid, clear squid so late banks
  // cannot write after this (banks require status=open, already claimed closed).
  const frozen = await sql<{
    state_json: string;
    squid_json: string;
    squid_ante_hand_no: number;
    hand_no: number;
  }>(
    `with old as (
       select table_id, state_json, squid_json, squid_ante_hand_no, hand_no
       from table_runtime
       where table_id = $1
     ),
     upd as (
       update table_runtime t
       set squid_json = '{}',
           version = t.version + 1,
           updated_at = now()
       from old
       where t.table_id = old.table_id
       returning old.state_json, old.squid_json, old.squid_ante_hand_no, old.hand_no
     )
     select state_json, squid_json, squid_ante_hand_no, hand_no from upd`,
    [tableId],
  );
  const runtime = frozen[0];
  let state: RuntimeState | null = null;
  if (runtime?.state_json) {
    try {
      state = JSON.parse(runtime.state_json) as RuntimeState;
    } catch {
      state = null;
    }
  }

  const street = state?.street;
  const midHand =
    Boolean(state?.seats?.length) &&
    Boolean(street) &&
    street !== "waiting" &&
    street !== "showdown";
  const atShowdown =
    Boolean(state?.seats?.length) && street === "showdown";

  /** Clear one seat; restore it if payout fails so close can retry. */
  async function takeSeatAndPay(
    memberId: string,
    amount: number,
    isBot: boolean,
  ) {
    const cleared = await sql<{
      member_id: string;
      seat_no: number;
      display_name: string;
      stack: string | number;
      is_bot: boolean;
    }>(
      `with old as (
         select table_id, seat_no, member_id, display_name, stack, is_bot
         from table_seats
         where table_id = $1 and member_id = $2
       ),
       upd as (
         update table_seats t
         set member_id = null, display_name = '', stack = 0, is_bot = false, sitting_out = false
         from old
         where t.table_id = old.table_id
           and t.seat_no = old.seat_no
           and t.member_id = old.member_id
         returning old.member_id, old.seat_no, old.display_name, old.stack, old.is_bot
       )
       select member_id, seat_no, display_name, stack, is_bot from upd`,
      [tableId, memberId],
    );
    if (!cleared.length) return; // already left / paid
    const seat = cleared[0]!;
    // Prefer live seat stack at clear time so an in-flight buy-in that landed
    // after a stale snapshot is not paid as 0 and lost.
    const pay = Math.max(0, amount, num(seat.stack));
    // Tournament chips are not club chips — closing forfeits like leaveTable.
    if (isTournament || pay <= 0) return;
    try {
      if (isBot || seat.is_bot) {
        await creditBotFloat(pay, `bot_table_close:${tableId}`, tableClub);
      } else {
        await sendChips(memberId, pay, `table_close_cashout:${tableId}`);
      }
    } catch (error) {
      await sql(
        `update table_seats
         set member_id = $3, display_name = $4, stack = $5, is_bot = $6, sitting_out = false
         where table_id = $1 and seat_no = $2 and member_id is null`,
        [
          tableId,
          seat.seat_no,
          memberId,
          seat.display_name || "Player",
          pay,
          isBot || seat.is_bot,
        ],
      );
      throw error;
    }
  }

  if (midHand && state?.seats) {
    // Mid-hand: chips in pots are already in `contributed`. Refund stack +
    // contributed per seat (never dump pots into bot float).
    for (const seat of state.seats) {
      if (!seat.memberId) continue;
      const stack = Math.max(0, Number(seat.stack || 0));
      const bet = Math.max(0, Number(seat.bet || 0));
      const contributed = Math.max(0, Number(seat.contributed || 0));
      const inPot = Math.max(contributed, bet);
      await takeSeatAndPay(seat.memberId, stack + inPot, Boolean(seat.isBot));
    }
  } else if (atShowdown && state?.seats) {
    // Floor from state_json (BBJP/squid awards); live seat stack wins if higher
    // (in-flight buy-in completed between list and clear).
    const stateStack = new Map<string, { stack: number; isBot: boolean }>();
    for (const seat of state.seats) {
      if (!seat.memberId) continue;
      stateStack.set(seat.memberId, {
        stack: Math.max(0, Number(seat.stack || 0)),
        isBot: Boolean(seat.isBot),
      });
    }
    const seated = await sql<{
      member_id: string;
      is_bot: boolean;
    }>(
      `select member_id, is_bot from table_seats
       where table_id = $1 and member_id is not null`,
      [tableId],
    );
    for (const seat of seated) {
      const fromState = stateStack.get(seat.member_id);
      await takeSeatAndPay(
        seat.member_id,
        fromState?.stack || 0,
        seat.is_bot || Boolean(fromState?.isBot),
      );
    }
  } else {
    // Waiting / no live hand: cash out whatever seats remain (live stack at clear).
    const seated = await sql<{
      member_id: string;
      is_bot: boolean;
    }>(
      `select member_id, is_bot from table_seats
       where table_id = $1 and member_id is not null`,
      [tableId],
    );
    for (const seat of seated) {
      await takeSeatAndPay(seat.member_id, 0, seat.is_bot);
    }
  }

  // Sweep any seat still occupied (missed by the branch above). Live stack at
  // clear is authoritative — funded sits always claim with stack already set.
  const leftover = await sql<{ member_id: string; is_bot: boolean }>(
    `select member_id, is_bot from table_seats
     where table_id = $1 and member_id is not null`,
    [tableId],
  );
  for (const seat of leftover) {
    await takeSeatAndPay(seat.member_id, 0, seat.is_bot);
  }

  // Return unfinished squid pot from the frozen snapshot (consistent ante flag).
  // Skip on tournament tables; ring only.
  if (!isTournament) {
    try {
      const squid = JSON.parse(runtime?.squid_json || "{}") as { pot?: number };
      const jsonPot = Math.max(0, Number(squid.pot || 0));
      const paidOut = Math.max(0, Number(state?.squidPaidOut || 0));
      const unbanked = Math.max(0, Number(state?.squidCollected || 0));
      const anteBanked =
        Number(runtime?.squid_ante_hand_no || 0) === Number(runtime?.hand_no || 0);
      const anteStillLoose =
        unbanked > 0 &&
        !anteBanked &&
        (midHand || state?.street === "showdown")
          ? unbanked
          : 0;
      const squidReturn = Math.max(0, jsonPot + anteStillLoose - paidOut);
      if (squidReturn > 0) {
        await creditBotFloat(squidReturn, `table_close_squid:${tableId}`, tableClub);
      }
    } catch {
      /* ignore bad squid_json */
    }
  }

  if (runtime) {
    await sql(
      `update table_runtime
       set phase = 'waiting',
           state_json = '{}',
           squid_json = '{}',
           updated_at = now()
       where table_id = $1`,
      [tableId],
    );
  }
}

export async function listTournaments(clubId = DEFAULT_CLUB_ID) {
  await ensureClubSeeded();
  return sql<Tournament & { entries: string }>(
    `select t.*, coalesce(e.c, '0') as entries
     from tournaments t
     left join (
       select tournament_id, count(*)::text as c from tournament_entries group by tournament_id
     ) e on e.tournament_id = t.id
     where t.club_id = $1
     order by t.created_at desc`,
    [clubId],
  );
}

export async function createTournament(input: {
  title: string;
  buyIn: number;
  fee: number;
  startingStack: number;
  maxPlayers: number;
  blindMinutes: number;
  startsAt?: string | null;
  kind?: "mtt" | "spin";
  gameType?: string;
  rebuyUntilLevel?: number;
  clubId?: string;
  botsEnabled?: boolean;
},
  /** more settings to save in the same step: if this fails, no tournament is created. Only use `q` in it. */
  also?: (q: SqlFn, tournamentId: string) => Promise<void>,
) {
  await ensureClubSeeded();
  await ensureRebuySchema();
  await sql(`alter table tournaments add column if not exists bots_enabled boolean not null default false`);
  const clubId = input.clubId ?? DEFAULT_CLUB_ID;
  if (!Number.isInteger(input.rebuyUntilLevel ?? 0) || (input.rebuyUntilLevel ?? 0) < 0 || (input.rebuyUntilLevel ?? 0) > 17) throw new Error("Last rebuy level must be 0–17");
  if (!Number.isFinite(input.buyIn) || input.buyIn < 0) throw new Error("Buy-in must be zero or more");
  if (!Number.isFinite(input.fee) || input.fee < 0) throw new Error("Fee must be zero or more");
  if (!Number.isFinite(input.startingStack) || input.startingStack <= 0) throw new Error("Starting stack must be positive");
  if (!Number.isInteger(input.maxPlayers) || input.maxPlayers < 2) throw new Error("Need at least 2 seats");
  await sql(
    `alter table tournaments add column if not exists kind text not null default 'mtt'`,
  );
  await sql(
    `alter table tournaments add column if not exists spin_multiplier numeric(10, 2)`,
  );
  await sql(
    `alter table tournaments add column if not exists game_type text not null default 'NLH'`,
  );
  const kind = input.kind === "spin" ? "spin" : "mtt";
  const maxPlayers = kind === "spin" ? 3 : input.maxPlayers;
  const startingStack = kind === "spin" ? Math.min(input.startingStack, 500) : input.startingStack;
  const blindMinutes = kind === "spin" ? 1 : input.blindMinutes;
  const title =
    input.title.trim() ||
    (kind === "spin" ? `Spin & Gold ${input.buyIn}` : "Club MTT");
  const tournamentId = id(kind === "spin" ? "spin" : "mtt");
  await withTransaction(async (q) => {
    await q(
      `insert into tournaments (
        id, club_id, title, buy_in, fee, starting_stack, max_players, blind_minutes,
        status, starts_at, kind, game_type, rebuy_until_level
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,'scheduled',$9,$10,$11,$12)`,
      [
        tournamentId,
        clubId,
        title,
        input.buyIn,
        input.fee,
        startingStack,
        maxPlayers,
        blindMinutes,
        input.startsAt || null,
        kind,
        input.gameType && isGameType(input.gameType) ? input.gameType : "NLH",
        kind === "spin" ? 0 : input.rebuyUntilLevel ?? 0,
      ],
    );
    if (input.botsEnabled) {
      await q("update tournaments set bots_enabled = true where id = $1", [tournamentId]);
    }
    await also?.(q, tournamentId);
  });
  const rows = await listTournaments(clubId);
  return rows.find((t) => t.id === tournamentId)!;
}

/** Weighted Spin & Gold style multipliers (club chips prize = buy_in * 3 * mult / 3 for winner-take-most). */
export function rollSpinMultiplier(): number {
  const roll = Math.random();
  if (roll < 0.55) return 2;
  if (roll < 0.8) return 3;
  if (roll < 0.92) return 5;
  if (roll < 0.97) return 10;
  if (roll < 0.995) return 25;
  return 100;
}

export async function getBbjp(clubId = DEFAULT_CLUB_ID) {
  await ensureClubSeeded();
  const [row] = await sql<{
    balance: string;
    enabled: boolean;
    trigger_hand: string;
    cycle_collections: string;
    frozen: boolean;
    frozen_hand: string | null;
    rake_share_pct: string;
    club_rake_percent: string | null;
    club_rake_cap_bb: string | null;
    drop_every: string;
    ladder_base_idx: number;
    ladder_base_balance: string;
    backup: string | null;
    backup_pct: string | null;
    omaha_balance: string | null;
    omaha_backup: string | null;
  }>(
    `select balance, enabled, trigger_hand, coalesce(cycle_collections, 0) as cycle_collections,
            frozen, frozen_hand, rake_share_pct, club_rake_percent, club_rake_cap_bb,
            drop_every, ladder_base_idx, ladder_base_balance,
            backup, backup_pct, omaha_balance, omaha_backup
     from bbjp_settings where club_id = $1`,
    [clubId],
  );
  const collections = num(row?.cycle_collections ?? 0);
  // new hands take the admin's jackpot share of the rake (see engine takeFees)
  setDefaultBbjpRakeShare(num(row?.rake_share_pct ?? 25));
  if (row && Number(row.ladder_base_idx) < 0) {
    // first read after the switch to the jackpot-driven ladder: start from today's hand
    row.ladder_base_idx = ladderIndex(row.trigger_hand);
    await sql(`update bbjp_settings set ladder_base_idx = $1 where club_id = $2`, [
      row.ladder_base_idx,
      clubId,
    ]);
  }
  const dropEvery = num(row?.drop_every ?? 50) || 50;
  // frozen: the admin holds the ladder on a hand of their choice (money keeps adding)
  const frozen = Boolean(row?.frozen && row.frozen_hand);
  const minimumHand = frozen
    ? row!.frozen_hand!
    : handFromBalance(
        num(row?.balance ?? 0),
        dropEvery,
        Number(row?.ladder_base_idx ?? 0),
        num(row?.ladder_base_balance ?? 0),
      );
  // Keep the stored trigger aligned with the jackpot ladder.
  if (row && row.trigger_hand !== minimumHand) {
    await sql(
      `update bbjp_settings set trigger_hand = $1, updated_at = now() where club_id = $2`,
      [minimumHand, clubId],
    );
  }
  const topups = await sql<{ id: string; amount: string; created_at: string }>(
    `select id, amount, created_at from bbjp_topups where club_id = $1 order by created_at desc limit 20`,
    [clubId],
  );
  return {
    balance: row?.balance ?? "0",
    enabled: Boolean(row?.enabled),
    trigger_hand: minimumHand,
    cycle_collections: collections,
    minimum_hand: minimumHand,
    frozen,
    /** the losing hand drops one level for every this many chips in the jackpot */
    drop_every: dropEvery,
    /** chips still to go into the jackpot before the hand drops one more level */
    next_drop_in: frozen
      ? null
      : (() => {
          const extra = Math.max(0, num(row?.balance ?? 0) - num(row?.ladder_base_balance ?? 0));
          const done = extra > 0 ? Math.floor((extra - 1e-9) / dropEvery) : 0;
          return Math.round(((done + 1) * dropEvery - extra) * 100) / 100;
        })(),
    /** % of the rake that goes into the jackpot */
    rake_share_pct: num(row?.rake_share_pct ?? 25),
    /** last rake set for all cash tables from the BBJP tab (null = never set) */
    club_rake_percent: row?.club_rake_percent == null ? null : num(row.club_rake_percent),
    club_rake_cap_bb: row?.club_rake_cap_bb == null ? null : num(row.club_rake_cap_bb),
    topups,
    /** kept back from each fee: the next Hold'em jackpot starts from it */
    backup: num(row?.backup ?? 0),
    /** % of each jackpot fee that goes to the backup pot */
    backup_pct: num(row?.backup_pct ?? 20),
    /** the separate Omaha jackpot (losing hand: Four of a Kind or better) and its backup */
    omaha_balance: num(row?.omaha_balance ?? 0),
    omaha_backup: num(row?.omaha_backup ?? 0),
  };
}

/** Add money to the pool. Top-ups don't move the ladder — only money from pots does. */
export async function topUpBbjp(amount: number, clubId = DEFAULT_CLUB_ID) {
  if (!Number.isFinite(amount) || amount < 100) {
    throw new Error("BBJP top-up must be at least 100 chips");
  }
  await ensureClubSeeded();
  await sql(
    // A top-up adds money but doesn't make the hand drop: the ladder counts
    // from the new total (ladder_base_balance moves up by the same amount).
    `update bbjp_settings
     set balance = balance + $1,
         ladder_base_balance = ladder_base_balance + $1,
         updated_at = now()
     where club_id = $2`,
    [amount, clubId],
  );
  await sql(
    "insert into bbjp_topups (id, club_id, amount) values ($1, $2, $3)",
    [id("bbjp"), clubId, amount],
  );
  return getBbjp(clubId);
}

export async function setBbjpEnabled(enabled: boolean, clubId = DEFAULT_CLUB_ID) {
  await ensureClubSeeded();
  const [row] = await sql<{ balance: string }>(
    "select balance from bbjp_settings where club_id = $1",
    [clubId],
  );
  if (enabled && num(row?.balance ?? 0) <= 0) {
    throw new Error("Top up BBJP before enabling");
  }
  await sql(
    "update bbjp_settings set enabled = $1, updated_at = now() where club_id = $2",
    [enabled, clubId],
  );
  return getBbjp(clubId);
}

/**
 * Admin picks the losing hand. Unless frozen, it carries on dropping from that
 * hand: one level for every `drop_every` chips added to the jackpot from now.
 */
export async function setBbjpTrigger(triggerHand: string, clubId = DEFAULT_CLUB_ID) {
  const idx = LADDER.findIndex((s) => s.label === triggerHand);
  if (idx < 0) throw new Error("Unknown hand");
  await ensureClubSeeded();
  await sql(
    `update bbjp_settings
     set ladder_base_idx = $1,
         ladder_base_balance = balance,
         trigger_hand = $2,
         frozen_hand = case when frozen then $2 else frozen_hand end,
         updated_at = now()
     where club_id = $3`,
    [idx, triggerHand, clubId],
  );
  return getBbjp(clubId);
}

/** How many chips in the jackpot make the losing hand drop one level. */
export async function setBbjpDropEvery(amount: number, clubId = DEFAULT_CLUB_ID) {
  if (!Number.isFinite(amount) || amount < 1 || amount > 1_000_000) {
    throw new Error("Enter how many chips make it drop a level (1 or more)");
  }
  await ensureClubSeeded();
  // keep today's hand; the new size counts from the jackpot as it is now
  const current = await getBbjp(clubId);
  await sql(
    `update bbjp_settings
     set drop_every = $1, ladder_base_idx = $2, ladder_base_balance = balance, updated_at = now()
     where club_id = $3`,
    [amount, ladderIndex(current.minimum_hand), clubId],
  );
  return getBbjp(clubId);
}

/** Freeze: hold the ladder on the current hand (it stops dropping) until unfrozen. */
export async function setBbjpFrozen(frozen: boolean, clubId = DEFAULT_CLUB_ID) {
  await ensureClubSeeded();
  const current = await getBbjp(clubId);
  // Unfreezing carries on from the frozen hand, counting from the jackpot as it is now.
  await sql(
    `update bbjp_settings
     set frozen = $1,
         frozen_hand = case when $1 then $2 else null end,
         ladder_base_idx = case when $1 then ladder_base_idx else $3 end,
         ladder_base_balance = case when $1 then ladder_base_balance else balance end,
         updated_at = now()
     where club_id = $4`,
    [frozen, current.minimum_hand, ladderIndex(current.minimum_hand), clubId],
  );
  return getBbjp(clubId);
}

/**
 * Rake for every cash table (% of each pot, capped at a number of big blinds)
 * and the % of that rake that goes into the Bad Beat Jackpot.
 */
export async function setBbjpRake(input: {
  rakePercent: number;
  rakeCapBb: number;
  sharePct: number;
}, clubId = DEFAULT_CLUB_ID) {
  const { rakePercent, rakeCapBb, sharePct } = input;
  if (!Number.isFinite(rakePercent) || rakePercent < 0 || rakePercent > 20) {
    throw new Error("Rake must be between 0% and 20%");
  }
  if (!Number.isFinite(rakeCapBb) || rakeCapBb < 0 || rakeCapBb > 100) {
    throw new Error("Rake cap must be between 0 and 100 big blinds");
  }
  if (!Number.isFinite(sharePct) || sharePct < 0 || sharePct > 100) {
    throw new Error("Jackpot share must be between 0% and 100%");
  }
  await ensureClubSeeded();
  await sql(
    `update bbjp_settings
     set club_rake_percent = $1, club_rake_cap_bb = $2, rake_share_pct = $3, updated_at = now()
     where club_id = $4`,
    [rakePercent, rakeCapBb, sharePct, clubId],
  );
  // every cash table uses it from its next hand
  await sql(
    `update cash_tables set rake_percent = $1, rake_cap_bb = $2
     where club_id = $3 and format = 'ring'`,
    [rakePercent, rakeCapBb, clubId],
  );
  return getBbjp(clubId);
}

/**
 * A pot paid `fee` into the jackpot. Returns the losing hand once that fee is in:
 * one level down for every `drop_every` chips paid in (see bbjp-ladder.ts).
 * `cycle_collections` still counts the hands, for information only.
 */
export async function bumpBbjpCollections(
  fee: number,
  clubId = DEFAULT_CLUB_ID,
  /** false for small pots (only counted, the ladder follows the jackpot amount) */
  counts = true,
) {
  const [row] = await sql<{
    balance: string;
    frozen: boolean;
    frozen_hand: string | null;
    drop_every: string;
    ladder_base_idx: number;
    ladder_base_balance: string;
  }>(
    `update bbjp_settings
     set cycle_collections = coalesce(cycle_collections, 0) + $2,
         updated_at = now()
     where club_id = $1
     returning balance, frozen, frozen_hand, drop_every, ladder_base_idx, ladder_base_balance`,
    [clubId, counts ? 1 : 0],
  );
  // the hand for the jackpot once this fee is in it (the caller adds the fee next)
  const hand =
    row?.frozen && row.frozen_hand
      ? row.frozen_hand
      : handFromBalance(
          num(row?.balance ?? 0) + (Number(fee) || 0),
          num(row?.drop_every ?? 50),
          Math.max(0, Number(row?.ladder_base_idx ?? 0)),
          num(row?.ladder_base_balance ?? 0),
        );
  await sql(
    `update bbjp_settings set trigger_hand = $1 where club_id = $2`,
    [hand, clubId],
  );
  return hand;
}

/**
 * After a jackpot win: new cycle → ladder back to AAAKK. If the admin froze the
 * ladder, it stays frozen on their hand until they unfreeze it.
 */
export async function resetBbjpCollectionsCycle(clubId = DEFAULT_CLUB_ID) {
  await sql(
    `update bbjp_settings
     set cycle_collections = 0,
         ladder_base_idx = 0,
         ladder_base_balance = 0,
         trigger_hand = case when frozen and frozen_hand is not null then frozen_hand else $1 end,
         updated_at = now()
     where club_id = $2`,
    ["AAAKK", clubId],
  );
}

export async function joinByInvite(inviteCode: string, displayName: string) {
  await ensureClubSeeded();
  const envInvite = process.env.CLUB_INVITE?.trim();
  if (envInvite) {
    await sql("update clubs set invite_code = $1 where id = $2", [
      envInvite.slice(0, 32),
      DEFAULT_CLUB_ID,
    ]);
  }

  return withTransaction(async (q) => {
    const [club] = await q<{ id: string; invite_code: string }>(
      "select id, invite_code from clubs where upper(invite_code) = upper($1) for update",
      [inviteCode.trim()],
    );
    if (!club) throw new Error("Invalid club invite code");

    // Row lock on clubs serializes joins so count checks cannot race past caps.
    await q("select id from clubs where id = $1 for update", [club.id]);

    const members = await q<{ c: string }>(
      `select count(*)::text as c from members
       where club_id = $1 and role = 'player' and status = 'active'`,
      [club.id],
    );
    if (Number(members[0]?.c ?? 0) >= MAX_CLUB_MEMBERS) {
      throw new Error("Club is full");
    }

    const recent = await q<{ c: string }>(
      `select count(*)::text as c from members
       where club_id = $1
         and role = 'player'
         and created_at > now() - ($2 || ' minutes')::interval`,
      [club.id, String(JOIN_WINDOW_MINUTES)],
    );
    if (Number(recent[0]?.c ?? 0) >= MAX_JOINS_PER_WINDOW) {
      throw new Error("Too many joins right now — try again later");
    }

    const memberId = id("mem");
    await q(
      `alter table members add column if not exists gem_balance integer not null default 0`,
    );
    const inserted = await q<Member>(
      `insert into members (id, club_id, display_name, role, chip_balance, gem_balance)
       values ($1, $2, $3, 'player', $4, 0)
       returning *`,
      [memberId, club.id, displayName.trim(), WELCOME_CHIPS],
    );
    if (WELCOME_CHIPS > 0) {
      await q(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
         values ($1, $2, $3, $4, 'welcome', 'system')`,
        [id("led"), club.id, memberId, WELCOME_CHIPS],
      );
    }
    return inserted[0]!;
  });
}

export async function getTournament(tournamentId: string) {
  await ensureClubSeeded();
  const [owner] = await sql<{ club_id: string }>("select club_id from tournaments where id = $1", [tournamentId]);
  const rows = await listTournaments(owner?.club_id ?? DEFAULT_CLUB_ID);
  const tournament = rows.find((t) => t.id === tournamentId);
  if (!tournament) throw new Error("Tournament not found");
  return tournament;
}

export async function listMyTournamentIds(memberId: string) {
  const rows = await sql<{ tournament_id: string }>(
    `select tournament_id from tournament_entries where member_id = $1`,
    [memberId],
  );
  return rows.map((r) => r.tournament_id);
}

export async function registerForTournament(tournamentId: string, memberId: string) {
  await ensureClubSeeded();
  const tournament = await getTournament(tournamentId);
  if (tournament.status === "running") {
    const { enterLate } = await import("./late-entry");
    await enterLate(tournamentId, memberId);
    return getTournament(tournamentId);
  }
  if (tournament.status !== "scheduled") {
    throw new Error("Tournament is not open for registration");
  }
  const [player] = await sql<{ club_id: string }>("select club_id from members where id = $1", [memberId]);
  if (!player || player.club_id !== tournament.club_id) {
    throw new Error("This tournament belongs to another club");
  }
  const total = num(tournament.buy_in) + num(tournament.fee);
  await withTransaction(async (q) => {
    const [locked] = await q<{ status: string; max_players: number; fee: string; club_id: string }>(
      "select status, max_players, fee, club_id from tournaments where id = $1 for update",
      [tournamentId],
    );
    if (!locked || locked.status !== "scheduled") {
      throw new Error("Tournament is not open for registration");
    }
    const [count] = await q<{ n: number }>(
      "select count(*)::int as n from tournament_entries where tournament_id = $1",
      [tournamentId],
    );
    if (Number(count?.n ?? 0) >= locked.max_players) throw new Error("Tournament is full");
    const existing = await q(
      `select 1 from tournament_entries where tournament_id = $1 and member_id = $2`,
      [tournamentId, memberId],
    );
    if (existing.length) throw new Error("Already registered");
    const [entrant] = await q<{ status: string }>("select status from members where id = $1 for update", [memberId]);
    if (!entrant || entrant.status === "removed") throw new Error("You are no longer in this club");
    if (total > 0) {
      const paid = await q(
        `update members set chip_balance = chip_balance - $1
         where id = $2 and chip_balance >= $1 returning id`,
        [total, memberId],
      );
      if (!paid.length) throw new Error("Insufficient chips");
      await q(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
         values ($1, $2, $3, $4, $5, 'player')`,
        [id("led"), locked.club_id || DEFAULT_CLUB_ID, memberId, -total, `mtt_register:${tournamentId}`],
      );
    }
    await q(
      `insert into tournament_entries (tournament_id, member_id) values ($1, $2)`,
      [tournamentId, memberId],
    );
    if (num(locked.fee) > 0) {
      await q(
        `update club_rake set total_rake = total_rake + $1, updated_at = now() where club_id = $2`,
        [num(locked.fee), locked.club_id || DEFAULT_CLUB_ID],
      );
    }
  });

  const updated = await getTournament(tournamentId);
  if (
    (updated as { kind?: string }).kind === "spin" &&
    Number(updated.entries ?? 0) >= updated.max_players
  ) {
    const { startTournament } = await import("./tournament");
    return startTournament(tournamentId);
  }
  return updated;
}

export async function unregisterFromTournament(
  tournamentId: string,
  memberId: string,
) {
  await ensureClubSeeded();
  const tournament = await getTournament(tournamentId);
  if (tournament.status !== "scheduled") {
    throw new Error("Can only unregister before the tournament starts");
  }

  const refund = num(tournament.buy_in) + num(tournament.fee);
  await withTransaction(async (q) => {
    // The start claims this row too: without the lock a player could be paid back and still be dealt in.
    await q("select 1 from tournaments where id = $1 for update", [tournamentId]);
    const deleted = await q(
      `delete from tournament_entries te
       using tournaments t
       where te.tournament_id = $1
         and te.member_id = $2
         and t.id = te.tournament_id
         and t.status = 'scheduled'
       returning te.member_id`,
      [tournamentId, memberId],
    );
    if (!deleted.length) {
      const [still] = await q<{ status: string }>(
        "select status from tournaments where id = $1",
        [tournamentId],
      );
      if (!still || still.status !== "scheduled") {
        throw new Error("Can only unregister before the tournament starts");
      }
      throw new Error("Not registered");
    }
    if (refund > 0) {
      await q(
        "update members set chip_balance = chip_balance + $2 where id = $1",
        [memberId, refund],
      );
      await q(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
         values ($1, $2, $3, $4, $5, 'player')`,
        [id("led"), tournament.club_id || DEFAULT_CLUB_ID, memberId, refund, `mtt_unregister:${tournamentId}`],
      );
    }
    if (num(tournament.fee) > 0) {
      await q(
        `update club_rake set total_rake = greatest(total_rake - $1, 0), updated_at = now() where club_id = $2`,
        [num(tournament.fee), tournament.club_id || DEFAULT_CLUB_ID],
      );
    }
  });
  return getTournament(tournamentId);
}
