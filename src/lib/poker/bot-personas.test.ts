import assert from "node:assert/strict";
import { test } from "node:test";
import { BOT_PERSONAS, PROFILES, decideBotAction, pickBotPersona, styleForBot } from "./bots";
import { applyAction, startHand } from "./engine";
import { GAME_TYPES, isOfc, maxSeatsFor } from "./variants";

test("every personality has three real-sounding names, all different", () => {
  const names = BOT_PERSONAS.map((p) => p.name);
  assert.equal(new Set(names).size, names.length);
  for (const style of Object.keys(PROFILES)) {
    assert.equal(BOT_PERSONAS.filter((p) => p.style === style).length, 3, style);
  }
  assert.equal(styleForBot("bot_x", "Ricky V."), "maniac");
  const taken = BOT_PERSONAS.slice(0, BOT_PERSONAS.length - 1).map((p) => p.name);
  assert.equal(pickBotPersona(taken).name, BOT_PERSONAS[BOT_PERSONAS.length - 1]!.name);
});

/** Named bots (every personality) play every game to the end without an illegal move. */
for (const game of GAME_TYPES.filter((g) => !isOfc(g))) {
  test(`${game}: personality bots finish 150 hands`, () => {
    const n = maxSeatsFor(game);
    for (let h = 0; h < 150; h++) {
      let s = startHand(
        Array.from({ length: n }, (_, i) => ({
          seat: i,
          memberId: `bot_${i}`,
          name: BOT_PERSONAS[(h * n + i) % BOT_PERSONAS.length]!.name,
          stack: i % 3 === 0 ? 800 : 4000,
          isBot: true,
          sittingOut: false,
        })),
        {
          handNo: h + 1,
          button: h % n,
          sb: 25,
          bb: 50,
          rakePercent: 5,
          rakeCapBb: 3,
          bbjpEnabled: false,
          bbjpTrigger: "AAAKK",
          gameType: game,
        },
      );
      for (let guard = 0; s.toAct != null && s.street !== "showdown" && guard < 500; guard++) {
        const d = decideBotAction(s, s.toAct);
        s = applyAction(s, s.toAct, d.type, d.amount ?? 0);
      }
      assert.equal(s.street, "showdown");
    }
  });
}

test("personalities really play differently (NLH, how often they play a hand)", () => {
  const played: Record<string, { hands: number; in: number }> = {};
  for (let h = 0; h < 600; h++) {
    const names = ["Brian F.", "Ricky V.", "Dave C.", "Gary H.", "Harold G.", "Marco R."];
    let s = startHand(
      names.map((name, i) => ({ seat: i, memberId: `bot_${i}`, name, stack: 5000, isBot: true, sittingOut: false })),
      { handNo: h + 1, button: h % 6, sb: 25, bb: 50, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType: "NLH" },
    );
    const entered = new Set<string>();
    for (let guard = 0; s.toAct != null && s.street === "preflop" && guard < 100; guard++) {
      const seat = s.seats.find((x) => x.seat === s.toAct)!;
      const d = decideBotAction(s, s.toAct);
      if (d.type === "call" || d.type === "raise" || d.type === "bet" || d.type === "allin") entered.add(seat.name);
      s = applyAction(s, s.toAct, d.type, d.amount ?? 0);
    }
    for (const name of names) {
      played[name] ??= { hands: 0, in: 0 };
      played[name].hands++;
      if (entered.has(name)) played[name].in++;
    }
  }
  const vpip = (n: string) => played[n]!.in / played[n]!.hands;
  // the maniac and the calling station play far more hands than the nit and Old Man Coffee
  assert.ok(vpip("Ricky V.") > vpip("Brian F.") * 2, `maniac ${vpip("Ricky V.")} vs nit ${vpip("Brian F.")}`);
  assert.ok(vpip("Dave C.") > vpip("Harold G.") * 2, `station ${vpip("Dave C.")} vs omc ${vpip("Harold G.")}`);
  console.log(Object.fromEntries(Object.keys(played).map((n) => [n, Math.round(vpip(n) * 100) + "%"])));
});
