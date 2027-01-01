import { publicPot, serializeCards, type EngineState } from "./poker/engine";
import { serializeOfcCards, type OfcState } from "./poker/ofc";

/** What one viewer may see of a hand: other players' cards and ids are hidden here, on the server. */

type RuntimeState = EngineState | OfcState;

function isOfcState(state: RuntimeState | null | undefined): state is OfcState {
  return Boolean(state && typeof state === "object" && "dealRound" in state);
}

export function maskMemberId(
  memberId: string | null | undefined,
  viewerMemberId: string | null,
) {
  if (!memberId) return null;
  if (viewerMemberId && memberId === viewerMemberId) return memberId;
  return null;
}

/** An empty seat has no member. A visitor with no login is not that empty seat. */
export function isViewerSeat(
  memberId: string | null | undefined,
  viewerMemberId: string | null,
) {
  return Boolean(viewerMemberId && memberId === viewerMemberId);
}

export function maskState(state: RuntimeState | null, viewerMemberId: string | null) {
  if (!state) return null;
  if (isOfcState(state)) {
    return {
      handNo: state.handNo,
      street: state.street,
      mode: "ofc" as const,
      board: [] as string[],
      button: state.button,
      sb: 0,
      bb: state.unit,
      toAct: state.toAct,
      currentBet: 0,
      minRaise: 0,
      pot: 0,
      pots: [] as Array<{ amount: number }>,
      log: state.log.slice(-12),
      result: state.result
        ? {
            rows: state.result.rows.map((r) => {
              const seatNo =
                state.seats.find((s) => s.memberId === r.memberId)?.seat ?? -1;
              return {
                seat: seatNo,
                memberId: maskMemberId(r.memberId, viewerMemberId),
                front: r.front,
                middle: r.middle,
                back: r.back,
                fouled: r.fouled,
                fantasyNext: r.fantasyNext,
                delta: state.result!.deltas[r.memberId] || 0,
              };
            }),
          }
        : null,
      cucurucho: false,
      draft:
        state.toAct != null &&
        state.seats.some(
          (s) => s.seat === state.toAct && isViewerSeat(s.memberId, viewerMemberId),
        )
          ? serializeOfcCards(state.draft)
          : state.draft.map(() => "xx"),
      unit: state.unit,
      dealRound: state.dealRound,
      seats: state.seats.map((s) => {
        const isSelf = Boolean(viewerMemberId && s.memberId === viewerMemberId);
        const show = isSelf || !s.inFantasy || state.street === "showdown";
        const rows = {
          front: show ? serializeOfcCards(s.front) : s.front.map(() => "xx"),
          middle: show ? serializeOfcCards(s.middle) : s.middle.map(() => "xx"),
          back: show ? serializeOfcCards(s.back) : s.back.map(() => "xx"),
        };
        return {
          seat: s.seat,
          memberId: maskMemberId(s.memberId, viewerMemberId),
          name: s.name,
          stack: s.stack,
          bet: 0,
          folded: false,
          allIn: false,
          sittingOut: false,
          isBot: s.isBot,
          hole: [...rows.front, ...rows.middle, ...rows.back],
          ofc: rows,
          fouled: s.fouled,
          fantasyNext: s.fantasyNext,
        };
      }),
    };
  }
  return {
    handNo: state.handNo,
    street: state.street,
    mode: "holdem" as const,
    board: serializeCards(state.board),
    boards: state.boards?.map((board) => serializeCards(board)),
    runVote: state.runVote
      ? { deadline: state.runVote.deadline, votes: state.runVote.votes }
      : null,
    button: state.button,
    /** who straddled, while it still matters: before the flop */
    straddles: state.street === "preflop" ? (state.straddles ?? []) : [],
    sb: state.sb,
    bb: state.bb,
    toAct: state.toAct,
    currentBet: state.currentBet,
    minRaise: state.minRaise,
    pot: publicPot(state),
    pots: state.pots,
    log: state.log.slice(-12),
    result: state.result,
    cucurucho: Boolean(state.cucurucho),
    seats: state.seats.map((s) => {
      const isSelf = Boolean(viewerMemberId && s.memberId === viewerMemberId);
      const showdownShow =
        state.street === "showdown" &&
        !s.folded &&
        s.hole.length > 0 &&
        Boolean(state.result);
      const show = isSelf || showdownShow;
      return {
        seat: s.seat,
        memberId: maskMemberId(s.memberId, viewerMemberId),
        name: s.name,
        stack: s.stack,
        bet: s.bet,
        folded: s.folded,
        allIn: s.allIn,
        sittingOut: s.sittingOut,
        isBot: s.isBot,
        hole: show
          ? serializeCards(s.hole)
          : s.hole.length
            ? Array.from({ length: s.hole.length }, () => "xx")
            : [],
      };
    }),
  };
}
