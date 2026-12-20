// Club extras (ClubGG part 5): pop-up notice, club level and leaderboard.
import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("pop-up notice, club level and leaderboard", { timeout: 120_000 }, async (t) => {
  const { closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const home = await import("./club-home");
  const fees = await import("./club-fees");
  await club.ensureClubSeeded();
  const clubId = club.DEFAULT_CLUB_ID;

  assert.deepEqual(await home.clubPopup(clubId), { text: "", at: null });
  const p = await home.setClubPopup(clubId, "  Tournament at 8pm!  ");
  assert.equal(p.text, "Tournament at 8pm!");
  assert.ok(p.at);
  assert.equal((await home.setClubPopup(clubId, "")).at, null);

  assert.equal((await home.clubLevel(clubId)).level, 1);

  const a = (await club.addMember("Leader A", 0, clubId))!;
  const b = (await club.addMember("Leader B", 0, clubId))!;
  const base = { sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 400, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, isPrivate: false };
  const table = await club.createTable({ ...base, title: "Board table", gameType: "NLH", clubId } as never);
  const hand = (handNo: number) =>
    ({
      handNo,
      gameType: "NLH",
      seats: [
        { seat: 0, memberId: a.id, contributed: 10 },
        { seat: 1, memberId: b.id, contributed: 10 },
      ],
      result: { winners: [{ seat: 0, amount: 19 }], rake: 1, bbjpFee: 0 },
    }) as never;
  await fees.recordHandFees(table.id, clubId, hand(1));
  await fees.recordHandFees(table.id, clubId, hand(2));

  const byNet = await home.leaderboard(clubId, 7, "net", b.id);
  assert.equal(byNet[0]!.name, "Leader A");
  assert.equal(byNet[0]!.net, 18);
  assert.equal(byNet[1]!.me, true);
  assert.equal(byNet[1]!.net, -20);
  const byHands = await home.leaderboard(clubId, 0, "hands", null);
  assert.equal(byHands[0]!.hands, 2);
});
