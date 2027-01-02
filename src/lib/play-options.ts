/**
 * Extra options for cash tables and tournaments: the list, and the checks.
 *
 * To add one, add a line to TABLE_OPTIONS or TOURNAMENT_OPTIONS. It then shows
 * by itself in the "Extra options" part of the create form, is checked and saved
 * by option-store.ts, and needs no database change. Read it on the server with
 * readOptions(). Every switch is off until the club turns it on, and a number's
 * default must mean "as it is today".
 *
 * This file is also used by the admin pages, so keep database code out of it.
 */

type Base = { key: string; label: string; help?: string };
export type SwitchOption = Base & { type: "switch" };
export type NumberOption = Base & {
  type: "number";
  /** used when nothing is saved: must leave the game as it is today */
  default: number;
  min: number;
  max: number;
  /** false = whole numbers only (the normal case) */
  decimals?: boolean;
  /** the smallest number allowed apart from the default, e.g. "0 for no limit, or 5 to 60" */
  least?: number;
};
export type OptionDef = SwitchOption | NumberOption;
export type OptionValue = boolean | number;
export type OptionValues = Record<string, OptionValue>;
export type OptionKind = "table" | "tournament";

export const TABLE_OPTIONS: readonly OptionDef[] = [
  { key: "minimumVpip", type: "number", label: "Minimum VPIP (%)", default: 0, min: 0, max: 100,
    help: "0 means off. Cash Hold’em and Omaha only. Uses up to the last 300 completed hands since sitting down. Below the minimum, players get one minute’s warning, then leave between hands with all remaining chips. Bots are exempt." },
  { key: "minimumVpipHands", type: "number", label: "Hands before minimum VPIP applies", default: 20, min: 10, max: 300 },
  {
    key: "rabbitHunt",
    type: "switch",
    label: "Rabbit hunt",
    help: "After a cash hand ends early, players dealt in can see the board that would have come. No hole cards are shown. The next hand starts as usual. Off by default; applies to hands finished while on.",
  },
  {
    key: "thinkSeconds",
    type: "number",
    label: "Thinking time (seconds)",
    help: "Time for each decision, before and after the flop. 0 keeps the normal times: 10 seconds before the flop, 15 after. Time Bank cards still add 10 seconds.",
    default: 0,
    min: 0,
    max: 60,
    least: 5,
  },
  {
    key: "ante",
    type: "number",
    label: "Ante",
    help: "Chips every player puts in before each hand, on top of the blinds. 0 means no ante. Not used in Open Face, or on bomb pots, which have their own ante.",
    default: 0,
    min: 0,
    max: 100000,
    decimals: true,
  },
  {
    key: "tableHours",
    type: "number",
    label: "Table length (hours)",
    help: "Counted from when the table opens. 0 means no limit, 0.5 is half an hour. When the time is up the hand is finished, every player gets their chips back and the table closes.",
    default: 0,
    min: 0,
    max: 168,
    decimals: true,
    least: 0.25,
  },
  {
    key: "autoExtend",
    type: "switch",
    label: "Keep the table open while people are playing",
    help: "Only used with a table length. When the time is up, the table stays open for as long as two or more players are seated. Bots don't count.",
  },
  {
    key: "returnHours",
    type: "number",
    label: "Hours to come back with the same chips",
    help: "A player who leaves and returns to this table within this time must sit down with at least the chips they left with, or all they have if that is less. 0 means no rule, 0.5 is half an hour. Nobody is ever stopped from leaving.",
    default: 0,
    min: 0,
    max: 168,
    decimals: true,
    least: 0.25,
  },
  {
    key: "earlyLeave",
    type: "switch",
    label: "Wait after leaving early",
    help: "A player who leaves before playing 10 hands can't sit at tables with the same game and blinds for 5 minutes. They are warned first, and can always leave. Not used in All-in or Fold, or Open Face.",
  },
  {
    key: "runMore",
    type: "switch",
    label: "Run it more than once",
    help: "When betting is over and cards are still to come, players can agree to deal the rest of the board two or three times. Off until the club turns it on.",
  },
  {
    key: "bombEvery",
    type: "number",
    label: "Bomb pot every N hands",
    help: "0 leaves the table as it is. Hold'em and Omaha cash tables only. If the ante is left at 0, the ante is one big blind.",
    default: 0,
    min: 0,
    max: 100,
  },
  {
    key: "bombAnte",
    type: "number",
    label: "Bomb pot ante",
    help: "Chips each player puts in on a bomb pot. 0 means one big blind.",
    default: 0,
    min: 0,
    max: 100000,
    decimals: true,
  },
  {
    key: "doubleBoard",
    type: "switch",
    label: "Double board on bomb pots",
    help: "On a bomb pot only, both boards are dealt street by street. Each board's best hand wins half the pot.",
  },
];
export const TOURNAMENT_OPTIONS: readonly OptionDef[] = [];

export function optionDefs(kind: OptionKind): readonly OptionDef[] {
  return kind === "table" ? TABLE_OPTIONS : TOURNAMENT_OPTIONS;
}

function valid(def: OptionDef, value: unknown): value is OptionValue {
  if (def.type === "switch") return typeof value === "boolean";
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= def.min &&
    value <= def.max &&
    (def.least === undefined || value === def.default || value >= def.least) &&
    (def.decimals === true || Number.isInteger(value))
  );
}

function plainObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Saved values made safe: anything missing or not allowed becomes the default. Never throws. */
export function withDefaults(defs: readonly OptionDef[], saved: unknown): OptionValues {
  const from = plainObject(saved) ?? {};
  const out: OptionValues = {};
  for (const def of defs) {
    const value = Object.hasOwn(from, def.key) ? from[def.key] : undefined;
    out[def.key] = valid(def, value) ? value : def.type === "switch" ? false : def.default;
  }
  return out;
}

/** Values sent by an admin: only the ones sent, and an error for anything unknown or not allowed. */
export function checkOptions(defs: readonly OptionDef[], sent: unknown): OptionValues {
  if (sent === undefined || sent === null) return {};
  const from = plainObject(sent);
  if (!from) throw new Error("Extra options are not valid");
  const out: OptionValues = {};
  for (const [key, value] of Object.entries(from)) {
    const def = defs.find((d) => d.key === key);
    if (!def) throw new Error("Unknown extra option");
    if (!valid(def, value)) {
      throw new Error(
        def.type === "switch"
          ? `${def.label}: must be on or off`
          : `${def.label}: enter ${def.least === undefined ? "" : `${def.default}, or `}a ${def.decimals ? "" : "whole "}number from ${def.least ?? def.min} to ${def.max}`,
      );
    }
    out[key] = value;
  }
  return out;
}

/** What the form holds while the admin is typing: only the options they touched. */
export type OptionDraft = Record<string, boolean | string>;

/** Form values ready to send. An empty number box means "leave it at the default". */
export function draftToValues(defs: readonly OptionDef[], draft: OptionDraft): OptionValues {
  const out: OptionValues = {};
  for (const def of defs) {
    const value = draft[def.key];
    if (value === undefined) continue;
    if (def.type === "switch") out[def.key] = value === true;
    else if (String(value).trim() !== "") out[def.key] = Number(value);
  }
  return out;
}

/** For the admin log, e.g. "Rabbit hunt on · Ante 5". */
export function describeOptions(defs: readonly OptionDef[], values: OptionValues): string {
  return defs
    .filter((d) => Object.hasOwn(values, d.key))
    .map((d) => (d.type === "switch" ? `${d.label} ${values[d.key] ? "on" : "off"}` : `${d.label} ${values[d.key]}`))
    .join(" · ");
}
