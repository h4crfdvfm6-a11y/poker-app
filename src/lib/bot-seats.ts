/**
 * Decides how many test bots to stand up or add at a cash table, so one seat is always open.
 * Pure: no database, so it can be tested directly.
 */

export type BotSeatInput = {
  /** seats with nobody in them */
  emptySeats: number;
  /** bots currently seated */
  botsSeated: number;
  /** a real person is on this table without a seat */
  viewerWaiting: boolean;
  /** someone is joining, so bots keep off the seat for a short while */
  holdActive: boolean;
};

export type BotSeatPlan = { leaveBots: number; addBots: number };

export function planBotSeats(input: BotSeatInput): BotSeatPlan {
  // Full table: one bot stands up so a real player can sit down.
  if (input.emptySeats === 0) {
    return { leaveBots: input.botsSeated > 0 ? 1 : 0, addBots: 0 };
  }
  // Someone is joining: keep the seat free for them. Otherwise, a hold means don't fill yet.
  if (!input.viewerWaiting && input.holdActive) return { leaveBots: 0, addBots: 0 };
  // Otherwise fill every empty seat except one, which stays open.
  return { leaveBots: 0, addBots: input.emptySeats - 1 };
}
