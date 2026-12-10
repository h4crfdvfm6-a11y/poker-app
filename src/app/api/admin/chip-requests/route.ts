import { logAdmin } from "@/lib/admin-audit";
import { notMine, requireClubAdmin } from "@/lib/admin-auth";
import { answerRequest, listRequests, pendingCount } from "@/lib/chip-requests";
import { assertSameOrigin } from "@/lib/csrf";

/** Waiting requests and the last answered ones. `?count=1` = just the number waiting (lobby badge). */
export async function GET(request: Request) {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  if (new URL(request.url).searchParams.get("count")) {
    return Response.json({ pending: await pendingCount(ctx.clubId) });
  }
  return Response.json(await listRequests(ctx.clubId));
}

/** { id, action: "send" | "decline", amount? } — amount defaults to what the player asked for. */
export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as {
    id?: string;
    action?: string;
    amount?: number;
    by?: string;
  };
  if (!body.id || (body.action !== "send" && body.action !== "decline")) {
    return Response.json({ error: "id and action required" }, { status: 400 });
  }
  const other = await notMine(ctx, "request", body.id);
  if (other) return other;
  try {
    const req = await answerRequest(body.id, body.action, body.amount);
    const who = String(body.by || ctx.name || "").slice(0, 40);
    await logAdmin(
      body.action === "send" ? "Chip request sent" : "Chip request declined",
      `${req.member_id} · asked ${req.amount}${req.sent_amount ? ` · sent ${req.sent_amount}` : ""}${who ? ` · by ${who}` : ""}`,
      ctx.clubId,
    );
    return Response.json({ request: req, ...(await listRequests(ctx.clubId)) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
