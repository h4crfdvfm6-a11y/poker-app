import { logAdmin } from "@/lib/admin-audit";
import { notMine, requireClubAdmin } from "@/lib/admin-auth";
import { assertSameOrigin } from "@/lib/csrf";
import { cancelScheduledTournament } from "@/lib/tournament-cancel";
import { setTournamentPayouts } from "@/lib/mtt";
import { saveOptions } from "@/lib/option-store";
import { describeOptions, TOURNAMENT_OPTIONS } from "@/lib/play-options";

/** Cancel a tournament before it starts (everyone is refunded). */
export async function DELETE(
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
    const out = await cancelScheduledTournament(id);
    await logAdmin("Cancel tournament", id, ctx.clubId);
    return Response.json(out);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}

/**
 * Change the payout percentages before or during a tournament (blank = automatic),
 * or its extra options before it starts.
 */
export async function PATCH(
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
  const body = (await request.json().catch(() => ({}))) as {
    payouts?: string | number[] | null;
    options?: unknown;
  };
  try {
    if (body.options !== undefined) {
      const changed = await saveOptions("tournament", id, ctx.clubId, body.options);
      const extra = describeOptions(TOURNAMENT_OPTIONS, changed);
      if (extra) await logAdmin("Tournament options", `${id} · ${extra}`, ctx.clubId);
      // only options were sent: the payouts stay as they are
      if (body.payouts === undefined) return Response.json({ ok: true });
    }
    const payouts = await setTournamentPayouts(id, body.payouts ?? null);
    await logAdmin("Tournament payouts", `${id} · ${payouts ? `${payouts.join("/")}%` : "automatic"}`, ctx.clubId);
    return Response.json({ payouts });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
