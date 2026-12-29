import assert from "node:assert/strict";
import test, { after } from "node:test";
import { applyAction, startHand, stampHistory } from "./poker/engine";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";
process.env.TEST_BOTS = "0";

/* VPIP by each seat: hands at this table since the player sat down (issue #173). */

after(async () => (await import("./db")).closeDatabase());

/** Button raises, small blind folds, big blind calls or folds, then the hand is checked down. */
function playedHand(ids: [string, string, string], handNo: number, bigBlindCalls: boolean, at = Date.now()) {
  const state = startHand(
    ids.map((memberId, seat) => ({ seat, memberId, name: memberId, stack: 500, isBot: false, sittingOut: false })),
    { handNo, button: 0, sb: 1, bb: 2, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType: "NLH" },
  );
  applyAction(state, 0, "raise", 6);
  applyAction(state, 1, "fold");
  applyAction(state, 2, bigBlindCalls ? "call" : "fold");
  for (let i = 0; state.toAct != null && i < 10; i++) applyAction(state, state.toAct, "check");
  assert.ok(state.result);
  stampHistory(state, at);
  return state;
}

void test("VPIP is a whole % of the hands since sitting down, or null", async () => {
  const { vpipSince, VPIP_MIN_HANDS } = await import("./table-vpip");
  const hand = (handNo: number, savedAt: number, vpip: boolean, startedAt: number | null = savedAt - 10) => ({
    handNo,
    savedAt,
    startedAt,
    players: new Map([["a", vpip]]),
  });
  const base = 1_000_000;
  const hands = Array.from({ length: VPIP_MIN_HANDS }, (_, i) => hand(i, base + i, i < 3));
  assert.equal(vpipSince(hands, "a", null), 30);
  assert.equal(vpipSince(hands.slice(1), "a", null), null, "one hand too few");
  assert.equal(vpipSince(hands, "b", null), null, "not in these hands");
  assert.equal(vpipSince(hands, "a", base + 1), null, "hands from before sitting down don't count");
  // saved after sitting back down, but dealt long before it
  const old = hand(99, base + 5, true, base - 60_000);
  assert.equal(vpipSince([...hands, old], "a", base), 30);
});

void test("the table shows it for each seat and sends nothing else", { timeout: 120_000 }, async () => {
  const { sql } = await import("./db");
  const club = await import("./club");
  const { recordHandFees } = await import("./club-fees");
  const { getTableView } = await import("./table-play");
  const { tableVpip } = await import("./table-vpip");
  await club.ensureClubSeeded();
  const clubId = club.DEFAULT_CLUB_ID;
  const ids: [string, string, string] = ["vp_button", "vp_small", "vp_big"];
  for (const m of ids) {
    await sql(
      "insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', 10000)",
      [m, clubId],
    );
  }
  const base = { sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 400, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, isPrivate: false, gameType: "NLH", clubId };
  const table = await club.createTable({ ...base, title: "VPIP table" } as never);
  const other = await club.createTable({ ...base, title: "Other table" } as never);
  await getTableView(table.id, null, { trusted: true }); // makes the seats
  for (const [seat, m] of ids.entries()) {
    await sql(
      "update table_seats set member_id = $3, display_name = $3, stack = 200 where table_id = $1 and seat_no = $2",
      [table.id, seat, m],
    );
    await sql("insert into chip_ledger (id, club_id, member_id, amount, reason) values ($1, $2, $3, -200, $4)", [
      `led_${m}`,
      clubId,
      m,
      `table_buyin:${table.id}`,
    ]);
  }

  // 9 hands here and 5 at another table: still too few here
  for (let n = 1; n <= 9; n++) await recordHandFees(table.id, clubId, playedHand(ids, n, n <= 4));
  for (let n = 1; n <= 5; n++) await recordHandFees(other.id, clubId, playedHand(ids, n, true));
  assert.deepEqual([...(await tableVpip(table.id, 10, ids)).values()], [null, null, null]);

  // the 10th hand: the raiser is in every hand, the small blind never, the big blind in 4 of 10
  await recordHandFees(table.id, clubId, playedHand(ids, 10, false));
  const now = await tableVpip(table.id, 11, ids);
  assert.deepEqual(ids.map((m) => now.get(m)), [100, 0, 40]);

  // the same hand asked for again is answered from memory, also when many phones ask at once
  const same = await Promise.all(Array.from({ length: 20 }, () => tableVpip(table.id, 11, ids)));
  assert.ok(same.every((r) => r === now));

  // what a watching phone gets: the number by the seat, and no ids or hand counts
  await sql("update table_runtime set hand_no = 11 where table_id = $1", [table.id]);
  const view = await getTableView(table.id, null, { trusted: true });
  const seen = view.seats.filter((s) => !s.empty);
  assert.deepEqual(seen.map((s) => s.vpip), [100, 0, 40]);
  assert.ok(seen.every((s) => s.memberId === null));
  assert.ok(view.seats.filter((s) => s.empty).every((s) => !("vpip" in s)));
  assert.ok(ids.every((m) => !JSON.stringify(view.seats.map(({ name: _name, ...s }) => s)).includes(m)));
});

void test("sitting back down starts the count again, also straight after a restart", { timeout: 120_000 }, async () => {
  const { sql } = await import("./db");
  const club = await import("./club");
  const { recordHandFees } = await import("./club-fees");
  const { tableVpip } = await import("./table-vpip");
  await club.ensureClubSeeded();
  const ids: [string, string, string] = ["re_button", "re_small", "re_big"];
  for (const m of ids) {
    await sql("insert into members (id, club_id, display_name, role) values ($1, $2, $1, 'player') on conflict do nothing", [m, club.DEFAULT_CLUB_ID]);
  }
  const table = await club.createTable({ title: "Return", sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 400, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, isPrivate: false, gameType: "NLH", clubId: club.DEFAULT_CLUB_ID } as never);
  const hourAgo = Date.now() - 3_600_000;
  for (let n = 1; n <= 12; n++) await recordHandFees(table.id, club.DEFAULT_CLUB_ID, playedHand(ids, n, true, hourAgo));
  await sql("update hand_fees set created_at = now() - interval '1 hour' where table_id = $1", [table.id]);
  await sql(
    "insert into chip_ledger (id, club_id, member_id, amount, reason) values ('led_back', $1, 're_button', -100, $2)",
    [club.DEFAULT_CLUB_ID, `table_buyin:${table.id}`],
  );
  const vpip = await tableVpip(table.id, 13, ids);
  assert.equal(vpip.get("re_button"), null, "came back a moment ago");
  assert.equal(vpip.get("re_small"), 0);
  assert.equal(vpip.get("re_big"), 100);
});
