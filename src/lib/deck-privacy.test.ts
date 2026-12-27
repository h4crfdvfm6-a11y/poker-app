import assert from "node:assert/strict";
import test from "node:test";
import { cardId } from "./poker/cards";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

function quoted(id: string) {
  return `"${id}"`;
}

void test("a live table view never includes the undealt deck", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { sitAtTable, getTableView } = await import("./table-play");
  await ensureClubSeeded();

  await sql(
    `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
       rake_percent, rake_cap_bb, bbjp_enabled)
     values ('deck_t', $1, 'privacy', 'ring', 10, 20, 6, 100, 1000, 0, 0, false)`,
    [DEFAULT_CLUB_ID],
  );
  for (const m of ["deck_a", "deck_b"]) {
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1,$2,$1,'player',10000)`,
      [m, DEFAULT_CLUB_ID],
    );
    await sql(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by) values ($1,$2,$3,10000,'test_start','test')`,
      [`led_${m}`, DEFAULT_CLUB_ID, m],
    );
  }

  await sitAtTable("deck_t", "deck_a", 0, 1000);
  await sitAtTable("deck_t", "deck_b", 1, 1000);
  const view = await getTableView("deck_t", "deck_a");
  assert.equal(view.hand?.street, "preflop");
  assert.equal("deck" in (view.hand ?? {}), false);
  assert.equal("deck" in view, false);

  const payload = JSON.stringify(view);
  assert.equal(payload.includes('"deck":'), false);

  const [rt] = await sql<{ state_json: string }>(
    "select state_json from table_runtime where table_id = 'deck_t'",
  );
  const state = JSON.parse(rt!.state_json) as {
    deck: Array<{ r: number; s: number }>;
    seats: Array<{ memberId: string; hole: Array<{ r: number; s: number }> }>;
  };
  const mine = new Set(
    (view.hand?.seats.find((s) => s.memberId === "deck_a")?.hole ?? []).filter((c) => c !== "xx"),
  );
  const hidden = [
    ...state.deck.map(cardId),
    ...state.seats.filter((s) => s.memberId !== "deck_a").flatMap((s) => s.hole.map(cardId)),
  ];
  for (const id of hidden) {
    assert.equal(mine.has(id), false);
    assert.equal(payload.includes(quoted(id)), false, `player view leaked ${id}`);
  }

  const opponent = view.hand?.seats.find((s) => s.memberId !== "deck_a" && s.hole.length > 0);
  assert.ok(opponent);
  assert.deepEqual(opponent!.hole, ["xx", "xx"]);
});
