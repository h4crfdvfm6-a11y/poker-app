import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("club notice, player count and seats taken", { timeout: 120_000 }, async (t) => {
  const { closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const home = await import("./club-home");
  const { sitAtTable } = await import("./table-play");
  await club.ensureClubSeeded();
  const id = club.DEFAULT_CLUB_ID;

  assert.equal(await home.clubNotice(id), "");
  assert.equal(await home.setClubNotice(id, "  Cash out day is Sunday.\r\nGood luck!  "), "Cash out day is Sunday.\nGood luck!");
  assert.equal(await home.clubNotice(id), "Cash out day is Sunday.\nGood luck!");
  assert.equal((await home.setClubNotice(id, "x".repeat(900))).length, home.NOTICE_MAX);

  const before = await home.clubPlayerCount(id);
  const a = await club.addMember("Notice Ann", 500);
  await club.addMember("Notice Bob", 500);
  assert.equal(await home.clubPlayerCount(id), before + 2);

  const base = { sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 400, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, isPrivate: false };
  const table = await club.createTable({ ...base, title: "Home table" } as never);
  assert.deepEqual(await home.seatedByTable([table.id]), {});
  await sitAtTable(table.id, a.id, 0, 200);
  assert.deepEqual(await home.seatedByTable([table.id]), { [table.id]: 1 });
  assert.deepEqual(await home.seatedByTable([]), {});
});
