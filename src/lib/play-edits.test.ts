import assert from "node:assert/strict";
import test from "node:test";
import type { OptionDef } from "./play-options";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

const DEFS: readonly OptionDef[] = [
  { key: "rabbit", type: "switch", label: "Rabbit hunt" },
  { key: "ante", type: "number", label: "Ante", default: 0, min: 0, max: 50 },
];

/** Every change is all or nothing. */
void test("a failed save leaves nothing half done", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const store = await import("./option-store");
  const { editTable, editTournament } = await import("./play-edits");
  const { afterRepeatRegister, openNextRepeat, reopenMissedRepeats } = await import("./sng-repeat");
  await club.ensureClubSeeded();
  const mine = club.DEFAULT_CLUB_ID;

  /** The database refuses every write to this table while `work` runs. */
  async function broken(table: "app_settings" | "admin_audit", work: () => Promise<unknown>) {
    await sql(`create or replace function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$`);
    await sql(`create trigger refuse_it before insert or update on ${table} for each statement execute function refuse()`);
    try {
      return await work();
    } finally {
      await sql(`drop trigger refuse_it on ${table}`);
    }
  }
  const count = async (table: string, where = "true") =>
    Number((await sql<{ n: string }>(`select count(*) as n from ${table} where ${where}`))[0]!.n);
  const table = { title: "T", sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 400, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, isPrivate: false };
  const sng = { title: "S", buyIn: 0, fee: 0, startingStack: 1500, maxPlayers: 2, blindMinutes: 5 };
  const newTable = () =>
    club.createTable(table, async (q, id) => void (await store.saveOptions("table", id, mine, { ante: 5 }, DEFS, q)));
  const newSng = () =>
    club.createTournament(sng, async (q, id) => void (await store.saveOptions("tournament", id, mine, { ante: 25 }, DEFS, q)));

  await t.test("creating: no table or tournament without its options and log line, and one after a retry", async () => {
    for (const where of ["app_settings", "admin_audit"] as const) {
      await assert.rejects(broken(where, newTable) as Promise<unknown>, /refused/);
      await assert.rejects(broken(where, newSng) as Promise<unknown>, /refused/);
    }
    assert.equal(await count("cash_tables", "title = 'T'"), 0);
    assert.equal(await count("tournaments", "title = 'S'"), 0);
    assert.equal(await count("app_settings", "key like '%-options:%'"), 0);
    const made = await newTable();
    assert.equal((await store.readOptions("table", made.id, DEFS)).ante, 5);
    assert.equal(await count("cash_tables", "title = 'T'"), 1);
    assert.equal(await count("admin_audit", "action = 'Table options'"), 1);
  });

  await t.test("editing: refused payouts leave the options alone too", async () => {
    const made = await newSng();
    await editTournament(made.id, mine, { payouts: [65, 35] }, DEFS);
    const logged = await count("admin_audit");
    await assert.rejects(editTournament(made.id, mine, { options: { ante: 17 }, payouts: [60, 30] }, DEFS), /add up to 100/);
    assert.equal((await store.readOptions("tournament", made.id, DEFS)).ante, 25);
    assert.equal(await count("admin_audit"), logged);
    // refused options leave the payouts alone
    await assert.rejects(editTournament(made.id, mine, { options: { ante: 99 }, payouts: [70, 30] }, DEFS), /whole number/);
    const read = async () =>
      (await sql<{ payouts_json: string }>("select payouts_json from tournaments where id = $1", [made.id]))[0]!.payouts_json;
    assert.deepEqual(JSON.parse(await read()), [65, 35]);
    // both right: both saved, two log lines
    await editTournament(made.id, mine, { options: { ante: 17 }, payouts: [70, 30] }, DEFS);
    assert.deepEqual(JSON.parse(await read()), [70, 30]);
    assert.equal((await store.readOptions("tournament", made.id, DEFS)).ante, 17);
    assert.equal(await count("admin_audit"), logged + 2);
  });

  await t.test("no line in the admin log, no change", async () => {
    const made = await newSng();
    const tb = await newTable();
    await assert.rejects(broken("admin_audit", () => editTournament(made.id, mine, { options: { ante: 1 } }, DEFS)) as Promise<unknown>, /refused/);
    await assert.rejects(
      broken("admin_audit", () => editTable(tb.id, mine, { straddle: true, botsEnabled: false, options: { ante: 1 } }, DEFS)) as Promise<unknown>,
      /refused/,
    );
    assert.equal((await store.readOptions("tournament", made.id, DEFS)).ante, 25);
    assert.equal((await store.readOptions("table", tb.id, DEFS)).ante, 5);
    const [row] = await sql<{ straddle_enabled: boolean; bots_enabled: boolean }>("select straddle_enabled, bots_enabled from cash_tables where id = $1", [tb.id]);
    assert.deepEqual(row, { straddle_enabled: false, bots_enabled: true });
    // the same change goes through afterwards
    assert.deepEqual(await editTable(tb.id, mine, { straddle: true, botsEnabled: false, options: { ante: 1 } }, DEFS), {
      straddle: true,
      mississippi: false,
      botsEnabled: false,
    });
    assert.equal((await store.readOptions("table", tb.id, DEFS)).ante, 1);
  });

  await t.test("a repeating Sit & Go that could not open the next one does it on the next try, once", async () => {
    const first = await club.createTournament({ ...sng, title: "Again" }, async (q, id) => {
      await q("update tournaments set repeats = true where id = $1", [id]);
      await store.saveOptions("tournament", id, mine, { ante: 4 }, DEFS, q);
    });
    for (const name of ["Again Ann", "Again Bob"]) {
      const m = await club.addMember(name, 100);
      await club.registerForTournament(first.id, m.id);
    }
    await broken("app_settings", () => afterRepeatRegister(first.id));
    const [row] = await sql<{ status: string; repeats: boolean }>("select status, repeats from tournaments where id = $1", [first.id]);
    assert.deepEqual(row, { status: "running", repeats: true }, "it started, and still knows it has to repeat");
    assert.equal(await count("tournaments", "title = 'Again'"), 1);
    assert.equal(await count("admin_audit", "action = 'Repeating Sit & Go'"), 1, "the club can see it");

    // the next lobby visits, two at once: exactly one new Sit & Go
    const list = await club.listTournaments(mine);
    const opened = await Promise.all([reopenMissedRepeats(list), reopenMissedRepeats(list)]);
    assert.equal(opened[0]! + opened[1]!, 1);
    assert.equal(await reopenMissedRepeats(await club.listTournaments(mine)), 0);
    const [next] = await sql<{ id: string; repeats: boolean }>("select id, repeats from tournaments where title = 'Again' and status = 'scheduled'");
    assert.equal(await count("tournaments", "title = 'Again'"), 2);
    assert.equal(next!.repeats, true);
    assert.equal((await store.readOptions("tournament", next!.id, DEFS)).ante, 4);

    // an option row never outlives a failed copy
    assert.equal(
      await count("app_settings", "key like 'tournament-options:%' and substr(key, 20) not in (select id from tournaments)"),
      0,
    );
    // a cancelled series stays cancelled
    await sql("update tournaments set status = 'cancelled' where id = $1", [next!.id]);
    assert.equal(await openNextRepeat(next!.id), null);
  });

  await t.test("editing a table never changes the database columns, which would hold up every other table", async () => {
    const tb = await newTable();
    await sql(`create or replace function no_ddl() returns event_trigger language plpgsql as $$ begin raise exception 'columns touched'; end $$`);
    await sql("create event trigger no_ddl_now on ddl_command_start execute function no_ddl()");
    try {
      await editTable(tb.id, mine, { straddle: true, options: { ante: 2 } }, DEFS);
      await editTable(tb.id, mine, { botsEnabled: false }, DEFS);
    } finally {
      await sql("drop event trigger no_ddl_now");
    }
    assert.equal((await store.readOptions("table", tb.id, DEFS)).ante, 2);
  });
});
