import { logAdmin } from "@/lib/admin-audit";
import { assertSameOrigin } from "@/lib/csrf";
import { requireAdmin } from "@/lib/session";
import { cancelScheduledTournament } from "@/lib/tournament-cancel";
import { setTournamentPayouts } from "@/lib/mtt";

/** Cancel a tournament before it starts (everyone is refunded). */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await context.params;
  try {
    const out = await cancelScheduledTournament(id);
    await logAdmin("Cancel tournament", id);
    return Response.json(out);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}

/** Change the payout percentages before or during a tournament (blank = automatic). */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as { payouts?: string | number[] | null };
  try {
    const payouts = await setTournamentPayouts(id, body.payouts ?? null);
    await logAdmin("Tournament payouts", `${id} · ${payouts ? `${payouts.join("/")}%` : "automatic"}`);
    return Response.json({ payouts });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
