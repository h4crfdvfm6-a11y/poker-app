import assert from "node:assert/strict";
import { test } from "node:test";
import { BOT_PERSONAS, decideBotAction, styleForBot } from "./bots";
import { applyAction, startHand } from "./engine";

/**
 * Owner (Dec 2026): bots should bluff like real players. River bets were
 * almost never bluffs (PLO ~3-5%). Now each style has its own flop/turn/river
 * bluff rate (research: low-stakes players bluff ~15-22% of river bets,
 * strong regs ~30%, multiway pots far less; Omaha uses its own rates).
 * Guard: river bluffs exist, but stay a minority; Old Man Coffee never bluffs.
 */
function riverBluffs(game: "PLO" | "NLH", hands: number) {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  let bets = 0, bluffs = 0, omc = 0;
  for (let h = 0; h < hands; h++) {
    let s = startHand(
      Array.from({ length: 6 }, (_, i) => ({
        seat: i, memberId: `b${i}`, name: BOT_PERSONAS[Math.floor(rnd() * BOT_PERSONAS.length)]!.name,
        stack: 100, isBot: true, sittingOut: false,
      })),
      { handNo: h + 1, button: h % 6, sb: 0.5, bb: 1, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, bbjpTrigger: "AAAKK", gameType: game },
    );
    for (let g = 0; s.toAct != null && s.street !== "showdown" && g < 500; g++) {
      const seatNo = s.toAct;
      const seat = s.seats.find((x) => x.seat === seatNo)!;
      const d = decideBotAction(s, seatNo, rnd);
      if (d.bluff && styleForBot(seat.memberId, seat.name) === "omc") omc++;
      if (s.board.length === 5 && (d.type === "bet" || d.type === "raise" || d.type === "allin")) {
        bets++;
        if (d.bluff) bluffs++;
      }
      s = applyAction(s, seatNo, d.type, d.amount ?? 0);
    }
  }
  return { share: bluffs / Math.max(1, bets), omc };
}

for (const game of ["NLH", "PLO"] as const) {
  test(`${game} bots bluff some rivers, not most`, () => {
    const r = riverBluffs(game, 2500);
    assert.ok(r.share > 0.08 && r.share < 0.4, `river bluff share ${r.share}`);
    assert.equal(r.omc, 0);
  });
}
