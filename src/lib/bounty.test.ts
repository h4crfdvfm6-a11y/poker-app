import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

/**
 * Bounty Hunters (progressive knockout) played as PLO: half of every buy-in is
 * a bounty; by the end every bounty has been won (knockouts + the winner's own),
 * the prize pool is the other half and is paid out exactly. Also checks the
 * GG-style tournament lines shown on the table.
 */
void test("PLO Bounty Hunters tournament pays every bounty and the prize pool", { timeout: 10 * 60_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID, houseMemberId } = await import("./club");
  const { startTournament } = await import("./tournament");
  const { getTableView } = await import("./table-play");
  const { tournamentInfo } = await import("./tournament-info");
  await ensureClubSeeded();

  const key = "bh9";
  const players = 9;
  await sql(
    `insert into tournaments (id, club_id, title, buy_in, fee, starting_stack, max_players, blind_minutes,
       status, kind, game_type, bounty_pct)
     values ($1, $2, 'Bounty Hunters', 100, 10, 1000, 9, 1, 'scheduled', 'mtt', 'PLO', 50)`,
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
  const botFund = async () => {
    const [row] = await sql<{ bot_float: string }>("select bot_float from club_rake where club_id = $1", [DEFAULT_CLUB_ID]);
    return Number(row!.bot_float);
  };
  await startTournament(key);
  await sql(
    `update table_seats set is_bot = true where member_id is not null
     and table_id in (select id from cash_tables where tournament_id = $1)`,
    [key],
  );

  const fundBefore = await botFund();
  const [started] = await sql<{ prize_pool: string }>("select prize_pool from tournaments where id = $1", [key]);
  assert.equal(Number(started!.prize_pool), 450, "prize pool = half the buy-ins");
  const heads = await sql<{ bounty: string }>("select bounty from tournament_entries where tournament_id = $1", [key]);
  assert.ok(heads.every((h) => Number(h.bounty) === 50), "every player starts with a 50 bounty");

  const info = await tournamentInfo(key, `${key}_p0`);
  assert.ok(info);
  assert.equal(info!.bountyPct, 50);
  assert.equal(info!.playersLeft, 9);
  assert.equal(info!.averageStack, 1000);
  assert.equal(info!.placesPaid, 3);
  assert.ok(info!.myRank != null && info!.myRank >= 1 && info!.myRank <= 9);
  assert.equal(Object.keys(info!.bounties).length, 9);

  for (let round = 0; round < 4000; round++) {
    const [tour] = await sql<{ status: string }>("select status from tournaments where id = $1", [key]);
    if (tour!.status === "finished") break;
    const tables = await sql<{ id: string }>(
      "select id from cash_tables where tournament_id = $1 and status = 'open'",
      [key],
    );
    for (const tb of tables) {
      const [row] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = $1", [tb.id]);
      let stateJson = row?.state_json ?? "{}";
      if (stateJson.includes('"endedAt":')) {
        const st = JSON.parse(stateJson);
        if (st.endedAt) st.endedAt -= 60_000;
        stateJson = JSON.stringify(st);
      }
      await sql(
        "update table_runtime set updated_at = now() - interval '60 seconds', state_json = $2 where table_id = $1",
        [tb.id, stateJson],
      );
      await sql("update tournaments set level_started_at = level_started_at - interval '20 seconds' where id = $1", [key]);
      await getTableView(tb.id, null, { advance: true });
    }
  }

  const [done] = await sql<{ status: string }>("select status from tournaments where id = $1", [key]);
  assert.equal(done!.status, "finished");
  const rows = await sql<{ prize: string; bounty: string; bounties_won: string; finish_place: number | null }>(
    "select prize, bounty, bounties_won, finish_place from tournament_entries where tournament_id = $1",
    [key],
  );
  assert.ok(rows.every((r) => r.finish_place != null), "everyone has a place");
  const prizes = rows.reduce((a, r) => a + Number(r.prize), 0);
  assert.equal(Math.round(prizes * 100) / 100, 450, "prizes add up to the prize pool");
  assert.ok(rows.every((r) => Number(r.bounty) === 0), "no bounty left on anyone");
  const won = rows.reduce((a, r) => a + Number(r.bounties_won), 0);
  // 9 × 50 = 450 in bounties, all paid, including remainder pennies from a split
  assert.equal(Math.round(won * 100) / 100, 450, `bounties paid ${won}`);
  // every seat was played by a bot: prizes (450) and bounties (450) all go back to the bot fund
  assert.equal(Math.round((await botFund()) * 100 - fundBefore * 100), 90_000, "nothing a bot wins disappears");
  const [log] = await sql<{ total: string; players: number }>(
    `select sum(amount) as total, count(*) filter (where member_id <> $2)::int as players
     from chip_ledger where reason = $1`,
    [`mtt_bounty:${key}`, houseMemberId(DEFAULT_CLUB_ID)],
  );
  assert.equal(Number(log!.total), 450, "the chip log matches the bounties");
  assert.equal(log!.players, 0, "no player account is touched by a bot's bounty");
});
