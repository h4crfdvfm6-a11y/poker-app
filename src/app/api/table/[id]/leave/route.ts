import { after } from "next/server";
import { finishLeave, requestLeave } from "@/lib/seat-presence";
import { getTableView } from "@/lib/table-play";
import { getPlayerId } from "@/lib/session";
import { assertSameOrigin } from "@/lib/csrf";
import { orderHands } from "@/lib/poker/hand-order";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const { id } = await ctx.params;
  const playerId = await getPlayerId();
  if (!playerId) {
    return Response.json({ error: "Not logged in" }, { status: 401 });
  }
  try {
    const result = await requestLeave(id, playerId);
    if (result === "not-seated") {
      return Response.json({ error: "Not seated" }, { status: 400 });
    }
    if (result === "after-hand") {
      after(() => finishLeave(id, playerId).catch(() => undefined));
    }
    const view = orderHands(await getTableView(id, playerId));
    return Response.json({ ...view, leave: result });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
