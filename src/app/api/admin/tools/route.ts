import { listAdminAudit, logAdmin } from "@/lib/admin-audit";
import { chipCheck, liveOverview, setTournamentPaused, voidHand } from "@/lib/admin-tools";
import { assertSameOrigin } from "@/lib/csrf";
import { requireAdmin } from "@/lib/session";
import { resetClubForTest } from "@/lib/club-reset";

/** Admin Tools tab: chip check, live tables / tournaments, admin log. */
export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  const [check, live, audit] = await Promise.all([chipCheck(), liveOverview(), listAdminAudit(100)]);
  return Response.json({ check, live, audit });
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const denied = await requireAdmin();
  if (denied) return denied;
  const body = (await request.json().catch(() => ({}))) as {
    action?: "void" | "pause" | "resume" | "reset";
    tableId?: string;
    tournamentId?: string;
    keepName?: string;
    confirm?: string;
  };
  try {
    if (body.action === "void" && body.tableId) {
      const out = await voidHand(body.tableId);
      await logAdmin(
        "Void hand",
        `${out.table} · hand #${out.handNo} · ${out.refunds.map((r) => `${r.name} +${r.back}`).join(", ")}`,
      );
      return Response.json(out);
    }
    if ((body.action === "pause" || body.action === "resume") && body.tournamentId) {
      const out = await setTournamentPaused(body.tournamentId, body.action === "pause");
      await logAdmin(body.action === "pause" ? "Pause tournament" : "Resume tournament", out.title);
      return Response.json(out);
    }
    if (body.action === "reset") {
      if (body.confirm !== "RESET") throw new Error("Type RESET to confirm");
      const out = await resetClubForTest(body.keepName ?? "");
      await logAdmin(
        "Reset club for a test",
        `${out.keeper} keeps ${out.keeperBalance} · ${out.playersReset} players to 0 (${out.chipsRemoved}) · ${out.tablesClosed} tables closed · ${out.tournamentsCancelled} tournaments cancelled · rake and jackpot 0, bot fund reset`,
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
