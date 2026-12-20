import { logAdmin } from "@/lib/admin-audit";
import { requireClubAdmin } from "@/lib/admin-auth";
import { clubMemberList } from "@/lib/club-members";
import { claimBack, counterSummary, sendOut, topUp, tradeRecord } from "@/lib/counter";
import { assertSameOrigin } from "@/lib/csrf";

/** Counter page: club balance, members' chips and the trade record. Club admins only. */
export async function GET() {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const members = await clubMemberList(ctx.clubId);
  return Response.json({
    me: { super: ctx.super, role: ctx.role ?? null },
    summary: await counterSummary(ctx.clubId),
    members: members.map((m) => ({ id: m.id, number: m.number, name: m.name, role: m.role, chips: m.chips, avatar: m.avatar })),
    trades: await tradeRecord(ctx.clubId),
  });
}

/** { action: "send" | "claim" | "topup", ids?: string[], amount: number | "all" } */
export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    ids?: unknown;
    amount?: unknown;
  };
  const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
  const by = ctx.name || (ctx.super ? "Shark Club" : ctx.role || "admin");
  try {
    if (body.action === "topup") {
      if (!ctx.super && ctx.role !== "owner") {
        return Response.json({ error: "Only the club owner can top up" }, { status: 403 });
      }
      const balance = await topUp(ctx.clubId, Number(body.amount), by);
      await logAdmin("Counter top up", `+${Number(body.amount)} → ${balance} · by ${by}`, ctx.clubId);
      return Response.json({ balance });
    }
    if (body.action === "send") {
      const out = await sendOut(ctx.clubId, ids, Number(body.amount), by);
      await logAdmin("Counter send out", `${out.sent} players × ${Number(body.amount)} = ${out.total} · by ${by}`, ctx.clubId);
      return Response.json(out);
    }
    if (body.action === "claim") {
      const out = await claimBack(ctx.clubId, ids, body.amount === "all" ? "all" : Number(body.amount), by);
      await logAdmin("Counter claim back", `${out.claimed} players, ${out.total} · by ${by}`, ctx.clubId);
      return Response.json(out);
    }
    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
