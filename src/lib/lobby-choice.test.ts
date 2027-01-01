import assert from "node:assert/strict";
import test from "node:test";
import { lobbyChoice } from "./lobby-choice";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";
process.env.TEST_BOTS = "0";

const cash = { tournament: false, handRunning: false, inHand: false, allIn: false, openFace: false };

void test("the question says what really happens to the hand and the chips", () => {
  assert.match(lobbyChoice(cash).leave, /now/);
  const live = { ...cash, handRunning: true, inHand: true };
  assert.match(lobbyChoice(live).leave, /fold this hand.*stay in the pot/);
  assert.match(lobbyChoice({ ...live, allIn: true }).leave, /all-in/);
  // folded already, waiting for the next hand, or Open Face: no folding to warn about
  for (const seat of [{ ...live, inHand: false }, { ...live, openFace: true }]) {
    assert.doesNotMatch(lobbyChoice(seat).leave, /fold/);
    assert.match(lobbyChoice(seat).leave, /when this hand ends/);
  }
  assert.equal(lobbyChoice(live).leaveLabel, "Leave table");
});

void test("a tournament warns that the buy-in is lost", () => {
  const words = lobbyChoice({ ...cash, tournament: true, handRunning: true, inHand: true });
  assert.equal(words.leaveLabel, "Forfeit tournament");
  assert.match(words.leave, /buy-in is not given back/);
  assert.doesNotMatch(words.keep, /taken off/);
});

void test("leaving really does what the question says", { timeout: 60_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { getTableView, sitAtTable } = await import("./table-play");
  const { processPendingLeaves, requestLeave } = await import("./seat-presence");
  await ensureClubSeeded();
  await sql(
    `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max,
       rake_percent, rake_cap_bb, bbjp_enabled)
     values ('ask_t', $1, 'ask', 'ring', 10, 20, 6, 100, 1000, 0, 0, false)`,
    [DEFAULT_CLUB_ID],
  );
  const people = ["ask_a", "ask_b", "ask_c"];
  for (const [seat, who] of people.entries()) {
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', 1000)`,
      [who, DEFAULT_CLUB_ID],
    );
    // the first sits down normally; the others take their seats before a hand can start
    if (seat === 0) await sitAtTable("ask_t", who, seat, 500);
    else {
      await sql("update table_seats set member_id = $2, display_name = $2, stack = 500 where table_id = 'ask_t' and seat_no = $1", [seat, who]);
      await sql("update members set chip_balance = 500 where id = $1", [who]);
    }
  }
  const balance = async (who: string) =>
    Number((await sql<{ b: string }>("select chip_balance as b from members where id = $1", [who]))[0]!.b);

  let view = await getTableView("ask_t", "ask_a", { advance: true });
  assert.equal(view.hand?.street, "preflop");
  assert.equal(view.hand!.seats.length, 3);
  assert.equal(await requestLeave("ask_t", "ask_a"), "after-hand");
  view = await getTableView("ask_t", "ask_b");
  assert.equal(view.hand!.seats.find((s) => s.name === "ask_a")?.folded, true, "folded at once");
  assert.equal(await balance("ask_a"), 500, "chips wait for the hand to end");
  for (const who of ["ask_b", "ask_c"]) await requestLeave("ask_t", who);
  await processPendingLeaves("ask_t");
  const total = (await balance("ask_a")) + (await balance("ask_b")) + (await balance("ask_c"));
  assert.equal(total, 3000, "every chip came back");

  // in the lobby for more than 3 minutes: off the table, chips back
  await sitAtTable("ask_t", "ask_a", 0, 500);
  await sql("update table_seats set last_seen_at = now() - interval '170 seconds' where member_id = 'ask_a'");
  const before = await balance("ask_a");
  await processPendingLeaves("ask_t");
  assert.equal(await balance("ask_a"), before, "still seated just before 3 minutes");
  await sql("update table_seats set last_seen_at = now() - interval '181 seconds' where member_id = 'ask_a'");
  await processPendingLeaves("ask_t");
  assert.equal(await balance("ask_a"), before + 500);
});
