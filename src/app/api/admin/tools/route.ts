import { listAdminAudit, logAdmin } from "@/lib/admin-audit";
import { notMine, requireClubAdmin } from "@/lib/admin-auth";
import { chipCheck, liveOverview, setTournamentPaused, voidHand } from "@/lib/admin-tools";
import { assertSameOrigin } from "@/lib/csrf";
import { resetClubForTest } from "@/lib/club-reset";

/** Admin Tools tab: chip check, live tables / tournaments, admin log. */
export async function GET() {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const [check, live, audit] = await Promise.all([
    chipCheck(ctx.clubId),
    liveOverview(ctx.clubId),
    listAdminAudit(100, ctx.clubId),
  ]);
  // only the app owners can reset Shark Club for a test
  return Response.json({ check, live, audit, canReset: ctx.super });
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as {
    action?: "void" | "pause" | "resume" | "reset";
    tableId?: string;
    tournamentId?: string;
    keepName?: string;
    confirm?: string;
  };
  try {
    if (body.action === "void" && body.tableId) {
      const other = await notMine(ctx, "table", body.tableId);
      if (other) return other;
      const out = await voidHand(body.tableId);
      await logAdmin(
        "Void hand",
        `${out.table} · hand #${out.handNo} · ${out.refunds.map((r) => `${r.name} +${r.back}`).join(", ")}`,
        ctx.clubId,
      );
      return Response.json(out);
    }
    if ((body.action === "pause" || body.action === "resume") && body.tournamentId) {
      const other = await notMine(ctx, "tournament", body.tournamentId);
      if (other) return other;
      const out = await setTournamentPaused(body.tournamentId, body.action === "pause");
      await logAdmin(body.action === "pause" ? "Pause tournament" : "Resume tournament", out.title, ctx.clubId);
      return Response.json(out);
    }
    if (body.action === "reset") {
      if (!ctx.super) return Response.json({ error: "Only the app owners can reset the club" }, { status: 403 });
      if (body.confirm !== "RESET") throw new Error("Type RESET to confirm");
      const out = await resetClubForTest(body.keepName ?? "");
      await logAdmin(
        "Reset club for a test",
        `${out.keeper} keeps ${out.keeperBalance} · ${out.playersReset} players to 0 (${out.chipsRemoved}) · ${out.tablesClosed} tables closed · ${out.tournamentsCancelled} tournaments cancelled · rake and jackpot 0, bot fund reset`,
        ctx.clubId,
      );
      return Response.json(out);
    }
    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
