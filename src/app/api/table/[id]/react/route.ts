import { assertSameOrigin } from "@/lib/csrf";
import { freeEmojis, listReactions, postReaction } from "@/lib/reactions";
import { getPlayerId } from "@/lib/session";
import { sql } from "@/lib/db";
import { getMemberCosmetics } from "@/lib/shop";
import { blockedIds } from "@/lib/safety";
import type { Reaction } from "@/lib/reactions";

/** Reactions for this viewer: none from players they blocked, and no member ids. */
async function forViewer(list: Reaction[], viewerId: string | null) {
  const hidden = viewerId && list.length ? await blockedIds(viewerId) : new Set<string>();
  return list
    .filter((r) => !hidden.has(r.memberId))
    .map(({ memberId: _memberId, ...rest }) => rest);
}

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  // Only return in-memory reactions; listReactions never allocates for unknown ids.
  const exists = await sql<{ id: string }>(
    `select id from cash_tables where id = $1 limit 1`,
    [id],
  );
  if (!exists.length) {
    return Response.json({ reactions: [], emojis: freeEmojis() });
  }
  return Response.json({
    reactions: await forViewer(listReactions(id), await getPlayerId()),
    emojis: freeEmojis(),
  });
}

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const { id } = await ctx.params;
  const playerId = await getPlayerId();
  if (!playerId) {
    return Response.json({ error: "Not logged in" }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as { emoji?: string };
  if (!body.emoji) {
    return Response.json({ error: "emoji required" }, { status: 400 });
  }
  const seated = await sql<{ seat_no: number; display_name: string }>(
    `select seat_no, display_name from table_seats
     where table_id = $1 and member_id = $2`,
    [id, playerId],
  );
  if (!seated.length) {
    return Response.json({ error: "Sit first" }, { status: 403 });
  }
  let allowFire = false;
  try {
    const cos = await getMemberCosmetics(playerId);
    allowFire = cos.owned.includes("react_fire");
  } catch {
    allowFire = false;
  }
  try {
    const reaction = postReaction({
      tableId: id,
      memberId: playerId,
      seat: seated[0]!.seat_no,
      name: seated[0]!.display_name,
      emoji: body.emoji,
      allowFirePack: allowFire,
    });
    const { memberId: _memberId, ...mine } = reaction;
    return Response.json({
      reaction: mine,
      reactions: await forViewer(listReactions(id), playerId),
      emojis: allowFire ? [...freeEmojis(), "💥", "🚀", "🫠", "👀"] : freeEmojis(),
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
