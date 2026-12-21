import { sql } from "./db";
import { hasColumns } from "./schema-once";
import { addBot, getTableView, leaveTable } from "./table-play";

/**
 * TEST MODE — bots keep every cash table full so there is always a game.
 * When a person opens a table and there's no free seat, one bot leaves so they
 * can sit. Turn off by setting TEST_BOTS to false (or env TEST_BOTS=0).
 */
export const TEST_BOTS = process.env.TEST_BOTS !== "0";

/** While someone is looking for a seat, bots don't take the free one back. */
const HOLD_SECONDS = 20;

/** Make sure the test columns exist and ring tables have 9 seats (runs once). */
let schemaReady: Promise<void> | null = null;
function ensureTestSchema() {
  schemaReady ??= (async () => {
    if (!(await hasColumns([["cash_tables", "bot_hold_until"]]))) {
      await sql(`alter table cash_tables add column if not exists bot_hold_until timestamptz`);
    }
    // fill tables up to the most the game allows (one deck): PLO6 6, PLO5 7,
    // OFC Pineapple 3, everything else 9 — never more, or the deck runs out
    await sql(
      `update cash_tables
       set seats = case game_type
         when 'PLO6' then 6 when 'PLO5' then 7 when 'OFC_PINEAPPLE' then 3 when 'OFC_JOKER_ULTIMATE' then 3 else 9 end
       where coalesce(format, 'ring') <> 'tournament' and status = 'open'
         and seats < case game_type
           when 'PLO6' then 6 when 'PLO5' then 7 when 'OFC_PINEAPPLE' then 3 when 'OFC_JOKER_ULTIMATE' then 3 else 9 end`,
    );
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

type TableInfo = { format: string; status: string; hold_active: boolean; bots_enabled: boolean };

async function tableInfo(tableId: string) {
  await sql(`alter table cash_tables add column if not exists bots_enabled boolean not null default true`);
  const [t] = await sql<TableInfo>(
    `select format, status, coalesce(bot_hold_until > now(), false) as hold_active,
            coalesce(bots_enabled, true) as bots_enabled
     from cash_tables where id = $1`,
    [tableId],
  );
  return t;
}

async function betweenHands(tableId: string) {
  const [r] = await sql<{ state_json: string }>(
    `select state_json from table_runtime where table_id = $1`,
    [tableId],
  );
  if (!r || !r.state_json || r.state_json === "{}") return true;
  const street = (JSON.parse(r.state_json) as { street?: string }).street;
  return !street || street === "waiting" || street === "showdown";
}

async function seatsOf(tableId: string) {
  return sql<{ seat_no: number; member_id: string | null; is_bot: boolean }>(
    `select seat_no, member_id, is_bot from table_seats where table_id = $1 order by seat_no`,
    [tableId],
  );
}

/** Called on every table poll. Only acts between hands. */
export async function manageTestBots(tableId: string, viewerId: string | null) {
  if (!TEST_BOTS) return;
  await ensureTestSchema();
  const table = await tableInfo(tableId);
  if (!table || table.format === "tournament" || table.status !== "open") return;
  if (!(await betweenHands(tableId))) return;
  // This table was opened without bots: stand any bots up and leave the seats empty.
  if (!table.bots_enabled) {
    const bots = await sql<{ member_id: string }>(
      `select member_id from table_seats where table_id = $1 and is_bot and member_id is not null`,
      [tableId],
    );
    for (const bot of bots) await leaveTable(tableId, bot.member_id).catch(() => undefined);
    return;
  }

  // Bots that ran out of chips stood up as "Sitting out" and kept the seat for
  // good (bomb pots, with an ante every hand, emptied the table of live bots).
  // They leave between hands; a fresh bot with chips takes the seat below.
  const broke = await sql<{ member_id: string }>(
    `select member_id from table_seats
     where table_id = $1 and is_bot and member_id is not null and stack <= 0`,
    [tableId],
  );
  for (const b of broke) {
    await leaveTable(tableId, b.member_id).catch(() => undefined);
  }

  const seats = await seatsOf(tableId);
  const viewerSeated = Boolean(viewerId && seats.some((s) => s.member_id === viewerId));
  const empty = seats.filter((s) => !s.member_id);

  // A person is here without a seat: keep one seat free for them.
  if (viewerId && !viewerSeated) {
    await sql(
      `update cash_tables set bot_hold_until = now() + interval '${HOLD_SECONDS} seconds' where id = $1`,
      [tableId],
    );
    if (!empty.length) {
      const bot = [...seats].reverse().find((s) => s.is_bot && s.member_id);
      if (bot?.member_id) await leaveTable(tableId, bot.member_id).catch(() => undefined);
    } else {
      // every game type gets bots: fill all the empty seats but one (for the viewer)
      for (const s of empty.slice(1)) {
        try {
          await addBot(tableId, s.seat_no);
        } catch {
          break; // hand started or no chips left in the bot float
        }
      }
    }
    return;
  }

  // Otherwise fill every empty seat with a bot (unless someone is joining).
  if (table.hold_active || !empty.length) return;
  for (const s of empty) {
    try {
      await addBot(tableId, s.seat_no);
    } catch {
      break; // hand started or no chips left in the bot float
    }
  }
}

/**
 * Sitting down in test mode: bots play continuously, so wait (while driving the
 * bots) until the current hand ends, then the seat can be taken.
 */
export async function waitForBetweenHands(tableId: string, maxMs = 45_000) {
  if (!TEST_BOTS) return;
  await ensureTestSchema();
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    await sql(
      `update cash_tables set bot_hold_until = now() + interval '${HOLD_SECONDS} seconds' where id = $1`,
      [tableId],
    );
    if (await betweenHands(tableId)) return;
    await getTableView(tableId, null, { advance: true, trusted: true }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 400));
  }
}
