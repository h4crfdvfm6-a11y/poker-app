import assert from "node:assert/strict";
import test from "node:test";
import { readStartTime, startCountdown, startLabel } from "./start-time";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("start time: what the form sends is checked", () => {
  const now = Date.parse("2026-12-28T12:00:00Z");
  for (const empty of [null, undefined, ""]) assert.equal(readStartTime(empty, now), null);
  assert.equal(readStartTime("2026-12-28T20:00:00.000Z", now), "2026-12-28T20:00:00.000Z");
  assert.equal(readStartTime("2026-12-28T20:00:00+02:00", now), "2026-12-28T18:00:00.000Z");
  assert.throws(() => readStartTime("2026-12-28T20:00", now), /not a valid/); // no time zone
  assert.throws(() => readStartTime("tomorrow", now), /not a valid/);
  assert.throws(() => readStartTime("2026-13-45T20:00:00Z", now), /not a valid/);
  assert.throws(() => readStartTime(1798488000000, now), /not a valid/);
  assert.throws(() => readStartTime("2026-12-28T12:00:00Z", now), /in the future/);
  assert.throws(() => readStartTime("2027-12-28T12:00:00Z", now), /90 days/);
});

void test("start time: shown in the player's own time zone, with a countdown on the day", () => {
  const at = "2026-12-28T23:30:00Z";
  assert.equal(startLabel(at, "Europe/London"), "Mon 28 Dec, 23:30");
  assert.equal(startLabel(at, "Europe/Madrid"), "Tue 29 Dec, 00:30");
  // summer time
  assert.equal(startLabel("2026-07-01T19:00:00Z", "Europe/London"), "Wed 1 Jul, 20:00");

  const ms = (s: string) => Date.parse(s);
  assert.equal(startCountdown(at, ms("2026-12-28T21:25:00Z"), "Europe/London"), "2 h 05 min");
  assert.equal(startCountdown(at, ms("2026-12-28T23:25:51Z"), "Europe/London"), "4 min 09 s");
  assert.equal(startCountdown(at, ms("2026-12-28T23:29:50Z"), "Europe/London"), "10 s");
  assert.equal(startCountdown(at, ms("2026-12-27T23:29:00Z"), "Europe/London"), null); // the day before
  assert.equal(startCountdown(at, ms("2026-12-28T21:00:00Z"), "Europe/Madrid"), null); // tomorrow in Madrid
  assert.equal(startCountdown(at, ms(at), "Europe/London"), null); // the time has come
});

void test("tournaments start by themselves at the set time, or are cancelled and paid back", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const { runDueTournaments } = await import("./tournament-autostart");
  await club.ensureClubSeeded();

  const make = (title: string, startsAt: string | null, botsEnabled = false) =>
    club.createTournament({ title, buyIn: 100, fee: 10, startingStack: 1500, maxPlayers: 6, blindMinutes: 5, startsAt, botsEnabled });
  /** move the start time: minutes from now (minus = in the past) */
  const move = (id: string, minutes: number) =>
    sql("update tournaments set starts_at = now() + make_interval(mins => $2::int) where id = $1", [id, minutes]);
  const status = async (id: string) => (await club.getTournament(id)).status;
  const chips = async (id: string) =>
    Number((await sql<{ c: string }>("select chip_balance as c from members where id = $1", [id]))[0]!.c);
  const rake = async () =>
    Number((await sql<{ c: string }>("select total_rake as c from club_rake where club_id = $1", [club.DEFAULT_CLUB_ID]))[0]!.c);
  const lines = async (action: string) =>
    (await sql<{ detail: string }>("select detail from admin_audit where action = $1 order by created_at", [action])).map((r) => r.detail);

  const soon = new Date(Date.now() + 3_600_000).toISOString();
  const ann = await club.addMember("Start Ann", 1000);
  const bob = await club.addMember("Start Bob", 1000);

  await t.test("not before its time, and never without one", async () => {
    const early = await make("Early", soon);
    const byHand = await make("By hand", null);
    assert.equal(new Date(early.starts_at!).toISOString(), soon);
    assert.equal(byHand.starts_at, null);
    for (const x of [early, byHand]) for (const p of [ann, bob]) await club.registerForTournament(x.id, p.id);
    assert.deepEqual(await runDueTournaments(), { started: 0, cancelled: 0 });
    assert.equal(await status(early.id), "scheduled");
    assert.equal(await status(byHand.id), "scheduled");
    for (const x of [early, byHand]) for (const p of [ann, bob]) await club.unregisterFromTournament(x.id, p.id);
    await sql("update tournaments set status = 'cancelled' where id = any($1)", [[early.id, byHand.id]]);
  });

  await t.test("a paused club's tournament doesn't start, and everyone is paid back", async () => {
    const x = await make("Paused club", soon);
    const before = [await chips(ann.id), await chips(bob.id)];
    for (const p of [ann, bob]) await club.registerForTournament(x.id, p.id);
    await move(x.id, -1);
    await sql("update clubs set status = 'suspended' where id = $1", [club.DEFAULT_CLUB_ID]);
    try {
      assert.deepEqual(await runDueTournaments(), { started: 0, cancelled: 0 });
      assert.equal(await status(x.id), "scheduled");
      await move(x.id, -20);
      assert.deepEqual(await runDueTournaments(), { started: 0, cancelled: 1 });
    } finally {
      await sql("update clubs set status = 'active' where id = $1", [club.DEFAULT_CLUB_ID]);
    }
    assert.equal(await status(x.id), "cancelled");
    assert.deepEqual([await chips(ann.id), await chips(bob.id)], before);
    await sql("delete from admin_audit where detail like 'Paused club%'");
  });

  await t.test("at its time it starts once, with many phones looking together", async () => {
    const x = await make("On time", soon);
    for (const p of [ann, bob]) await club.registerForTournament(x.id, p.id);
    await move(x.id, -1);
    const looks = await Promise.all(Array.from({ length: 12 }, () => runDueTournaments()));
    assert.equal(looks.reduce((n, l) => n + l.started, 0), 1);
    assert.equal(await status(x.id), "running");
    assert.equal((await sql("select 1 from cash_tables where tournament_id = $1", [x.id])).length, 1);
    assert.equal(Number((await club.getTournament(x.id)).prize_pool), 200);
    assert.equal(await chips(ann.id), 890);
    assert.deepEqual(await lines("Tournament started by itself"), ["On time · 2 players"]);
  });

  await t.test("too few players: it waits, starts if one more joins, and is paid back exactly if not", async () => {
    const before = { ann: await chips(ann.id), bob: await chips(bob.id), rake: await rake() };

    const waits = await make("Waits", soon);
    await club.registerForTournament(waits.id, ann.id);
    await move(waits.id, -5);
    assert.deepEqual(await runDueTournaments(), { started: 0, cancelled: 0 });
    assert.equal(await status(waits.id), "scheduled");
    await club.registerForTournament(waits.id, bob.id);
    assert.deepEqual(await runDueTournaments(), { started: 1, cancelled: 0 });
    assert.equal(await status(waits.id), "running");

    const few = await make("Too few", soon);
    await club.registerForTournament(few.id, ann.id);
    await move(few.id, -16);
    const looks = await Promise.all(Array.from({ length: 8 }, () => runDueTournaments()));
    assert.equal(looks.reduce((n, l) => n + l.cancelled, 0), 1);
    assert.equal(await status(few.id), "cancelled");
    // only "Waits" cost anything
    assert.equal(await chips(ann.id), before.ann - 110);
    assert.equal(await chips(bob.id), before.bob - 110);
    assert.equal(await rake(), before.rake + 20);
    const paid = await sql<{ amount: string }>("select amount from chip_ledger where reason = $1", [`mtt_cancel:${few.id}`]);
    assert.deepEqual(paid.map((r) => Number(r.amount)), [110]);
  });

  await t.test("enough players but nobody looked for hours: paid back, not started without them", async () => {
    const before = await chips(ann.id);
    const x = await make("Forgotten", soon);
    for (const p of [ann, bob]) await club.registerForTournament(x.id, p.id);
    await move(x.id, -300);
    assert.deepEqual(await runDueTournaments(), { started: 0, cancelled: 1 });
    assert.equal(await status(x.id), "cancelled");
    assert.equal(await chips(ann.id), before);
    const log = await lines("Tournament cancelled by itself");
    assert.equal(log.length, 2);
    assert.match(log[0]!, /^Too few · too few players · 1 paid back$/);
    assert.match(log[1]!, /^Forgotten · not started within 15 minutes.* · 2 paid back$/);
  });

  await t.test("with bots on, one real player is enough", async () => {
    const x = await make("With bots", soon, true);
    await move(x.id, -1);
    assert.deepEqual(await runDueTournaments(), { started: 0, cancelled: 0 }); // nobody yet
    await club.registerForTournament(x.id, ann.id);
    assert.deepEqual(await runDueTournaments(), { started: 1, cancelled: 0 });
    assert.equal(Number((await club.getTournament(x.id)).entries), 6);
  });

  await t.test("twenty earlier games waiting for players do not block a ready game", async () => {
    for (let i = 0; i < 20; i++) {
      const waiting = await make(`Waiting ${i}`, soon);
      await move(waiting.id, -3);
    }
    const ready = await make("Ready", soon);
    for (const p of [ann, bob]) await club.registerForTournament(ready.id, p.id);
    await move(ready.id, -1);
    assert.deepEqual(await runDueTournaments(), { started: 1, cancelled: 0 });
    assert.equal(await status(ready.id), "running");
  });
});
