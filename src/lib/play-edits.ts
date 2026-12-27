import { writeAdminLog } from "./admin-audit";
import { sql, withTransaction } from "./db";
import { setTournamentPayouts } from "./mtt";
import { saveOptions } from "./option-store";
import { optionDefs, type OptionDef } from "./play-options";
import { ensureStraddleSchema, setTableStraddle } from "./straddle-settings";

/**
 * Admin changes to a table or tournament that is already there. Everything sent
 * together is saved together, with its lines in the admin log: if one part is
 * refused or fails, nothing changes.
 */

export async function editTournament(
  id: string,
  clubId: string,
  sent: { payouts?: string | number[] | null; options?: unknown },
  defs: readonly OptionDef[] = optionDefs("tournament"),
) {
  return withTransaction(async (q) => {
    if (sent.options !== undefined) {
      await saveOptions("tournament", id, clubId, sent.options, defs, q);
      // only options were sent: the payouts stay as they are
      if (sent.payouts === undefined) return { ok: true as const };
    }
    const payouts = await setTournamentPayouts(id, sent.payouts ?? null, q);
    await writeAdminLog(
      q,
      "Tournament payouts",
      `${id} · ${payouts ? `${payouts.join("/")}%` : "automatic"}`,
      clubId,
    );
    return { payouts };
  });
}

export async function editTable(
  id: string,
  clubId: string,
  sent: { straddle?: boolean; mississippi?: boolean; botsEnabled?: boolean; options?: unknown },
  defs: readonly OptionDef[] = optionDefs("table"),
) {
  // columns first: these can't be added inside the step below
  await ensureStraddleSchema();
  await sql(`alter table cash_tables add column if not exists bots_enabled boolean not null default true`);
  return withTransaction(async (q) => {
    if (sent.options !== undefined) {
      await saveOptions("table", id, clubId, sent.options, defs, q);
      // only extra options were sent: leave the other settings and their log line alone
      if ([sent.straddle, sent.mississippi, sent.botsEnabled].every((v) => v === undefined)) {
        return { ok: true as const };
      }
    }
    const flags = await setTableStraddle(id, { straddle: sent.straddle, mississippi: sent.mississippi }, q);
    if (sent.botsEnabled !== undefined) {
      await q("update cash_tables set bots_enabled = $2 where id = $1", [id, sent.botsEnabled]);
    }
    await writeAdminLog(
      q,
      "Table settings",
      `${id} · straddle ${flags.straddle ? "on" : "off"} · Mississippi ${flags.mississippi ? "on" : "off"}${sent.botsEnabled === undefined ? "" : ` · bots ${sent.botsEnabled ? "on" : "off"}`}`,
      clubId,
    );
    return { ...flags, botsEnabled: sent.botsEnabled };
  });
}
