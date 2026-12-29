import { sql } from "./db";
import { bbPer100, itmPercent, roiPercent } from "./rates-math";

/**
 * Extra My Data numbers: BB/100 for cash games, and tournament ITM and ROI.
 */

export type CashRates = { hands: number; bbPer100: number | null };

export type TournamentRates = {
  finished: number;
  itm: number | null;
  roi: number | null;
  staked: number;
  returned: number;
};

/** BB/100 for cash hands in the last `days` days (0 = all time). Hands with no big blind are left out. */
export async function cashRates(memberId: string, days: number): Promise<CashRates> {
  const since = days > 0 ? new Date(Date.now() - days * 86_400_000).toISOString() : null;
  const [row] = await sql<{ hands: string; bb_result: string | null }>(
    `select count(*) as hands, sum(m.net / f.bb) as bb_result
     from member_fees m join hand_fees f on f.id = m.hand_fee_id
     where m.member_id = $1 and f.bb > 0
       and ($2::timestamptz is null or m.created_at >= $2::timestamptz)`,
    [memberId, since],
  );
  const hands = Number(row?.hands ?? 0);
  return { hands, bbPer100: bbPer100(Number(row?.bb_result ?? 0), hands) };
}

/**
 * ITM and ROI for tournaments you have finished in the last `days` days (0 = all time).
 * The day that counts is the day you finished (busted_at, also set for the winner), not the day you registered.
 * Staked = buy-in + fee for each entry, plus each rebuy. Returned = prize + bounties won.
 */
export async function tournamentRates(memberId: string, days: number): Promise<TournamentRates> {
  const since = days > 0 ? new Date(Date.now() - days * 86_400_000).toISOString() : null;
  const [row] = await sql<{
    finished: string;
    paid: string;
    staked: string | null;
    returned: string | null;
  }>(
    `select count(*) filter (where e.finish_place is not null) as finished,
            count(*) filter (where e.finish_place is not null and e.prize > 0) as paid,
            coalesce(sum((t.buy_in + t.fee) * (1 + coalesce(rb.n, 0)))
              filter (where e.finish_place is not null), 0) as staked,
            coalesce(sum(e.prize + e.bounties_won) filter (where e.finish_place is not null), 0) as returned
     from tournament_entries e
     join tournaments t on t.id = e.tournament_id
     left join lateral (
       select count(*)::int as n from tournament_rebuys r
       where r.tournament_id = e.tournament_id and r.member_id = e.member_id
     ) rb on true
     where e.member_id = $1
       and ($2::timestamptz is null or e.busted_at >= $2::timestamptz)`,
    [memberId, since],
  );
  const finished = Number(row?.finished ?? 0);
  const staked = Number(row?.staked ?? 0);
  const returned = Number(row?.returned ?? 0);
  return {
    finished,
    itm: itmPercent(finished, Number(row?.paid ?? 0)),
    roi: roiPercent(staked, returned),
    staked,
    returned,
  };
}
