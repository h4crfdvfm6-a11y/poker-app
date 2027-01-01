import { potLimitMaxTo, publicPot, type ActionType, type EngineState } from "./poker/engine";
import { isAllInOrFold, isPotLimit } from "./poker/variants";

/**
 * A name for the decision a player has to make now: the hand, and how many moves
 * they have in it so far. Each move makes the next name different, and what others
 * do meanwhile (somebody leaving the table) doesn't change it. Buttons send it back,
 * so a tap that arrives late (slow phone, second tap, another phone) can't act on a later turn.
 */
export function decisionKey(state: EngineState, seatNo: number): string {
  return `${state.handNo}.${(state.history ?? []).filter((e) => e.seat === seatNo).length}`;
}

/** The buttons a player gets on their turn, and how much they can bet. */

export type LegalAction = {
  type: ActionType;
  label: string;
  amount?: number;
};

export type SizingInfo = {
  kind: "bet" | "raise";
  min: number;
  max: number;
  presets: number[];
};

export function legalActions(
  state: EngineState,
  seatNo: number,
): {
  actions: LegalAction[];
  sizing: SizingInfo | null;
} {
  const seat = state.seats.find((s) => s.seat === seatNo);
  if (!seat || state.toAct !== seatNo) return { actions: [], sizing: null };
  const toCall = Math.max(0, state.currentBet - seat.bet);

  if (isAllInOrFold(state.gameType)) {
    const stackMax = seat.bet + seat.stack;
    return {
      actions: [
        { type: "fold", label: "Fold" },
        { type: "allin", label: `All-in ${stackMax}`, amount: stackMax },
      ],
      sizing: null,
    };
  }

  if (state.cucurucho) {
    const stackMax = seat.bet + seat.stack;
    if (toCall > 0) {
      const pay = Math.min(toCall, seat.stack);
      return {
        actions: [
          { type: "fold", label: "Fold" },
          {
            type: pay >= toCall ? "call" : "allin",
            label: pay >= toCall ? `Call pot ${pay}` : `All-in ${pay}`,
            amount: pay >= toCall ? seat.bet + pay : stackMax,
          },
        ],
        sizing: null,
      };
    }
    const potBet = Math.max(state.bb, publicPot(state));
    const need = Math.min(seat.stack, potBet);
    return {
      actions: [
        { type: "fold", label: "Fold" },
        {
          type: need < potBet ? "allin" : "bet",
          label: need < potBet ? `All-in ${need}` : `Pot ${need}`,
          amount: need < potBet ? stackMax : seat.bet + need,
        },
      ],
      sizing: null,
    };
  }

  const actions: LegalAction[] = [{ type: "fold", label: "Fold" }];
  if (toCall === 0) actions.push({ type: "check", label: "Check" });
  else {
    actions.push({
      type: "call",
      label: toCall >= seat.stack ? `All-in ${seat.stack}` : `Call ${toCall}`,
      amount: Math.min(toCall, seat.stack),
    });
  }

  let sizing: SizingInfo | null = null;
  const stackMax = seat.bet + seat.stack;
  const maxTo = isPotLimit(state.gameType)
    ? Math.min(stackMax, potLimitMaxTo(state, seatNo))
    : stackMax;
  const raiseClosed = state.bettingOpen === false && state.acted.includes(seatNo);
  if (seat.stack > toCall && !raiseClosed) {
    if (state.currentBet === 0) {
      const min = Math.min(maxTo, seat.bet + state.bb);
      if (min <= maxTo) {
        sizing = {
          kind: "bet",
          min,
          max: maxTo,
          presets: uniquePresets(min, maxTo, state.bb, publicPot(state)),
        };
        actions.push({ type: "bet", label: `Bet ${min}`, amount: min });
      }
    } else {
      const minTo = state.currentBet + state.minRaise;
      if (minTo <= maxTo) {
        sizing = {
          kind: "raise",
          min: minTo,
          max: maxTo,
          presets: uniquePresets(minTo, maxTo, state.bb, publicPot(state)),
        };
        actions.push({
          type: "raise",
          label: `Raise to ${minTo}`,
          amount: minTo,
        });
      }
    }
    // All-in always allowed for remaining stack (may exceed pot-limit).
    actions.push({
      type: "allin",
      label: `All-in ${stackMax}`,
      amount: stackMax,
    });
  }
  return { actions, sizing };
}

function uniquePresets(min: number, max: number, bb: number, pot: number) {
  const candidates = [
    min,
    Math.round(pot * 0.5),
    Math.round(pot * 0.75),
    pot,
    Math.round(pot * 1.5),
    min + bb * 2,
    min + bb * 4,
    max,
  ]
    .map((n) => Math.max(min, Math.min(max, Math.round(n))))
    .filter((n) => n >= min && n <= max);
  return [...new Set(candidates)].sort((a, b) => a - b).slice(0, 6);
}
