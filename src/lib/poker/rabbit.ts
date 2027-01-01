import { cardId, type Card } from "./cards";
import type { EngineState } from "./engine";

/** Only completed, uncontested hands. Work on copies: never draw from the live deck. */
export function rabbitBoards(state: EngineState): string[][] | null {
  if (state.street !== "showdown" || !state.result || !state.endedAt || state.runVote ||
      state.toAct != null || ![0, 3, 4].includes(state.board.length) ||
      state.seats.filter((s) => !s.folded && s.hole.length).length !== 1) return null;
  function finish(prefix: Card[], remaining: Card[]) {
    const board = [...prefix];
    const deck = [...remaining];
    while (board.length < 5) {
      const count = board.length === 0 ? 3 : 1;
      if (deck.length < count + 1) return null;
      deck.pop(); // same burn and pop order as the engine
      for (let i = 0; i < count; i++) board.push(deck.pop()!);
    }
    return board.map(cardId);
  }
  const first = finish(state.board, state.deck);
  if (!first) return null;
  if (!state.doubleBoard) return [first];
  const second = finish(state.boards?.[1] ?? [], state.secondDeck ?? []);
  return second ? [first, second] : null;
}
