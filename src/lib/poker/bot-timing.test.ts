import assert from "node:assert/strict";
import { test } from "node:test";
import { botDecisionMs, ofcBotDecisionMs } from "./bots";
import { startHand } from "./engine";

test("bots think like people: varied, never instant, inside the clock, same on every poll", () => {
  const names = ["AuntyJam", "cassOnTilt", "flufbun", "nahJustCall", "foldedAgain", "M3gaFizz"];
  const times: number[] = [];
  const byName: Record<string, number[]> = {};
  for (let h = 0; h < 400; h++) {
    const s = startHand(
      names.map((name, i) => ({ seat: i, memberId: `bot_${i}`, name, stack: 5000, isBot: true, sittingOut: false })),
      { handNo: h + 1, button: h % 6, sb: 25, bb: 50, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType: "NLH" },
    );
    const seat = s.toAct!;
    const key = `t:${h}:${seat}:1`;
    const ms = botDecisionMs(s, seat, key);
    assert.equal(ms, botDecisionMs(s, seat, key), "same decision, same wait");
    assert.ok(ms >= 600 && ms <= 8500, `pre-flop wait ${ms}`);
    times.push(ms);
    const name = s.seats.find((x) => x.seat === seat)!.name;
    (byName[name] ??= []).push(ms);
  }
  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(Math.max(...times) - Math.min(...times) > 3000, "a real mix of quick and slow");
  assert.ok(avg(byName["AuntyJam"]!) > avg(byName["cassOnTilt"]!), "Old Man Coffee is slower than the Maniac");
  const o = ofcBotDecisionMs("x");
  assert.ok(o >= 2500 && o <= 7000);
});
