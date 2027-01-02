"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  playSound,
  listenForSoundUnlock,
  unlockSounds,
  setSoundsMuted,
  soundForAction,
  soundsMuted,
} from "@/lib/sounds";
import { AVATAR_GLYPH } from "@/lib/cosmetics";
import { avatarSrc, defaultAvatar, sized } from "@/lib/looks";
import { StraddleTag } from "./straddle-tag";
import "./table-skin.css";
import "./table-inputs.css";
import { betAt, betName, betPosition, betSteps } from "@/lib/bet-slider";
import { MinimumVpipNotice } from "./minimum-vpip-notice";
import { LeaveAsk } from "./leave-ask";
import {
  betPoint,
  dealerPoint,
  demoView,
  potStacks,
  seatPoint,
} from "./table-layout";
import { CHIP_SIGN, gbp, plainChips } from "@/lib/money";
import { potBetTo, potView } from "@/lib/pot-view";

import { JackpotBurst } from "./jackpot-burst";
import { ConnectionNotice, netFetch } from "./connection";
import { returnWords, ruleWords } from "@/lib/table-rules";
import { TableMenu } from "./table-menu";
import { avatarFor, chipAsset, OfcBoard, type OfcRow, PlayingCard, SKIN_VARS, SUITS, type TableView } from "./table-parts";

export default function TablePage() {
  const params = useParams<{ id: string }>();
  const tableId = params.id;
  const router = useRouter();
  const isDemo = tableId === "demo";
  const [view, setView] = useState<TableView | null>(null);
  const [error, setError] = useState("");
  const [buyIn, setBuyIn] = useState("");
  const [raiseTo, setRaiseTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuSection, setMenuSection] = useState("seat");
  const [notice, setNotice] = useState("");

  useEffect(() => listenForSoundUnlock(), []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  const [emojis, setEmojis] = useState<string[]>([
    "😂",
    "😎",
    "🔥",
    "😱",
    "👏",
    "❤️",
    "😭",
    "🤔",
    "🎉",
  ]);
  const [reactions, setReactions] = useState<
    Array<{ id: string; seat: number; emoji: string }>
  >([]);
  const lastPremium = useRef<string | null>(null);
  const lastHandNo = useRef<number | null>(null);
  const lastWinHandNo = useRef<number | null>(null);
  const prevView = useRef<TableView | null>(null);
  const clockKey = useRef<string>("");
  const [deadline, setDeadline] = useState<number | null>(null);
  // avatars the players here chose (seat → id) and yours
  const [avatars, setAvatars] = useState<{
    bySeat: Record<string, string>;
    mine: string | null;
  }>({
    bySeat: {},
    mine: null,
  });
  const [now, setNow] = useState(() => Date.now());
  // pre-actions before your turn (like GG): CHECK / FOLD, CHECK, or CALL the amount shown
  const [preAction, setPreAction] = useState<null | {
    hand: number;
    kind: "checkfold" | "check" | "call";
    /** CALL: the amount to call when it was ticked (a raise cancels it) */
    amount: number;
  }>(null);
  const preFired = useRef("");
  // add chips at the table (menu → Seat)
  const [addAmt, setAddAmt] = useState("");
  // the buy-in box is filled with the table minimum once; after that it's yours to type
  const buyInFilled = useRef(false);
  const returnNeed = useRef(0);
  // the bet amount starts at the minimum for every new decision
  const decisionKey = useRef("");
  // the "you were taken off the table" message is shown once
  const leftShown = useRef("");
  // connection: one table request at a time; "Reconnecting…" after 3 s without an answer
  const loading = useRef(false);
  const lastOk = useRef(Date.now());
  const [connLost, setConnLost] = useState(false);
  const [myTables, setMyTables] = useState<Array<{ id: string; title: string; yourTurn: boolean }>>([]);

  const [askLeave, setAskLeave] = useState(false);

  const load = useCallback(async () => {
    if (isDemo) {
      const q = new URLSearchParams(window.location.search);
      const n = Number(q.get("players")) || 6;
      setView(demoView(n, Number(q.get("cards")) || 2, Number(q.get("button") ?? 2)) as unknown as TableView);
      setRaiseTo((prev) => prev || "100");
      return;
    }
    if (loading.current) return;
    loading.current = true;
    let res: Response;
    let json;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        res = await fetch(`/api/table/${tableId}`, { cache: "no-store", signal: ctrl.signal });
        json = await res.json();
      } finally {
        clearTimeout(timer);
      }
    } catch {
      if (Date.now() - lastOk.current > 3000) setConnLost(true);
      return;
    } finally {
      loading.current = false;
    }
    lastOk.current = Date.now();
    setConnLost(false);
    if (!res.ok) {
      setError(json.error || "Failed to load table");
      return;
    }
    setView(json);
    if (Array.isArray(json.myTables)) setMyTables(json.myTables);
    if (!buyInFilled.current && json.table) {
      buyInFilled.current = true;
      setBuyIn(String(json.table.buyinMin));
    }
    // back soon after leaving with a win: fill in what you need to sit down again
    const need = json.returnStack?.need ?? 0;
    if (need !== returnNeed.current) {
      returnNeed.current = need;
      if (need) setBuyIn(String(need));
    }
    if (json.sizing) {
      const key = `${json.hand?.handNo}:${json.hand?.street}:${json.hand?.currentBet}:${json.hand?.toAct}`;
      const fresh = key !== decisionKey.current;
      decisionKey.current = key;
      setRaiseTo((prev) => {
        const n = Number(prev);
        if (fresh || !prev || n < json.sizing.min || n > json.sizing.max) {
          return String(json.sizing.min);
        }
        return prev;
      });
    }
    if (json.leftReason && leftShown.current !== json.leftReason) {
      leftShown.current = json.leftReason;
      const why = String(json.leftReason).split("@")[0];
      setError(
        why === "vpip"
          ? "You left because your VPIP stayed below this table’s minimum after the warning. Your chips are back in your club balance."
          : why === "away"
          ? "You were taken off the table because the app was closed or in the background for 3 minutes. Your chips are back in your club balance."
          : why === "sitout"
            ? "You were taken off the table after sitting out for too long. Your chips are back in your club balance."
            : why === "ended"
              ? "This table has reached its end time. Your chips are back in your club balance."
              : "You left this table (you went to the lobby or another table). Your chips are back in your club balance.",
      );
    }
  }, [tableId, isDemo]);

  useEffect(() => {
    setMuted(soundsMuted());
    void load();
    if (isDemo) return;
    const t = setInterval(() => void load(), 1200);
    const r = setInterval(() => {
      void fetch(`/api/table/${tableId}/react`)
        .then((res) => res.json())
        .then((json) => {
          if (json.reactions) setReactions(json.reactions);
          if (json.emojis) setEmojis(json.emojis);
        })
        .catch(() => undefined);
    }, 900);
    // back online or back in the app: refresh at once instead of waiting for the next tick
    const now = () => void load();
    const onShow = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("online", now);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearInterval(t);
      clearInterval(r);
      window.removeEventListener("online", now);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [load, tableId, isDemo]);

  const loadAvatars = useCallback(async () => {
    if (isDemo) return;
    const res = await fetch(`/api/table/${tableId}/avatars`, {
      cache: "no-store",
    }).catch(() => null);
    const json = res?.ok ? await res.json().catch(() => null) : null;
    if (json)
      setAvatars({ bySeat: json.bySeat ?? {}, mine: json.mine ?? null });
  }, [tableId, isDemo]);

  useEffect(() => {
    void loadAvatars();
    if (isDemo) return;
    const t = setInterval(() => void loadAvatars(), 5000);
    return () => clearInterval(t);
  }, [loadAvatars, isDemo]);

  /** choose your avatar: everyone at the table sees it */
  async function pickAvatar(id: string) {
    if (isDemo) {
      setError("Demo table — actions are switched off.");
      return;
    }
    setAvatars((a) => ({ ...a, mine: id }));
    const res = await fetch("/api/me/avatar", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ avatar: id }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setError(json.error || "Could not change avatar");
    }
    await loadAvatars();
  }

  useEffect(() => {
    if (!view?.handStrength?.premium) return;
    const key = `${view.hand?.handNo}-${view.handStrength.premium}`;
    if (lastPremium.current === key) return;
    lastPremium.current = key;
    playSound("premium");
  }, [view?.handStrength, view?.hand?.handNo]);

  useEffect(() => {
    const handNo = view?.hand?.handNo ?? null;
    if (handNo != null && lastHandNo.current !== handNo) {
      if (lastHandNo.current != null) {
        playSound("deal");
        // Bomb pot (and Cucurucho): everyone's ante goes in and the flop is
        // dealt straight away, so play the chips going in and the flop too.
        if (view?.hand?.mode !== "ofc" && (view?.hand?.board?.length ?? 0) > 0) {
          setTimeout(() => playSound("collect"), 350);
          setTimeout(() => playSound("turn"), 800);
        }
      }
      lastHandNo.current = handNo;
    }
    if (
      view?.hand?.result &&
      handNo != null &&
      lastWinHandNo.current !== handNo
    ) {
      lastWinHandNo.current = handNo;
      playSound("win");
    }
  }, [view?.hand?.handNo, view?.hand?.result]);

  // Sounds for everyone's moves (like the original table): chips for calls,
  // bets and raises, a knock for a check, a card flick for a fold or new card.
  useEffect(() => {
    const prev = prevView.current;
    prevView.current = view;
    const a = prev?.hand;
    const b = view?.hand;
    if (!a || !b || a.handNo !== b.handNo || b.mode === "ofc") return;
    if (b.board.length > a.board.length) {
      playSound("turn");
      if (b.pot > a.pot) setTimeout(() => playSound("collect"), 120);
      return;
    }
    let played = false;
    for (const s of b.seats) {
      if (s.seat === view?.meSeat) continue; // your own move already made its sound
      const before = a.seats.find((x) => x.seat === s.seat);
      if (!before) continue;
      if (s.folded && !before.folded) {
        playSound("fold");
        played = true;
      } else if (s.bet > before.bet) {
        playSound(s.allIn ? "allin" : s.bet > a.currentBet ? "raise" : "call");
        played = true;
      }
    }
    // the player to act passed without betting or folding: a check
    if (
      !played &&
      a.toAct != null &&
      a.toAct !== b.toAct &&
      a.toAct !== view?.meSeat
    ) {
      const was = b.seats.find((x) => x.seat === a.toAct);
      const before = a.seats.find((x) => x.seat === a.toAct);
      if (was && before && !was.folded && was.bet === before.bet)
        playSound("check");
    }
  }, [view]);

  // 30-second turn clock (ring around the name box of the player to act)
  useEffect(() => {
    const h = view?.hand;
    const live =
      h &&
      h.toAct != null &&
      h.street !== "showdown" &&
      h.street !== "waiting" &&
      !h.result;
    if (!h || !live) {
      clockKey.current = "";
      setDeadline(null);
      return;
    }
    const key = `${h.handNo}:${h.street}:${h.toAct}:${h.currentBet}`;
    if (key !== clockKey.current) {
      clockKey.current = key;
      setDeadline(Date.now() + (view?.actionMsLeft ?? 15_000));
    } else if (view?.actionMsLeft != null) {
      setDeadline(Date.now() + view.actionMsLeft);
    }
  }, [view]);

  useEffect(() => {
    if (deadline == null) return;
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, [deadline]);

  useEffect(() => {
    if (!view?.rebuy?.offered) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [view?.rebuy?.offered]);

  // Nobody is to act during the run choice, so the turn clock is stopped.
  // Keep the seconds moving until the choice closes.
  const runChoiceOpen = Boolean(view?.hand?.runVote);
  useEffect(() => {
    if (!runChoiceOpen) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [runChoiceOpen]);

  const seated = view?.meSeat != null;
  const betweenHands =
    !view?.hand ||
    view.hand.street === "waiting" ||
    view.hand.street === "showdown";
  const canLeave = seated;
  const leaveAsks = seated && !isDemo && view?.tournament?.status !== "finished";
  const canSit = !seated && (betweenHands || Boolean(view?.botFill));

  const buyInLeast = view?.returnStack?.need ?? view?.table.buyinMin ?? 0;
  // the chips you left with can include part of a chip
  const wholeBuyIn = Number.isInteger(buyInLeast);

  async function sit(seat: number) {
    if (isDemo) {
      setError("Demo table — actions are switched off.");
      return;
    }
    setBusy(true);
    setError("");
    const res = await netFetch(`/api/table/${tableId}/sit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ seat, buyIn: Number(buyIn) }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Could not sit");
      return;
    }
    setView(json);
  }

  async function leave() {
    if (isDemo) {
      setError("Demo table — actions are switched off.");
      return;
    }
    setBusy(true);
    setError("");
    const res = await netFetch(`/api/table/${tableId}/leave`, { method: "POST" });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Could not leave");
      return;
    }
    router.push("/lobby");
  }

  async function goToLobby() {
    // Seats stay, and the lobby shows this table in a small window. Leave is a separate choice.
    router.push("/lobby");
  }

  async function act(type: string, amount?: number) {
    if (isDemo) {
      setError("Demo table — actions are switched off.");
      return;
    }
    setBusy(true);
    setError("");
    playSound(soundForAction(type));
    const res = await netFetch(`/api/table/${tableId}/action`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // the turn on screen, so a late tap can't land on a later one
      body: JSON.stringify({ type, amount, decision: view?.decision ?? undefined }),
    });
    const json = await res.json();
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Action failed");
      return;
    }
    setView(json);
  }

  /** choose which of your cards everyone sees after the hand */
  async function showCards(cards: string[]) {
    if (isDemo) return;
    setBusy(true);
    setError("");
    const res = await netFetch(`/api/table/${tableId}/show`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // the hand you're looking at, so a late tap can't land on the next hand
      body: JSON.stringify({ cards, handNo: view?.hand?.handNo }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Could not show cards");
      return;
    }
    await load();
  }

  /** tick / untick Straddle or Mississippi (applies from the next hand) */
  async function setStraddleTick(flags: {
    straddle?: boolean;
    mississippi?: boolean;
  }) {
    if (isDemo) return;
    setBusy(true);
    setError("");
    const res = await netFetch(`/api/table/${tableId}/straddle`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(flags),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Could not change straddle");
      return;
    }
    await load();
  }

  /** sit out from the next hand, or come back */
  async function setSitOut(out: boolean) {
    if (isDemo) {
      setError("Demo table — actions are switched off.");
      return;
    }
    setBusy(true);
    setError("");
    const res = await netFetch(`/api/table/${tableId}/sitout`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ out }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Could not change sit out");
      return;
    }
    await load();
  }

  async function testSound() {
    setMuted(false);
    setSoundsMuted(false);
    if (await unlockSounds()) {
      playSound("bet");
      setNotice("Sound is on.");
    } else {
      setNotice("Tap Test sound again to enable audio.");
    }
  }

  async function rebuy(decline = false) {
    if (isDemo || !view?.hand) return;
    setBusy(true);
    setError("");
    try {
      const res = await netFetch(`/api/table/${tableId}/rebuy`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handNo: view.hand.handNo, decline }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not rebuy");
      setNotice(
        decline
          ? "Rebuy declined."
          : "Rebuy complete. You keep your seat for the next hand.",
      );
      await load();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not rebuy");
    } finally {
      setBusy(false);
    }
  }

  /** add chips to your stack: straight away between hands, otherwise before the next deal */
  async function addChips() {
    if (isDemo) {
      setError("Demo table — actions are switched off.");
      return;
    }
    setBusy(true);
    setError("");
    const res = await netFetch(`/api/table/${tableId}/addon`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount: Number(addAmt) }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(json.error || "Could not add chips");
      return;
    }
    setAddAmt("");
    setNotice(
      json.added
        ? "Chips added to your stack."
        : "Chips will be added before the next hand.",
    );
    // back to the table
    setMenuOpen(false);
    await load();
  }

  async function submitOfc(placements: { cardIndex: number; row: OfcRow }[], discardIndex: number | number[] | null) {
    setBusy(true);
    setError("");
    try {
      const res = await netFetch(`/api/table/${tableId}/action`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "ofc_set", placements, discardIndex,
          handNo: view?.hand?.handNo, dealRound: view?.hand?.dealRound,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not set OFC cards");
      setView(json);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not set OFC cards");
    } finally {
      setBusy(false);
    }
  }

  async function react(emoji: string) {
    if (isDemo) {
      setError("Demo table — actions are switched off.");
      return;
    }
    playSound("react");
    const res = await fetch(`/api/table/${tableId}/react`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ emoji }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "Reaction failed");
      return;
    }
    setReactions(json.reactions || []);
    if (json.emojis) setEmojis(json.emojis);
  }

  // when your turn comes with a pre-action ticked, do it (or untick it if it no longer fits)
  useEffect(() => {
    if (preAction == null) return;
    const h = view?.hand;
    if (!h || h.handNo !== preAction.hand) {
      setPreAction(null);
      return;
    }
    const mine = h.seats.find((s) => s.seat === view?.meSeat);
    if (!mine || mine.folded || mine.allIn) {
      setPreAction(null);
      return;
    }
    if (h.toAct !== view?.meSeat || !view?.actions.length || busy) return;
    const key = `${h.handNo}:${h.street}:${h.currentBet}`;
    if (preFired.current === key) return;
    preFired.current = key;
    const pick = preAction;
    setPreAction(null);
    const canCheck = view.actions.some((a) => a.type === "check");
    const call = view.actions.find((a) => a.type === "call");
    if (pick.kind === "checkfold") {
      void act(canCheck ? "check" : "fold");
    } else if (pick.kind === "check") {
      if (canCheck) void act("check"); // someone bet: leave the decision to you
    } else if (canCheck) {
      void act("check");
    } else if (call && (call.amount ?? 0) <= pick.amount) {
      void act("call", call.amount);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, preAction, busy]);

  if (!view) {
    return (
      <main className="cs-room" style={SKIN_VARS}>
        <div className="cs-toast">Loading table…</div>
      </main>
    );
  }

  const hand = view.hand;
  const handSeats = hand?.seats ?? [];

  // turn clock: ring around the name box of the player to act
  const clockLeft = deadline != null ? Math.max(0, deadline - now) : null;
  const clockFor = (seatNo: number | null | undefined) =>
    clockLeft != null && seatNo != null && hand?.toAct === seatNo
      ? {
          className: "turn-clock",
          style: {
            "--turn-progress": Math.min(
              1,
              clockLeft / (view.actionTotalMs || 15_000),
            ),
          } as CSSProperties,
          badge: (
            <span
              className={`turn-seconds ${view.timeBankInUse ? "bank" : ""}`}
            >
              {view.timeBankInUse ? "⏱" : ""}
              {Math.ceil(clockLeft / 1000)}
            </span>
          ),
        }
      : { className: "", style: undefined, badge: null };

  // gold blink: premium starting hand, or the cards making a pair or better with the board
  const strength = view.handStrength;
  // gold flash only for big hands: straight, flush, full house, quads, straight / royal flush
  const bigHand = /STRAIGHT|FLUSH|FULL HOUSE|FOUR/.test(strength?.label ?? "");
  const madeCards = new Set(strength?.made && bigHand ? (strength.madeCards ?? []) : []);
  const preflopPremium = false;
  const madeLabel =
    strength?.made && (hand?.board.length ?? 0) >= 3 ? strength.label : null;
  const isTournament =
    view.table.format === "tournament" || Boolean(view.tournament);
  const tournamentDone = view.tournament?.status === "finished";
  const iWon =
    tournamentDone &&
    view.tournament?.winnerMemberId &&
    view.tournament.winnerMemberId === view.meMemberId;

  const seatCount = Math.max(2, view.seats.length);
  const dense = seatCount >= 7;
  const baseSeat = view.meSeat ?? 0;
  const slotOf = (seatNo: number) =>
    (seatNo - baseSeat + seatCount) % seatCount;

  const me = handSeats.find((s) => s.seat === view.meSeat);
  // once the whole hand is finished (not when you fold) you can show 1, 2 or all your cards
  const shownSet = new Set(me?.shown ?? []);
  const canShow =
    !isDemo &&
    hand?.mode !== "ofc" &&
    Boolean(me?.hole?.length) &&
    !me!.hole.includes("xx") &&
    hand?.street === "showdown";
  const toggleShow = (c: string) =>
    void showCards(
      shownSet.has(c) ? [...shownSet].filter((x) => x !== c) : [...shownSet, c],
    );
  const meSeatInfo = view.seats.find((s) => s.seat === view.meSeat);
  // sitting out (cash tables): you're dealt in again from the next hand after "I'm back"
  const meSittingOut = Boolean(meSeatInfo?.sittingOut);
  const pot = potView(hand?.pot ?? 0, handSeats.map((s) => s.bet));
  const myTurn =
    seated && hand?.toAct === view.meSeat && view.actions.length > 0;
  // you're in this hand, it isn't your turn yet, and betting is still going on
  const preEligible =
    seated &&
    !isDemo &&
    !myTurn &&
    hand?.mode !== "ofc" &&
    !hand?.result &&
    hand?.street !== "waiting" &&
    hand?.street !== "showdown" &&
    hand?.toAct != null &&
    Boolean(me?.hole?.length) &&
    !me?.folded &&
    !me?.allIn;
  const occupied = view.seats.filter((s) => !s.empty).length;
  // add chips: cash tables, up to the table maximum
  const myStackNow = me?.stack ?? meSeatInfo?.stack ?? 0;
  const addRoom = Math.max(0, Math.floor(view.table.buyinMax - myStackNow));
  const canAddChips = seated && !isTournament && !isDemo;
  const rebuySeconds = Math.max(
    0,
    Math.ceil(((view.rebuy?.deadline ?? 0) - now) / 1000),
  );
  const busted =
    canAddChips && myStackNow <= 0 && !me?.hole?.length && !view.addonPending;
  const winners = hand?.result?.winners ?? [];
  const winnerOf = (seatNo: number) => winners.find((w) => w.seat === seatNo);
  const reactionOf = (seatNo: number) =>
    reactions.find((r) => r.seat === seatNo);

  const foldAction = view.actions.find((a) => a.type === "fold");
  const checkAction = view.actions.find((a) => a.type === "check");
  const callAction = view.actions.find((a) => a.type === "call");
  const allinAction = view.actions.find((a) => a.type === "allin");
  // no slider (All-in or Fold, Cucurucho, short stack): the 4th button is the one bet allowed
  const fixedBet = view.sizing ? undefined : (allinAction ?? view.actions.find((a) => a.type === "bet"));
  const sizing = view.sizing;
  const raiseValue = sizing
    ? Math.min(sizing.max, Math.max(sizing.min, Number(raiseTo || sizing.min)))
    : 0;
  const raiseStep = Math.max(1, Math.floor(view.table.bb / 2));
  const toCall = Math.max(0, (hand?.currentBet ?? 0) - (me?.bet ?? 0));
  const presetValue = (frac: number) => {
    if (!sizing) return 0;
    const target = potBetTo(frac, pot.total, hand?.currentBet ?? 0, me?.bet ?? 0);
    return Math.min(sizing.max, Math.max(sizing.min, target));
  };
  const canSize = Boolean(sizing && myTurn && !busy);
  const betLabel = sizing ? betName(raiseValue, sizing.max, allinAction?.amount, sizing.kind) : "RAISE TO";
  const nudge = (dir: 1 | -1) => {
    if (!sizing) return;
    setRaiseTo(
      String(
        Math.min(
          sizing.max,
          Math.max(sizing.min, raiseValue + dir * raiseStep * 2),
        ),
      ),
    );
  };

  const heroAvatar =
    AVATAR_GLYPH[view.cosmetics?.avatar || ""] &&
    view.cosmetics?.avatar !== "avatar_default"
      ? AVATAR_GLYPH[view.cosmetics!.avatar]
      : "😎";
  void heroAvatar;
  // pre-actions: a gold ring marks the one chosen for this hand (a CALL tick is undone when the amount to call changes)
  const preTicked = (kind: "checkfold" | "check" | "call") =>
    preAction != null &&
    preAction.hand === hand?.handNo &&
    preAction.kind === kind &&
    (kind !== "call" || preAction.amount === toCall);
  const togglePre = (kind: "checkfold" | "check" | "call") =>
    setPreAction(
      preTicked(kind) || hand == null ? null : { hand: hand.handNo, kind, amount: toCall },
    );
  const PRE_ON: CSSProperties = { boxShadow: "0 0 0 3px #ffd34d", color: "#ffd34d" };
  // cash tables: the chip sign; tournament tables: plain chip numbers
  const fmt = (n: number) => (view.table.format === "tournament" ? plainChips(n) : gbp(n));
  // Bounty Hunters: the bounty (club chips) on a player's head, shown above their picture
  const bountyFor = (memberId: string | null | undefined) =>
    memberId && view.tourneyInfo?.bountyPct ? view.tourneyInfo.bounties?.[memberId] : undefined;

  return (
    <main className={`cs-room${isTournament ? " is-tourney" : ""}`} style={SKIN_VARS}>
      <div className="cs-status-bar" aria-hidden="true" />
      {/* ---------- HUD ---------- */}
      <div className="cs-hud">
        <div className="cs-hud-group">
          <button
            type="button"
            className="cs-hud-btn"
            aria-label="Menu"
            onClick={() => setMenuOpen(true)}
          >
            ☰
          </button>
          <button
            type="button"
            className="cs-hud-btn"
            onClick={() => {
              setMenuSection("seat");
              setMenuOpen(true);
            }}
          >
            👥 {occupied} / {view.seats.length}
          </button>
          {canAddChips || (seated && isTournament && view.rebuy?.enabled) ? (
            <button
              type="button"
              className="cs-hud-btn"
              onClick={() => {
                setMenuSection("seat");
                setMenuOpen(true);
              }}
            >
              {isTournament ? "Rebuy" : "+ Chips"}
            </button>
          ) : null}
        </div>
        {myTables.length > 1 ? (
          <div className="cs-table-switch" role="navigation" aria-label="Your tables">
            {myTables.map((table) => (
              <button
                key={table.id}
                type="button"
                className={`cs-hud-btn${table.yourTurn && table.id !== tableId ? " turn" : ""}`}
                aria-current={table.id === tableId ? "page" : undefined}
                onClick={() => {
                  if (table.id !== tableId) router.push(`/table/${table.id}`);
                }}
              >
                {table.yourTurn && table.id !== tableId ? "Your turn · " : ""}
                {table.title}
              </button>
            ))}
          </div>
        ) : null}
        <div className="cs-hud-group">
          <button type="button" className="cs-hud-btn" aria-label="Lobby" onClick={() => void goToLobby()}>
            ⌂ Lobby
          </button>
          <button
            type="button"
            className="cs-hud-btn"
            aria-label={muted ? "Unmute" : "Mute"}
            onClick={() => {
              const next = !muted;
              setMuted(next);
              setSoundsMuted(next);
            }}
          >
            {muted ? "🔇" : "🔊"}
          </button>
        </div>
      </div>

      {isTournament || view.table.bbjpEnabled ? (
        <div className="cs-corner-info">
          {isTournament ? (
            <>
              Level <b>{view.tournament?.blindLevel ?? 1}</b>
              <br />
              Prize {gbp(view.tournament?.prizePool ?? 0)}
              {view.tournament?.paused ? (
                <>
                  <br />
                  <b>PAUSED</b>
                </>
              ) : null}
              {view.rebuyWaiting ? (
                <>
                  <br />
                  Rebuy decision…
                </>
              ) : null}
            </>
          ) : (
            <>
              BBJP
              <br />
              {/* the losing hand needed now (ladder), above the jackpot amount */}
              {view.bbjp.minimumHand || view.bbjp.trigger ? (
                <>
                  <span className="cs-bbjp-hand">
                    {view.bbjp.minimumHand || view.bbjp.trigger}
                  </span>
                  <br />
                </>
              ) : null}
              <b>{gbp(view.bbjp.balance)}</b>
            </>
          )}
        </div>
      ) : null}

      {error ? (
        <button
          type="button"
          className="cs-toast error"
          onClick={() => setError("")}
        >
          {error}
        </button>
      ) : notice ? (
        <button
          type="button"
          className="cs-toast"
          onClick={() => setNotice("")}
        >
          {notice}
        </button>
      ) : tournamentDone ? (
        <div className="cs-toast">
          {iWon ? "🏆 You won the tournament!" : "Tournament finished"} · Prize{" "}
          {gbp(view.tournament?.prizePool ?? 0)}
        </div>
      ) : null}

      {view.rebuy?.offered && rebuySeconds > 0 ? (
        <div className="cs-rebuy-offer" role="status">
          <b>Rebuy · {rebuySeconds}s</b>
          <span>
            {gbp(view.rebuy.cost)} club chips → {plainChips(view.rebuy.chips)}{" "}
            tournament chips
          </span>
          <div className="cs-sheet-row">
            <button
              type="button"
              className="cs-sheet-btn"
              disabled={busy || !view.rebuy.canRebuy}
              onClick={() => void rebuy()}
            >
              Rebuy now
            </button>
            <button
              type="button"
              className="cs-sheet-btn"
              disabled={busy}
              onClick={() => void rebuy(true)}
            >
              No thanks
            </button>
          </div>
          {view.rebuy.reason ? <span>{view.rebuy.reason}</span> : null}
        </div>
      ) : null}

      {/* ---------- table ---------- */}
      <div className="cs-table" hidden={hand?.mode === "ofc"}>
        <div className="cs-rail">
          <div className="cs-felt" />
        </div>

        {hand && view.seats.some((s) => s.seat === hand.button && !s.empty) ? (
          <div
            className="cs-dealer-puck"
            style={{
              left: dealerPoint(slotOf(hand.button), seatCount).left,
              top: `${dealerPoint(slotOf(hand.button), seatCount).top}%`,
            }}
            role="img"
            aria-label={`Dealer: ${hand.button === view.meSeat ? "You" : view.seats.find((s) => s.seat === hand.button)?.name}`}
            title="Dealer button"
          >
            D
          </div>
        ) : null}

        {/* centre column: pot, board, chips, info — stacked so nothing overlaps */}
        <div className="cs-center">
          <div className="cs-pot-box">
            TOTAL POT <b>{fmt(pot.total)}</b>
          </div>
          {view.bombHandsLeft != null ? (
            <div className="cs-info">
              {view.bombHandsLeft === 0 ? "Bomb pot" : `Bomb pot in ${view.bombHandsLeft}`}
            </div>
          ) : null}
          <div className="cs-board">
            {(hand?.board ?? []).map((c, i) => (
              <PlayingCard
                key={`${c}-${i}`}
                card={c}
                blink={madeCards.has(c)}
              />
            ))}
          </div>
          {(hand?.boards ?? []).slice(1).filter((board) => board.length).map((board, i) => (
            <div className="cs-board" key={`board-${i + 2}`}>
              {board.map((c, j) => (
                <PlayingCard key={`${c}-${j}`} card={c} blink={false} />
              ))}
            </div>
          ))}
          {pot.middle ? (
            <>
              <div className="cs-chips">
                {potStacks(pot.middle, view.table.bb).map((st, i) => (
                  <div
                    key={i}
                    className="cs-vstack"
                    style={
                      {
                        "--chip": chipAsset(st.color),
                      } as CSSProperties
                    }
                  >
                    {Array.from({ length: st.count }, (_, k) => (
                      <i key={k} style={{ bottom: `${k * 9}%` }} />
                    ))}
                  </div>
                ))}
              </div>
              <div className="cs-chip-count">{fmt(pot.middle)}</div>
            </>
          ) : null}
          {isTournament && view.tourneyInfo ? (
            <div className="cs-tourney-info">
              <div className="t-title">
                {view.tourneyInfo.title} · {view.table.gameType || "NLH"}
              </div>
              <div>
                Blinds{" "}
                <b>
                  {plainChips(view.table.sb)} | {plainChips(view.table.bb)}
                </b>{" "}
                {view.tourneyInfo.paused
                  ? "[paused]"
                  : view.tourneyInfo.nextLevelInSec != null
                    ? `[in ${Math.max(1, Math.ceil(view.tourneyInfo.nextLevelInSec / 60))}min]`
                    : ""}
              </div>
              <div>
                Places Paid <b>{view.tourneyInfo.placesPaid}</b>
              </div>
              <div>
                Average Stack <b>{plainChips(view.tourneyInfo.averageStack)}</b>
              </div>
              {view.tourneyInfo.myRank != null ? (
                <div>
                  My Rank{" "}
                  <b>
                    {view.tourneyInfo.myRank} / {view.tourneyInfo.playersLeft}
                  </b>
                </div>
              ) : (
                <div>
                  Players <b>{view.tourneyInfo.playersLeft} / {view.tourneyInfo.entries}</b>
                </div>
              )}
            </div>
          ) : null}
          <div className="cs-info">
            Blinds{" "}
            <b>
              {fmt(view.table.sb)} / {fmt(view.table.bb)}
            </b>{" "}
            · {view.table.gameType || "NLH"}
            {isTournament ? (
              <>
                <br />
                Blinds up every <b>{view.tournament?.blindMinutes ?? "—"}m</b>
              </>
            ) : null}
            {view.squid ? (
              <>
                <br />
                Squid pot <b>{fmt(view.squid.pot)}</b> · first to{" "}
                {view.squid.target}
              </>
            ) : null}
            {view.table.cucuruchoEnabled ? (
              <>
                <br />
                {hand?.cucurucho ? <b>Cucurucho hand</b> : "Cucurucho"} ·{" "}
                {view.table.cucuruchoAnteBb || 5}BB
              </>
            ) : null}
          </div>
        </div>

        {/* other players and empty seats, spread evenly around the oval */}
        {view.seats.map((seat) => {
          if (seated && seat.seat === view.meSeat) return null;
          const p = seatPoint(slotOf(seat.seat), seatCount);
          const style = { left: p.left, top: `${p.y}%` };
          const live = handSeats.find((s) => s.seat === seat.seat);
          const win = winnerOf(seat.seat);
          const rx = reactionOf(seat.seat);

          if (seat.empty) {
            const canTake = !busy && !isTournament && canSit;
            return (
              <div
                key={seat.seat}
                className={`cs-seat ${dense ? "dense" : ""}`}
                style={style}
              >
                <button
                  type="button"
                  className="cs-empty-seat"
                  disabled={!canTake}
                  onClick={() => sit(seat.seat)}
                >
                  {canTake ? "SIT" : "EMPTY"}
                </button>
              </div>
            );
          }

          return (
            <div
              key={seat.seat}
              className={`cs-seat ${p.side} ${dense ? "dense" : ""} ${
                hand?.toAct === seat.seat ? "active" : ""
              } ${live?.folded ? "folded" : ""}`}
              style={style}
            >
              {bountyFor(seat.memberId) != null ? (
                <div className="cs-bounty">{gbp(bountyFor(seat.memberId)!)}</div>
              ) : null}
              <div className="cs-avatar">
                {(() => {
                  const src = avatarSrc(
                    avatars.bySeat[String(seat.seat)] ??
                      defaultAvatar(seat.name),
                  );
                  return src ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      className="cs-avatar-img"
                      src={sized(src, 128)}
                      alt=""
                    />
                  ) : (
                    avatarFor(seat.name)
                  );
                })()}
                {rx ? <div className="cs-reaction">{rx.emoji}</div> : null}
              </div>
              {hand?.mode !== "ofc" && !!live?.hole?.length &&
              (!live.folded || live.hole.some((c) => c !== "xx")) ? (
                // fewer, smaller cards for Omaha (4–6) so they stay on screen;
                // a folded player only shows the cards they chose to show
                <div
                  className={`cs-seat-cards n${Math.min(live.hole.length, 6)}`}
                >
                  {live.hole
                    .filter((c) => !live.folded || c !== "xx")
                    .map((c, i) => (
                      <PlayingCard
                        key={i}
                        card={c}
                        cardBack={view.cosmetics?.cardBack}
                      />
                    ))}
                  {live && !live.folded && hand?.straddles?.includes(live.seat) ? <StraddleTag /> : null}
                </div>
              ) : null}
              <div
                className={`cs-plate ${clockFor(seat.seat).className}`}
                style={clockFor(seat.seat).style}
              >
                {clockFor(seat.seat).badge}
                <div className="n">{seat.name}</div>
                {seat.sittingOut ? (
                  // sitting out: same size box, the words replace the chip count
                  <div className="st out">Sitting out</div>
                ) : (
                  // all-in with nothing left: the words replace the 0, so the box doesn't grow over the cards
                  <div className={live?.allIn && !live.stack ? "st allin" : "st"}>
                    {live?.allIn && !live.stack ? "ALL-IN" : fmt(live?.stack ?? seat.stack)}
                  </div>
                )}
                { seat.memberId && view.squid?.scores?.[seat.memberId] ? (
                  <div className="bt">
                    🦑 {view.squid.scores[seat.memberId]}/{view.squid.target}
                  </div>
                ) : null}
              </div>
              {/* WIN sits just under the name box, so it never covers cards, names or pictures */}
              {win ? (
                <div className="cs-winner seat-win">
                  WIN +{fmt(win.amount)}
                  {win.hand ? <small>{win.hand}</small> : null}
                </div>
              ) : null}
            </div>
          );
        })}

        {/* bets in front of each player: a chip and the amount (like GG Poker) */}
        {handSeats
          .filter((s) => s.bet > 0)
          .map((s) => {
            const b = betPoint(slotOf(s.seat), seatCount);
            const chip = potStacks(s.bet, view.table.bb)[0]?.color ?? "orange";
            return (
              <div
                key={`bet-${s.seat}`}
                className={`cs-bet ${b.anchor}`}
                style={{ left: b.left, top: `${b.top}%` }}
              >
                <i
                  style={
                    { "--chip": chipAsset(chip) } as CSSProperties
                  }
                />
                <span>{fmt(s.bet)}</span>
              </div>
            );
          })}

        {/* you */}
        {seated ? (
          <div
            className={`cs-hero ${me?.folded ? "folded" : ""} ${myTurn ? "active" : ""}`}
          >
            {hand?.mode !== "ofc" && !!me?.hole?.length ? (
              <div className={`cs-hero-cards n${Math.min(me.hole.length, 6)}`}>
                {me.hole.map((c, i) => (
                  <div
                    key={`${c}-${i}`}
                    className={`cs-hero-card ${shownSet.has(c) ? "shown" : ""}`}
                    onClick={canShow ? () => toggleShow(c) : undefined}
                  >
                    <PlayingCard
                      card={c}
                      premium={false}
                      blink={
                        !me?.folded && (preflopPremium || madeCards.has(c))
                      }
                      cardBack={view.cosmetics?.cardBack}
                    />
                  </div>
                ))}
                {!me.folded && hand?.straddles?.includes(me.seat) ? <StraddleTag /> : null}
              </div>
            ) : null}
            <div
              className={`cs-plate has-av ${clockFor(view.meSeat).className}`}
              style={{ position: "relative", ...clockFor(view.meSeat).style }}
            >
              {clockFor(view.meSeat).badge}
              {/* your avatar, inside your name box on the left */}
              {(() => {
                const src = avatarSrc(
                  avatars.mine ??
                    avatars.bySeat[String(view.meSeat)] ??
                    defaultAvatar(meSeatInfo?.name || "You"),
                ) ?? avatarSrc(defaultAvatar(meSeatInfo?.name || "You"));
                return src ? (
                  <div className="cs-avatar hero">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="cs-avatar-img" src={sized(src, 128)} alt="" />
                  </div>
                ) : null;
              })()}
              {bountyFor(view.meMemberId) != null ? (
                <div className="cs-bounty hero">{gbp(bountyFor(view.meMemberId)!)}</div>
              ) : null}
              <div className="n">{meSeatInfo?.name || "You"}</div>
              {meSittingOut ? (
                <div className="st out">Sitting out</div>
              ) : (
                <div className="st">
                  {fmt(me?.stack ?? meSeatInfo?.stack ?? 0)}
                </div>
              )}
              {me?.folded ? (
                <div className="bt allin">FOLDED</div>
              ) : me?.allIn ? (
                <div className="bt allin">ALL-IN</div>
              ) : null}
              {view.meSeat != null && winnerOf(view.meSeat) ? (
                <div className="cs-winner">
                  WIN +{fmt(winnerOf(view.meSeat)!.amount)}
                  {winnerOf(view.meSeat)!.hand ? (
                    <small>{winnerOf(view.meSeat)!.hand}</small>
                  ) : null}
                </div>
              ) : null}
              {view.meSeat != null && reactionOf(view.meSeat) ? (
                <div className="cs-reaction">
                  {reactionOf(view.meSeat)!.emoji}
                </div>
              ) : null}
            </div>
            {madeLabel && !me?.folded ? (
              <div className="cs-made-hand">{madeLabel}</div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* ---------- OFC ---------- */}
      {hand?.mode === "ofc" ? (
        <OfcBoard
          key={JSON.stringify([hand.handNo, hand.dealRound, hand.toAct])}
          hand={hand}
          meSeat={view.meSeat}
          busy={busy}
          submit={submitOfc}
          avatarBySeat={avatars.bySeat}
          cardBack={view.cosmetics?.cardBack}
          gameType={view.table.gameType || "OFC_PINEAPPLE"}
        />
      ) : null}

      {/* ---------- controls ---------- */}
      {!seated ? (
        <div className="cs-controls">
          {!isTournament && canSit ? (
            <div className="cs-buyin">
              Buy-in {CHIP_SIGN}
              <input
                type="text"
                inputMode={wholeBuyIn ? "numeric" : "decimal"}
                pattern={wholeBuyIn ? "[0-9]*" : "[0-9.]*"}
                aria-label="Buy-in amount"
                placeholder={String(buyInLeast)}
                value={buyIn}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setBuyIn(e.target.value.replace(wholeBuyIn ? /[^0-9]/g : /[^0-9.]/g, ""))}
              />
            </div>
          ) : null}
          {view.returnStack && canSit ? <div className="cs-wait">{returnWords(view.returnStack)}</div> : null}
          <div className="cs-wait">
            {isTournament
              ? tournamentDone
                ? "Head back to the lobby for the next event."
                : "Watching this tournament table."
              : canSit
                ? `Tap SIT on an empty seat (buy-in ${fmt(buyInLeast)}–${fmt(Math.max(buyInLeast, view.table.buyinMax))})`
                : "Hand in progress — you can sit when it ends."}
          </div>
          {!isTournament && ruleWords(view.rules).length ? (
            <div className="cs-wait">{ruleWords(view.rules).join(" · ")}</div>
          ) : null}
        </div>
      ) : meSittingOut && !me?.hole?.length && !busted ? (
        <div className="cs-controls idle">
          <MinimumVpipNotice message={view.minimumVpipWarning} />
          <div className="cs-actions">
            <button
              type="button"
              className="cs-action call"
              style={{ gridColumn: "1 / -1" }}
              disabled={busy}
              onClick={() => void setSitOut(false)}
            >
              I&apos;M BACK — DEAL ME IN
            </button>
          </div>
        </div>
      ) : hand?.mode === "ofc" ? null : (
        <div className={`cs-controls ${canSize ? "" : "idle"}`}>
          <MinimumVpipNotice message={view.minimumVpipWarning} />
          <div className="cs-presets">
            {(
              [
                ["½ Pot", 0.5],
                ["⅔ Pot", 2 / 3],
                ["Pot", 1],
                ["2x Pot", 2],
              ] as Array<[string, number]>
            ).map(([label, frac]) => (
              <button
                key={label}
                type="button"
                className="cs-preset"
                disabled={!canSize}
                onClick={() => setRaiseTo(String(presetValue(frac)))}
              >
                {label}
                <small>{sizing ? fmt(presetValue(frac)) : "—"}</small>
              </button>
            ))}
            <div className="cs-amount">
              <span>{sizing ? fmt(raiseValue) : "—"}</span>
            </div>
          </div>

          <div className="cs-vslider">
            <button
              type="button"
              className="cs-round"
              disabled={!canSize}
              onClick={() => nudge(1)}
              aria-label="Raise more"
            >
              +
            </button>
            <div
              className="cs-vtrack"
              style={{ "--len": "42px" } as CSSProperties}
            >
              <input
                type="range"
                aria-label="Raise amount"
                disabled={!canSize}
                aria-valuetext={sizing ? `${betLabel} ${raiseValue}` : undefined}
                min={0}
                max={sizing ? betSteps(sizing.min, sizing.max, raiseStep) : 0}
                step={1}
                value={sizing ? betPosition(raiseValue, sizing.min, sizing.max, raiseStep) : 0}
                onChange={(e) =>
                  sizing && setRaiseTo(String(betAt(Number(e.target.value), sizing.min, sizing.max, raiseStep)))
                }
              />
            </div>
            <button
              type="button"
              className="cs-round"
              disabled={!canSize}
              onClick={() => nudge(-1)}
              aria-label="Raise less"
            >
              −
            </button>
          </div>

          {hand?.runVote && seated && view?.meSeat != null && !hand.runVote.votes[String(view.meSeat)] ? (
            <div className="cs-actions">
              <span className="cs-info" style={{ gridColumn: "1 / -1" }}>
                {Math.max(0, Math.ceil((hand.runVote.deadline - now) / 1000))}s to choose
              </span>
              <button type="button" className="cs-action fold" disabled={busy} onClick={() => act("run_vote", 1)}>
                ONCE
              </button>
              <button type="button" className="cs-action call" disabled={busy} onClick={() => act("run_vote", 2)}>
                TWICE
              </button>
              <button type="button" className="cs-action raise" disabled={busy} onClick={() => act("run_vote", 3)}>
                THREE
              </button>
            </div>
          ) : busted && !canShow ? (
            <div className="cs-actions">
              <button
                type="button"
                className="cs-action raise"
                style={{ gridColumn: "1 / -1" }}
                disabled={busy}
                onClick={() => {
                  setMenuSection("seat");
                  setAddAmt(String(addRoom));
                  setMenuOpen(true);
                }}
              >
                ADD CHIPS
              </button>
            </div>
          ) : canShow ? (
            <div className="cs-show">
              <span>SHOW</span>
              {me!.hole.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`cs-show-card ${shownSet.has(c) ? "on" : ""} ${
                    c[1] === "h" || c[1] === "d" ? "red" : ""
                  }`}
                  disabled={busy}
                  onClick={() => toggleShow(c)}
                >
                  {c[0] === "T" ? "10" : c[0]}
                  {SUITS[c[1]!] || c[1]}
                </button>
              ))}
              <button
                type="button"
                className={`cs-show-all ${shownSet.size === me!.hole.length ? "on" : ""}`}
                disabled={busy}
                onClick={() =>
                  void showCards(
                    shownSet.size === me!.hole.length ? [] : [...me!.hole],
                  )
                }
              >
                {me!.hole.length === 2 ? "BOTH" : "ALL"}
              </button>
            </div>
          ) : (
            <div className="cs-actions">
              {preEligible ? (
                // not your turn yet: tick CHECK / FOLD (like GG Poker)
                <button
                  type="button"
                  className="cs-action fold"
                  style={preTicked("checkfold") ? PRE_ON : undefined}
                  aria-pressed={preTicked("checkfold")}
                  onClick={() => togglePre("checkfold")}
                >
                  CHECK
                  <br />FOLD
                </button>
              ) : (
                <button
                  type="button"
                  className="cs-action fold"
                  disabled={busy || !myTurn || !foldAction}
                  onClick={() => act("fold")}
                >
                  FOLD
                </button>
              )}
              {/* no separate ALL-IN button (owner: too easy to hit by mistake);
                  FOLD | CHECK | CALL | RAISE. The RAISE button becomes ALL-IN with the
                  slider all the way up, or when that's the only bet left. */}
              {preEligible ? (
                // not your turn yet: tick CHECK only (never folds)
                <button
                  type="button"
                  className="cs-action call"
                  style={preTicked("check") ? PRE_ON : undefined}
                  aria-pressed={preTicked("check")}
                  disabled={toCall > 0}
                  onClick={() => togglePre("check")}
                >
                  CHECK
                </button>
              ) : (
                <button
                  type="button"
                  className="cs-action call"
                  disabled={busy || !myTurn || !checkAction}
                  onClick={() => act("check")}
                >
                  CHECK
                </button>
              )}
              {preEligible ? (
                // not your turn yet: tick CALL the amount shown
                <button
                  type="button"
                  className="cs-action call"
                  style={preTicked("call") ? PRE_ON : undefined}
                  aria-pressed={preTicked("call")}
                  disabled={toCall <= 0}
                  onClick={() => togglePre("call")}
                >
                  CALL
                  {toCall > 0 ? (
                    <>
                      <br />
                      {fmt(Math.min(toCall, me?.stack ?? toCall))}
                    </>
                  ) : null}
                </button>
              ) : (
                <button
                  type="button"
                  className="cs-action call"
                  disabled={busy || !myTurn || !callAction}
                  onClick={() => callAction && act("call", callAction.amount)}
                >
                  CALL
                  {callAction ? (
                    <>
                      <br />
                      {fmt(callAction.amount ?? toCall)}
                    </>
                  ) : null}
                </button>
              )}
              {myTurn && fixedBet ? (
                // the only bet left: all-in (short stack, All-in or Fold) or Cucurucho's pot bet
                <button
                  type="button"
                  className={`cs-action ${fixedBet.type === "allin" ? "allin" : "raise"}`}
                  disabled={busy}
                  onClick={() => act(fixedBet.type, fixedBet.amount)}
                >
                  {fixedBet.type === "allin" ? "ALL-IN" : "BET"}
                  {fixedBet.amount ? (
                    <>
                      <br />
                      {fmt(fixedBet.amount)}
                    </>
                  ) : null}
                </button>
              ) : (
                <button
                  type="button"
                  className={`cs-action ${betLabel === "ALL-IN" ? "allin" : "raise"}`}
                  disabled={busy || !myTurn || !sizing}
                  onClick={() => sizing && act(betLabel === "ALL-IN" ? "allin" : sizing.kind, raiseValue)}
                >
                  {betLabel}
                  {sizing && myTurn ? (
                    <>
                      <br />
                      {/* long amounts a little smaller, so they stay inside the button */}
                      <span style={fmt(raiseValue).length > 8 ? { fontSize: "0.82em" } : undefined}>{fmt(raiseValue)}</span>
                    </>
                  ) : null}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Bad Beat Jackpot hit at this table: small gold card under the top bar (never takes taps) */}
      <ConnectionNotice lost={connLost} />
      {hand?.result?.bbjpHit ? <JackpotBurst key={`bbjp-${hand.handNo}`} hit={hand.result.bbjpHit} /> : null}

      {/* ---------- menu sheet ---------- */}
      {menuOpen ? (
        <TableMenu
          view={view}
          hand={hand}
          tableId={tableId}
          isDemo={isDemo}
          isTournament={isTournament}
          tournamentDone={tournamentDone}
          seated={seated}
          canLeave={canLeave}
          canAddChips={canAddChips}
          meSittingOut={meSittingOut}
          busy={busy}
          muted={muted}
          error={error}
          notice={notice}
          menuSection={menuSection}
          addAmt={addAmt}
          addRoom={addRoom}
          rebuySeconds={rebuySeconds}
          emojis={emojis}
          avatars={avatars}
          fmt={fmt}
          setMenuOpen={setMenuOpen}
          setMenuSection={setMenuSection}
          setMuted={setMuted}
          setAddAmt={setAddAmt}
          addChips={addChips}
          leave={() => (leaveAsks ? setAskLeave(true) : leave())}
          toLobby={goToLobby}
          react={react}
          rebuy={rebuy}
          pickAvatar={pickAvatar}
          setSitOut={setSitOut}
          setStraddleTick={setStraddleTick}
          testSound={testSound}
        />
      ) : null}
      {askLeave && leaveAsks ? (
        <LeaveAsk
          seat={{
            tournament: isTournament,
            handRunning: !betweenHands,
            inHand: Boolean(me && !me.folded),
            allIn: Boolean(me?.allIn),
            openFace: hand?.mode === "ofc",
            stack: myStackNow,
          }}
          busy={busy}
          early={view.rules?.earlyLeave ? { tableId, blinds: `${fmt(view.table.sb)}/${fmt(view.table.bb)}` } : null}
          leave={() => {
            setAskLeave(false);
            void leave();
          }}
          stay={() => setAskLeave(false)}
        />
      ) : null}
    </main>
  );
}
