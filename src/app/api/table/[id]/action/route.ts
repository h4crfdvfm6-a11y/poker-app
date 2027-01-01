import { playerAction, playerOfcSet, playerRunVote } from "@/lib/table-play";
import { getPlayerId } from "@/lib/session";
import type { ActionType } from "@/lib/poker/engine";
import type { OfcPlacement } from "@/lib/poker/ofc";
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
  const body = (await request.json().catch(() => ({}))) as {
    type?: ActionType | "ofc_set" | "run_vote";
    amount?: number;
    /** the decision this move is for, from the table view */
    decision?: unknown;
    placements?: OfcPlacement[];
    discardIndex?: number | number[] | null;
    handNo?: number;
    dealRound?: number;
  };
  try {
    if (body.type === "ofc_set") {
      return Response.json(
        await playerOfcSet(
          id,
          playerId,
          body.placements || [],
          body.discardIndex ?? null,
          body.handNo != null && body.dealRound != null
            ? { handNo: body.handNo, dealRound: body.dealRound }
            : undefined,
        ),
      );
    }
    if (!body.type) {
      return Response.json({ error: "Action type required" }, { status: 400 });
    }
    if (body.type === "run_vote") {
      return Response.json(orderHands(await playerRunVote(id, playerId, Number(body.amount))));
    }
    const amount = Number(body.amount ?? 0);
    if (!Number.isFinite(amount)) {
      return Response.json({ error: "Bad bet size" }, { status: 400 });
    }
    return Response.json(
      orderHands(await playerAction(id, playerId, body.type, amount, {
        // a page opened before this existed sends none
        decision: typeof body.decision === "string" ? body.decision : undefined,
      })),
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
