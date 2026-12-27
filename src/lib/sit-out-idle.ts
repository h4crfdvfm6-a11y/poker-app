import { withTransaction } from "./db";
import type { EngineState } from "./poker/engine";
import type { OfcState } from "./poker/ofc";

type RuntimeState = EngineState | OfcState;

/** Extra fields stored on the hand JSON; not part of the engine types. */
export type HandActivity = {
  /** Humans who were to act at least once this hand. */
  facedDecision?: string[];
  /** Humans who tapped an action themselves (timeouts do not count). */
  humanActed?: string[];
  /** Set after idle sit-out has been applied for this hand, so a rejoin sticks. */
  idleSitOutApplied?: boolean;
};

type ActiveState = RuntimeState & HandActivity;

function activity(state: RuntimeState): ActiveState {
  return state as ActiveState;
}

function isOfc(state: RuntimeState): state is OfcState {
  return "dealRound" in state;
}

function pushUnique(list: string[] | undefined, id: string): string[] {
  const next = list ? [...list] : [];
  if (!next.includes(id)) next.push(id);
  return next;
}

/** Record that this seat is (or was) to act, if it is a human. */
export function noteFacedDecision(state: RuntimeState | null | undefined) {
  if (!state || state.toAct == null) return;
  const seat = state.seats.find((s) => s.seat === state.toAct);
  if (!seat?.memberId || seat.isBot) return;
  const a = activity(state);
  a.facedDecision = pushUnique(a.facedDecision, seat.memberId);
}

/** The player submitted fold/check/call/bet/raise/all-in or an OFC set. */
export function markHumanActed(state: RuntimeState, memberId: string) {
  const a = activity(state);
  a.humanActed = pushUnique(a.humanActed, memberId);
}

function dealtIn(state: RuntimeState, seat: RuntimeState["seats"][number]) {
  if (isOfc(state)) return true;
  const holdem = seat as EngineState["seats"][number];
  return holdem.hole.length > 0 || (state as EngineState).dealtIn?.includes(seat.seat);
}

/**
 * Humans who were dealt in, had a turn, and never tapped an action.
 * A walk (never faced a decision) does not sit anyone out.
 */
export function idleHumansAfterHand(state: RuntimeState | null | undefined): string[] {
  if (!state || state.street !== "showdown") return [];
  const a = activity(state);
  const faced = new Set(a.facedDecision ?? []);
  const acted = new Set(a.humanActed ?? []);
  const idle: string[] = [];
  for (const seat of state.seats) {
    if (!seat.memberId || seat.isBot) continue;
    if (!dealtIn(state, seat)) continue;
    if (acted.has(seat.memberId)) continue;
    if (!faced.has(seat.memberId)) continue;
    idle.push(seat.memberId);
  }
  return idle;
}

/**
 * After a cash-table hand: sit out humans who never acted.
 * They keep the seat and the chips. A new automatic sit-out clears
 * sat_out_at so a vacated seat cannot reuse an old cash-out timer.
 * If the player already chose to sit out, their existing timer stays.
 * Tournaments are unchanged (blinds keep posting; no sitting out).
 *
 * The table and its hand are locked while this runs (same order as leaveTable),
 * so it never writes an old copy of the hand over a leave or a top-up.
 */
export async function sitOutIdleHumans(tableId: string, state?: RuntimeState | null) {
  if (state && (state as ActiveState).idleSitOutApplied) return;
  await withTransaction(async (q) => {
    const [table] = await q<{ format: string }>(
      `select coalesce(format, 'ring') as format from cash_tables where id = $1 for update`,
      [tableId],
    );
    if (!table || table.format === "tournament") return;
    const [row] = await q<{ state_json: string; hand_no: number; phase: string }>(
      `select state_json, hand_no, phase from table_runtime where table_id = $1 for update`,
      [tableId],
    );
    if (row?.phase !== "showdown" || !row.state_json || row.state_json === "{}") return;
    const hand = JSON.parse(row.state_json) as ActiveState;
    if (hand.idleSitOutApplied) return;
    if (state && state.handNo !== hand.handNo) return;
    for (const memberId of idleHumansAfterHand(hand)) {
      await q(
        `update table_seats
         set sitting_out = true,
             sat_out_at = case when sitting_out then sat_out_at else null end
         where table_id = $1 and member_id = $2 and not is_bot and stack > 0`,
        [tableId, memberId],
      );
    }
    hand.idleSitOutApplied = true;
    await q(`update table_runtime set state_json = $2 where table_id = $1`, [tableId, JSON.stringify(hand)]);
  });
}
