import assert from "node:assert/strict";
import { test } from "node:test";
import { checkNotice, MAX_NOTICES, noticeState, readNotices, showingNow } from "./notices";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

const HOUR = 3_600_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const good = (title = "Hello", from = -1, to = 1) => ({ title, text: "Text", from: at(from), to: at(to), popup: true });

void test("what an admin sends is checked", () => {
  assert.equal(checkNotice(good()).title, "Hello");
  assert.throws(() => checkNotice({ ...good(), title: "  " }), /title/);
  assert.throws(() => checkNotice({ ...good(), text: "" }), /Write/);
  for (const bad of ["", "soon", "9999-01-01T00:00:00Z", null, 5]) {
    assert.throws(() => checkNotice({ ...good(), from: bad }), /starts and ends/);
  }
  assert.throws(() => checkNotice(good("x", 1, 1)), /after it starts/);
  assert.throws(() => checkNotice(good("x", 2, 1)), /after it starts/);
  assert.throws(() => checkNotice(null), /title/);
  assert.equal(checkNotice({ ...good(), popup: "yes" }).popup, false);
  assert.equal(checkNotice({ ...good(), title: "a\nb" }).title, "a b");
  assert.equal(checkNotice({ ...good(), title: "a\u202eb" }).title, "a b", "no hidden characters");
  assert.equal(checkNotice({ ...good(), text: "one\r\ntwo" }).text, "one\ntwo");
  assert.equal(checkNotice({ ...good(), title: "x".repeat(500) }).title.length, 60);
});

void test("a notice starts and ends at its exact moments", () => {
  // summer time ends in the UK on 25 October 2026: 01:30 happens twice, but each moment is one
  const n = { from: "2026-10-25T00:30:00.000Z", to: "2026-10-25T01:30:00.000Z" };
  assert.equal(noticeState(n, Date.parse("2026-10-25T00:29:59Z")), "waiting");
  assert.equal(noticeState(n, Date.parse("2026-10-25T00:30:00Z")), "showing");
  assert.equal(noticeState(n, Date.parse("2026-10-25T01:29:59Z")), "showing");
  assert.equal(noticeState(n, Date.parse("2026-10-25T01:30:00Z")), "ended");
});

void test("damaged saved text never breaks the club page", () => {
  for (const bad of [null, undefined, "", "not json", "5", "{}", '[1,null,"x",{}]']) assert.deepEqual(readNotices(bad), []);
  const ok = { id: "a", changed: at(0), ...good() };
  const read = readNotices(JSON.stringify([ok, ok, { ...ok, id: "b", to: "never" }, { ...ok, id: "c" }]));
  assert.deepEqual(read.map((n) => n.id), ["a", "c"]);
  assert.deepEqual(Object.keys(showingNow(read)[0]!).sort(), ["changed", "id", "popup", "text", "title"]);
});

void test("a club's notices are saved, ordered and kept apart", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID: mine } = await import("./club");
  const { deleteNotice, listNotices, moveNotice, noticesKey, saveNotice, shownNotices } = await import("./notice-store");
  const { vapidKeys } = await import("./web-push");
  await ensureClubSeeded();
  const signingKey = await vapidKeys();
  const titles = async () => (await listNotices(mine)).map((n) => n.title);

  assert.deepEqual(await shownNotices(mine), []);
  assert.equal((await sql("select 1 from app_settings where key = $1", [noticesKey(mine)])).length, 0, "reading saves nothing");

  await saveNotice(mine, good("Now"));
  await saveNotice(mine, good("Later", 1, 2));
  await saveNotice(mine, good("Old", -2, -1));
  await saveNotice(mine, good("Also now"));
  assert.deepEqual((await shownNotices(mine)).map((n) => n.title), ["Now", "Also now"], "not the waiting or ended ones");

  const [now, later, old, also] = await listNotices(mine);
  await moveNotice(mine, also!.id, -1);
  await moveNotice(mine, also!.id, -1);
  await moveNotice(mine, also!.id, -1);
  await moveNotice(mine, also!.id, -1); // already first
  await moveNotice(mine, "nope", 1);
  assert.deepEqual(await titles(), ["Also now", "Now", "Later", "Old"]);

  // a change keeps its place and pops up again; a move does not
  assert.equal((await listNotices(mine))[0]!.changed, also!.changed);
  await new Promise((r) => setTimeout(r, 5));
  await saveNotice(mine, good("Now!"), now!.id);
  const changed = (await listNotices(mine))[1]!;
  assert.equal(changed.title, "Now!");
  assert.ok(changed.changed > now!.changed);

  await assert.rejects(saveNotice(mine, { ...good(), title: "" }, now!.id), /title/);
  await deleteNotice(mine, old!.id);
  await assert.rejects(saveNotice(mine, good("Back"), old!.id), /deleted/);

  // another club can't see or change them
  await sql("insert into clubs (id, name, invite_code) values ('club_b', 'B', 'BBBB')");
  await assert.rejects(saveNotice("club_b", good("Mine"), later!.id), /deleted/);
  await deleteNotice("club_b", later!.id);
  assert.deepEqual(await listNotices("club_b"), []);
  assert.deepEqual(await titles(), ["Also now", "Now!", "Later"]);

  // many at once: none is lost, and never more than the limit
  const tries = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => saveNotice(mine, good(`N${i}`))));
  assert.equal(tries.filter((x) => x.status === "fulfilled").length, MAX_NOTICES - 3);
  assert.equal((await titles()).length, MAX_NOTICES);

  const [row] = await sql<{ value: string }>("select value from app_settings where key = 'vapid'");
  assert.deepEqual(JSON.parse(row!.value), signingKey, "the signing key was never touched");
});
