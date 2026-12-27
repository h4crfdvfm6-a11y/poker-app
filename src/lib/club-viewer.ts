import { DEFAULT_CLUB_ID } from "./club";
import { sql } from "./db";
import type { Viewer } from "./games";
import { getPlayerId, isAdmin } from "./session";

/** Who is looking at the club's games: a member of it, or its admin. Null for anyone else. */
export async function clubViewer(): Promise<Viewer | null> {
  const playerId = await getPlayerId();
  const [me] = playerId
    ? await sql<{ club_id: string; role: string }>(
        "select club_id, role from members where id = $1 and status <> 'removed'",
        [playerId],
      )
    : [];
  const clubId = me?.club_id ?? DEFAULT_CLUB_ID;
  const admin = me?.role === "owner" || me?.role === "manager" || (clubId === DEFAULT_CLUB_ID && (await isAdmin()));
  if (!me && !admin) return null;
  return { memberId: me ? playerId : null, clubId, admin };
}
