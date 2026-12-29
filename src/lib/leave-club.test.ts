import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("a player can leave a club without touching the account or other clubs", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const acc = await import("./accounts");
  const net = await import("./club-network");
  const { createClub } = await import("./clubs");
  const { leaveClub } = await import("./leave-club");
  const play = await import("./table-play");
  await ensureClubSeeded();

  const [shark] = await sql<{ invite_code: string }>("select invite_code from clubs where id = $1", [DEFAULT_CLUB_ID]);
  const joined = await acc.joinWithLogin({
    inviteCode: shark!.invite_code,
    displayName: "Leaver",
    username: "leaver_login",
    password: "password-1",
  });
  const sharkMember = joined.member!.id;
  const accountId = (await net.accountOf(sharkMember))!;

  const other = await createClub("Other Club");
  await sql(
    `insert into members (id, club_id, display_name, role, chip_balance, account_id)
     values ('lv_other', $1, 'Leaver Two', 'player', 250, $2)`,
    [other.id, accountId],
  );
  await sql(
    `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
     values ('led_lv_other', $1, 'lv_other', 250, 'test_start', 'test')`,
    [other.id],
  );

  await sql(
    `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled)
     values ('lv_t', $1, 'Leave table', 'ring', 1, 2, 6, 50, 200, 0, 0, false)`,
    [other.id],
  );
  await play.sitAtTable("lv_t", "lv_other", 0, 50);
  await assert.rejects(leaveClub("lv_other", accountId), /sitting at Leave table/);
  await play.leaveTable("lv_t", "lv_other");

  await sql(`insert into tournaments (id, club_id, title, buy_in) values ('lv_mtt', $1, 'Leave Cup', 0)`, [other.id]);
  await sql(`insert into tournament_entries (tournament_id, member_id) values ('lv_mtt', 'lv_other')`);
  await assert.rejects(leaveClub("lv_other", accountId), /entered in Leave Cup/);
  await sql(`delete from tournament_entries where tournament_id = 'lv_mtt'`);

  const left = await leaveClub("lv_other", accountId);
  assert.equal(left.chips, 250);
  await assert.rejects(leaveClub("lv_other", accountId), /not in that club/);

  const [row] = await sql<{ status: string; chip_balance: string }>(
    "select status, chip_balance from members where id = 'lv_other'",
  );
  assert.equal(row!.status, "removed");
  assert.equal(Number(row!.chip_balance), 0);
  const [ledger] = await sql<{ total: string }>("select sum(amount) as total from chip_ledger where member_id = 'lv_other'");
  assert.equal(Number(ledger!.total), 0);

  const [still] = await sql<{ status: string }>("select status from members where id = $1", [sharkMember]);
  assert.equal(still!.status, "active");
  assert.equal(await acc.checkLogin("leaver_login", "password-1"), sharkMember);

  const log = await sql("select 1 from admin_audit where club_id = $1 and action = 'Player left'", [other.id]);
  assert.equal(log.length, 1);

  const again = await net.requestToJoin(accountId, (await sql<{ invite_code: string }>("select invite_code from clubs where id = $1", [other.id]))[0]!.invite_code, "Leaver Two");
  assert.equal(again.joined, false);

  await sql("update members set role = 'owner' where id = $1", [sharkMember]);
  await assert.rejects(leaveClub(sharkMember, accountId), /owner can't leave/);
});
