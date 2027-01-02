import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AVATAR_THEMES, AVATARS } from "./looks";
import { flagEmoji, flagName, isFlagCode } from "./flags";

process.env.DATABASE_URL = "";

test("avatars are grouped by theme, using the existing Shark Club pictures", () => {
  assert.ok(AVATAR_THEMES.length >= 2);
  assert.equal(AVATARS.length, 10);
  for (const theme of AVATAR_THEMES) {
    assert.ok(AVATARS.some((a) => a.theme === theme), theme);
  }
  for (const avatar of AVATARS) {
    assert.ok((AVATAR_THEMES as readonly string[]).includes(avatar.theme), avatar.id);
    assert.match(avatar.src, /^\/banners\//);
  }
});

test("a flag is only a code the player chose, never a guess", () => {
  assert.equal(isFlagCode("GB"), true);
  assert.equal(isFlagCode("gb"), false);
  assert.equal(isFlagCode("XX"), false);
  assert.equal(isFlagCode(""), false);
  assert.equal(flagName("GB"), "United Kingdom");
  assert.equal(flagName(null), null);
  assert.equal(flagEmoji(null), "");
  assert.ok(flagEmoji("GB").length > 0);

  const sources = [
    "src/lib/flags.ts",
    "src/lib/player-flags.ts",
    "src/lib/profile.ts",
    "src/app/api/me/flag/route.ts",
    "src/app/profile/page.tsx",
  ].map((p) => readFileSync(p, "utf8"));
  for (const src of sources) {
    assert.doesNotMatch(src, /navigator\.language|Accept-Language|timeZone|timezone|geoip|Intl\.Locale/i);
  }
});

test("privacy mentions the optional flag", () => {
  const privacy = readFileSync("src/app/privacy/page.tsx", "utf8");
  assert.match(privacy, /country flag/i);
  assert.match(privacy, /never guesses/i);
});

void test("flag stays off until the player picks one, then shows at the seat", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const acc = await import("./accounts");
  const flags = await import("./player-flags");
  const profile = await import("./profile");
  const play = await import("./table-play");
  await ensureClubSeeded();
  const [club] = await sql<{ invite_code: string }>("select invite_code from clubs where id = $1", [DEFAULT_CLUB_ID]);

  const joined = await acc.joinWithLogin({
    inviteCode: club!.invite_code,
    displayName: "Flagless",
    username: "flagless1",
    password: "password-one",
  });
  const me = joined.member!.id;

  assert.equal(await flags.myFlag(me), null);
  const shown = await profile.publicProfile(me);
  assert.equal(shown?.tableName, "Flagless");
  assert.equal(shown?.flag, null);
  assert.ok(shown?.avatar);

  await assert.rejects(flags.setFlag(me, "XX"), /Unknown flag/);
  assert.equal(await flags.myFlag(me), null);

  await flags.setFlag(me, "IE");
  assert.equal(await flags.myFlag(me), "IE");
  assert.equal((await profile.publicProfile(me))?.flag, "IE");

  await sql(
    `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled)
     values ('flag_t', $1, 'Flag Reef', 'ring', 5, 10, 6, 100, 500, 5, 3, false)`,
    [DEFAULT_CLUB_ID],
  );
  await sql(`update members set chip_balance = 1000 where id = $1`, [me]);
  await play.sitAtTable("flag_t", me, 0, 500);
  assert.deepEqual(await flags.flagsAtTable("flag_t"), { "0": "IE" });

  await flags.setFlag(me, null);
  assert.equal(await flags.myFlag(me), null);
  assert.deepEqual(await flags.flagsAtTable("flag_t"), {});
});
