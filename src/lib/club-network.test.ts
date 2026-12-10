import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

const LOGO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

void test("open a club, join it with its club ID, switch between clubs", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const acc = await import("./accounts");
  const net = await import("./club-network");
  await club.ensureClubSeeded();
  const [shark] = await sql<{ invite_code: string }>("select invite_code from clubs where id = $1", [
    club.DEFAULT_CLUB_ID,
  ]);

  // Kris (Shark Club player) asks to open a club
  const kris = await acc.joinWithLogin({ inviteCode: shark!.invite_code, displayName: "Kris", username: "kris", password: "password-1" });
  const krisAcc = (await net.accountOf(kris.member!.id))!;
  assert.ok(krisAcc);
  await assert.rejects(net.applyForClub({ accountId: krisAcc, ownerName: "Kris", clubName: "Shark Club" }), /taken/);
  await assert.rejects(
    net.applyForClub({ accountId: krisAcc, ownerName: "Kris", clubName: "Bad logo", logo: "data:text/html;base64,PGI+" }),
    /picture/,
  );
  await net.applyForClub({ accountId: krisAcc, ownerName: "Kris", clubName: "River Rats", logo: LOGO, note: "Friday games" });
  await assert.rejects(net.applyForClub({ accountId: krisAcc, ownerName: "Kris", clubName: "Second" }), /already/);
  const { pending } = await net.listApplications();
  assert.equal(pending.length, 1);
  assert.equal(pending[0]!.username, "kris");

  // the app owners approve: Kris owns the new club, with 0 chips there
  const rr = await net.approveApplication(pending[0]!.id);
  await assert.rejects(net.approveApplication(pending[0]!.id), /Already/);
  const krisClubs = await net.myClubs(krisAcc);
  assert.deepEqual(krisClubs.map((c) => c.name), ["Shark Club", "River Rats"]);
  const krisRR = krisClubs[1]!;
  assert.equal(krisRR.role, "owner");
  assert.equal(Number(krisRR.chips), 0);
  assert.equal(krisRR.clubCode, rr.invite_code);
  assert.equal(krisClubs[0]!.clubCode, ""); // Shark Club's invite stays private
  const logo = await net.clubLogo(rr.id);
  assert.equal(logo?.type, "image/png");

  // Mikey asks to join River Rats with its club ID; Kris lets him in
  const mikey = await acc.joinWithLogin({ inviteCode: shark!.invite_code, displayName: "Mikey", username: "mikey", password: "password-2" });
  const mikeyAcc = (await net.accountOf(mikey.member!.id))!;
  await assert.rejects(net.requestToJoin(mikeyAcc, "000000", "Mikey"), /No club/);
  const asked = await net.requestToJoin(mikeyAcc, rr.invite_code, "Mikey RR");
  assert.equal(asked.joined, false);
  await assert.rejects(net.requestToJoin(mikeyAcc, rr.invite_code, "Mikey RR"), /already asked/);
  const joins = await net.listJoinRequests(rr.id);
  assert.equal(joins.length, 1);
  await assert.rejects(net.answerJoinRequest(joins[0]!.id, true, club.DEFAULT_CLUB_ID), /not found/); // other club's admin
  await net.answerJoinRequest(joins[0]!.id, true, rr.id);
  const mikeyClubs = await net.myClubs(mikeyAcc);
  assert.equal(mikeyClubs.length, 2);
  assert.equal(mikeyClubs[1]!.role, "player");
  await assert.rejects(net.requestToJoin(mikeyAcc, rr.invite_code, "Again"), /already in/);

  // switching only to your own clubs; chips are separate
  assert.equal(await net.memberForSwitch(mikeyAcc, mikeyClubs[1]!.memberId), mikeyClubs[1]!.memberId);
  await assert.rejects(net.memberForSwitch(mikeyAcc, krisRR.memberId), /isn't one of your clubs/);
  await club.sendChips(mikeyClubs[1]!.memberId, 500, "test");
  const again = await net.myClubs(mikeyAcc);
  assert.equal(Number(again[0]!.chips), 0);
  assert.equal(Number(again[1]!.chips), 500);

  // a new player signs up with River Rats' club ID: the owner must let them in first
  const chelsie = await acc.joinWithLogin({ inviteCode: rr.invite_code, displayName: "Chelsie", username: "chelsie", password: "password-3" });
  assert.equal(chelsie.member, null);
  assert.equal(chelsie.pendingClub, "River Rats");
  assert.equal(await acc.checkLogin("chelsie", "password-3"), "pending");
  assert.equal(await acc.checkLogin("chelsie", "wrong-pass"), null);
  const waiting = await net.listJoinRequests(rr.id);
  assert.equal(waiting[0]!.display_name, "Chelsie");
  await net.answerJoinRequest(waiting[0]!.id, true, rr.id);
  const chelsieMember = await acc.checkLogin("chelsie", "password-3");
  assert.ok(chelsieMember && chelsieMember !== "pending");
  const chelsieAcc = (await net.accountOf(chelsieMember as string))!;

  // ...and then joins Shark Club straight away with its private invite
  const sharkJoin = await net.requestToJoin(chelsieAcc, shark!.invite_code, "Chelsie");
  assert.equal(sharkJoin.joined, true);
  assert.equal((await net.myClubs(chelsieAcc)).length, 2);
});
