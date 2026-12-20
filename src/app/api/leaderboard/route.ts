import { DEFAULT_CLUB_ID } from "@/lib/club";
import { leaderboard } from "@/lib/club-home";
import { sql } from "@/lib/db";
import { getPlayerId } from "@/lib/session";

/** Club leaderboard. ?days=7|30|0 &by=net|hands. Your own club (Shark Club for visitors). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const raw = Number(url.searchParams.get("days") ?? 7);
  const days = [7, 30, 0].includes(raw) ? raw : 7;
  const by = url.searchParams.get("by") === "hands" ? "hands" : "net";
  const playerId = await getPlayerId();
  const [mine] = playerId
    ? await sql<{ club_id: string }>("select club_id from members where id = $1 and status <> 'removed'", [playerId])
    : [];
  const clubId = mine?.club_id ?? DEFAULT_CLUB_ID;
  return Response.json({ rows: await leaderboard(clubId, days, by, playerId), days, by });
}
