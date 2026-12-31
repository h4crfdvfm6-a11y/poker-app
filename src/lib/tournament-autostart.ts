import { logAdmin } from "./admin-audit";
import { sql } from "./db";
import { START_GRACE_MINUTES } from "./start-time";
import { startTournament } from "./tournament";
import { cancelScheduledTournament } from "./tournament-cancel";

/**
 * Tournaments with a set start time.
 * - From that time they start by themselves, as soon as there are enough players.
 * - If they have not started 15 minutes later, they are cancelled and everyone
 *   gets their buy-in and fee back. So nobody finds a tournament that started
 *   hours late without them.
 * - A paused club's tournaments never start, because its players could not get
 *   to them. They are cancelled and paid back in the same way.
 *
 * Nothing runs on a timer: the app looks each time a phone asks for the lobby,
 * a table or the admin list, in any club. Starting and cancelling each claim
 * the tournament in the database first, so many phones at once do it only once.
 */
export async function runDueTournaments() {
  // Apply the batch limit only to games we can start or refund. Older games
  // still waiting for players must not take all 20 places on every poll.
  const due = await sql<{
    id: string;
    club_id: string;
    title: string;
    late: boolean;
    players: number;
    needed: number;
    club_open: boolean;
  }>(
    `with due as (
       select t.id, t.club_id, t.title, t.starts_at,
              (t.starts_at <= now() - make_interval(mins => $1::int)) as late,
              entries.players,
              (case when t.bots_enabled then 1 else 2 end) as needed,
              coalesce(c.status = 'active', false) as club_open
       from tournaments t
       left join clubs c on c.id = t.club_id
       cross join lateral (
         select count(*)::int as players from tournament_entries e where e.tournament_id = t.id
       ) entries
       where t.status = 'scheduled' and t.starts_at <= now()
     )
     select id, club_id, title, late, players, needed, club_open from due
     where late or (club_open and players >= needed)
     order by starts_at, id limit 20`,
    [START_GRACE_MINUTES],
  );
  const out = { started: 0, cancelled: 0 };
  for (const t of due) {
    const enough = t.players >= t.needed;
    try {
      if (t.late) {
        const { refunded } = await cancelScheduledTournament(t.id);
        out.cancelled += 1;
        const why = !t.club_open
          ? "the club is paused"
          : enough
          ? `not started within ${START_GRACE_MINUTES} minutes, most likely because nobody had the app open`
          : "too few players";
        await logAdmin("Tournament cancelled by itself", `${t.title} · ${why} · ${refunded} paid back`, t.club_id);
      } else if (enough && t.club_open) {
        await startTournament(t.id);
        out.started += 1;
        await logAdmin("Tournament started by itself", `${t.title} · ${t.players} players`, t.club_id);
      }
    } catch (error) {
      // Usually another phone got there first. Anything else is tried again at the next look.
      const text = error instanceof Error ? error.message : "";
      if (!/already started|hasn't started|Need at least/.test(text)) {
        console.error("tournament start time", t.id, error);
      }
    }
  }
  return out;
}

let lastLook = 0;

/** For the table screen, which asks about once a second on every phone: look at most every 5 seconds. */
export async function runDueTournamentsNowAndThen(now = Date.now()) {
  if (now - lastLook < 5000) return null;
  lastLook = now;
  return runDueTournaments();
}
