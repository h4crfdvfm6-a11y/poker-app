import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("player number is 8 digits and always the same", async () => {
  const { playerNumber } = await import("./club-members");
  assert.match(playerNumber("mem_abc"), /^\d{4}-\d{4}$/);
  assert.equal(playerNumber("mem_abc"), playerNumber("mem_abc"));
  assert.notEqual(playerNumber("mem_abc"), playerNumber("mem_abd"));
});

void test("member list with fees and the admins' note", { timeout: 120_000 }, async (t) => {
  const { closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const members = await import("./club-members");
  const fees = await import("./club-fees");
  await club.ensureClubSeeded();
  const id = club.DEFAULT_CLUB_ID;

  const ann = await club.addMember("Members Ann", 700);
  const bob = await club.addMember("Members Bob", 300);
  const base = { sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 400, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, isPrivate: false };
  const table = await club.createTable({ ...base, title: "Members table" } as never);
  await fees.recordHandFees(table.id, id, {
    handNo: 1,
    seats: [
      { seat: 0, memberId: ann.id, contributed: 50 },
      { seat: 1, memberId: bob.id, contributed: 50 },
    ],
    result: { winners: [{ seat: 0, amount: 96 }], rake: 4, bbjpFee: 0 },
  } as never);

  assert.equal(await members.setMemberAlias(id, ann.id, "  Ann   Smith  "), "Ann Smith");
  await assert.rejects(members.setMemberAlias("club_other", bob.id, "x"), /not found/);

  const list = await members.clubMemberList(id);
  const a = list.find((m) => m.id === ann.id)!;
  const b = list.find((m) => m.id === bob.id)!;
  assert.equal(a.alias, "Ann Smith");
  assert.equal(a.chips, 700);
  assert.equal(a.fee, 2);
  assert.equal(a.net, 46);
  assert.equal(b.net, -50);
  assert.equal(a.hands, 1);
  assert.match(a.number, /^\d{4}-\d{4}$/);
  assert.ok(list.every((m) => m.role !== "bot" && m.role !== "system"));
});
