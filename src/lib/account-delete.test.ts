import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("deleting an account does not lock the club against chip records", () => {
  const src = readFileSync(new URL("./account-delete.ts", import.meta.url), "utf8");
  const clubsLock = src.match(/select id from clubs[\s\S]*?order by id for [a-z ]+/)?.[0] ?? "";
  // FOR UPDATE on the club row blocks FOR KEY SHARE, which every chip_ledger
  // insert needs. The local test database is one connection, so it cannot show
  // that wait. This checks the lock the deletion actually takes.
  assert.match(clubsLock, /for no key update$/);
  assert.doesNotMatch(clubsLock, /for update$/);
});

void test("names are taken out of hand and admin log lines", async () => {
  const { scrubAuditLine, scrubLogLine, DELETED_NAME: D } = await import("./account-delete");
  const cases: Array<[string, string]> = [
    ["Hand #2 · NLH — SB Ann, BB Bob", `Hand #2 · NLH — SB ${D}, BB Bob`],
    ["Hand #2 · NLH — SB Bob, BB Ann", `Hand #2 · NLH — SB Bob, BB ${D}`],
    ["Ann calls 3", `${D} calls 3`],
    ["Ann raises to 12.5", `${D} raises to 12.5`],
    ["Ann wins 9.5 (Two Pair)", `${D} wins 9.5 (Two Pair)`],
    ["Ann wins squid pot 30 (3/3)", `${D} wins squid pot 30 (3/3)`],
    ["Ann earns a squid (1/3)", `${D} earns a squid (1/3)`],
    ["Ann sets · F3/M5/B5", `${D} sets · F3/M5/B5`],
    ["BBJP trigger: Ann (Four of a Kind) loses to Bob", `BBJP trigger: ${D} (Four of a Kind) loses to Bob`],
    ["BBJP trigger: Bob (Four of a Kind) loses to Ann", `BBJP trigger: Bob (Four of a Kind) loses to ${D}`],
    ["BBJP paid 50 to Ann, 25 to Bob · ladder reset", `BBJP paid 50 to ${D}, 25 to Bob · ladder reset`],
    ["BBJP paid 50 to Bob, 25 to Ann · ladder reset", `BBJP paid 50 to Bob, 25 to ${D} · ladder reset`],
  ];
  for (const [line, want] of cases) assert.equal(scrubLogLine(line, "Ann"), want);
  for (const line of ["Anna folds", "Ann Lee folds", "FLOP Ah Kd 2c", "Hand #2 · NLH — SB Anna, BB Bob"]) {
    assert.equal(scrubLogLine(line, "Ann"), line);
  }

  assert.equal(scrubAuditLine("Add chips", "Ann +100 → 100.00 · by Bob", "Ann", false), `${D} +100 → 100.00 · by Bob`);
  assert.equal(scrubAuditLine("Add chips", "Bob +100 → 100.00 · by Ann", "Ann", true), `Bob +100 → 100.00 · by ${D}`);
  assert.equal(scrubAuditLine("Add chips", "Bob +100 → 100.00 · by Ann", "Ann", false), "Bob +100 → 100.00 · by Ann");
  assert.equal(scrubAuditLine("Change job", "Ann: player → manager", "Ann", false), `${D}: player → manager`);
  assert.equal(scrubAuditLine("Player joined", "Ann", "Ann", false), D);
  assert.equal(
    scrubAuditLine("Void hand", "Main · hand #4 · Bob +10, Ann +20", "Ann", false),
    `Main · hand #4 · Bob +10, ${D} +20`,
  );
  assert.equal(scrubAuditLine("Open table", "Ann · NLH", "Ann", false), "Ann · NLH");
});

void test("a player deletes their own account", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const acc = await import("./accounts");
  const net = await import("./club-network");
  const del = await import("./account-delete");
  const play = await import("./table-play");
  const fees = await import("./club-fees");
  const history = await import("./hand-history");
  const audit = await import("./admin-audit");
  const counter = await import("./counter");
  const avatars = await import("./avatars");
  const requests = await import("./chip-requests");
  const safety = await import("./safety");
  const bbjp = await import("./bbjp-hits");
  const { createClub } = await import("./clubs");
  const { recordThrottleFailure } = await import("./security-throttle");

  await club.ensureClubSeeded();
  const sharkId = club.DEFAULT_CLUB_ID;
  const [shark] = await sql<{ invite_code: string }>("select invite_code from clubs where id = $1", [sharkId]);
  const join = async (name: string, username: string) => {
    const out = await acc.joinWithLogin({ inviteCode: shark!.invite_code, displayName: name, username, password: "password-1" });
    await club.sendChips(out.member!.id, 1000);
    return out.member!.id;
  };
  const me = await join("Quokka", "quokka_login");
  const other = await join("Wombat", "wombat_login");
  const accountId = (await net.accountOf(me))!;

  // a second club where this player is a manager
  const second = await createClub("Second Club");
  await sql(
    `insert into members (id, club_id, display_name, role, chip_balance, account_id, alias)
     values ('me_2', $1, 'Quokka Two', 'manager', 0, $2, 'Real Person')`,
    [second.id, accountId],
  );
  await sql(
    `insert into members (id, club_id, display_name, role, chip_balance) values ('other_2', $1, 'Bilby', 'player', 0)`,
    [second.id],
  );
  await sql(
    `insert into club_join_requests (id, club_id, account_id, display_name, status) values ('j1', $1, $2, 'Quokka Two', 'accepted')`,
    [second.id, accountId],
  );
  await net.applyForClub({ accountId, ownerName: "Quokka", clubName: "Third Club" });
  await counter.topUp(second.id, 500, "Quokka Two");
  await counter.sendOut(second.id, ["other_2", "me_2"], 100, "Quokka Two");
  await audit.logAdmin("Add chips", "Quokka +1000 → 1000.00", sharkId);
  await audit.logAdmin("Player note", "Real Person", second.id);
  await audit.logAdmin("Counter send out", "2 players × 100 = 200 · by Quokka Two", second.id);
  await avatars.setAvatar(me, "shark");
  const flags = await import("./player-flags");
  await flags.setFlag(me, "GB");
  await requests.requestChips(me, 50);
  await safety.makeReport({ reporterId: me, reportedId: other, clubId: sharkId, reason: "Something else", note: "hi" });
  await recordThrottleFailure("login-user:quokka_login", 10);

  // wrong password changes nothing
  await assert.rejects(del.deleteAccount(me, "wrong-pass"), /Wrong password/);
  assert.equal(await acc.loginNameFor(me), "quokka_login");

  // refused while seated
  await sql(
    `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled)
     values ('del_t', $1, 'Reef', 'ring', 5, 10, 6, 100, 500, 5, 3, false)`,
    [sharkId],
  );
  await play.sitAtTable("del_t", me, 0, 500);
  await play.sitAtTable("del_t", other, 1, 500);
  assert.match((await del.deleteAccountInfo(me))!.blocked ?? "", /sitting at Reef/);
  await assert.rejects(del.deleteAccount(me, "password-1"), /sitting at Reef/);

  const view = await play.getTableView("del_t", me);
  await play.playerAction("del_t", view.actions.length ? me : other, "fold");
  await play.leaveTable("del_t", me);
  await play.leaveTable("del_t", other);
  const [hand] = await sql<{ id: string; hand_no: number }>("select id, hand_no from hand_fees where table_id = 'del_t'");
  assert.ok(hand, "the hand was recorded");
  await bbjp.recordBbjpHit({
    clubId: sharkId, tableId: "del_t", gameType: "NLH", handNo: Number(hand.hand_no), potKind: "holdem", pool: 100,
    loserName: "Quokka", loserHand: "x", loserPay: 50, winnerName: "Wombat", winnerHand: "y", winnerPay: 25,
    othersPay: 0, othersCount: 0, nextStart: 0,
  });

  // refused while entered in a tournament
  await sql(`insert into tournaments (id, club_id, title, buy_in) values ('del_mtt', $1, 'Friday Cup', 0)`, [sharkId]);
  await club.registerForTournament("del_mtt", me);
  await assert.rejects(del.deleteAccount(me, "password-1"), /Unregister from that tournament/);
  await sql("update tournaments set status = 'running' where id = 'del_mtt'");
  await assert.rejects(del.deleteAccount(me, "password-1"), /still running/);
  await sql("update tournaments set status = 'finished' where id = 'del_mtt'");

  const info = await del.deleteAccountInfo(me);
  assert.equal(info!.username, "quokka_login");
  assert.equal(info!.blocked, null);
  assert.equal(info!.clubs.length, 2);

  const before = await fees.clubData(sharkId, 1);
  const adminBefore = await fees.clubAdminStats(sharkId);
  await del.deleteAccount(me, "password-1");

  // the login is gone
  assert.equal(await acc.checkLogin("quokka_login", "password-1"), null);
  assert.equal((await sql("select 1 from accounts where id = $1", [accountId])).length, 0);
  assert.equal(await del.deleteAccountInfo(me), null);
  await assert.rejects(del.deleteAccount(me, "password-1"), /Log in first/);

  const rows = await sql<{ display_name: string; alias: string; status: string; role: string; chip_balance: string; account_id: string | null }>(
    "select * from members where id = any($1::text[])",
    [[me, "me_2"]],
  );
  for (const r of rows) {
    assert.equal(r.display_name, del.DELETED_NAME);
    assert.equal(r.alias, "");
    assert.equal(r.status, "removed");
    assert.equal(r.role, "player");
    assert.equal(Number(r.chip_balance), 0);
    assert.equal(r.account_id, null);
  }

  // chip records stay and still add up
  for (const m of [me, "me_2"]) {
    const [l] = await sql<{ total: string; n: number }>(
      "select sum(amount) as total, count(*)::int as n from chip_ledger where member_id = $1",
      [m],
    );
    assert.ok(l!.n >= 2);
    assert.equal(Number(l!.total), 0);
  }
  assert.deepEqual(await fees.clubData(sharkId, 1), before);
  assert.deepEqual(await fees.clubAdminStats(sharkId), adminBefore);
  assert.equal((await sql("select 1 from tournament_entries where member_id = $1", [me])).length, 1);

  // the other player's hand history no longer names them
  const seen = await history.handDetail(other, String(hand.id));
  assert.deepEqual(seen!.players.map((p) => p.name).sort(), [del.DELETED_NAME, "Wombat"]);

  for (const table of ["chip_requests", "member_avatars", "member_flags", "member_inventory", "member_time_bank"]) {
    assert.equal((await sql(`select 1 from ${table} where member_id = $1`, [me])).length, 0, table);
  }
  assert.equal((await sql("select 1 from player_reports")).length, 0);
  assert.equal((await sql("select 1 from club_join_requests")).length, 0);
  assert.equal((await sql("select 1 from club_applications")).length, 0);

  // nowhere in the database is the name left
  const tables = await sql<{ t: string }>(
    "select table_name as t from information_schema.tables where table_schema = current_schema()",
  );
  for (const { t: name } of tables) {
    const dump = JSON.stringify(await sql(`select * from ${name}`)).toLowerCase();
    assert.ok(!dump.includes("quokka"), `${name} still has the name`);
    assert.ok(!dump.includes("real person"), `${name} still has the note`);
  }

  // the deleted player can't come back in, and the other player is untouched
  await sql(`insert into tournaments (id, club_id, title, buy_in) values ('del_free', $1, 'Free', 0)`, [sharkId]);
  await assert.rejects(club.registerForTournament("del_free", me), /no longer in this club/);
  await assert.rejects(play.sitAtTable("del_t", me, 0, 100), /no longer in this club/);
  assert.equal(await acc.checkLogin("wombat_login", "password-1"), other);

  // the username can be used again
  await join("Newcomer", "quokka_login");

  // a player without a login is told what to do
  await sql(`insert into members (id, club_id, display_name) values ('nologin', $1, 'Old')`, [sharkId]);
  assert.equal((await del.deleteAccountInfo("nologin"))!.username, null);
  await assert.rejects(del.deleteAccount("nologin", "password-1"), /Set a username/);

  // the only owner of a club is sent to support
  const otherAcc = (await net.accountOf(other))!;
  await sql("update members set role = 'owner', account_id = $1 where id = 'other_2'", [otherAcc]);
  await assert.rejects(del.deleteAccount(other, "password-1"), /You own Second Club/);
});
