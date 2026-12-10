import { logAdmin } from "@/lib/admin-audit";
import { requireClubAdmin } from "@/lib/admin-auth";
import { getBotFloat, topUpBotFloat } from "@/lib/club";
import { assertSameOrigin } from "@/lib/csrf";

export async function GET() {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  return Response.json({ botFloat: await getBotFloat(ctx.clubId) });
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as { amount?: number };
  try {
    await topUpBotFloat(Number(body.amount ?? 0), ctx.clubId);
    await logAdmin("Top up bot fund", `+${Number(body.amount ?? 0)}`, ctx.clubId);
    return Response.json({ botFloat: await getBotFloat(ctx.clubId) });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
