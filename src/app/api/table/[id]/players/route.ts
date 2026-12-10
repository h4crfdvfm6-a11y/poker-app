import { tableClubId } from "@/lib/club";
import { assertSameOrigin } from "@/lib/csrf";
import {
  REPORT_REASONS,
  blockPlayer,
  makeReport,
  myBlocks,
  playersAtTable,
  seatMember,
  unblockPlayer,
} from "@/lib/safety";
import { getPlayerId } from "@/lib/session";

/** Table ☰ menu → Players: the real players here, who I've blocked, and report reasons. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const me = await getPlayerId();
  if (!me) return Response.json({ error: "Log in first" }, { status: 401 });
  const [players, blocked] = await Promise.all([playersAtTable(id, me), myBlocks(me)]);
  return Response.json({
    players: players.map((p) => ({ seat: p.seat, name: p.name, blocked: p.blocked })),
    blocked,
    reasons: REPORT_REASONS,
  });
}

/**
 * { action: "block" | "report", seat, reason?, note? } — a player at this table
 * { action: "unblock", memberId }                       — someone I blocked before
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const { id } = await ctx.params;
  const me = await getPlayerId();
  if (!me) return Response.json({ error: "Log in first" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    seat?: number;
    memberId?: string;
    reason?: string;
    note?: string;
  };
  try {
    if (body.action === "unblock") {
      await unblockPlayer(me, String(body.memberId ?? ""));
      return Response.json({ ok: true, message: "Unblocked." });
    }
    const target = await seatMember(id, Number(body.seat), me);
    if (body.action === "block") {
      await blockPlayer(me, target.member_id);
      return Response.json({ ok: true, message: `${target.name} is blocked. You won't see their reactions.` });
    }
    if (body.action === "report") {
      await makeReport({
        reporterId: me,
        reportedId: target.member_id,
        clubId: await tableClubId(id),
        tableId: id,
        reason: String(body.reason ?? ""),
        note: body.note,
      });
      return Response.json({ ok: true, message: `Thanks. ${target.name} has been reported to the club.` });
    }
    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
