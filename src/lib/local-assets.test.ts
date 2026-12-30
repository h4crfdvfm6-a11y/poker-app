import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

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

void test("the check sound is the club's own file", () => {
  const sound = readFileSync("public/banners/check-knock.mp3");
  const text = sound.toString("latin1").toLowerCase();
  assert.equal(text.includes("salamisound"), false);
  assert.equal(text.includes("non commercial"), false);
  assert.ok(sound.length > 1000);
  const parts = readFileSync("src/app/table/[id]/table-parts.tsx", "utf8");
  assert.match(parts, /url\("\/banners\/casino-table\.jpg"\)/);
  assert.doesNotMatch(parts, /https?:\/\//);
});
