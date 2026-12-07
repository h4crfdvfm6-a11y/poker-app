import assert from "node:assert/strict";
import { generateKeyPairSync, verify, type JsonWebKey } from "node:crypto";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("notification token is signed with the app's key", async () => {
  const { vapidJwt } = await import("./web-push");
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" }) as JsonWebKey;
  const token = vapidJwt("https://web.push.apple.com/abc", { publicKey: "x", privateJwk: jwk }, 1000);
  const [h, c, s] = token.split(".");
  const claims = JSON.parse(Buffer.from(c!, "base64url").toString());
  assert.equal(claims.aud, "https://web.push.apple.com");
  assert.equal(claims.exp, 1000 + 12 * 3600);
  assert.ok(String(claims.sub).startsWith("https://"));
  const ok = verify("sha256", Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s!, "base64url"));
  assert.ok(ok);
});

void test("players ask for chips, one owner sends or declines", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const cr = await import("./chip-requests");
  const { vapidKeys, notifyOwners } = await import("./web-push");
  await ensureClubSeeded();
  for (const m of ["cr_a", "cr_b"]) {
    await sql(
      "insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', 0)",
      [m, DEFAULT_CLUB_ID],
    );
  }

  await assert.rejects(cr.requestChips("cr_a", 0));
  const r1 = await cr.requestChips("cr_a", 1500);
  await assert.rejects(cr.requestChips("cr_a", 200), /already asked/);
  assert.equal((await cr.myLatestRequest("cr_a"))?.status, "pending");
  assert.equal(await cr.pendingCount(), 1);

  // owner sends a different amount; a second owner tapping later gets an error, no double pay
  await cr.answerRequest(r1.id, "send", 1000);
  await assert.rejects(cr.answerRequest(r1.id, "send"), /Already answered/);
  const [a] = await sql<{ chip_balance: string }>("select chip_balance from members where id = 'cr_a'");
  assert.equal(Number(a!.chip_balance), 1000);
  const ledger = await sql<{ amount: string }>(
    "select amount from chip_ledger where member_id = 'cr_a' and reason like 'chip_request:%'",
  );
  assert.equal(ledger.length, 1);
  assert.equal(Number(ledger[0]!.amount), 1000);
  assert.equal((await cr.myLatestRequest("cr_a"))?.status, "sent");

  // decline and cancel
  const r2 = await cr.requestChips("cr_b", 500);
  await cr.answerRequest(r2.id, "decline");
  const [b] = await sql<{ chip_balance: string }>("select chip_balance from members where id = 'cr_b'");
  assert.equal(Number(b!.chip_balance), 0);
  await cr.requestChips("cr_b", 700);
  await cr.cancelMyRequest("cr_b");
  assert.equal(await cr.pendingCount(), 0);
  const list = await cr.listRequests();
  assert.equal(list.pending.length, 0);
  assert.equal(list.recent.length, 2);

  // the app's key is made once and kept; no phones on = nothing sent
  const k1 = await vapidKeys();
  assert.equal(Buffer.from(k1.publicKey, "base64url").length, 65);
  assert.deepEqual(await notifyOwners(), { sent: 0, failed: 0 });
});
