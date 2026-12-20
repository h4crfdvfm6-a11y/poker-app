import { myHands } from "@/lib/hand-history";
import { getPlayerId } from "@/lib/session";

/** Your hand history: your last 50 cash hands (?before=<id> for older ones). */
export async function GET(request: Request) {
  const playerId = await getPlayerId();
  if (!playerId) return Response.json({ error: "Log in first" }, { status: 401 });
  const before = new URL(request.url).searchParams.get("before") || undefined;
  return Response.json({ hands: await myHands(playerId, before) });
}
