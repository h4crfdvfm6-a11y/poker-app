import { movedTableFor } from "@/lib/mtt";
import { getPlayerId } from "@/lib/session";

/** Multi-table tournaments: where the player plays now, after being moved. */
export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  try {
    const playerId = await getPlayerId();
    return Response.json(await movedTableFor(id, playerId));
  } catch {
    return Response.json({ tournament: false, movedTo: null });
  }
}
