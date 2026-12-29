import { logAdmin } from "./admin-audit";
import { withTransaction } from "./db";
import { id } from "./ids";
import { getTournament } from "./club";
import { copyOptions } from "./option-store";
import { startTournament } from "./tournament";

/**
 * Repeating Sit & Go (one table, real players only).
 * - It starts by itself the moment the last seat is taken.
 * - When it starts, an identical new one opens for the next players.
 * To stop the series, the admin cancels the one that is waiting for players.
 */

/** After a player registers: start the Sit & Go if it is now full, then open the next one. */
export async function afterRepeatRegister(tournamentId: string) {
  const t = await getTournament(tournamentId).catch(() => null);
  if (!t || !(t as { repeats?: boolean }).repeats) return;
  if (t.status === "scheduled" && Number(t.entries ?? 0) >= t.max_players) {
    await startTournament(tournamentId).catch(() => undefined);
  }
  await tryOpenNextRepeat(tournamentId);
}

/**
 * Open the next one without ever failing the start itself. If it can't be
 * opened now, the club sees why in the admin log, and the lobby tries again
 * while the started one is being played (see reopenMissedRepeats).
 */
export async function tryOpenNextRepeat(tournamentId: string) {
  try {
    return await openNextRepeat(tournamentId);
  } catch (error) {
    console.error("repeat Sit & Go: next one not opened", tournamentId, error);
    const t = await getTournament(tournamentId).catch(() => null);
    await logAdmin(
      "Repeating Sit & Go",
      `${t?.title ?? tournamentId} · the next one could not be opened yet, the app will try again`,
      t?.club_id,
    );
    return null;
  }
}

/** For the lobby: a started Sit & Go that still has its "repeats" flag has no next one yet. */
export async function reopenMissedRepeats(tournaments: Array<{ id: string; status: string; repeats?: boolean }>) {
  let opened = 0;
  for (const t of tournaments) {
    if (!t.repeats || t.status !== "running") continue;
    const next = await openNextRepeat(t.id).catch((error: unknown) => {
      console.error("repeat Sit & Go: still not opened", t.id, error);
      return null;
    });
    if (next) opened += 1;
  }
  return opened;
}

/**
 * A repeating Sit & Go has started: open its copy (same title, game, buy-in,
 * stack, blinds, payouts, bounty, extra options) for the next players. Only once
 * per start: passing on the "repeats" flag, copying the options and opening the
 * next one are a single step, so if any part fails it can simply be tried again.
 */
export async function openNextRepeat(tournamentId: string) {
  return withTransaction(async (q) => {
    // Started for good: a start that is undone puts its table link back to nothing.
    const claimed = await q<{ club_id: string }>(
      `update tournaments set repeats = false
       where id = $1 and repeats and status in ('running', 'finished') and table_id is not null
       returning club_id`,
      [tournamentId],
    );
    if (!claimed.length) return null;
    const [club] = await q<{ suspended_at: string | null }>(
      "select suspended_at from clubs where id = $1",
      [claimed[0]!.club_id],
    );
    if (club?.suspended_at) return null;
    const newId = id("mtt");
    await copyOptions("tournament", tournamentId, newId, q);
    await q(
      `insert into tournaments (
         id, club_id, title, buy_in, fee, starting_stack, max_players, blind_minutes,
         status, starts_at, kind, game_type, rebuy_until_level, payouts_json, bounty_pct, repeats, bots_enabled
       )
       select $2, club_id, title, buy_in, fee, starting_stack, max_players, blind_minutes,
              'scheduled', null, kind, game_type, rebuy_until_level, payouts_json, bounty_pct, true, bots_enabled
       from tournaments where id = $1`,
      [tournamentId, newId],
    );
    return newId;
  });
}
