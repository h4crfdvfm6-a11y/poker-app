import { tableClubId } from "@/lib/club";
import { assertSameOrigin } from "@/lib/csrf";
import { REPORT_REASONS, makeReport, playersAtTable, seatMember } from "@/lib/safety";
import { getActivePlayerId } from "@/lib/session";

/** Table ☰ menu → Report a player: the real players here and the report reasons. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const me = await getActivePlayerId();
  if (!me) return Response.json({ error: "Log in first" }, { status: 401 });
  const players = await playersAtTable(id, me);
  return Response.json({
    players: players.map((p) => ({ seat: p.seat, name: p.name })),
    reasons: REPORT_REASONS,
  });
}

/** { action: "report", seat, reason, note? } — report a player at this table to the club. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const { id } = await ctx.params;
  const me = await getActivePlayerId();
  if (!me) return Response.json({ error: "Log in first" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    seat?: number;
    reason?: string;
    note?: string;
  };
  try {
    if (body.action !== "report") return Response.json({ error: "Unknown action" }, { status: 400 });
    const target = await seatMember(id, Number(body.seat), me);
    await makeReport({
      reporterId: me,
      reportedId: target.member_id,
      clubId: await tableClubId(id),
      tableId: id,
      reason: String(body.reason ?? ""),
      note: body.note,
    });
    return Response.json({ ok: true, message: `Thanks. ${target.name} has been reported to the club.` });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
