import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("cards can be shown only after the whole hand is finished", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { getTableView, playerAction } = await import("./table-play");
  const { setShownCards, applyShownCards } = await import("./hand-shows");
  await ensureClubSeeded();

  const table = "show_cards";
  await sql(
    `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
       rake_percent, rake_cap_bb, bbjp_enabled)
     values ($1, $2, $1, 'ring', 10, 20, 3, 100, 1000, 0, 0, false)`,
    [table, DEFAULT_CLUB_ID],
  );
  const players = ["show_a", "show_b", "show_c"];
  for (const [seat, m] of players.entries()) {
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', 1000)`,
      [m, DEFAULT_CLUB_ID],
    );
    // seated straight in the table so nobody is dealt in before all three are there
    await sql("insert into table_seats (table_id, seat_no) values ($1, $2) on conflict do nothing", [table, seat]);
    await sql(
      "update table_seats set member_id = $3, display_name = $3, stack = 500 where table_id = $1 and seat_no = $2",
      [table, seat, m],
    );
  }
  const first = await getTableView(table, players[0]!);
  assert.equal(first.hand?.street, "preflop");

  const folder = players[first.hand!.toAct!]!;
  const cards = async (m: string) => {
    const v = await getTableView(table, m);
    return v.hand!.seats.find((s) => s.seat === v.meSeat)!.hole;
  };
  const mine = await cards(folder);
  assert.equal(mine.length, 2);
  await assert.rejects(setShownCards(table, folder, mine), /when the hand is finished/);
  await playerAction(table, folder, "fold");
  // folded, but the other two are still playing
  await assert.rejects(setShownCards(table, folder, mine), /when the hand is finished/);

  const mid = await getTableView(table, folder);
  await playerAction(table, players[mid.hand!.toAct!]!, "fold");
  assert.deepEqual(await setShownCards(table, folder, [mine[0]!]), [mine[0]]);

  const other = players.find((p) => p !== folder)!;
  const seen = await getTableView(table, other);
  assert.equal(seen.hand?.street, "showdown");
  await applyShownCards(table, seen.hand, seen.meSeat);
  const hole = seen.hand!.seats.find((s) => s.seat === players.indexOf(folder))!.hole;
  assert.ok(hole.includes(mine[0]!), "the chosen card is shown");
  assert.ok(!hole.includes(mine[1]!), "the other card stays hidden");
});
