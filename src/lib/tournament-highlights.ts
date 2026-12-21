import { sql } from "./db";
import { cardId } from "./poker/cards";
import type { EngineState } from "./poker/engine";
import { bestHand, CAT } from "./poker/eval";

export function highlights(state: EngineState) {
  const result = state.result;
  if (!result || state.street !== "showdown") return [];
  const dealt = state.seats.filter(s => s.memberId && s.hole.length && state.dealtIn.includes(s.seat));
  const showdown = state.board.length === 5 && dealt.filter(s => !s.folded).length > 1;
  return dealt.filter(s => !s.isBot).map(s => {
    const cards = s.hole.map(cardId).join(" ");
    const won = result.winners.some(w => w.seat === s.seat && w.amount > 0);
    let best = 0, loss = 0;
    if (showdown && !s.folded) {
      const { score } = bestHand(s.hole, state.board, state.gameType);
      // Match the engine's short-deck order. Pack up to five kickers in base 15.
      let category = score[0];
      if (state.gameType === "SHORT_DECK") {
        if (category === CAT.flush) category = CAT.fullHouse;
        else if (category === CAT.fullHouse) category = CAT.flush;
      }
      let rank = category;
      for (let i = 1; i <= 5; i++) rank = rank * 15 + (score[i] ?? 0);
      if (won) best = rank;
      else if (score[0] >= CAT.trips) loss = rank;
    }
    return { player: s.memberId, cards, best, loss };
  });
}

export async function saveHighlights(tableId: string, state: EngineState) {
  if (!state.endedAt) return;
  const entries = highlights(state);
  if (!entries.length) return;
  await sql(
    `insert into tournament_highlights as h
       (tournament_id, member_id, last_at, last_cards, best_score, best_cards, loss_score, loss_cards)
     select t.tournament_id, d.player, $2, d.cards, d.best, case when d.best > 0 then d.cards end,
            d.loss, case when d.loss > 0 then d.cards end
       from cash_tables t
       cross join jsonb_to_recordset($3::jsonb) as d(player text, cards text, best int, loss int)
       join tournament_entries e on e.tournament_id = t.tournament_id and e.member_id = d.player
      where t.id = $1 and t.format = 'tournament'
     on conflict (tournament_id, member_id) do update set
       last_cards = case when excluded.last_at > h.last_at then excluded.last_cards else h.last_cards end,
       last_at = greatest(h.last_at, excluded.last_at),
       best_cards = case when excluded.best_score > h.best_score then excluded.best_cards else h.best_cards end,
       best_score = greatest(h.best_score, excluded.best_score),
       loss_cards = case when excluded.loss_score > h.loss_score then excluded.loss_cards else h.loss_cards end,
       loss_score = greatest(h.loss_score, excluded.loss_score)`,
    [tableId, state.endedAt, JSON.stringify(entries)],
  );
}
