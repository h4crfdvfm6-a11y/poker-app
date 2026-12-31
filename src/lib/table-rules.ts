import { gbp } from "./money";
import type { OptionValues } from "./play-options";
import { isBombPot, isGameType, isOfc } from "./poker/variants";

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
  return out;
}
