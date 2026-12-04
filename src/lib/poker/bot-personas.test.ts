import assert from "node:assert/strict";
import { test } from "node:test";
import { BOT_PERSONAS, PROFILES, decideBotAction, pickBotPersona, styleForBot } from "./bots";
import { applyAction, startHand } from "./engine";
import { GAME_TYPES, isOfc, maxSeatsFor } from "./variants";

test("200 names, all different, every personality used at least 6 times", () => {
  const names = BOT_PERSONAS.map((p) => p.name);
  assert.equal(names.length, 200);
  assert.equal(new Set(names).size, names.length);
  for (const style of Object.keys(PROFILES)) {
    assert.ok(BOT_PERSONAS.filter((p) => p.style === style).length >= 6, style);
  }
  assert.ok(names.every((n) => n.length <= 12), "names fit the name plates");
  const maniac = BOT_PERSONAS.find((p) => p.style === "maniac")!.name;
  assert.equal(styleForBot("bot_x", maniac), "maniac");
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

const nameOf = (style: string) => BOT_PERSONAS.find((p) => p.style === style)!.name;
const NIT = nameOf("nit");
const MANIAC = nameOf("maniac");
const STATION = nameOf("station");
const OMC = nameOf("omc");
const NAMES = [NIT, MANIAC, STATION, nameOf("tag"), OMC, nameOf("lag")];

test("personalities really play differently (NLH, how often they play a hand)", () => {
  const played: Record<string, { hands: number; in: number }> = {};
  for (let h = 0; h < 600; h++) {
    const names = NAMES;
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
  assert.ok(vpip(MANIAC) > vpip(NIT) * 2, `maniac ${vpip(MANIAC)} vs nit ${vpip(NIT)}`);
  assert.ok(vpip(STATION) > vpip(OMC) * 2, `station ${vpip(STATION)} vs omc ${vpip(OMC)}`);
  console.log(Object.fromEntries(Object.keys(played).map((n) => [n, Math.round(vpip(n) * 100) + "%"])));
});
