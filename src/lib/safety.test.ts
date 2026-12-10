import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("block, report, and pause a club", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const acc = await import("./accounts");
  const net = await import("./club-network");
  const safety = await import("./safety");
  const { sitAtTable } = await import("./table-play");
  await club.ensureClubSeeded();
  const [shark] = await sql<{ invite_code: string }>("select invite_code from clubs where id = $1", [
    club.DEFAULT_CLUB_ID,
  ]);

  // Kris owns River Rats; Mikey plays in Shark Club and River Rats
  const kris = await acc.joinWithLogin({ inviteCode: shark!.invite_code, displayName: "Kris", username: "kris", password: "password-1" });
  const mikey = await acc.joinWithLogin({ inviteCode: shark!.invite_code, displayName: "Mikey", username: "mikey", password: "password-2" });
  const krisAcc = (await net.accountOf(kris.member!.id))!;
  const mikeyAcc = (await net.accountOf(mikey.member!.id))!;
  await net.applyForClub({ accountId: krisAcc, ownerName: "Kris", clubName: "River Rats" });
  const rr = await net.approveApplication((await net.listApplications()).pending[0]!.id);
  await net.requestToJoin(mikeyAcc, rr.invite_code, "Mikey RR");
  await net.answerJoinRequest((await net.listJoinRequests(rr.id))[0]!.id, true, rr.id);
  const krisRR = (await net.myClubs(krisAcc))[1]!;
  const mikeyRR = (await net.myClubs(mikeyAcc))[1]!;

  // both sit at a River Rats table
  await club.sendChips(krisRR.memberId, 500, "test");
  await club.sendChips(mikeyRR.memberId, 500, "test");
  const base = { sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 1000, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, isPrivate: false };
  const table = await club.createTable({ ...base, title: "RR table", clubId: rr.id });
  await sitAtTable(table.id, krisRR.memberId, 0, 200);
  await sitAtTable(table.id, mikeyRR.memberId, 1, 200);

  // Mikey sees Kris at the table and blocks him
  const seen = await safety.playersAtTable(table.id, mikeyRR.memberId);
  assert.deepEqual(seen.map((p) => p.name), ["Kris"]);
  const target = await safety.seatMember(table.id, 0, mikeyRR.memberId);
  await safety.blockPlayer(mikeyRR.memberId, target.member_id);
  assert.ok((await safety.blockedIds(mikeyRR.memberId)).has(krisRR.memberId));
  assert.equal((await safety.playersAtTable(table.id, mikeyRR.memberId))[0]!.blocked, true);
  await assert.rejects(safety.blockPlayer(mikeyRR.memberId, mikeyRR.memberId), /yourself/);

  // reports: a bad reason is refused, the same report twice is refused
  await assert.rejects(
    safety.makeReport({ reporterId: mikeyRR.memberId, reportedId: krisRR.memberId, clubId: rr.id, reason: "nope" }),
    /reason/,
  );
  await safety.makeReport({
    reporterId: mikeyRR.memberId,
    reportedId: krisRR.memberId,
    clubId: rr.id,
    tableId: table.id,
    reason: "Rude or abusive",
    note: "kept shouting",
  });
  await assert.rejects(
    safety.makeReport({ reporterId: mikeyRR.memberId, reportedId: krisRR.memberId, clubId: rr.id, reason: "Rude or abusive" }),
    /already/,
  );
  // ...and a report about the whole club
  await safety.makeReport({ reporterId: mikeyRR.memberId, reportedId: null, clubId: rr.id, reason: "Selling chips or real money" });

  // the app owners see both; Kris (the owner, reported himself) sees neither
  const all = await safety.listReports({ super: true, clubId: club.DEFAULT_CLUB_ID });
  assert.equal(all.length, 2);
  assert.equal(all[0]!.club_name, "River Rats");
  assert.equal((await safety.listReports({ super: false, clubId: rr.id })).length, 0);
  await assert.rejects(safety.closeReport(all[0]!.id, { super: false, clubId: rr.id }), /not found/);
  await safety.closeReport(all[0]!.id, { super: true, clubId: club.DEFAULT_CLUB_ID });
  assert.equal((await safety.listReports({ super: true, clubId: club.DEFAULT_CLUB_ID })).length, 1);

  // pause River Rats: table closes, chips go back, club shows paused, can't switch in
  await assert.rejects(safety.setClubSuspended(club.DEFAULT_CLUB_ID, true), /can't be paused/);
  const paused = await safety.setClubSuspended(rr.id, true);
  assert.equal(paused.tables, 1);
  const [tableRow] = await sql<{ status: string }>("select status from cash_tables where id = $1", [table.id]);
  assert.equal(tableRow!.status, "closed");
  const mikeyNow = await net.myClubs(mikeyAcc);
  assert.equal(mikeyNow[1]!.paused, true);
  assert.equal(Number(mikeyNow[1]!.chips), 500);
  await assert.rejects(net.memberForSwitch(mikeyAcc, mikeyRR.memberId), /paused/);
  await assert.rejects(net.requestToJoin(krisAcc, rr.invite_code, "Kris again"), /No club|already/);
  assert.equal(await safety.clubIsPaused(rr.id), true);

  // restore: open again
  await safety.setClubSuspended(rr.id, false);
  assert.equal(await safety.clubIsPaused(rr.id), false);
  assert.equal(await net.memberForSwitch(mikeyAcc, mikeyRR.memberId), mikeyRR.memberId);

  await safety.unblockPlayer(mikeyRR.memberId, krisRR.memberId);
  assert.equal((await safety.myBlocks(mikeyRR.memberId)).length, 0);
});
