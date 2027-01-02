import { sql, withTransaction, type SqlFn } from "./db";
import { id } from "./ids";
import type { LateEntry } from "./late-entry-words";
import { openTournamentTable, seatsPerTable, tablesOf } from "./mtt";
import { readManyOptions, readOptions } from "./option-store";
import type { OptionValues } from "./play-options";
import { effectivePayouts } from "./payouts";
import { shuffle } from "./poker/cards";

/**
 * Late entry: joining a tournament that is already being played, until the end
 * of a blind level the club chose (the "lateEntryLevel" option, 0 = off).
 *
 * It closes early once the next player out would win a prize, so nobody is paid
 * while the number of players, and with it the prizes, can still change.
 */

const num = (v: unknown) => Number(v ?? 0) || 0;

type LateRow = {
  id: string;
  club_id: string;
  title: string;
  kind: string | null;
  game_type: string | null;
  status: string;
  table_id: string | null;
  buy_in: string | number;
  fee: string | number;
  bounty_pct?: number | null;
  starting_stack: number;
  max_players: number;
  payouts_json?: string | null;
  blind_level: number;
  blind_minutes: number;
  level_started_at: string | Date | null;
  paused_at?: string | Date | null;
};

/** The level the club chose, 0 = no late entry. Spin & Gold never has it. */
export function lateEntryLevel(options: OptionValues | null | undefined, kind: string | null | undefined): number {
  return kind === "spin" ? 0 : num(options?.lateEntryLevel);
}

/** Seconds of late entry left by the blinds clock, which stands still while paused. 0 = over. */
export function lateSecondsLeft(
  t: Pick<LateRow, "blind_level" | "blind_minutes" | "level_started_at" | "paused_at">,
  untilLevel: number,
  now = Date.now(),
): number {
  if (!t.level_started_at || untilLevel < t.blind_level) return 0;
  // worked out from the clock: the blinds only go up when somebody looks at a table
  const levels = untilLevel - t.blind_level + 1;
  const ends = new Date(t.level_started_at).getTime() + levels * Math.max(1, t.blind_minutes) * 60_000;
  const clock = t.paused_at ? new Date(t.paused_at).getTime() : now;
  return Math.max(0, Math.ceil((ends - clock) / 1000));
}

/**
 * Too late because of the prizes: somebody is out already, and the next one out
 * would win a prize, now or after one more entry (more players can mean more paid places).
 */
export function prizesReached(p: {
  entries: number;
  /** without a finishing place yet */
  stillIn: number;
  payoutsJson?: string | null;
}): boolean {
  if (p.stillIn >= p.entries) return false;
  const places = (players: number) => effectivePayouts({ payoutsJson: p.payoutsJson, players }).length;
  return p.stillIn <= places(p.entries) || p.stillIn + 1 <= places(p.entries + 1);
}

/** Whether a new player can come in now. Ask inside the entry's own step to be sure of it. */
export async function lateEntryNow(q: SqlFn, t: LateRow, untilLevel: number): Promise<LateEntry> {
  const closed = { untilLevel, open: false, secondsLeft: null };
  if (untilLevel <= 0 || t.status !== "running" || !t.table_id || t.kind === "spin") return closed;
  const secondsLeft = lateSecondsLeft(t, untilLevel);
  if (secondsLeft <= 0) return closed;
  const [n] = await q<{ entries: number; still_in: number; can_play: number }>(
    `select (select count(*)::int from tournament_entries where tournament_id = $1) as entries,
       (select count(*)::int from tournament_entries where tournament_id = $1 and finish_place is null) as still_in,
       -- the same test as the finish, plus players all-in in a hand that is not over
       (select count(*)::int from table_seats s
          join cash_tables c on c.id = s.table_id
          left join table_runtime r on r.table_id = c.id
        where ${tablesOf("$1")} and c.status = 'open' and s.member_id is not null
          and (s.stack > 0 or s.rebuy_deadline > now() or r.phase = 'hand')) as can_play`,
    [t.id],
  );
  const entries = num(n?.entries);
  if (entries >= t.max_players) return closed;
  if (num(n?.can_play) < 2) return closed; // one player has all the chips: it is finishing
  if (prizesReached({ entries, stillIn: num(n?.still_in), payoutsJson: t.payouts_json })) return closed;
  return { untilLevel, open: true, secondsLeft: t.paused_at ? null : secondsLeft };
}

/** For the lobby: late entry for each of these tournaments that has it. */
export async function lateEntries(tournaments: LateRow[], q: SqlFn = sql): Promise<Map<string, LateEntry>> {
  const options = await readManyOptions("tournament", tournaments.map((t) => t.id), undefined, q);
  const out = new Map<string, LateEntry>();
  for (const t of tournaments) {
    const until = lateEntryLevel(options.get(t.id), t.kind);
    if (until > 0) out.set(t.id, await lateEntryNow(q, t, until));
  }
  return out;
}

/**
 * Pay, enter and sit down in one step. The lock on the tournament puts late
 * entries, busts, table moves and the finish one after the other, so a repeated
 * tap can't pay twice and a seat can't be at a table that is closing.
 */
export async function enterLate(tournamentId: string, memberId: string) {
  return withTransaction(async (q) => {
    const [t] = await q<LateRow>("select * from tournaments where id = $1 for update", [tournamentId]);
    if (!t) throw new Error("Tournament not found");
    const [member] = await q<{ club_id: string; display_name: string; status: string }>(
      "select club_id, display_name, status from members where id = $1 for update",
      [memberId],
    );
    if (!member || member.club_id !== t.club_id) throw new Error("This tournament belongs to another club");
    if (member.status === "removed") throw new Error("You are no longer in this club");
    const mine = await q("select 1 from tournament_entries where tournament_id = $1 and member_id = $2", [
      t.id,
      memberId,
    ]);
    if (mine.length) throw new Error("Already registered");
    const until = lateEntryLevel(await readOptions("tournament", t.id, undefined, q), t.kind);
    if (until <= 0) throw new Error("Tournament is not open for registration");
    if (!(await lateEntryNow(q, t, until)).open) throw new Error("Late entry is closed for this tournament");

    const buyIn = num(t.buy_in);
    const fee = num(t.fee);
    if (buyIn + fee > 0) {
      const paid = await q(
        "update members set chip_balance = chip_balance - $1 where id = $2 and chip_balance >= $1 returning id",
        [buyIn + fee, memberId],
      );
      if (!paid.length) throw new Error("Insufficient chips");
      await q(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
         values ($1, $2, $3, $4, $5, 'player')`,
        [id("led"), t.club_id, memberId, -(buyIn + fee), `mtt_register:${t.id}`],
      );
    }
    // the same split as at the start (startTournament): a bounty on the player, the rest in the prize pool
    const pct = Math.max(0, Math.min(90, num(t.bounty_pct)));
    const bounty = Math.floor(buyIn * pct) / 100;
    await q("insert into tournament_entries (tournament_id, member_id, bounty) values ($1, $2, $3)", [
      t.id,
      memberId,
      bounty,
    ]);
    await q("update tournaments set prize_pool = prize_pool + $2 where id = $1", [t.id, buyIn - bounty]);
    if (fee > 0) {
      await q("update club_rake set total_rake = total_rake + $1, updated_at = now() where club_id = $2", [
        fee,
        t.club_id,
      ]);
    }
    // one more player finishes above everyone who is already out (none of them won a prize)
    await q(
      "update tournament_entries set finish_place = finish_place + 1 where tournament_id = $1 and finish_place is not null",
      [t.id],
    );
    return { tableId: await seatLate(q, t, memberId, member.display_name) };
  });
}

/** A free seat picked at random at the table with the fewest players, or a new table when all are full. */
async function seatLate(q: SqlFn, t: LateRow, memberId: string, name: string): Promise<string> {
  const free = await q<{ table_id: string; seat_no: number; n: number }>(
    `select s.table_id, s.seat_no,
       (select count(*)::int from table_seats x where x.table_id = c.id and x.member_id is not null) as n
     from table_seats s join cash_tables c on c.id = s.table_id
     where ${tablesOf("$1")} and c.status = 'open' and s.member_id is null`,
    [t.id],
  );
  if (free.length) {
    const fewest = Math.min(...free.map((s) => s.n));
    const pick = shuffle(free.filter((s) => s.n === fewest))[0]!;
    const sat = await q(
      `update table_seats set member_id = $3, display_name = $4, stack = $5, is_bot = false,
         sitting_out = false, rebuy_deadline = null
       where table_id = $1 and seat_no = $2 and member_id is null returning seat_no`,
      [pick.table_id, pick.seat_no, memberId, name, t.starting_stack],
    );
    if (!sat.length) throw new Error("That seat was just taken. Please try again.");
    return pick.table_id;
  }
  // The other tables send players here one at a time, between their hands (balanceTables).
  const { blindsForLevel } = await import("./tournament");
  const { sb, bb } = blindsForLevel(t.blind_level);
  const [made] = await q<{ n: number }>(`select count(*)::int as n from cash_tables c where ${tablesOf("$1")}`, [t.id]);
  return openTournamentTable(q, {
    tournamentId: t.id,
    clubId: t.club_id,
    title: `${t.title} · Table ${num(made?.n) + 1}`,
    gameType: t.game_type || "NLH",
    sb,
    bb,
    seats: seatsPerTable(t.game_type),
    stack: t.starting_stack,
    players: [{ member_id: memberId, display_name: name, is_bot: false }],
  });
}

/** The table where this player sits in a tournament. */
export async function tournamentSeat(tournamentId: string, memberId: string): Promise<string | null> {
  const [seat] = await sql<{ table_id: string }>(
    `select s.table_id from table_seats s join cash_tables c on c.id = s.table_id
     where ${tablesOf("$1")} and c.status = 'open' and s.member_id = $2 limit 1`,
    [tournamentId, memberId],
  );
  return seat?.table_id ?? null;
}
