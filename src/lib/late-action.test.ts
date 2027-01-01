import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";
process.env.TEST_BOTS = "0";

/* A move that arrives late must never act on a later turn (review of #278). */
void test("a move only counts for the turn it was made for", { timeout: 60_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { getTableView, playerAction, sitAtTable } = await import("./table-play");
  await ensureClubSeeded();
  await sql(
    `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
       rake_percent, rake_cap_bb, bbjp_enabled)
     values ('late_t', $1, 'late', 'ring', 10, 20, 6, 100, 1000, 0, 0, false)`,
    [DEFAULT_CLUB_ID],
  );
  for (const [seat, who] of ["late_a", "late_b"].entries()) {
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', 1000)`,
      [who, DEFAULT_CLUB_ID],
    );
    await sitAtTable("late_t", who, seat, 500);
  }
  const look = (who: string) => getTableView("late_t", who, { advance: true });
  const first = (await look("late_a")).actions.length ? "late_a" : "late_b";
  const other = first === "late_a" ? "late_b" : "late_a";

  const preflop = (await look(first)).decision!;
  assert.ok(preflop);
  assert.equal((await look(other)).decision, null, "only the player to act gets one");

  await playerAction("late_t", first, "call", 0, { decision: preflop });
  // the same tap again, and while it is the other player's turn
  await assert.rejects(playerAction("late_t", first, "call", 0, { decision: preflop }));
  await playerAction("late_t", other, "check", 0, { decision: (await look(other)).decision! });
  await playerAction("late_t", other, "check", 0, { decision: (await look(other)).decision! });

  // first acts again, on the flop: the fold from before the flop arrives now
  const flop = await look(first);
  assert.equal(flop.hand?.street, "flop");
  assert.ok(flop.actions.length);
  assert.notEqual(flop.decision, preflop);
  await assert.rejects(playerAction("late_t", first, "fold", 0, { decision: preflop }), /That turn is over/);
  const after = await look(first);
  assert.equal(after.hand?.seats.find((s) => s.name === first)?.folded, false);
  assert.equal(after.decision, flop.decision, "looking again doesn't change it");

  // two phones send the same move together: it counts once
  const both = await Promise.allSettled([1, 2].map(() => playerAction("late_t", first, "check", 0, { decision: flop.decision! })));
  assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
});
