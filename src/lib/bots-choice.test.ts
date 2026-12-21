import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL = "";

void test("a table or tournament can be opened with or without bots", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const { manageTestBots } = await import("./test-bots");
  const { getTableView } = await import("./table-play");
  const { startTournament } = await import("./tournament");
  await club.ensureClubSeeded();

  const base = {
    sb: 1,
    bb: 2,
    seats: 6,
    buyinMin: 100,
    buyinMax: 400,
    rakePercent: 0,
    rakeCapBb: 0,
    bbjpEnabled: false,
    isPrivate: false,
  };
  const quiet = await club.createTable({ ...base, title: "Players only", botsEnabled: false });
  assert.equal(quiet.bots_enabled, false);
  await getTableView(quiet.id, null, { trusted: true });
  await manageTestBots(quiet.id, null);
  const quietSeats = await sql<{ n: number }>(
    "select count(*)::int as n from table_seats where table_id = $1 and member_id is not null",
    [quiet.id],
  );
  assert.equal(quietSeats[0]?.n, 0);

  const busy = await club.createTable({ ...base, title: "With bots", botsEnabled: true });
  assert.equal(busy.bots_enabled, true);
  await getTableView(busy.id, null, { trusted: true });
  await manageTestBots(busy.id, null);
  const busySeats = await sql<{ n: number }>(
    "select count(*)::int as n from table_seats where table_id = $1 and is_bot",
    [busy.id],
  );
  assert.ok((busySeats[0]?.n ?? 0) >= 2);

  const player = await club.addMember("Bot Choice", 5000);
  const tour = await club.createTournament({
    title: "Bots SNG",
    buyIn: 100,
    fee: 0,
    startingStack: 1500,
    maxPlayers: 3,
    blindMinutes: 5,
    botsEnabled: true,
  });
  await club.registerForTournament(tour.id, player.id);
  const started = await startTournament(tour.id);
  assert.equal(started.status, "running");
  const seated = await sql<{ n: number; bots: number }>(
    `select count(*)::int as n, count(*) filter (where is_bot)::int as bots
     from table_seats where table_id = $1 and member_id is not null`,
    [started.table_id],
  );
  assert.equal(seated[0]?.n, 3);
  assert.equal(seated[0]?.bots, 2);
  const [pool] = await sql<{ prize_pool: string }>(
    "select prize_pool from tournaments where id = $1",
    [tour.id],
  );
  assert.equal(Number(pool?.prize_pool), 100);

  const solo = await club.addMember("Solo Start", 5000);
  const playersOnly = await club.createTournament({
    title: "Players only",
    buyIn: 100,
    fee: 0,
    startingStack: 1500,
    maxPlayers: 3,
    blindMinutes: 5,
  });
  await club.registerForTournament(playersOnly.id, solo.id);
  await assert.rejects(() => startTournament(playersOnly.id), /at least 2/);

  const spinPlayer = await club.addMember("Spin Bot", 5000);
  const spin = await club.createTournament({
    title: "Spin with bots",
    buyIn: 100,
    fee: 0,
    startingStack: 500,
    maxPlayers: 3,
    blindMinutes: 1,
    kind: "spin",
    botsEnabled: true,
  });
  await club.registerForTournament(spin.id, spinPlayer.id);
  const spinStarted = await startTournament(spin.id);
  assert.equal(spinStarted.status, "running");
  const spinSeats = await sql<{ n: number; bots: number }>(
    `select count(*)::int as n, count(*) filter (where is_bot)::int as bots
     from table_seats where table_id = $1 and member_id is not null`,
    [spinStarted.table_id],
  );
  assert.equal(spinSeats[0]?.n, 3);
  assert.equal(spinSeats[0]?.bots, 2);
});
