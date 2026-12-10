import { logAdmin } from "@/lib/admin-audit";
import { notMine, requireClubAdmin } from "@/lib/admin-auth";
import { assertSameOrigin } from "@/lib/csrf";
import { grantGems } from "@/lib/shop";

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as {
    memberId?: string;
    amount?: number;
  };
  if (!body.memberId || body.amount == null) {
    return Response.json({ error: "memberId and amount required" }, { status: 400 });
  }
  const other = await notMine(ctx, "member", body.memberId);
  if (other) return other;
  try {
    const member = await grantGems(body.memberId, Number(body.amount));
    await logAdmin("Gems", `${body.memberId} ${Number(body.amount) > 0 ? "+" : ""}${Number(body.amount)}`, ctx.clubId);
    return Response.json({ member });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
