import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { gbp } from "./money";

test("play chips are shown as plain numbers", () => {
  assert.equal(gbp(1250), "1,250");
  assert.equal(gbp("-40.5"), "-40.5");
  assert.equal(gbp(null), "0");
});

test("no pound sign anywhere players or admins can see", () => {
  const found: string[] = [];
  const look = (dir: string) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, f.name);
      if (f.isDirectory()) look(path);
      else if (/\.tsx?$/.test(f.name) && !/\.test\.ts$/.test(f.name) && path !== join("src", "lib", "money.ts")) {
        if (/£|&pound;/.test(readFileSync(path, "utf8"))) found.push(path);
      }
    }
  };
  look("src");
  assert.deepEqual(found, []);
});
