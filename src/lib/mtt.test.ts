import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

/**
 * Multi-table tournaments: 20 players start on 3 tables, tables are balanced
 * and broken as players bust, the last table is the final table, every player
 * gets one place, and the prizes add up to exactly the prize pool.
 */
void test("multi-table tournament plays down to one winner", { timeout: 10 * 60_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { startTournament } = await import("./tournament");
  const { getTableView } = await import("./table-play");
  const { setTournamentPayouts } = await import("./mtt");
  const { autoPayouts, readPayoutInput } = await import("./payouts");
  const { tournamentInfo } = await import("./tournament-info");
  await ensureClubSeeded();

  // payout rules
  assert.deepEqual(autoPayouts(18), [45, 27, 17, 11]);
  assert.deepEqual(autoPayouts(9), [50, 30, 20]);
  assert.deepEqual(autoPayouts(3), [100]);
  for (const n of [4, 7, 12, 18, 27, 36, 54, 120]) {
    assert.equal(Math.round(autoPayouts(n).reduce((a, b) => a + b, 0) * 100) / 100, 100, `sum for ${n}`);
  }
  assert.deepEqual(readPayoutInput("60, 40"), [60, 40]);
  assert.equal(readPayoutInput(""), null);
  assert.throws(() => readPayoutInput("50, 30"), /add up to 100/);
  assert.throws(() => readPayoutInput("30, 70"), /same or less/);

  async function makeTournament(key: string, players: number) {
    await sql(
      `insert into tournaments (id, club_id, title, buy_in, fee, starting_stack, max_players, blind_minutes, status, kind)
       values ($1, $2, $1, 100, 10, 1000, 200, 1, 'scheduled', 'mtt')`,
      [key, DEFAULT_CLUB_ID],
    );
    for (let i = 0; i < players; i++) {
      const m = `${key}_p${i}`;
      await sql(
        `insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', 0)`,
        [m, DEFAULT_CLUB_ID],
      );
      await sql("insert into tournament_entries (tournament_id, member_id) values ($1, $2)", [key, m]);
    }
    await startTournament(key);
    // let bots play every seat (moved players keep the bot flag)
    await sql(
      `update table_seats set is_bot = true where member_id is not null
       and table_id in (select id from cash_tables where tournament_id = $1)`,
      [key],
    );
  }

  async function openTables(key: string) {
    return sql<{ id: string; seats: number; sb: string; bb: string; title: string }>(
      "select id, seats, sb, bb, title from cash_tables where tournament_id = $1 and status = 'open' order by id",
      [key],
    );
  }

  /** Let bots act now, end showdown pauses, and push the blinds up fast. */
  async function warp(key: string, tableId: string) {
    const [row] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = $1", [tableId]);
    let stateJson = row?.state_json ?? "{}";
    if (stateJson.includes('"endedAt":')) {
      const st = JSON.parse(stateJson);
      if (st.endedAt) st.endedAt -= 60_000;
      stateJson = JSON.stringify(st);
    }
    await sql(
      "update table_runtime set updated_at = now() - interval '60 seconds', state_json = $2 where table_id = $1",
      [tableId, stateJson],
    );
    await sql("update tournaments set level_started_at = level_started_at - interval '20 seconds' where id = $1", [key]);
  }

  async function playToTheEnd(key: string, onRound?: (round: number) => Promise<void>) {
    let maxTables = 0;
    for (let round = 0; round < 4000; round++) {
      const [tour] = await sql<{ status: string }>("select status from tournaments where id = $1", [key]);
      if (tour!.status === "finished") return { rounds: round, maxTables };
      const tables = await openTables(key);
      maxTables = Math.max(maxTables, tables.length);
      // nobody sits at two tables, no table over 9
      const dup = await sql(
        `select member_id from table_seats s join cash_tables c on c.id = s.table_id
         where c.tournament_id = $1 and c.status = 'open' and s.member_id is not null
         group by member_id having count(*) > 1`,
        [key],
      );
      assert.equal(dup.length, 0, "a player is on two tables");
      // the same blinds on every table
      assert.ok(new Set(tables.map((x) => `${x.sb}/${x.bb}`)).size <= 1, "tables have different blinds");
      for (const tb of tables) {
        await warp(key, tb.id);
        await getTableView(tb.id, null, { advance: true });
      }
      if (onRound) await onRound(round);
    }
    throw new Error("tournament did not finish");
  }

  async function results(key: string) {
    return sql<{ member_id: string; finish_place: number | null; prize: string }>(
      "select member_id, finish_place, prize from tournament_entries where tournament_id = $1 order by finish_place",
      [key],
    );
  }

  await t.test("20 players on 3 tables, automatic payouts (top 5)", async () => {
    const key = "mtt20";
    await makeTournament(key, 20);
    const start = await openTables(key);
    assert.equal(start.length, 3);
    const counts = await sql<{ n: number }>(
      `select count(*)::int as n from table_seats s join cash_tables c on c.id = s.table_id
       where c.tournament_id = $1 and s.member_id is not null group by s.table_id order by n`,
      [key],
    );
    assert.deepEqual(counts.map((c) => c.n), [6, 7, 7]);
    const [tour] = await sql<{ prize_pool: string }>("select prize_pool from tournaments where id = $1", [key]);
    assert.equal(Number(tour!.prize_pool), 2000);

    // the final table look: only when one of the three tables is left
    assert.equal((await tournamentInfo(key, null))!.finalTable, null);
    const promised = new Map<number, number>();
    let sawFinal = 0;
    const run = await playToTheEnd(key, async () => {
      const info = (await tournamentInfo(key, null))!;
      const [now] = await sql<{ status: string }>("select status from tournaments where id = $1", [key]);
      const last = now!.status === "running" && (await openTables(key)).length === 1;
      assert.equal(Boolean(info.finalTable), last);
      if (!info.finalTable) return;
      sawFinal++;
      assert.equal(info.finalTable.firstPrize, 800);
      const [paid] = await sql<{ n: string }>("select coalesce(sum(prize), 0) as n from tournament_entries where tournament_id = $1", [key]);
      assert.equal(info.finalTable.prizeLeft, 2000 - Number(paid!.n));
      if (info.finalTable.nextPrize) promised.set(info.finalTable.nextPrize.place, info.finalTable.nextPrize.amount);
    });
    assert.ok(sawFinal > 0, "the final table was reached");
    assert.equal(run.maxTables, 3);
    const res = await results(key);
    assert.deepEqual(
      res.map((r) => r.finish_place),
      Array.from({ length: 20 }, (_, i) => i + 1),
      "every player has one place, 1 to 20",
    );
    const pcts = [40, 25, 16, 11, 8];
    for (let p = 2; p <= 5; p++) assert.equal(Number(res[p - 1]!.prize), (2000 * pcts[p - 1]!) / 100, `place ${p}`);
    for (let p = 6; p <= 20; p++) assert.equal(Number(res[p - 1]!.prize), 0, `place ${p}`);
    const paid = res.reduce((a, r) => a + Number(r.prize), 0);
    assert.equal(paid, 2000, "prizes add up to the prize pool");
    for (const [p, amount] of promised) assert.equal(Number(res[p - 1]!.prize), amount, `place ${p} got what the table said`);
    const open = await openTables(key);
    assert.equal(open.length, 0, "every table closed");
    const [fin] = await sql<{ status: string; winner_member_id: string }>(
      "select status, winner_member_id from tournaments where id = $1",
      [key],
    );
    assert.equal(fin!.status, "finished");
    assert.equal(fin!.winner_member_id, res[0]!.member_id);
  });

  await t.test("admin changes the payouts during the tournament", async () => {
    const key = "mtt12";
    await makeTournament(key, 12);
    assert.equal((await openTables(key)).length, 2);
    let changed = false;
    await playToTheEnd(key, async () => {
      if (!changed) {
        await setTournamentPayouts(key, "70, 30");
        changed = true;
      }
    });
    const res = await results(key);
    assert.equal(res.length, 12);
    assert.equal(Number(res[1]!.prize), 360, "2nd gets 30% of 1200");
    assert.equal(Number(res[0]!.prize), 840, "1st gets the rest");
    assert.equal(res.slice(2).reduce((a, r) => a + Number(r.prize), 0), 0);
    await assert.rejects(setTournamentPayouts(key, "70, 30"), /before or during/);
  });

  await t.test("a single-table sit & go pays the top 3 of 9", async () => {
    const key = "sng9";
    await makeTournament(key, 9);
    const tables = await openTables(key);
    assert.equal(tables.length, 1);
    assert.equal(tables[0]!.seats, 9);
    assert.equal((await tournamentInfo(key, null))!.finalTable, null, "one table from the start is not a final table");
    await playToTheEnd(key);
    const res = await results(key);
    assert.deepEqual(
      res.slice(0, 3).map((r) => Number(r.prize)),
      [450, 270, 180],
    );
  });
});
