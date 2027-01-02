import { assertSameOrigin } from "@/lib/csrf";
import { requestRabbit } from "@/lib/rabbit-hunt";
import { getPlayerId } from "@/lib/session";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const memberId = await getPlayerId();
  if (!memberId) return Response.json({ error: "Not logged in" }, { status: 401 });
  const body = await request.json().catch(() => null) as { handNo?: unknown } | null;
  if (typeof body?.handNo !== "number" || !Number.isSafeInteger(body.handNo) || body.handNo < 1) {
    return Response.json({ error: "Choose a finished hand" }, { status: 400 });
  }
  try {
    const { id } = await ctx.params;
    return Response.json(await requestRabbit(id, memberId, body.handNo), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return Response.json({ error: "Rabbit hunt is not available for this finished hand" }, { status: 400 });
  }
}
