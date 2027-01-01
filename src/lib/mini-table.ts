/**
 * The small live table in the lobby: what it says, and which buttons it has.
 * Only simple moves (fold, check, call). Anything else opens the full table.
 * Used by the lobby page, so no database code.
 */
export type MiniView = {
  meSeat: number | null;
  tournament?: { status: string } | null;
  seats: Array<{ seat: number; stack: number; sittingOut?: boolean }>;
  actions: Array<{ type: string; amount?: number }>;
  decision?: string | null;
  actionMsLeft?: number | null;
  hand: null | {
    street: string;
    mode?: string;
    toAct: number | null;
    pot: number;
    board: string[];
    boards?: string[][];
    runVote?: { votes: Record<string, number> } | null;
    seats: Array<{ seat: number; memberId?: string; stack: number; folded: boolean; allIn: boolean; hole: string[] }>;
  };
};

/**
 * Does a saved hand wait for this player: their turn, or their choice of how many
 * times to run the board? Votes are kept by seat number. For the table buttons
 * and for moving the lobby window to the table that needs you.
 */
export function waitsFor(state: unknown, memberId: string): boolean {
  const hand = (state ?? {}) as {
    toAct?: number | null;
    runVote?: { votes: Record<string, number> } | null;
    seats?: Array<{ seat: number; memberId?: string; folded?: boolean; hole?: unknown[] }>;
  };
  const me = hand.seats?.find((s) => s.memberId === memberId);
  if (!me) return false;
  if (hand.runVote) return !me.folded && Boolean(me.hole?.length) && !hand.runVote.votes[String(me.seat)];
  return hand.toAct === me.seat;
}

export type MiniButton =
  | { kind: "act"; type: "fold" | "check" | "call"; label: "Fold" | "Check" | "Call"; amount?: number }
  | { kind: "back"; label: "I'm back" }
  | { kind: "open"; label: "Open" };

export type Mini = {
  status: string;
  myTurn: boolean;
  /** whole seconds left on your turn */
  seconds: number | null;
  cards: string[];
  boards: string[][];
  pot: number;
  stack: number;
  buttons: MiniButton[];
};

export function miniTable(view: MiniView): Mini {
  const hand = view.hand;
  const seat = view.seats.find((s) => s.seat === view.meSeat);
  const me = hand?.seats.find((s) => s.seat === view.meSeat);
  const running = Boolean(hand && hand.street !== "waiting" && hand.street !== "showdown");
  const openFace = hand?.mode === "ofc";
  // a player sitting out is still listed in the hand, with no cards
  const dealtIn = Boolean(me && (openFace || me.hole.length));
  const base = {
    myTurn: false,
    seconds: null,
    cards: openFace ? [] : (me?.hole ?? []),
    boards: openFace || !hand ? [] : hand.boards?.length ? hand.boards : [hand.board],
    pot: openFace ? 0 : (hand?.pot ?? 0),
    stack: me?.stack ?? seat?.stack ?? 0,
  };
  const open: MiniButton = { kind: "open", label: "Open" };

  // all-in players choosing how many times to deal the rest: answered at the full table
  const vote = running ? hand?.runVote : null;
  if (vote && me && dealtIn && !me.folded && !vote.votes[String(me.seat)]) {
    return { ...base, status: "Your choice", myTurn: true, buttons: [open] };
  }
  if (running && view.meSeat != null && hand?.toAct === view.meSeat && (openFace || view.actions.length)) {
    const buttons: MiniButton[] = [];
    if (!openFace) {
      const check = view.actions.find((a) => a.type === "check");
      const call = view.actions.find((a) => a.type === "call");
      // folding when checking is free is a mistake, so a small window doesn't offer it
      if (!check && view.actions.some((a) => a.type === "fold")) buttons.push({ kind: "act", type: "fold", label: "Fold" });
      if (check) buttons.push({ kind: "act", type: "check", label: "Check" });
      else if (call) buttons.push({ kind: "act", type: "call", label: "Call", amount: call.amount });
    }
    // to raise or go all-in, open the table
    if (buttons.length < 2) buttons.push(open);
    return {
      ...base,
      status: "Your turn",
      myTurn: true,
      seconds: view.actionMsLeft == null ? null : Math.max(0, Math.ceil(view.actionMsLeft / 1000)),
      buttons,
    };
  }
  if (seat?.sittingOut && !(running && dealtIn && !me?.folded)) {
    return { ...base, status: "Sitting out", buttons: view.tournament ? [open] : [{ kind: "back", label: "I'm back" }] };
  }
  const status = !running
    ? hand?.street === "showdown"
      ? "Hand over"
      : "Waiting"
    : !me || !dealtIn
      ? "Next hand"
      : me.folded
        ? "Folded"
        : me.allIn
          ? "All-in"
          : "Playing";
  return { ...base, status, buttons: [] };
}
