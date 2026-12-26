import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { adminLine, handLine } from "./chip-lines";
import { CHIP_SIGN, chipWords, gbp, plainChips } from "./money";

const C = CHIP_SIGN;

function files(dir: string, match: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    const path = join(dir, f.name);
    return f.isDirectory() ? files(path, match) : match.test(f.name) && !/\.test\.ts$/.test(f.name) ? [path] : [];
  });
}

test("club chips carry the chip sign, tournament chips are plain", () => {
  assert.equal(gbp(1250), `${C}1,250`);
  assert.equal(gbp("-40.5"), `-${C}40.5`);
  assert.equal(gbp(null), `${C}0`);
  assert.equal(plainChips(5000), "5,000");
  assert.equal(chipWords(1250), "1,250 chips");
});

test("no pound sign or bank note anywhere players or admins can see", () => {
  const found = files("src", /\.(tsx?|css)$/).filter((p) => /£|&pound;|💷/.test(readFileSync(p, "utf8")));
  assert.deepEqual(found, []);
});

test("every font in the app can draw the chip sign", () => {
  const bad: string[] = [];
  for (const p of files("src", /\.(tsx|css)$/)) {
    for (const m of readFileSync(p, "utf8").matchAll(/(?:font-family|\bfont|fontFamily):\s*([^;\n]+)/g)) {
      const v = m[1]!.trim();
      if (/^["']?inherit/.test(v) || v.includes("Shark Chip")) continue;
      bad.push(`${p}: ${v}`);
    }
  }
  assert.deepEqual(bad, []);
  assert.match(readFileSync("src/app/chip-sign.css", "utf8"), new RegExp(`U\\+${C.charCodeAt(0).toString(16)}`, "i"));
});

test("hand log lines get the sign on chips only", () => {
  const same = [
    "Hand #2 · NLH — SB Tester, BB ChrisP",
    "Tester checks",
    "Carl 76 folds",
    "FLOP Ah Kd 2c",
    "Ann earns a squid (1/3)",
    "Ann sets · F3/M5/B5",
    "OFC hand #4 · Fantasyland 14",
    "BBJP trigger: Ann (Four of a Kind) loses to Bob",
  ];
  for (const line of same) assert.equal(handLine(line), line);
  assert.equal(handLine("Tester calls 3"), `Tester calls ${C}3`);
  assert.equal(handLine("Carl 76 bets to 1250.5"), `Carl 76 bets to ${C}1,250.5`);
  assert.equal(handLine("x wins 5 raises to 6"), `x wins 5 raises to ${C}6`);
  assert.equal(handLine("Ann all-in 40"), `Ann all-in ${C}40`);
  assert.equal(handLine("Ann straddles 4"), `Ann straddles ${C}4`);
  assert.equal(handLine("Ann posts a Mississippi straddle 4"), `Ann posts a Mississippi straddle ${C}4`);
  assert.equal(handLine("Tester wins 9.5 (Two Pair)"), `Tester wins ${C}9.5 (Two Pair)`);
  assert.equal(handLine("Ann wins 19.95 uncontested"), `Ann wins ${C}19.95 uncontested`);
  assert.equal(handLine("Ann wins squid pot 30 (3/3)"), `Ann wins squid pot ${C}30 (3/3)`);
  assert.equal(handLine("Squid ante 2 · pot +12"), `Squid ante ${C}2 · pot +${C}12`);
  assert.equal(handLine("Hand #7 · BOMB — ante 2, flop Ah Kd 2c"), `Hand #7 · BOMB — ante ${C}2, flop Ah Kd 2c`);
  assert.equal(handLine("Hand #7 · CUCURUCHO ante 10 · flop Ah Kd 2c"), `Hand #7 · CUCURUCHO ante ${C}10 · flop Ah Kd 2c`);
  assert.equal(
    handLine("BBJP paid 50 to Ann, 25 to Bob · ladder reset"),
    `BBJP paid ${C}50 to Ann, ${C}25 to Bob · ladder reset`,
  );
});

test("admin log lines get the sign on chips only", () => {
  const cases: Array<[string, string, string]> = [
    ["Add chips", "Tester +1000 → 1000.00 · by Ann", `Tester +${C}1,000 → ${C}1,000 · by Ann`],
    ["Remove chips", "Tester -50 → 950.00", `Tester -${C}50 → ${C}950`],
    ["Counter top up", "+500 → 1500 · by Ann", `+${C}500 → ${C}1,500 · by Ann`],
    ["Counter send out", "3 players × 50 = 150 · by Ann", `3 players × ${C}50 = ${C}150 · by Ann`],
    ["Counter claim back", "3 players, 150 · by Ann", `3 players, ${C}150 · by Ann`],
    ["Top up bot fund", "+5000", `+${C}5,000`],
    ["Chip request sent", "mem_1 · asked 100.00 · sent 80.00", `mem_1 · asked ${C}100 · sent ${C}80`],
    ["Create tournament", "Swim · buy-in 10.00 + 1.00 · bounty 50%", `Swim · buy-in ${C}10 + ${C}1 · bounty 50%`],
    ["Open table", "Reef 5/10 · NLH 1.00/2.00 · rake 5.00% cap 3.00 BB", `Reef 5/10 · NLH ${C}1/${C}2 · rake 5.00% cap 3.00 BB`],
    ["BBJP", "Top-up +100", `Top-up +${C}100`],
    ["BBJP", "Drops a level every 50", `Drops a level every ${C}50`],
    ["BBJP", "Rake 5% cap 3 BB · 25% of rake to BBJP", "Rake 5% cap 3 BB · 25% of rake to BBJP"],
    ["Void hand", "Reef · hand #3 · Ann +20, Bob +5.5", `Reef · hand #3 · Ann +${C}20, Bob +${C}5.5`],
    ["Add player", "Ann · 500 chips", `Ann · ${C}500 chips`],
    ["Reset club for a test", "Ann keeps 100 · 4 players to 0 (900) · 2 tables closed", `Ann keeps ${C}100 · 4 players to 0 (${C}900) · 2 tables closed`],
    ["Gems", "mem_1 +5", "mem_1 +5"],
  ];
  for (const [action, detail, want] of cases) assert.equal(adminLine(action, detail), want);
});
