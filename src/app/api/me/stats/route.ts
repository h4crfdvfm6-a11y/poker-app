import { myStats } from "@/lib/hand-history";
import { cashRates, tournamentRates } from "@/lib/my-rates";
import { getPlayerId } from "@/lib/session";

/** Your cash-game numbers. ?days=7|30|0 (0 = all time). */
export async function GET(request: Request) {
  const playerId = await getPlayerId();
  if (!playerId) return Response.json({ error: "Log in first" }, { status: 401 });
  const raw = Number(new URL(request.url).searchParams.get("days") ?? 7);
  const days = [7, 30, 0].includes(raw) ? raw : 7;
  const [stats, cash, tournaments] = await Promise.all([
    myStats(playerId, days),
    cashRates(playerId, days),
    tournamentRates(playerId, days),
  ]);
  return Response.json({ stats, rates: { cash, tournaments }, days });
}
