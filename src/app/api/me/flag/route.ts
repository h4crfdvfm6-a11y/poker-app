import { setFlag } from "@/lib/player-flags";
import { assertSameOrigin } from "@/lib/csrf";
import { getActivePlayerId } from "@/lib/session";

/** Choose or clear your country flag. Empty means off. The app never guesses one. */
export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const playerId = await getActivePlayerId();
  if (!playerId) return Response.json({ error: "Join the club first" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { flag?: string | null };
  try {
    const raw = body.flag;
    const flag = await setFlag(playerId, raw == null ? null : String(raw));
    return Response.json({ flag });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
