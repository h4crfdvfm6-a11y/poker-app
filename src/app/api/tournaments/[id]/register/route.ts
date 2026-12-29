import {
  registerForTournament,
  unregisterFromTournament,
} from "@/lib/club";
import { assertSameOrigin } from "@/lib/csrf";
import { getActivePlayerId } from "@/lib/session";
import { afterRepeatRegister } from "@/lib/sng-repeat";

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
    // repeating Sit & Go: starts when full, then the next one opens
    if (body.action !== "unregister") await afterRepeatRegister(id).catch(() => undefined);
    return Response.json({ tournament });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
