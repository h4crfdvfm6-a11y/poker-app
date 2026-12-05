import assert from "node:assert/strict";
import { test } from "node:test";
import { BOT_PERSONAS, decideBotAction } from "./bots";
import { applyAction, startHand } from "./engine";

/**
 * Owner (Dec 2026): bots raised almost every hand and went all-in all the time
 * in PLO. Before the fix ~78% of 9-handed PLO hands had an all-in (NLH 28%);
 * after it ~28% (NLH ~12%). Guard against drifting back.
 */
function allInShare(game: "PLO" | "NLH", hands: number) {
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  let withAllIn = 0;
  for (let h = 0; h < hands; h++) {
    let s = startHand(
      Array.from({ length: 9 }, (_, i) => ({
        seat: i,
        memberId: `b${i}`,
        name: BOT_PERSONAS[Math.floor(rnd() * BOT_PERSONAS.length)]!.name,
        stack: 50,
        isBot: true,
        sittingOut: false,
      })),
      { handNo: h + 1, button: h % 9, sb: 0.25, bb: 0.5, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType: game },
    );
    let allIn = false;
    for (let g = 0; s.toAct != null && s.street !== "showdown" && g < 500; g++) {
      const d = decideBotAction(s, s.toAct);
      if (d.type === "allin") allIn = true;
      s = applyAction(s, s.toAct, d.type, d.amount ?? 0);
    }
    if (allIn) withAllIn++;
  }
  return withAllIn / hands;
}

test("PLO bots don't go all-in in most hands", () => {
  const share = allInShare("PLO", 800);
  assert.ok(share < 0.4, `PLO all-in in ${(share * 100).toFixed(0)}% of hands`);
});

test("Hold'em bots don't go all-in in most hands", () => {
  const share = allInShare("NLH", 800);
  assert.ok(share < 0.2, `NLH all-in in ${(share * 100).toFixed(0)}% of hands`);
});
