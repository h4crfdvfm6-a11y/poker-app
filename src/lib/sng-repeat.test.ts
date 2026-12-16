import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

/** A repeating Sit & Go starts when full, then one identical new Sit & Go opens. */
void test("repeating Sit & Go starts when full and opens the next one", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const { afterRepeatRegister, openNextRepeat } = await import("./sng-repeat");
  await club.ensureClubSeeded();

  const first = await club.createTournament({
    title: "Repeat SNG",
    buyIn: 100,
    fee: 10,
    startingStack: 1500,
    maxPlayers: 2,
    blindMinutes: 5,
    gameType: "PLO",
  });
  await sql("update tournaments set repeats = true, bounty_pct = 50 where id = $1", [first.id]);

  const a = await club.addMember("Repeat Ann", 1000);
  const b = await club.addMember("Repeat Bob", 1000);

  await club.registerForTournament(first.id, a.id);
  await afterRepeatRegister(first.id); // 1 of 2: still waiting, no copy yet
  assert.equal((await club.getTournament(first.id)).status, "scheduled");
  assert.equal((await sql("select 1 from tournaments where title = 'Repeat SNG'")).length, 1);

  await club.registerForTournament(first.id, b.id);
  await afterRepeatRegister(first.id); // full: starts, and the next one opens
  assert.equal((await club.getTournament(first.id)).status, "running");

  const rows = await sql<{ id: string; status: string; repeats: boolean; buy_in: string; game_type: string; bounty_pct: number; max_players: number }>(
    "select id, status, repeats, buy_in, game_type, bounty_pct, max_players from tournaments where title = 'Repeat SNG' order by created_at",
  );
  assert.equal(rows.length, 2);
  const next = rows.find((r) => r.id !== first.id)!;
  assert.equal(next.status, "scheduled");
  assert.equal(next.repeats, true);
  assert.equal(Number(next.buy_in), 100);
  assert.equal(next.game_type, "PLO");
  assert.equal(next.bounty_pct, 50);
  assert.equal(next.max_players, 2);
  assert.equal(rows.find((r) => r.id === first.id)!.repeats, false);

  // only one copy per start, however often it is called
  assert.equal(await openNextRepeat(first.id), null);
  await afterRepeatRegister(first.id);
  assert.equal((await sql("select 1 from tournaments where title = 'Repeat SNG'")).length, 2);

  // a normal Sit & Go never repeats
  const plain = await club.createTournament({ title: "Plain SNG", buyIn: 0, fee: 0, startingStack: 1500, maxPlayers: 2, blindMinutes: 5 });
  assert.equal(await openNextRepeat(plain.id), null);
});
