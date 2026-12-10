import { logAdmin } from "@/lib/admin-audit";
import { notMine, requireClubAdmin } from "@/lib/admin-auth";
import { sendChips } from "@/lib/club";
import { assertSameOrigin } from "@/lib/csrf";

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as {
    memberId?: string;
    amount?: number;
    reason?: string;
  };
  if (!body.memberId || body.amount == null) {
    return Response.json({ error: "memberId and amount required" }, { status: 400 });
  }
  const other = await notMine(ctx, "member", body.memberId);
  if (other) return other;
  try {
    const member = await sendChips(
      body.memberId,
      Number(body.amount),
      body.reason || "admin_send",
    );
    await logAdmin(
      Number(body.amount) > 0 ? "Add chips" : "Remove chips",
      `${member.display_name} ${Number(body.amount) > 0 ? "+" : ""}${Number(body.amount)} → ${member.chip_balance}${ctx.name ? ` · by ${ctx.name}` : ""}`,
      ctx.clubId,
    );
    return Response.json({ member });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
