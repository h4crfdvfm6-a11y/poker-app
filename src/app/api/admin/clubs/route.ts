import { logAdmin } from "@/lib/admin-audit";
import { requireClubAdmin } from "@/lib/admin-auth";
import {
  answerJoinRequest,
  approveApplication,
  declineApplication,
  listApplications,
  listJoinRequests,
} from "@/lib/club-network";
import { closeReport, listReports, setClubSuspended } from "@/lib/safety";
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
  const reports = await listReports(ctx);
  return Response.json({
    super: ctx.super,
    joins,
    reports,
    applications: network?.pending ?? [],
    clubs: network?.clubs ?? [],
  });
}

/**
 * { action: "accept" | "refuse", id }   — a join request for this club
 * { action: "approve" | "decline", id } — a new club application (app owners only)
 * { action: "close-report", id }         — a report has been dealt with
 * { action: "suspend" | "restore", id }  — pause / restore a club (app owners only)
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
    if (body.action === "close-report") {
      await closeReport(reqId, ctx);
      await logAdmin("Report closed", reqId, ctx.clubId);
      return Response.json({ ok: true });
    }
    if (body.action === "suspend" || body.action === "restore") {
      if (!ctx.super) return Response.json({ error: "Only the app owners can pause clubs" }, { status: 403 });
      const out = await setClubSuspended(reqId, body.action === "suspend");
      await logAdmin(
        body.action === "suspend" ? "Club paused" : "Club restored",
        body.action === "suspend" ? `${out.name} · ${out.tables} tables closed, ${out.tournaments} tournaments cancelled` : out.name,
      );
      return Response.json(out);
    }
    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
