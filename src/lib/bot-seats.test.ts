import assert from "node:assert/strict";
import { test } from "node:test";
import { planBotSeats } from "./bot-seats";

test("an empty table fills all but one seat", () => {
  assert.deepEqual(planBotSeats({ emptySeats: 9, botsSeated: 0, viewerWaiting: false, holdActive: false }), {
    leaveBots: 0,
    addBots: 8,
  });
});

test("a full table frees one seat by standing a bot up", () => {
  assert.deepEqual(planBotSeats({ emptySeats: 0, botsSeated: 8, viewerWaiting: false, holdActive: false }), {
    leaveBots: 1,
    addBots: 0,
  });
  assert.deepEqual(planBotSeats({ emptySeats: 0, botsSeated: 8, viewerWaiting: true, holdActive: true }), {
    leaveBots: 1,
    addBots: 0,
  });
});

test("a full table with only real players has no bot to stand up", () => {
  assert.deepEqual(planBotSeats({ emptySeats: 0, botsSeated: 0, viewerWaiting: false, holdActive: false }), {
    leaveBots: 0,
    addBots: 0,
  });
});

test("one open seat is left alone, never refilled", () => {
  assert.deepEqual(planBotSeats({ emptySeats: 1, botsSeated: 8, viewerWaiting: false, holdActive: false }), {
    leaveBots: 0,
    addBots: 0,
  });
});

test("a hold stops bots filling the seat someone is joining for", () => {
  assert.deepEqual(planBotSeats({ emptySeats: 5, botsSeated: 2, viewerWaiting: false, holdActive: true }), {
    leaveBots: 0,
    addBots: 0,
  });
});

test("a waiting viewer gets one seat kept open while the rest fill", () => {
  assert.deepEqual(planBotSeats({ emptySeats: 4, botsSeated: 3, viewerWaiting: true, holdActive: false }), {
    leaveBots: 0,
    addBots: 3,
  });
});
