import { cashRates, tournamentRates } from "@/lib/my-rates";
import { myPreflopRates, myStats, myStreetStats } from "@/lib/hand-history";
import { getActivePlayerId } from "@/lib/session";

/** Your cash-game numbers. ?days=7|30|0 (0 = all time). */
export async function GET(request: Request) {
  const playerId = await getActivePlayerId();
  if (!playerId) return Response.json({ error: "Log in first" }, { status: 401 });
  const raw = Number(new URL(request.url).searchParams.get("days") ?? 7);
  const days = [7, 30, 0].includes(raw) ? raw : 7;
  const game = new URL(request.url).searchParams.get("game") || "";
  const [stats, preflop, cash, tournaments, streets] = await Promise.all([
    myStats(playerId, days),
    myPreflopRates(playerId, days),
    cashRates(playerId, days),
    tournamentRates(playerId, days),
    myStreetStats(playerId, days, game || undefined),
  ]);
  return Response.json({ stats, preflop, rates: { cash, tournaments }, streets, days, game });
}
