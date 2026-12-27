import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAction, startHand } from "./poker/engine";

process.env.DATABASE_URL = "";

void test("My Data preflop rates use complete history and skip incomplete records", async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { historyPayload, myPreflopRates } = await import("./hand-history");
  await ensureClubSeeded();

  const memberId = `preflop_${Date.now()}`;
  await sql(
    `insert into members (id, club_id, display_name, role, chip_balance)
     values ($1, $2, $1, 'player', 10000)`,
    [memberId, DEFAULT_CLUB_ID],
  );

  async function saveHand(handNo: number, historyJson: string, net = 0) {
    const [fee] = await sql<{ id: string }>(
      `insert into hand_fees (club_id, table_id, hand_no, game_type, title, sb, bb, pot, rake)
       values ($1, $2, $3, 'NLH', 'Preflop table', 10, 20, 100, 0)
       returning id`,
      [DEFAULT_CLUB_ID, `preflop_table_${memberId}`, handNo],
    );
    await sql(
      `insert into member_fees (hand_fee_id, club_id, member_id, fee, net)
       values ($1, $2, $3, 0, $4)`,
      [fee!.id, DEFAULT_CLUB_ID, memberId, net],
    );
    await sql(
      `insert into hand_records (hand_fee_id, board, button, players_json, log_json, history_json)
       values ($1, '', 0, '[]', '[]', $2)`,
      [fee!.id, historyJson],
    );
  }

  // Complete hand: button opens, this player (SB) folds to the raise — one 3-bet chance, no 3-bet.
  const complete = startHand(
    [0, 1, 2].map((seat) => ({
      seat,
      memberId: seat === 1 ? memberId : `other_${seat}`,
      name: `P${seat}`,
      stack: 500,
      isBot: false,
      sittingOut: false,
    })),
    {
      handNo: 1,
      button: 0,
      sb: 10,
      bb: 20,
      rakePercent: 0,
      rakeCapBb: 0,
      bbjpEnabled: false,
      bbjpTrigger: "AAAKK",
      gameType: "NLH",
    },
  );
  applyAction(complete, 0, "raise", 60);
  applyAction(complete, 1, "fold");
  applyAction(complete, 2, "fold");
  assert.ok(complete.result);
  await saveHand(1, historyPayload(complete), -10);

  // Incomplete record: blinds only, complete flag false.
  const incomplete = startHand(
    [0, 1, 2].map((seat) => ({
      seat,
      memberId: seat === 1 ? memberId : `other2_${seat}`,
      name: `Q${seat}`,
      stack: 500,
      isBot: false,
      sittingOut: false,
    })),
    {
      handNo: 2,
      button: 0,
      sb: 10,
      bb: 20,
      rakePercent: 0,
      rakeCapBb: 0,
      bbjpEnabled: false,
      bbjpTrigger: "AAAKK",
      gameType: "NLH",
    },
  );
  const truncated = JSON.parse(historyPayload(incomplete)) as {
    complete: boolean;
    history: unknown[];
  };
  truncated.complete = false;
  truncated.history = truncated.history.slice(0, 2);
  await saveHand(2, JSON.stringify(truncated), 0);

  const rates = await myPreflopRates(memberId, 0);
  assert.equal(rates.hands, 1);
  assert.equal(rates.skipped, 1);
  assert.equal(rates.vpip, 0);
  assert.equal(rates.pfr, 0);
  assert.equal(rates.threeBetOpportunities, 1);
  assert.equal(rates.threeBet, 0);
});
