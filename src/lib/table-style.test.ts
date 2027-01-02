import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

/**
 * The phone layout of the table corrects older rules, so it has to come after
 * them. In two files, the order depends on which one arrives first: on a slow
 * phone the old layout won, and the boxes covered each other (2 January 2027).
 */
void test("the table's layout is in one style file, with the phone layout last", async () => {
  const dir = "src/app/table/[id]/";
  const owners: string[] = [];
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".css"))) {
    const css = await readFile(dir + file, "utf8");
    if (/^\.cs-(table|center|seat|board|pot-box)(?![-\w])[^{]*\{/m.test(css)) owners.push(file);
  }
  assert.deepEqual(owners, ["table-skin.css"]);
  const css = await readFile(`${dir}table-skin.css`, "utf8");
  const old = css.indexOf("height: calc(100dvh - 226px)");
  const phone = css.indexOf("height: 73.2dvh");
  assert.ok(old > 0 && phone > old, "the phone layout must come after the old one");
});
