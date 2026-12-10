import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("passwords are hashed and checked", async () => {
  const { hashPassword, verifyPassword, usernameProblem, passwordProblem } = await import("./accounts");
  const h = await hashPassword("river-card-9");
  assert.ok(h.startsWith("scrypt$"));
  assert.ok(!h.includes("river-card-9"));
  assert.equal(await verifyPassword("river-card-9", h), true);
  assert.equal(await verifyPassword("river-card-8", h), false);
  assert.notEqual(await hashPassword("river-card-9"), h); // new salt every time
  assert.equal(usernameProblem("Kris_99"), null);
  assert.ok(usernameProblem("ab"));
  assert.ok(usernameProblem("has space"));
  assert.ok(passwordProblem("short"));
  assert.equal(passwordProblem("long enough"), null);
});

void test("join with a login, log in, old players set a login", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const acc = await import("./accounts");
  await ensureClubSeeded();
  const [club] = await sql<{ invite_code: string }>("select invite_code from clubs where id = $1", [DEFAULT_CLUB_ID]);

  const joined = await acc.joinWithLogin({
    inviteCode: club!.invite_code,
    displayName: "Kris",
    username: "KrisP",
    password: "password-one",
  });
  assert.equal(joined.loginError, null);
  assert.equal(await acc.checkLogin("krisp", "password-one"), joined.member!.id); // any case
  assert.equal(await acc.checkLogin("KrisP", "wrong-pass"), null);
  assert.equal(await acc.checkLogin("nobody", "password-one"), null);
  assert.equal(await acc.loginNameFor(joined.member!.id), "KrisP");

  // the same username can't be used twice
  await assert.rejects(
    acc.joinWithLogin({ inviteCode: club!.invite_code, displayName: "Other", username: "KRISP", password: "password-two" }),
    /taken/,
  );
  // a bad invite still fails
  await assert.rejects(
    acc.joinWithLogin({ inviteCode: "NOPE", displayName: "X", username: "xplayer", password: "password-two" }),
    /invite/i,
  );

  // a player from before logins existed sets one
  await sql(
    "insert into members (id, club_id, display_name, role, chip_balance) values ('old_1', $1, 'Mikey', 'player', 300)",
    [DEFAULT_CLUB_ID],
  );
  assert.equal(await acc.loginNameFor("old_1"), null);
  await assert.rejects(acc.createLoginForMember("old_1", "KrisP", "password-three"), /taken/);
  await assert.rejects(acc.createLoginForMember("old_1", "mikey", "short"), /8/);
  await acc.createLoginForMember("old_1", "mikey", "password-three");
  await assert.rejects(acc.createLoginForMember("old_1", "mikey2", "password-three"), /already/);
  assert.equal(await acc.checkLogin("Mikey", "password-three"), "old_1");
  const [bal] = await sql<{ chip_balance: string }>("select chip_balance from members where id = 'old_1'");
  assert.equal(Number(bal!.chip_balance), 300); // chips untouched

  // a removed player can't log in
  await sql("update members set status = 'removed' where id = 'old_1'");
  assert.equal(await acc.checkLogin("mikey", "password-three"), null);
});
