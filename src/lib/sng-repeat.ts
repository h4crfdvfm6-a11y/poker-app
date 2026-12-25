import { sql } from "./db";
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
  await openNextRepeat(tournamentId);
}

/**
 * A repeating Sit & Go has started: open its copy (same title, game, buy-in,
 * stack, blinds, payouts, bounty, extra options) for the next players. Only once per start.
 */
export async function openNextRepeat(tournamentId: string) {
  // the started one passes the "repeats" flag on to its copy, so this happens once
  const claimed = await sql<{ club_id: string }>(
    `update tournaments set repeats = false
     where id = $1 and repeats and status <> 'scheduled'
     returning club_id`,
    [tournamentId],
  );
  if (!claimed.length) return null;
  const [club] = await sql<{ suspended_at: string | null }>(
    "select suspended_at from clubs where id = $1",
    [claimed[0]!.club_id],
  );
  if (club?.suspended_at) return null;
  const newId = id("mtt");
  await copyOptions("tournament", tournamentId, newId);
  await sql(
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
}
