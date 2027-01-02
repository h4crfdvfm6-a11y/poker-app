import { gbp } from "./money";
import type { OptionValues } from "./play-options";
import { isAllInOrFold, isBombPot, isGameType, isOfc } from "./poker/variants";

/**
 * The cash table settings a player should know before sitting down: thinking
 * time, ante and when the table ends. Used by the pages too, so no database code.
 */
export type TableRules = {
  /** seconds for each decision; null = the normal times */
  thinkSeconds: number | null;
  /** chips each player puts in every hand; null = none */
  ante: number | null;
  /** when the table's time is up; null = no limit */
  endsAt: string | null;
  /** stays open after that while two or more players are seated */
  autoExtend: boolean;
  /** coming back within this many hours needs the chips you left with; null = no rule */
  returnHours: number | null;
  /** leaving before 10 hands means a 5 minute wait for the same game and blinds */
  earlyLeave: boolean;
  minimumVpip?: number;
  minimumVpipHands?: number;
};

export const EARLY_HANDS = 10;
export const EARLY_WAIT_MINUTES = 5;

/** What a player who left a table with the rule above needs to sit down again. */
export type ReturnStack = {
  /** chips they left with */
  left: number;
  /** the least they can sit down with now: the same, or all they have if that is less */
  need: number;
  /** when the rule ends for them */
  until: string;
};

export function tableRules(
  options: OptionValues | null | undefined,
  table: { game_type?: string; created_at: string | Date },
): TableRules {
  const game = table.game_type || "NLH";
  const noAnte = isGameType(game) && (isOfc(game) || isBombPot(game));
  const hours = Number(options?.tableHours) || 0;
  return {
    thinkSeconds: Number(options?.thinkSeconds) || null,
    ante: noAnte ? null : Number(options?.ante) || null,
    endsAt: hours > 0 ? new Date(new Date(table.created_at).getTime() + hours * 3_600_000).toISOString() : null,
    autoExtend: hours > 0 && options?.autoExtend === true,
    returnHours: Number(options?.returnHours) || null,
    ...(Number(options?.minimumVpip) > 0 && !(isGameType(game) && (isOfc(game) || isBombPot(game))) ? { minimumVpip: Number(options?.minimumVpip), minimumVpipHands: Number(options?.minimumVpipHands) || 20 } : {}),
    earlyLeave: options?.earlyLeave === true && !(isGameType(game) && (isAllInOrFold(game) || isOfc(game))),
  };
}

/** The same in short words, e.g. ["20 sec to act", "Ante 5", "Ends 22:30"]. Empty for an ordinary table. */
export function ruleWords(rules: TableRules | null | undefined, now = Date.now()): string[] {
  if (!rules) return [];
  const out: string[] = [];
  if (rules.thinkSeconds) out.push(`${rules.thinkSeconds} sec to act`);
  if (rules.ante) out.push(`Ante ${gbp(rules.ante)}`);
  if (rules.endsAt) {
    const end = new Date(rules.endsAt);
    const time = end.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    const today = end.toDateString() === new Date(now).toDateString();
    const when = today ? time : `${end.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} ${time}`;
    if (end.getTime() > now) out.push(rules.autoExtend ? `Ends ${when} or later` : `Ends ${when}`);
    else out.push(rules.autoExtend ? "Open while 2 or more play" : "Closing");
  }
  if (rules.minimumVpip) out.push(`Minimum VPIP ${rules.minimumVpip}% after ${rules.minimumVpipHands} hands · 1 minute warning before leaving`);
  if (rules.returnHours) out.push(`Back within ${hoursWords(rules.returnHours)}: bring the same chips`);
  if (rules.earlyLeave) out.push(`Leave before ${EARLY_HANDS} hands: ${EARLY_WAIT_MINUTES} min wait`);
  return out;
}

function hoursWords(hours: number) {
  if (hours < 1) return `${Math.round(hours * 60)} minutes`;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

/** For the sit-down screen of a player who left with more than the table minimum. */
export function returnWords(back: ReturnStack, now = Date.now()): string {
  const end = new Date(back.until);
  const time = end.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const today = end.toDateString() === new Date(now).toDateString();
  const when = today ? time : `${end.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} ${time}`;
  return back.need < back.left
    ? `You left this table with ${gbp(back.left)}. Until ${when}, you need at least ${gbp(back.need)} to sit down again, because you have fewer chips now.`
    : `You left this table with ${gbp(back.left)}. Until ${when}, you need at least that much to sit down again.`;
}
