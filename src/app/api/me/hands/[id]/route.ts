import { handDetail } from "@/lib/hand-history";
import { getActivePlayerId } from "@/lib/session";

/** One hand from your history (only hands you played in). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const playerId = await getActivePlayerId();
  if (!playerId) return Response.json({ error: "Log in first" }, { status: 401 });
  const { id } = await params;
  const hand = await handDetail(playerId, id);
  if (!hand) return Response.json({ error: "Hand not found" }, { status: 404 });
  return Response.json({ hand });
}
