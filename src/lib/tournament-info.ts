import { sql } from "./db";
import { effectivePayouts } from "./payouts";
import { ensureRebuySchema } from "./tournament-rebuy";

/**
 * The tournament lines in the middle of the table, like GG Poker:
 * name, next blind change, places paid, average stack and your rank.
 */
export type TournamentInfo = {
  title: string;
  /** seconds until the blinds go up (null: paused or not running) */
  nextLevelInSec: number | null;
  paused: boolean;
  placesPaid: number;
  /** players still in (not busted) */
  playersLeft: number;
  entries: number;
  averageStack: number;
  /** your place by chips among the players still in (null if you're not in) */
  myRank: number | null;
  /** Bounty Hunters: % of the buy-in that is a bounty (0 = normal tournament) */
  bountyPct: number;
  /** bounty on each player still in, by member id (club chips) */
  bounties: Record<string, number>;
  /** club chips you have won from knockouts so far */
  myBountiesWon: number;
};

const num = (v: unknown) => Number(v ?? 0) || 0;

export async function tournamentInfo(
  tournamentId: string,
  memberId: string | null,
): Promise<TournamentInfo | null> {
  await ensureRebuySchema();
  const [t] = await sql<{
    title: string;
    kind: string | null;
    status: string;
    starting_stack: number;
    blind_minutes: number;
    level_started_at: string | null;
    paused_at: string | null;
    payouts_json: string | null;
    entries: number;
    left_in: number;
    rebuys: number;
    bounty_pct: number | null;
  }>(
    `select t.title, t.kind, t.status, t.starting_stack, t.blind_minutes, t.level_started_at,
       t.paused_at, t.payouts_json, t.bounty_pct,
       (select count(*)::int from tournament_entries e where e.tournament_id = t.id) as entries,
       (select count(*)::int from tournament_entries e
          where e.tournament_id = t.id and e.finish_place is null) as left_in,
       (select count(*)::int from tournament_rebuys r where r.tournament_id = t.id) as rebuys
     from tournaments t where t.id = $1`,
    [tournamentId],
  );
  if (!t) return null;

  const entries = num(t.entries);
  const playersLeft = Math.max(1, num(t.left_in));
  // every chip in play came from a buy-in or a rebuy, so the average is exact
  const totalChips = (entries + num(t.rebuys)) * num(t.starting_stack);
  const averageStack = Math.round(totalChips / playersLeft);
  const placesPaid = effectivePayouts({
    kind: t.kind,
    payoutsJson: t.payouts_json,
    players: entries,
  }).length;

  const paused = Boolean(t.paused_at);
  let nextLevelInSec: number | null = null;
  if (t.status === "running" && !paused && t.level_started_at) {
    const ends = new Date(t.level_started_at).getTime() + Math.max(1, num(t.blind_minutes)) * 60_000;
    nextLevelInSec = Math.max(0, Math.round((ends - Date.now()) / 1000));
  }

  let myRank: number | null = null;
  if (memberId) {
    const [r] = await sql<{ mine: string | null; above: number }>(
      `with stacks as (
         select s.member_id, s.stack from table_seats s
         join cash_tables c on c.id = s.table_id
         join tournament_entries e on e.tournament_id = $1 and e.member_id = s.member_id
         where (c.tournament_id = $1 or c.id = (select x.table_id from tournaments x where x.id = $1))
           and c.status = 'open' and s.member_id is not null and e.finish_place is null)
       select (select stack from stacks where member_id = $2 limit 1) as mine,
         (select count(*)::int from stacks
           where stack > (select stack from stacks where member_id = $2 limit 1)) as above`,
      [tournamentId, memberId],
    );
    if (r?.mine != null) myRank = num(r.above) + 1;
  }

  const bountyPct = num(t.bounty_pct);
  const bounties: Record<string, number> = {};
  let myBountiesWon = 0;
  if (bountyPct > 0) {
    const rows = await sql<{ member_id: string; bounty: string; bounties_won: string; finish_place: number | null }>(
      `select member_id, bounty, bounties_won, finish_place from tournament_entries where tournament_id = $1`,
      [tournamentId],
    );
    for (const r of rows) {
      if (r.finish_place == null) bounties[r.member_id] = num(r.bounty);
      if (r.member_id === memberId) myBountiesWon = num(r.bounties_won);
    }
  }

  return {
    title: t.title,
    bountyPct,
    bounties,
    myBountiesWon,
    nextLevelInSec,
    paused,
    placesPaid,
    playersLeft,
    entries,
    averageStack,
    myRank,
  };
}
