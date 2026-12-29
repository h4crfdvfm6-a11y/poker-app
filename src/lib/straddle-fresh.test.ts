import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

/** The straddle columns are added by the app, not by a migration, so the very first read must cope. */
void test("straddle settings can be read on a brand new database", async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { createTable } = await import("./club");
  const { straddleOptions, straddleView } = await import("./straddle-settings");
  const table = await createTable({
    title: "New",
    sb: 1,
    bb: 2,
    seats: 6,
    buyinMin: 100,
    buyinMax: 400,
    rakePercent: 0,
    rakeCapBb: 0,
    bbjpEnabled: false,
    isPrivate: false,
  });
  const columns = await sql("select 1 from information_schema.columns where column_name = 'straddle_enabled'");
  assert.equal(columns.length, 0, "nothing has added them yet");
  await assert.doesNotReject(straddleOptions(table!.id));
  await assert.doesNotReject(straddleView(table!.id, null));
});
