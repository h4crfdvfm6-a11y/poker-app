import { logAdmin } from "@/lib/admin-audit";
import { requireClubAdmin } from "@/lib/admin-auth";
import { clubMemberList, setMemberAlias } from "@/lib/club-members";
import { listJoinRequests } from "@/lib/club-network";
import { assertSameOrigin } from "@/lib/csrf";

/** Members page: the club's players + people asking to join. Club admins only. */
export async function GET() {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  return Response.json({
    me: { super: ctx.super, role: ctx.role ?? null, memberId: ctx.memberId ?? null },
    members: await clubMemberList(ctx.clubId),
    applicants: await listJoinRequests(ctx.clubId),
  });
}

/** Save the admins' private note about a player: { id, alias } */
export async function PATCH(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as { id?: string; alias?: string };
  try {
    const alias = await setMemberAlias(ctx.clubId, String(body.id ?? ""), String(body.alias ?? ""));
    await logAdmin("Player note", alias || "(cleared)", ctx.clubId);
    return Response.json({ alias });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
