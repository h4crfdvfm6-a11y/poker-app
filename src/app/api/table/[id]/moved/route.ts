import { movedTableFor } from "@/lib/mtt";
import { getPlayerId } from "@/lib/session";

/** Tournaments: where the player plays now after being moved, and their result once out. */
export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  try {
    const playerId = await getPlayerId();
    return Response.json(await movedTableFor(id, playerId));
  } catch {
    return Response.json({ tournament: false, running: false, movedTo: null, result: null, stopped: null });
  }
}
