import { myStats } from "@/lib/hand-history";
import { getPlayerId } from "@/lib/session";

/** Your cash-game numbers. ?days=7|30|0 (0 = all time). */
export async function GET(request: Request) {
  const playerId = await getPlayerId();
  if (!playerId) return Response.json({ error: "Log in first" }, { status: 401 });
  const raw = Number(new URL(request.url).searchParams.get("days") ?? 7);
  const days = [7, 30, 0].includes(raw) ? raw : 7;
  return Response.json({ stats: await myStats(playerId, days), days });
}
