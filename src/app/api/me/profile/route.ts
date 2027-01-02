import { publicProfile } from "@/lib/profile";
import { getActivePlayerId } from "@/lib/session";

/** Your table name, avatar and flag, as other players see them. */
export async function GET() {
  const playerId = await getActivePlayerId();
  if (!playerId) return Response.json({ error: "Log in first" }, { status: 401 });
  const profile = await publicProfile(playerId);
  if (!profile) return Response.json({ error: "Log in first" }, { status: 401 });
  return Response.json({ profile });
}
