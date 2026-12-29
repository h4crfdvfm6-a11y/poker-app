import { myGames, readGroup, readOffset } from "@/lib/games";
import { getActivePlayerId } from "@/lib/session";

/** Your games, 20 at a time: cash games and tournaments. ?group=NLH|PLO|... &offset= */
export async function GET(request: Request) {
  const playerId = await getActivePlayerId();
  if (!playerId) return Response.json({ error: "Log in first" }, { status: 401 });
  const q = new URL(request.url).searchParams;
  return Response.json(await myGames(playerId, readGroup(q.get("group")), readOffset(q.get("offset"))));
}
