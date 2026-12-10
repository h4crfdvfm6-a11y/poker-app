import { after } from "next/server";
import { cancelMyRequest, myLatestRequest, requestChips } from "@/lib/chip-requests";
import { assertSameOrigin } from "@/lib/csrf";
import { getPlayerId } from "@/lib/session";
import { notifyOwners } from "@/lib/web-push";
import { sql } from "@/lib/db";

/** Your latest chip request (waiting, or answered in the last day). */
export async function GET() {
  const playerId = await getPlayerId();
  if (!playerId) return Response.json({ request: null });
  return Response.json({ request: await myLatestRequest(playerId) });
}

/** Ask the club for chips: the owners with notifications on get a message on their phone. */
export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const playerId = await getPlayerId();
  if (!playerId) return Response.json({ error: "Join the club first" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { amount?: number };
  try {
    const req = await requestChips(playerId, Number(body.amount));
    const [me] = await sql<{ club_id: string }>("select club_id from members where id = $1", [playerId]);
    // the owners of the player's own club are told
    after(() => notifyOwners(me?.club_id));
    return Response.json({ request: req });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}

/** Take back your waiting request. */
export async function DELETE(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const playerId = await getPlayerId();
  if (!playerId) return Response.json({ error: "Join the club first" }, { status: 401 });
  await cancelMyRequest(playerId);
  return Response.json({ request: null });
}
