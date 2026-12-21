import { recentBbjpHits } from "@/lib/bbjp-hits";
import { DEFAULT_CLUB_ID, getBbjp } from "@/lib/club";
import { sql } from "@/lib/db";
import { getPlayerId } from "@/lib/session";

/** Bad Beat Jackpot page: both jackpots, their backups, the rules and the last wins. */
export async function GET() {
  const playerId = await getPlayerId();
  const [mine] = playerId
    ? await sql<{ club_id: string }>("select club_id from members where id = $1 and status <> 'removed'", [playerId])
    : [];
  const clubId = mine?.club_id ?? DEFAULT_CLUB_ID;
  const b = await getBbjp(clubId);
  return Response.json({
    enabled: b.enabled,
    holdem: { balance: Number(b.balance), backup: b.backup, hand: b.minimum_hand ?? b.trigger_hand },
    omaha: { balance: b.omaha_balance, backup: b.omaha_backup },
    backupPct: b.backup_pct,
    feeSharePct: b.rake_share_pct,
    hits: await recentBbjpHits(clubId, 20),
  });
}
