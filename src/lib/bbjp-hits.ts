import { sql } from "./db";

/**
 * Bad Beat Jackpot wins: kept for the winners list on /jackpot and the
 * "jackpot hit!" announcement in every player's lobby.
 */

export type BbjpHit = {
  id: string;
  at: string;
  tableTitle: string;
  gameType: string;
  potKind: "holdem" | "omaha";
  pool: number;
  loserName: string;
  loserHand: string;
  loserPay: number;
  winnerName: string;
  winnerHand: string;
  winnerPay: number;
  othersPay: number;
  othersCount: number;
  nextStart: number;
};

/** Never throws: a failed record must not undo the payout. */
export async function recordBbjpHit(h: {
  clubId: string;
  tableId: string;
  gameType: string;
  handNo: number;
  potKind: "holdem" | "omaha";
  pool: number;
  loserName: string;
  loserHand: string;
  loserPay: number;
  winnerName: string;
  winnerHand: string;
  winnerPay: number;
  othersPay: number;
  othersCount: number;
  nextStart: number;
}) {
  try {
    await sql(
      `insert into bbjp_hits (club_id, table_id, table_title, game_type, hand_no, pot_kind, pool,
         loser_name, loser_hand, loser_pay, winner_name, winner_hand, winner_pay,
         others_pay, others_count, next_start)
       values ($1, $2, coalesce((select title from cash_tables where id = $2), ''), $3, $4, $5, $6,
         $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        h.clubId,
        h.tableId,
        h.gameType,
        h.handNo,
        h.potKind,
        h.pool,
        h.loserName,
        h.loserHand,
        h.loserPay,
        h.winnerName,
        h.winnerHand,
        h.winnerPay,
        h.othersPay,
        h.othersCount,
        h.nextStart,
      ],
    );
  } catch (error) {
    console.error("recordBbjpHit", error);
  }
}

type Row = {
  id: string;
  created_at: Date | string;
  table_title: string;
  game_type: string;
  pot_kind: string;
  pool: string;
  loser_name: string;
  loser_hand: string;
  loser_pay: string;
  winner_name: string;
  winner_hand: string;
  winner_pay: string;
  others_pay: string;
  others_count: number;
  next_start: string;
};

const toHit = (r: Row): BbjpHit => ({
  id: String(r.id),
  at: new Date(r.created_at).toISOString(),
  tableTitle: r.table_title,
  gameType: r.game_type,
  potKind: r.pot_kind === "omaha" ? "omaha" : "holdem",
  pool: Number(r.pool),
  loserName: r.loser_name,
  loserHand: r.loser_hand,
  loserPay: Number(r.loser_pay),
  winnerName: r.winner_name,
  winnerHand: r.winner_hand,
  winnerPay: Number(r.winner_pay),
  othersPay: Number(r.others_pay),
  othersCount: Number(r.others_count),
  nextStart: Number(r.next_start),
});

/** The club's last jackpot wins, newest first. */
export async function recentBbjpHits(clubId: string, limit = 20): Promise<BbjpHit[]> {
  try {
    const rows = await sql<Row>(
      `select * from bbjp_hits where club_id = $1 order by id desc limit $2`,
      [clubId, Math.min(50, Math.max(1, limit))],
    );
    return rows.map(toHit);
  } catch {
    return [];
  }
}

/** The newest win of the last 2 days, for the lobby announcement (or null). */
export async function latestBbjpHit(clubId: string): Promise<BbjpHit | null> {
  try {
    const [row] = await sql<Row>(
      `select * from bbjp_hits where club_id = $1 and created_at >= now() - interval '2 days'
       order by id desc limit 1`,
      [clubId],
    );
    return row ? toHit(row) : null;
  } catch {
    return null;
  }
}
