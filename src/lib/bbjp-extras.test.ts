import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

/* Bad Beat Jackpot like the big rooms (2026-12-21): separate Omaha jackpot
   (Four of a Kind or better), winners list, backup pot fields. */

void test("Omaha jackpot needs Four of a Kind or better", async () => {
  const { parseCard } = await import("./poker/cards");
  const { evaluateFive, meetsBbjpTrigger, OMAHA_BBJP_TRIGGER } = await import("./poker/eval");
  const C = (s: string) => parseCard(s);
  const aceFull = evaluateFive([C("Ah"), C("Ad"), C("Ac"), C("Kh"), C("Kd")]);
  const quadTwos = evaluateFive([C("2h"), C("2d"), C("2c"), C("2s"), C("Kd")]);
  assert.equal(meetsBbjpTrigger(aceFull, OMAHA_BBJP_TRIGGER), false);
  assert.equal(meetsBbjpTrigger(quadTwos, OMAHA_BBJP_TRIGGER), true);
  // Hold'em ladder unchanged
  assert.equal(meetsBbjpTrigger(aceFull, "AAAKK"), true);
});

void test("jackpot wins are recorded and listed newest first", { timeout: 120_000 }, async (t) => {
  const { closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const hits = await import("./bbjp-hits");
  await club.ensureClubSeeded();
  const clubId = club.DEFAULT_CLUB_ID;

  const b = await club.getBbjp(clubId);
  assert.equal(b.backup, 0);
  assert.equal(b.backup_pct, 20);
  assert.equal(b.omaha_balance, 0);

  assert.equal(await hits.latestBbjpHit(clubId), null);
  const base = {
    clubId,
    tableId: "tbl_none",
    gameType: "NLH",
    loserHand: "Four of a Kind",
    winnerHand: "Straight Flush",
    othersPay: 25,
    othersCount: 2,
    nextStart: 40,
  };
  await hits.recordBbjpHit({ ...base, handNo: 1, potKind: "holdem", pool: 100, loserName: "Ann", loserPay: 50, winnerName: "Bob", winnerPay: 25 });
  await hits.recordBbjpHit({ ...base, handNo: 2, potKind: "omaha", gameType: "PLO", pool: 300, loserName: "Cat", loserPay: 150, winnerName: "Dan", winnerPay: 75 });

  const list = await hits.recentBbjpHits(clubId);
  assert.equal(list.length, 2);
  assert.equal(list[0]!.loserName, "Cat");
  assert.equal(list[0]!.potKind, "omaha");
  assert.equal(list[1]!.pool, 100);
  assert.equal((await hits.latestBbjpHit(clubId))!.winnerName, "Dan");
});
