import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { checkKnock } from "./check-knock";

const MEDIA = /\.(?:png|jpe?g|gif|webp|svg|mp3|wav|ogg|m4a|mp4)(?:\?|$)/i;
const OUTSIDE = /https?:\/\/[^\s"'`)>]+/gi;

function files(dir: string, match: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    const path = join(dir, f.name);
    return f.isDirectory() ? files(path, match) : match.test(f.name) ? [path] : [];
  });
}

void test("no picture or sound is loaded from an outside address", () => {
  const paths = [
    ...files("src", /\.(?:tsx?|css)$/),
    ...files("public", /\.(?:css|js|html)$/),
  ];
  const found: string[] = [];
  for (const path of paths) {
    const text = readFileSync(path, "utf8");
    for (const match of text.matchAll(OUTSIDE)) {
      const url = match[0];
      if (MEDIA.test(url) || /workers\.dev/i.test(url)) found.push(`${path}: ${url}`);
    }
  }
  assert.deepEqual(found, []);
});

void test("the check sound is the one the owner chose, free to use", () => {
  const sound = Buffer.from(checkKnock());
  // number 5C of 31 December 2026, without the silent end
  assert.equal(createHash("sha256").update(sound).digest("hex"), "17e379f580a776a611e7f216ffe574d325d8d0427e0e226d70728389ccbf63ad");
  assert.equal(existsSync("public/banners/check-knock.mp3"), false, "the old file is gone");
  const text = sound.toString("latin1").toLowerCase();
  assert.equal(text.includes("salamisound"), false);
  assert.equal(text.includes("non commercial"), false);
  const parts = readFileSync("src/app/table/[id]/table-parts.tsx", "utf8");
  assert.match(parts, /url\("\/banners\/casino-table\.jpg"\)/);
  assert.doesNotMatch(parts, /https?:\/\//);
});
