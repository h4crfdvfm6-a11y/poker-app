import { logAdmin } from "@/lib/admin-audit";
import { answerRequest, listRequests, pendingCount } from "@/lib/chip-requests";
import { assertSameOrigin } from "@/lib/csrf";
import { requireAdmin } from "@/lib/session";

/** Waiting requests and the last answered ones. `?count=1` = just the number waiting (lobby badge). */
export async function GET(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  if (new URL(request.url).searchParams.get("count")) {
    return Response.json({ pending: await pendingCount() });
  }
  return Response.json(await listRequests());
}

/** { id, action: "send" | "decline", amount? } — amount defaults to what the player asked for. */
export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const denied = await requireAdmin();
  if (denied) return denied;
  const body = (await request.json().catch(() => ({}))) as {
    id?: string;
    action?: string;
    amount?: number;
    by?: string;
  };
  if (!body.id || (body.action !== "send" && body.action !== "decline")) {
    return Response.json({ error: "id and action required" }, { status: 400 });
  }
  try {
    const req = await answerRequest(body.id, body.action, body.amount);
    const who = String(body.by ?? "").slice(0, 40);
    await logAdmin(
      body.action === "send" ? "Chip request sent" : "Chip request declined",
      `${req.member_id} · asked ${req.amount}${req.sent_amount ? ` · sent ${req.sent_amount}` : ""}${who ? ` · by ${who}` : ""}`,
    );
    return Response.json({ request: req, ...(await listRequests()) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
