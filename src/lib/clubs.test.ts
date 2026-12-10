import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

/**
 * Two clubs on one app: chips, tables, tournaments, jackpot, rake and bot money
 * of one club never touch the other.
 */
void test("clubs are kept apart", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const { createClub } = await import("./clubs");
  const { sitAtTable, addBot } = await import("./table-play");
  await club.ensureClubSeeded();
  const A = club.DEFAULT_CLUB_ID;

  const b = await createClub("River Rats");
  assert.match(b.invite_code, /^\d{6}$/);
  await assert.rejects(createClub("Copycat", b.invite_code), /taken/);

  // players join their own club with its club ID
  const pb = await club.joinByInvite(b.invite_code, "Bea");
  assert.equal(pb.club_id, b.id);
  const pa = await club.addMember("Al", 0, A);
  await club.sendChips(pb.id, 5000, "test");
  await club.sendChips(pa.id, 5000, "test");
  const [led] = await sql<{ club_id: string }>(
    "select club_id from chip_ledger where member_id = $1 order by created_at desc limit 1",
    [pb.id],
  );
  assert.equal(led!.club_id, b.id); // chips are recorded in the player's own club

  // tables belong to their club
  const base = { sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 1000, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, isPrivate: false };
  const ta = await club.createTable({ ...base, title: "A table" });
  const tb = await club.createTable({ ...base, title: "B table", clubId: b.id });
  assert.equal(tb.club_id, b.id);
  assert.ok(!(await club.listTables(A)).some((x) => x.id === tb.id));
  assert.ok((await club.listTables(b.id)).some((x) => x.id === tb.id));
  assert.equal(await club.tableClubId(tb.id), b.id);

  // a player can only sit in their own club
  await assert.rejects(sitAtTable(ta.id, pb.id, 0, 200), /another club/);
  await sitAtTable(tb.id, pb.id, 0, 200);
  const [bal] = await sql<{ chip_balance: string }>("select chip_balance from members where id = $1", [pb.id]);
  assert.equal(Number(bal!.chip_balance), 4800);

  // bots are paid from the table's own club float
  const floatA = await club.getBotFloat(A);
  await assert.rejects(addBot(tb.id), /float is empty/);
  await club.topUpBotFloat(2000, b.id);
  await addBot(tb.id);
  assert.ok((await club.getBotFloat(b.id)) < 2000);
  assert.equal(await club.getBotFloat(A), floatA);
  const [bot] = await sql<{ club_id: string }>(
    "select m.club_id from table_seats s join members m on m.id = s.member_id where s.table_id = $1 and s.is_bot",
    [tb.id],
  );
  assert.equal(bot!.club_id, b.id);

  // each club has its own jackpot
  await club.topUpBbjp(500, b.id);
  assert.equal(Number((await club.getBbjp(b.id)).balance), 500);
  const before = Number((await club.getBbjp(A)).balance);
  await club.setBbjpRake({ rakePercent: 3, rakeCapBb: 2, sharePct: 10 }, b.id);
  assert.equal(Number((await club.getBbjp(A)).balance), before);
  const [rakeA] = await sql<{ rake_percent: string }>("select rake_percent from cash_tables where id = $1", [ta.id]);
  assert.equal(Number(rakeA!.rake_percent), 5); // club A's tables untouched

  // tournaments: register only in your own club
  const tour = await club.createTournament({
    title: "B weekly", buyIn: 100, fee: 10, startingStack: 1500, maxPlayers: 9, blindMinutes: 5, gameType: "NLH", clubId: b.id,
  });
  assert.equal(tour.club_id, b.id);
  assert.equal((await club.getTournament(tour.id)).club_id, b.id);
  await assert.rejects(club.registerForTournament(tour.id, pa.id), /another club/);
  await club.registerForTournament(tour.id, pb.id);
  const [rk] = await sql<{ total_rake: string }>("select total_rake from club_rake where club_id = $1", [b.id]);
  assert.equal(Number(rk!.total_rake), 10);

  // a club admin can't close another club's table
  await club.closeTable(ta.id, b.id);
  const [still] = await sql<{ status: string }>("select status from cash_tables where id = $1", [ta.id]);
  assert.equal(still!.status, "open");

  // chip requests, the admin log and owners' phones are per club
  const { requestChips, pendingCount, listRequests } = await import("./chip-requests");
  await requestChips(pb.id, 300);
  assert.equal(await pendingCount(b.id), 1);
  assert.equal(await pendingCount(A), 0);
  assert.equal((await listRequests(A)).pending.length, 0);
  assert.equal((await listRequests(b.id)).pending[0]!.member_id, pb.id);

  const { logAdmin, listAdminAudit } = await import("./admin-audit");
  await logAdmin("Add chips", "B only", b.id);
  await logAdmin("Add chips", "Shark Club line");
  assert.deepEqual((await listAdminAudit(10, b.id)).map((l) => l.detail), ["B only"]);
  assert.ok(!(await listAdminAudit(10, A)).some((l) => l.detail === "B only"));

  const push = await import("./web-push");
  await push.savePushDevice({ endpoint: "https://push.example/b1", label: "Bea", clubId: b.id });
  assert.equal((await push.listPushDevices(b.id)).length, 1);
  assert.equal((await push.listPushDevices(A)).length, 0);
  await push.removePushDevice("https://push.example/b1", A); // another club can't remove it
  assert.equal((await push.listPushDevices(b.id)).length, 1);

  // the CLUB_INVITE setting never overwrites another club's club ID
  const oldInvite = process.env.CLUB_INVITE;
  process.env.CLUB_INVITE = "SHARKS";
  await club.getOverview(b.id);
  const [code] = await sql<{ invite_code: string }>("select invite_code from clubs where id = $1", [b.id]);
  assert.equal(code!.invite_code, b.invite_code);
  if (oldInvite === undefined) delete process.env.CLUB_INVITE;
  else process.env.CLUB_INVITE = oldInvite;
});
