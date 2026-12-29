import { myHands } from "@/lib/hand-history";
import { getActivePlayerId } from "@/lib/session";

const ID = /^\d{1,18}$/;

/** Your cash hands, 50 at a time (?before=<id> for older ones). ?table=&from=&to= keeps to one game. */
export async function GET(request: Request) {
  const playerId = await getActivePlayerId();
  if (!playerId) return Response.json({ error: "Log in first" }, { status: 401 });
  const q = new URL(request.url).searchParams;
  const [tableId, from, to] = [q.get("table") ?? "", q.get("from") ?? "", q.get("to") ?? ""];
  const game = tableId && ID.test(from) && ID.test(to) ? { tableId, from, to } : undefined;
  return Response.json({ hands: await myHands(playerId, q.get("before") || undefined, 50, game) });
}
