import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAction, startHand, stampHistory, type EngineState } from "./poker/engine";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

/** Loaded after the setting above, so the db module never sees a deployment URL. */
async function load() {
  return import("./hand-history");
}

function table(squidAnte = 0): EngineState {
  return startHand(
    [0, 1, 2].map((seat) => ({ seat, memberId: `p${seat}`, name: `P${seat}`, stack: 500, isBot: false, sittingOut: false })),
    {
      handNo: 11,
      button: 0,
      sb: 10,
      bb: 20,
      rakePercent: 0,
      rakeCapBb: 0,
      bbjpEnabled: false,
      bbjpTrigger: "AAAKK",
      gameType: "NLH",
      squidAnte,
    } as Parameters<typeof startHand>[1],
  );
}

test("a hand is saved as complete only once it has finished", async () => {
  const { historyPayload, parseHistoryForStats } = await load();
  const state = table();
  applyAction(state, 0, "fold"); // two players still in: not finished
  assert.ok(!state.result, "not finished yet");
  assert.equal(parseHistoryForStats(historyPayload(state)).complete, false);
  applyAction(state, 1, "fold"); // one player left: the hand finishes
  assert.ok(state.result, "the hand should have finished");
  assert.equal(parseHistoryForStats(historyPayload(state)).complete, true);
});

test("a truncated record is not complete, even with its opening blinds", async () => {
  const { historyPayload, parseHistoryForStats } = await load();
  const state = table();
  stampHistory(state, 1000);
  const truncated = JSON.parse(historyPayload(state)) as { history: unknown[] };
  truncated.history = truncated.history.slice(0, 2); // blinds only
  const parsed = parseHistoryForStats(JSON.stringify(truncated));
  assert.equal(parsed.complete, false);
  assert.equal(parsed.events.length, 2);
});

test("the API keeps timestamps and squid pot, and never sends player ids", async () => {
  const { historyPayload, parseHistory } = await load();
  const state = table(5);
  stampHistory(state, 1234);
  const api = parseHistory(historyPayload(state));
  assert.equal(api.history.length, state.history!.length);
  const squidStep = api.history.find((e) => e.kind === "ante")!;
  assert.equal(squidStep.squidPot, 5);
  assert.equal(api.history[0]!.at, 1234);
  for (const step of api.history) {
    assert.equal("memberId" in step, false);
  }
});

test("an old version 2 record reads as not complete, and the API still shows its actions", async () => {
  const { parseHistory, parseHistoryForStats } = await load();
  const old = JSON.stringify({
    v: 2,
    startStacks: [],
    history: [{ n: 0, street: "preflop", seat: 1, memberId: "p1", kind: "blind", amount: 10, allIn: false, contributed: 10, pot: 10 }],
  });
  assert.equal(parseHistoryForStats(old).complete, false);
  const api = parseHistory(old);
  assert.equal(api.history.length, 1);
  assert.equal(api.history[0]!.squidPot, 0);
  assert.equal("at" in api.history[0]!, false);
});

test("unknown versions and bad JSON give nothing", async () => {
  const { parseHistory, parseHistoryForStats } = await load();
  assert.deepEqual(parseHistory("not json"), { history: [], startStacks: [] });
  assert.equal(parseHistoryForStats(JSON.stringify({ v: 9, complete: true, history: [{}] })).complete, false);
});
