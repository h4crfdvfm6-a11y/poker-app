/**
 * Load test: many bot tables playing at once on a local database.
 * Skipped in normal builds. It runs when LOAD_TEST=1, or in the hosted build when the
 * branch is called "claude/load-test" (the result is in that build's log).
 * Size: TABLES (default 23 → 207 bots), HANDS per table (default 25).
 *
 * Bots normally wait like people (seconds per decision); the test moves the
 * table clock forward so every poll is allowed to act, and two "viewers" poll
 * each table at the same moment to shake out double-settle races.
 * At the end it checks that not one chip was created or lost.
 */
import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL = "";
const RUN =
  process.env.LOAD_TEST === "1" || process.env.VERCEL_GIT_COMMIT_REF === "claude/load-test";

const TABLES = Number(process.env.TABLES ?? 23);
const SEATS = 9;
const HANDS = Number(process.env.HANDS ?? 25);
const VIEWERS = Number(process.env.VIEWERS ?? 2);

void test("load test: 200+ bots at once", { skip: !RUN, timeout: 40 * 60_000 }, async () => {
  const { sql, closeDatabase } = await import("./db");
  const { ensureClubSeeded, DEFAULT_CLUB_ID, num } = await import("./club");
  const { getTableView } = await import("./table-play");
  const { debitBotFloat } = await import("./club");
  const { pickBotPersona, PROFILES } = await import("./poker/bots");
  await ensureClubSeeded();
  await sql(`update club_rake set bot_float = 100000000 where club_id = $1`, [DEFAULT_CLUB_ID]);

  const tables: string[] = [];
  for (let t = 0; t < TABLES; t++) {
    const id = `load_${t}`;
    // half the tables take rake and feed the jackpot, half play clean
    const rake = t % 2 === 0;
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
         rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1, $2, $1, 'ring', 10, 20, $3, 1000, 4000, $4, $5, $6)`,
      [id, DEFAULT_CLUB_ID, SEATS, rake ? 5 : 0, rake ? 5 : 0, rake],
    );
    tables.push(id);
  }

  const totals = async () => {
    const [r] = await sql<{ stacks: string | null; float: string; rake: string; bbjp: string | null }>(
      `select (select sum(stack) from table_seats where member_id is not null) as stacks,
              (select bot_float from club_rake where club_id = $1) as float,
              (select total_rake from club_rake where club_id = $1) as rake,
              (select balance + coalesce(backup, 0) + coalesce(omaha_balance, 0) + coalesce(omaha_backup, 0) from bbjp_settings where club_id = $1) as bbjp`,
      [DEFAULT_CLUB_ID],
    );
    return num(r!.stacks ?? 0) + num(r!.float) + num(r!.rake) + num(r!.bbjp ?? 0);
  };

  const tSeat = Date.now();
  // Seat 9 bots per table the way addBot does (paid from the club bot float),
  // before any table is allowed to deal.
  let n = 0;
  for (const id of tables) {
    for (let s = 0; s < SEATS; s++) {
      const taken = await sql<{ display_name: string }>(
        `select display_name from table_seats where member_id is not null`,
      );
      const p = pickBotPersona(taken.map((x) => x.display_name));
      const buyIn = PROFILES[p.style].buyIn === "max" ? 4000 : 1000;
      await debitBotFloat(buyIn, `bot_buyin:${id}`);
      const botId = `loadbot_${++n}`;
      await sql(
        `insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $3, 'bot', 0)`,
        [botId, DEFAULT_CLUB_ID, p.name],
      );
      await sql(
        `insert into table_seats (table_id, seat_no, member_id, display_name, stack, is_bot, sitting_out)
         values ($1, $2, $3, $4, $5, true, false)`,
        [id, s, botId, p.name, buyIn],
      );
    }
  }
  const seatMs = Date.now() - tSeat;
  const [botCount] = await sql<{ n: string }>(
    `select count(*) as n from table_seats where is_bot and member_id is not null`,
  );
  const [nameCount] = await sql<{ n: string }>(
    `select count(distinct display_name) as n from table_seats where is_bot and member_id is not null`,
  );
  const start = await totals();

  /** Let every waiting bot act now and end the showdown pause. */
  async function warp(id: string) {
    const [row] = await sql<{ state_json: string }>(
      `select state_json from table_runtime where table_id = $1`,
      [id],
    );
    let stateJson = row?.state_json ?? "{}";
    if (stateJson.includes('"endedAt":')) {
      const st = JSON.parse(stateJson);
      if (st.endedAt) st.endedAt -= 60_000;
      stateJson = JSON.stringify(st);
    }
    await sql(
      `update table_runtime set updated_at = now() - interval '60 seconds', state_json = $2 where table_id = $1`,
      [id, stateJson],
    );
  }

  const handsDone = new Map<string, number>();
  const pollMs: number[] = [];
  const errors: string[] = [];
  const t0 = Date.now();
  let polls = 0;

  await Promise.all(
    tables.map(async (id) => {
      let stuck = 0;
      let lastKey = "";
      while ((handsDone.get(id) ?? 0) < HANDS && stuck < 200) {
        await warp(id);
        const before = Date.now();
        const views = await Promise.allSettled(
          Array.from({ length: VIEWERS }, () => getTableView(id, null, { advance: true })),
        );
        pollMs.push(Date.now() - before);
        polls += VIEWERS;
        for (const v of views) {
          if (v.status === "rejected") errors.push(`${id}: ${String(v.reason?.message ?? v.reason)}`);
        }
        const [rt] = await sql<{ hand_no: number; version: number; phase: string }>(
          `select hand_no, version, phase from table_runtime where table_id = $1`,
          [id],
        );
        handsDone.set(id, Math.max(0, (rt?.hand_no ?? 1) - 1));
        const key = `${rt?.hand_no}:${rt?.version}`;
        stuck = key === lastKey ? stuck + 1 : 0;
        lastKey = key;
      }
      if (stuck >= 200) errors.push(`${id}: stopped moving at hand ${handsDone.get(id)}`);
      // finish the hand in progress so all chips are back in stacks
      for (let i = 0; i < 400; i++) {
        const [rt] = await sql<{ phase: string }>(
          `select phase from table_runtime where table_id = $1`,
          [id],
        );
        if (rt?.phase !== "hand") break;
        await warp(id);
        await getTableView(id, null, { advance: true }).catch((e) => errors.push(`${id}: ${e.message}`));
      }
    }),
  );
  const runMs = Date.now() - t0;
  const end = await totals();
  const [phases] = await sql<{ n: string }>(
    `select count(*) as n from table_runtime where table_id like 'load_%' and phase = 'hand'`,
  );
  const hands = [...handsDone.values()].reduce((a, b) => a + b, 0);
  pollMs.sort((a, b) => a - b);
  const pct = (p: number) => pollMs[Math.min(pollMs.length - 1, Math.floor(pollMs.length * p))] ?? 0;

  const report = {
    tables: TABLES,
    bots: Number(botCount!.n),
    differentBotNames: Number(nameCount!.n),
    seatingSeconds: +(seatMs / 1000).toFixed(1),
    handsPlayed: hands,
    seconds: +(runMs / 1000).toFixed(1),
    handsPerSecond: +(hands / (runMs / 1000)).toFixed(1),
    polls,
    pollMs: { median: pct(0.5), p95: pct(0.95), max: pollMs[pollMs.length - 1] ?? 0 },
    errors: errors.length,
    tablesStillMidHand: Number(phases!.n),
    chips: { start, end, difference: Math.round((end - start) * 100) / 100 },
  };
  console.log("LOAD TEST REPORT " + JSON.stringify(report, null, 2));
  if (errors.length) console.log("LOAD TEST ERRORS\n" + [...new Set(errors)].slice(0, 15).join("\n"));
  await closeDatabase();
  assert.equal(errors.length, 0, "no errors");
  assert.equal(report.tablesStillMidHand, 0, "every table finished its hand");
  assert.equal(report.chips.difference, 0, "no chip created or lost");
});
