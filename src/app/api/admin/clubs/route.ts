import { logAdmin } from "@/lib/admin-audit";
import { requireClubAdmin } from "@/lib/admin-auth";
import {
  answerJoinRequest,
  approveApplication,
  declineApplication,
  listApplications,
  listJoinRequests,
} from "@/lib/club-network";
import { assertSameOrigin } from "@/lib/csrf";

/**
 * Admin → Requests (club part): players asking to join this club, and — for the
 * app owners only — people asking to open a new club, plus every club on the app.
 */
export async function GET() {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const joins = await listJoinRequests(ctx.clubId);
  const network = ctx.super ? await listApplications() : null;
  return Response.json({ super: ctx.super, joins, applications: network?.pending ?? [], clubs: network?.clubs ?? [] });
}

/**
 * { action: "accept" | "refuse", id }   — a join request for this club
 * { action: "approve" | "decline", id } — a new club application (app owners only)
 */
export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as { action?: string; id?: string };
  const reqId = String(body.id ?? "");
  try {
    if (body.action === "accept" || body.action === "refuse") {
      const out = await answerJoinRequest(reqId, body.action === "accept", ctx.clubId);
      await logAdmin(out.accepted ? "Player joined" : "Join refused", out.name, ctx.clubId);
      return Response.json(out);
    }
    if (body.action === "approve" || body.action === "decline") {
      if (!ctx.super) return Response.json({ error: "Only the app owners can open clubs" }, { status: 403 });
      if (body.action === "approve") {
        const club = await approveApplication(reqId);
        await logAdmin("New club approved", `${club.name} · club ID ${club.invite_code}`);
        return Response.json({ club });
      }
      const out = await declineApplication(reqId);
      await logAdmin("New club declined", out.club_name);
      return Response.json(out);
    }
    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
