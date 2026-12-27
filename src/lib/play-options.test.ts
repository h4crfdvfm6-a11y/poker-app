import assert from "node:assert/strict";
import test from "node:test";
import {
  checkOptions,
  describeOptions,
  draftToValues,
  optionDefs,
  withDefaults,
  type OptionDef,
} from "./play-options";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

const DEFS: readonly OptionDef[] = [
  { key: "rabbit", type: "switch", label: "Rabbit hunt" },
  { key: "ante", type: "number", label: "Ante", default: 0, min: 0, max: 50 },
];

void test("the option lists are well formed", () => {
  for (const kind of ["table", "tournament"] as const) {
    const defs = optionDefs(kind);
    assert.equal(new Set(defs.map((d) => d.key)).size, defs.length, "no key is used twice");
    // every default must be a value an admin could also save
    assert.deepEqual(checkOptions(defs, withDefaults(defs, null)), withDefaults(defs, null));
  }
});

void test("missing or broken saved values become safe defaults", () => {
  const safe = { rabbit: false, ante: 0 };
  for (const saved of [undefined, null, "x", 5, [], {}, { rabbit: "yes", ante: 51 }, { ante: 1.5 }, { ante: "7" }]) {
    assert.deepEqual(withDefaults(DEFS, saved), safe);
  }
  assert.deepEqual(withDefaults(DEFS, { rabbit: true, ante: 7, old: 1 }), { rabbit: true, ante: 7 });
});

void test("values sent by an admin are checked", () => {
  assert.deepEqual(checkOptions(DEFS, undefined), {});
  assert.deepEqual(checkOptions(DEFS, { ante: 50 }), { ante: 50 });
  assert.throws(() => checkOptions(DEFS, { nope: true }), /Unknown extra option/);
  assert.throws(() => checkOptions(DEFS, { rabbit: 1 }), /Rabbit hunt: must be on or off/);
  for (const ante of [-1, 51, 1.5, NaN, null, "5"]) {
    assert.throws(() => checkOptions(DEFS, { ante }), /Ante: enter a whole number from 0 to 50/);
  }
  assert.throws(() => checkOptions(DEFS, [1]), /not valid/);
  assert.throws(() => checkOptions(DEFS, "x"), /not valid/);
});

void test("the form sends only what the admin touched", () => {
  assert.deepEqual(draftToValues(DEFS, {}), {});
  assert.deepEqual(draftToValues(DEFS, { ante: " " }), {});
  assert.deepEqual(draftToValues(DEFS, { rabbit: true, ante: "5" }), { rabbit: true, ante: 5 });
  assert.equal(describeOptions(DEFS, { rabbit: false, ante: 5 }), "Rabbit hunt off · Ante 5");
  assert.equal(describeOptions(DEFS, {}), "");
});

void test("saving, reading, copying and deleting options", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const store = await import("./option-store");
  const { deleteTable } = await import("./admin-actions");
  const { openNextRepeat } = await import("./sng-repeat");
  const { vapidKeys } = await import("./web-push");
  await club.ensureClubSeeded();
  const mine = club.DEFAULT_CLUB_ID;
  const signingKey = await vapidKeys();
  const savedKeys = async () =>
    (await sql<{ key: string }>("select key from app_settings order by key")).map((r) => r.key);

  const open = () =>
    club.createTable({
      title: "Options",
      sb: 1,
      bb: 2,
      seats: 6,
      buyinMin: 100,
      buyinMax: 400,
      rakePercent: 0,
      rakeCapBb: 0,
      bbjpEnabled: false,
      isPrivate: false,
      botsEnabled: false,
    });
  const a = await open();
  const b = await open();

  // nothing saved: defaults, and no row is made by reading or by saving nothing
  assert.deepEqual(await store.readOptions("table", a.id, DEFS), { rabbit: false, ante: 0 });
  await store.saveOptions("table", a.id, mine, {}, DEFS);
  await store.saveOptions("table", a.id, mine, undefined, DEFS);
  assert.deepEqual(await savedKeys(), ["vapid"]);

  // each save changes only what was sent, on that table only
  await store.saveOptions("table", a.id, mine, { ante: 5 }, DEFS);
  await store.saveOptions("table", a.id, mine, { rabbit: true }, DEFS);
  assert.deepEqual(await store.readOptions("table", a.id, DEFS), { rabbit: true, ante: 5 });
  const many = await store.readManyOptions("table", [a.id, b.id], DEFS);
  assert.deepEqual(many.get(a.id), { rabbit: true, ante: 5 });
  assert.deepEqual(many.get(b.id), { rabbit: false, ante: 0 });

  // two admins saving at once: neither change is lost
  await Promise.all([
    store.saveOptions("table", b.id, mine, { ante: 9 }, DEFS),
    store.saveOptions("table", b.id, mine, { rabbit: true }, DEFS),
  ]);
  assert.deepEqual(await store.readOptions("table", b.id, DEFS), { rabbit: true, ante: 9 });

  // a wrong value, another club, or a made-up id saves nothing
  await assert.rejects(store.saveOptions("table", a.id, mine, { ante: 99 }, DEFS), /whole number/);
  await assert.rejects(store.saveOptions("table", a.id, "club_other", { ante: 1 }, DEFS), /your club/);
  await assert.rejects(store.saveOptions("table", "vapid", mine, { ante: 1 }, DEFS), /your club/);
  await assert.rejects(store.saveOptions("table", "", mine, { ante: 1 }, DEFS), /id required/);
  assert.equal((await store.readOptions("table", a.id, DEFS)).ante, 5);

  // damaged text in the database gives defaults, and can be saved over
  await sql("update app_settings set value = 'not json' where key = $1", [store.optionsKey("table", b.id)]);
  assert.deepEqual(await store.readOptions("table", b.id, DEFS), { rabbit: false, ante: 0 });
  await store.saveOptions("table", b.id, mine, { ante: 3 }, DEFS);
  assert.equal((await store.readOptions("table", b.id, DEFS)).ante, 3);

  // closed: no more changes. Deleted: the options are gone, the other table keeps its own
  await club.closeTable(a.id, mine);
  await assert.rejects(store.saveOptions("table", a.id, mine, { ante: 1 }, DEFS), /open cash table/);
  await deleteTable(a.id, mine);
  assert.deepEqual(await savedKeys(), [store.optionsKey("table", b.id), "vapid"]);

  // a repeating Sit & Go passes its options on to the next one
  const sng = await club.createTournament({ title: "Opt SNG", buyIn: 0, fee: 0, startingStack: 1500, maxPlayers: 2, blindMinutes: 5 });
  await store.saveOptions("tournament", sng.id, mine, { ante: 4 }, DEFS);
  assert.equal((await store.readOptions("table", sng.id, DEFS)).ante, 0, "tables and tournaments are kept apart");
  await sql("update tournaments set repeats = true, status = 'running', table_id = $2 where id = $1", [sng.id, b.id]);
  await assert.rejects(store.saveOptions("tournament", sng.id, mine, { ante: 1 }, DEFS), /before a tournament/);
  const nextId = await openNextRepeat(sng.id);
  assert.ok(nextId);
  assert.equal((await store.readOptions("tournament", nextId, DEFS)).ante, 4);

  // the notification signing key was never touched
  const [row] = await sql<{ value: string }>("select value from app_settings where key = 'vapid'");
  assert.deepEqual(JSON.parse(row!.value), signingKey);
});
