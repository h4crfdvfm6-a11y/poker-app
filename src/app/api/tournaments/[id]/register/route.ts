import {
  registerForTournament,
  unregisterFromTournament,
} from "@/lib/club";
import { tournamentSeat } from "@/lib/late-entry";
import { assertSameOrigin } from "@/lib/csrf";
import { getActivePlayerId } from "@/lib/session";
import { afterRepeatRegister } from "@/lib/sng-repeat";
import { runDueTournaments } from "@/lib/tournament-autostart";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const { id } = await ctx.params;
  const playerId = await getActivePlayerId();
  if (!playerId) {
    return Response.json({ error: "Join the club lobby first" }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as {
    action?: "register" | "unregister";
  };
  try {
    const tournament =
      body.action === "unregister"
        ? await unregisterFromTournament(id, playerId)
        : await registerForTournament(id, playerId);
    const late = tournament.status === "running" && (tournament as { kind?: string }).kind !== "spin";
    // repeating Sit & Go: starts when full, then the next one opens
    if (body.action !== "unregister") await afterRepeatRegister(id).catch(() => undefined);
    // past its start time and only waiting for enough players: it starts now
    await runDueTournaments().catch(() => undefined);
    // joined after the start: the table they sit at, so the phone can go there
    const tableId = body.action !== "unregister" && late ? await tournamentSeat(id, playerId) : null;
    return Response.json({ tournament, tableId });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
