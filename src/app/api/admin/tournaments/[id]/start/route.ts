import { logAdmin } from "@/lib/admin-audit";
import { notMine, requireClubAdmin } from "@/lib/admin-auth";
import { startTournament } from "@/lib/tournament";
import { openNextRepeat } from "@/lib/sng-repeat";
import { assertSameOrigin } from "@/lib/csrf";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const { id } = await context.params;
  const other = await notMine(ctx, "tournament", id);
  if (other) return other;
  try {
    const tournament = await startTournament(id);
    // a repeating Sit & Go started early by the admin: open the next one
    await openNextRepeat(id).catch(() => undefined);
    await logAdmin("Start tournament", tournament?.title ?? id, ctx.clubId);
    return Response.json({ tournament });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
