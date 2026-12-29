"use client";

import { type CSSProperties, useState } from "react";
import { CARD_BACK_STYLES } from "@/lib/cosmetics";
import { LOGO_NAME_SRC } from "../../brand-mark";
import { avatarSrc, defaultAvatar, sized } from "@/lib/looks";
import { gbp } from "@/lib/money";

/* Table page building blocks (split out of page.tsx to keep it small): the table
   view type, look constants, the OFC board, playing cards and seat emoji. */

export type TableView = {
  meMemberId: string | null;
  meSeat: number | null;
  table: {
    id: string;
    title: string;
    sb: number;
    bb: number;
    seats: number;
    buyinMin: number;
    buyinMax: number;
    rakePercent: number;
    rakeCapBb: number;
    bbjpEnabled: boolean;
    format?: string;
    gameType?: string;
    status?: string;
    squidEnabled?: boolean;
    squidTarget?: number;
    cucuruchoEnabled?: boolean;
    cucuruchoAnteBb?: number;
    cucuruchoEveryHands?: number;
  };
  squid?: null | {
    pot: number;
    scores: Record<string, number>;
    target: number;
    lastEvent: string | null;
  };
  tournament: null | {
    id: string;
    title: string;
    status: string;
    blindLevel: number;
    blindMinutes: number;
    prizePool: number;
    winnerMemberId: string | null;
    /** the admin paused the tournament: no new deal, blinds clock stopped */
    paused?: boolean;
  };
  seats: Array<{
    seat: number;
    memberId: string | null;
    name: string;
    stack: number;
    isBot: boolean;
    sittingOut?: boolean;
    empty: boolean;
    /** cash games: how often they chose to put chips in here, whole %. Null = too few hands */
    vpip?: number | null;
  }>;
  hand: null | {
    handNo: number;
    street: string;
    mode?: "holdem" | "ofc";
    board: string[];
    button: number;
    toAct: number | null;
    pot: number;
    currentBet: number;
    log: string[];
    draft?: string[];
    dealRound?: number;
    unit?: number;
    result: null | {
      winners?: Array<{ seat: number; amount: number; hand?: string }>;
      rake?: number;
      bbjpFee?: number;
      bbjpHit?: unknown;
      rows?: Array<{
        seat?: number;
        memberId: string | null;
        front: string;
        middle: string;
        back: string;
        fouled: boolean;
        fantasyNext?: boolean;
        delta?: number;
      }>;
    };
    cucurucho?: boolean;
    seats: Array<{
      seat: number;
      memberId: string;
      name: string;
      stack: number;
      bet: number;
      folded: boolean;
      allIn: boolean;
      isBot: boolean;
      hole: string[];
      /** your own cards you chose to show after the hand */
      shown?: string[];
      ofc?: { front: string[]; middle: string[]; back: string[] };
      fouled?: boolean;
    }>;
  };
  handStrength?: null | {
    label: string;
    premium: string | null;
    intensity: number;
    /** pair or better made with at least one of your own cards */
    made?: boolean;
    /** the cards that make that hand (yours + board) — they blink gold */
    madeCards?: string[];
  };
  /** ms the player to act has left (10 s pre-flop / 15 s after, + a Time Bank card) */
  actionMsLeft?: number | null;
  /** the whole time for this decision, so the ring empties evenly */
  actionTotalMs?: number | null;
  /** a free Time Bank card (+10 s) is being used right now */
  timeBankInUse?: boolean;
  /** your free Time Bank cards left */
  timeBank?: number | null;
  /** chips you asked to add, waiting for the next deal */
  addonPending?: number;
  rebuy?: null | {
    enabled: boolean;
    untilLevel: number;
    cost: number;
    chips: number;
    deadline: number | null;
    offered: boolean;
    canRebuy: boolean;
    reason: string;
  };
  rebuyWaiting?: boolean;
  cosmetics?: null | { avatar: string; felt: string; cardBack: string };
  actions: Array<{ type: string; label: string; amount?: number }>;
  sizing: null | {
    kind: "bet" | "raise";
    min: number;
    max: number;
    presets: number[];
  };
  phase: string;
  version: number;
  /** test mode: bots fill the table; you can tap SIT even mid-hand */
  botFill?: boolean;
  /** you were taken off this table: "lobby" | "away" | "sitout" @ time */
  leftReason?: string | null;
  /** tournament lines in the middle of the table (GG style) */
  tourneyInfo?: null | {
    title: string;
    nextLevelInSec: number | null;
    paused: boolean;
    placesPaid: number;
    playersLeft: number;
    entries: number;
    averageStack: number;
    myRank: number | null;
    bountyPct?: number;
    bounties?: Record<string, number>;
    myBountiesWon?: number;
    /** the last table of a multi-table tournament */
    finalTable?: null | {
      nextBlinds: { sb: number; bb: number } | null;
      prizeLeft: number;
      firstPrize: number;
      nextPrize: { place: number; amount: number } | null;
    };
  };
  /** cash tables: straddles the admin allows here, and what you've ticked */
  straddle?: null | {
    straddle: boolean;
    mississippi: boolean;
    mine: { straddle: boolean; mississippi: boolean };
  };
  bbjp: {
    balance: number;
    enabled: boolean;
    trigger: string;
    collections?: number;
    minimumHand?: string;
  };
};

/**
 * Image assets for the table. The casino background still comes from the
 * prototype worker until it is copied into /public/table — then set
 * NEXT_PUBLIC_TABLE_ASSET_BASE=/table (or change the default below).
 */
const TABLE_ASSET_BASE = (
  process.env.NEXT_PUBLIC_TABLE_ASSET_BASE ||
  "https://cold-wildflower-f465.cardsharksclublondon.workers.dev"
).replace(/\/$/, "");

const asset = (name: string) => `url("${TABLE_ASSET_BASE}/${name}")`;
// Shark Club chips ship with the app, independent of the background asset host.
export const chipAsset = (color: string) => `url("/table/chip-${color}.png")`;

export const SKIN_VARS = {
  "--cs-bg-landscape": asset("landscape-casino.jpg"),
  "--cs-card-logo": 'url("/brand/logo.jpg")',
} as CSSProperties;

/** gold edge for a ticked menu option */
export const TICKED: CSSProperties = {
  borderColor: "#ffd34d",
  color: "#ffd34d",
  fontWeight: 800,
};

export const SUITS: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };

export const OFC_ROWS = [
  { id: "front", label: "Front", size: 3 },
  { id: "middle", label: "Middle", size: 5 },
  { id: "back", label: "Back", size: 5 },
] as const;
export type OfcRow = (typeof OFC_ROWS)[number]["id"];

export function OfcBoard({ hand, meSeat, busy, submit, avatarBySeat, cardBack, gameType }: {
  hand: NonNullable<TableView["hand"]>;
  avatarBySeat: Record<string, string>;
  cardBack?: string;
  gameType: string;
  meSeat: number | null;
  busy: boolean;
  submit: (placements: { cardIndex: number; row: OfcRow }[], discardIndex: number | number[] | null) => Promise<void>;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const [choices, setChoices] = useState<Record<number, OfcRow | "discard">>({});
  const draft = !hand.result && hand.toAct === meSeat && meSeat !== null ? hand.draft ?? [] : [];
  const required = draft.length === 3 ? 2 : draft.length >= 14 ? 13 : draft.length;
  const discardCount = draft.length - required;
  const placements = Object.entries(choices).flatMap(([index, row]) =>
    row === "discard" ? [] : [{ cardIndex: Number(index), row }],
  );
  const discarded = draft.flatMap((_, index) => choices[index] === "discard" ? [index] : []);
  const ready = placements.length === required && discarded.length === discardCount;
  const selectedDiscard = selected !== null && choices[selected] === "discard";

  function assign(choice: OfcRow | "discard") {
    if (selected === null) return;
    setChoices((previous) => {
      const next = { ...previous };
      if (next[selected] === choice) delete next[selected];
      else next[selected] = choice;
      return next;
    });
    setSelected(null);
  }

  const ownSeat = hand.seats.find((seat) => seat.seat === meSeat);
  const opponents = hand.seats.filter((seat) => seat.seat !== meSeat);

  function renderSeat(seat: typeof hand.seats[number], own = false) {
    const result = hand.result?.rows?.find((row) => row.seat === seat.seat);
    const avatar = avatarSrc(avatarBySeat[String(seat.seat)] ?? defaultAvatar(seat.name));
    const acting = seat.seat === hand.toAct;
    return (
      <section key={seat.seat} className={own ? "cs-ofc-own" : "cs-ofc-opponent"} aria-label={own ? "Your board" : seat.name}>
        <div className={`cs-ofc-seat-name${acting ? " active" : ""}`}>
          {avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={sized(avatar, 128)} alt="" />
          ) : <span aria-hidden="true">{avatarFor(seat.name)}</span>}
          <b>{seat.name || (own ? "You" : "")}</b>
          <span>{gbp(seat.stack)}</span>
          {seat.seat === hand.button && <span className="cs-ofc-dealer" aria-label="Dealer">D</span>}
          {acting && <small>{own ? "Your turn" : "Setting"}</small>}
        </div>
        {OFC_ROWS.map(({ id, label, size }) => {
          const cards = seat.ofc?.[id] ?? [];
          const pending = own ? placements.filter((entry) => entry.row === id) : [];
          const occupied = cards.length + pending.length;
          return (
            <div key={id} className="cs-ofc-row" aria-label={label}>
              {own && <span>{label}</span>}
              {cards.map((card, index) => <PlayingCard key={`set-${index}`} card={card} cardBack={cardBack} />)}
              {pending.map(({ cardIndex }) => (
                <button key={`pending-${cardIndex}`} type="button" aria-label={`Move ${draft[cardIndex]}`} aria-pressed={selected === cardIndex} onClick={() => setSelected(cardIndex)} disabled={busy}>
                  <PlayingCard card={draft[cardIndex]!} />
                </button>
              ))}
              {Array.from({ length: Math.max(0, size - occupied) }, (_, index) => own && draft.length ? (
                <button key={`slot-${index}`} type="button" className="cs-ofc-slot" aria-label={`Place in ${label.toLowerCase()}, slot ${occupied + index + 1}`} disabled={busy || selected === null} onClick={() => assign(id)} />
              ) : <i key={`slot-${index}`} className="cs-ofc-slot" />)}
            </div>
          );
        })}
        {result && (
          <div className="cs-ofc-result">
            {result.fouled ? "Foul" : `${result.front} / ${result.middle} / ${result.back}`}
            {result.fantasyNext ? " · Fantasyland next" : ""}
            {result.delta != null ? ` · ${result.delta >= 0 ? "+" : ""}${gbp(result.delta)}` : ""}
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="cs-ofc-board" aria-label="Open-Face Chinese Poker">
      <div className="cs-ofc-play-area">
        <div className="cs-ofc-opponents">{opponents.map((seat) => renderSeat(seat))}</div>
        <div className="cs-ofc-brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO_NAME_SRC} alt="Shark Club" />
          <span>{gameType === "OFC_JOKER_ULTIMATE" ? "Joker Ultimate" : "Pineapple OFC"}{hand.unit ? ` · ${gbp(hand.unit)} per point` : ""}</span>
        </div>
        {ownSeat && renderSeat(ownSeat, true)}
        {!draft.length && ownSeat && <p className="cs-ofc-status">{hand.result ? "Hand complete" : "Waiting for the other players…"}</p>}
      </div>
      {draft.length > 0 && (
        <div className="cs-ofc-tray">
          <p>{discardCount ? `Place ${required} and discard ${discardCount}.` : "Place all five cards."} Tap a card, then an empty slot.</p>
          <div className="cs-row">
            {draft.map((card, index) => (
              <button key={index} type="button" disabled={busy} aria-pressed={selected === index} aria-label={`Select ${card}${choices[index] ? `, ${choices[index]}` : ""}`} onClick={() => setSelected(index)}>
                <PlayingCard card={card} />
                {choices[index] && <small>{choices[index]}</small>}
              </button>
            ))}
          </div>
          <div className="cs-ofc-actions">
            {discardCount > 0 && <button type="button" disabled={busy || selected === null || (discarded.length >= discardCount && !selectedDiscard)} onClick={() => assign("discard")}>{selectedDiscard ? "Undo discard" : "Discard selected"}</button>}
            <button type="button" disabled={busy || !Object.keys(choices).length} onClick={() => { setChoices({}); setSelected(null); }}>Reset</button>
            <button type="button" disabled={busy || !ready} onClick={() => void submit(placements, discarded.length ? discarded : null)}>Confirm</button>
          </div>
        </div>
      )}
    </section>
  );
}

export function PlayingCard({
  card,
  premium,
  blink,
  cardBack = "back_navy",
}: {
  card: string;
  premium?: boolean;
  /** gold blink: premium starting hand, or part of a made hand */
  blink?: boolean;
  cardBack?: string;
}) {
  if (card === "xx") {
    // Default back = Shark Club logo; bought card backs keep their cosmetic colour.
    const custom =
      cardBack !== "back_navy" ? CARD_BACK_STYLES[cardBack] : undefined;
    return (
      <div
        className="cs-card back"
        style={custom ? { background: custom } : undefined}
      />
    );
  }
  if (card === "j0" || card === "j1") return <div className="cs-card cs-joker" aria-label="Joker">★</div>;
  const suit = card[1]!;
  const red = suit === "h" || suit === "d";
  const rank = card[0] === "T" ? "10" : card[0];
  // GG-style face: rank top-left, small suit under it, big suit bottom-right
  // (.rb = big rank, only shown by the "coloured cards" style). See table-looks.css.
  return (
    <div
      className={`cs-card suit-${suit} ${red ? "red" : ""} ${premium ? "premium" : ""} ${blink ? "blink" : ""}`}
      aria-label={`${rank}${SUITS[suit] || suit}`}
    >
      <div className="r">{rank}</div>
      <div className="ss">
        <SuitIcon suit={suit} />
      </div>
      <div className="s">
        <SuitIcon suit={suit} />
      </div>
      <div className="rb">{rank}</div>
    </div>
  );
}

/** Solid suit shapes drawn in the card's colour (emoji suits look different on every phone). */
export function SuitIcon({ suit }: { suit: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      {suit === "h" ? (
        <path d="M50 92C22 68 3 50 3 29 3 13 15 3 29 3c10 0 17 6 21 14 4-8 11-14 21-14 14 0 26 10 26 26 0 21-19 39-47 63z" />
      ) : suit === "d" ? (
        <path d="M50 2 89 50 50 98 11 50z" />
      ) : suit === "s" ? (
        <path d="M50 3C63 24 97 40 97 63c0 14-10 23-23 23-9 0-16-4-20-11 1 9 5 16 13 23H33c8-7 12-14 13-23-4 7-11 11-20 11C13 86 3 77 3 63 3 40 37 24 50 3z" />
      ) : (
        <>
          <circle cx="50" cy="27" r="21" />
          <circle cx="27" cy="57" r="21" />
          <circle cx="73" cy="57" r="21" />
          <circle cx="50" cy="52" r="12" />
          <path d="M45 52h10c0 20 4 33 14 45H31c10-12 14-25 14-45z" />
        </>
      )}
    </svg>
  );
}

/** How often a player chose to put chips in at this table (VPIP), or a dash until there are enough hands. */
export function VpipTag({ value }: { value: number | null | undefined }) {
  if (value === undefined) return null;
  return (
    <span className="cs-vpip" role="img" aria-label={value == null ? "VPIP: not enough hands yet" : `VPIP ${value}%`}>
      {value ?? "–"}
    </span>
  );
}

export function avatarFor(name: string) {
  const faces = ["😎", "🦊", "🤠", "🧔", "👩", "👩‍🦰", "🦈", "🐯", "🦉"];
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return faces[h % faces.length]!;
}

