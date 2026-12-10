import { logAdmin } from "@/lib/admin-audit";
import { notMine, requireClubAdmin } from "@/lib/admin-auth";
import { addMember, listMembers } from "@/lib/club";
import { removeMember } from "@/lib/admin-actions";
import { assertSameOrigin } from "@/lib/csrf";
import { sql } from "@/lib/db";

export async function GET() {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  // hide removed players and the test bots
  const members = (await listMembers(ctx.clubId)).filter(
    (m) => (m as { status?: string }).status !== "removed" && m.role !== "bot",
  );
  return Response.json({ members });
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as {
    displayName?: string;
    startingChips?: number;
  };
  if (!body.displayName?.trim()) {
    return Response.json({ error: "Name required" }, { status: 400 });
  }
  try {
    const member = await addMember(
      body.displayName,
      Number(body.startingChips ?? 5000),
      ctx.clubId,
    );
    await logAdmin("Add player", `${member?.display_name} · ${Number(body.startingChips ?? 5000)} chips`, ctx.clubId);
    return Response.json({ member });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}

/**
 * Change a player's job in the club: { id, role: "player" | "manager" | "owner" }.
 * Managers run the club's admin; only the club owner (or the app owners) can
 * make managers, and only the app owners can make or change an owner.
 */
export async function PATCH(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as { id?: string; role?: string };
  const role = String(body.role ?? "");
  if (!["player", "manager", "owner"].includes(role)) {
    return Response.json({ error: "Role must be player, manager or owner" }, { status: 400 });
  }
  const other = await notMine(ctx, "member", body.id);
  if (other) return other;
  const [m] = await sql<{ role: string; display_name: string }>(
    "select role, display_name from members where id = $1",
    [body.id],
  );
  if (!m || !["player", "manager", "owner", "admin"].includes(m.role)) {
    return Response.json({ error: "This account's job can't be changed" }, { status: 400 });
  }
  if (!ctx.super && ctx.role !== "owner") {
    return Response.json({ error: "Only the club owner can change jobs" }, { status: 403 });
  }
  if (!ctx.super && (role === "owner" || m.role === "owner")) {
    return Response.json({ error: "Only the app owners can change a club owner" }, { status: 403 });
  }
  await sql("update members set role = $2 where id = $1", [body.id, role]);
  await logAdmin("Change job", `${m.display_name}: ${m.role} → ${role}`, ctx.clubId);
  return Response.json({ ok: true, role });
}

/** Remove a player from the club (takes their chips back). */
export async function DELETE(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const memberId = new URL(request.url).searchParams.get("id");
  if (!memberId) return Response.json({ error: "id required" }, { status: 400 });
  if (memberId === ctx.memberId) {
    return Response.json({ error: "You can't remove yourself" }, { status: 400 });
  }
  const [target] = await sql<{ role: string }>("select role from members where id = $1", [memberId]);
  if (!ctx.super && (target?.role === "owner" || (ctx.role === "manager" && target?.role === "manager"))) {
    return Response.json({ error: "Only the club owner can remove a manager" }, { status: 403 });
  }
  try {
    await removeMember(memberId, ctx.clubId);
    await logAdmin("Remove player", memberId, ctx.clubId);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
