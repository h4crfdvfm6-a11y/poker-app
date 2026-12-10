import { logAdmin } from "@/lib/admin-audit";
import { requireClubAdmin } from "@/lib/admin-auth";
import {
  getBbjp,
  setBbjpDropEvery,
  setBbjpEnabled,
  setBbjpFrozen,
  setBbjpRake,
  setBbjpTrigger,
  topUpBbjp,
} from "@/lib/club";
import { assertSameOrigin } from "@/lib/csrf";

export async function GET() {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  return Response.json(await getBbjp(ctx.clubId));
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as {
    action?: "topup" | "enable" | "disable" | "trigger" | "freeze" | "unfreeze" | "rake" | "dropEvery";
    amount?: number;
    triggerHand?: string;
    rakePercent?: number;
    rakeCapBb?: number;
    sharePct?: number;
    dropEvery?: number;
  };
  try {
    let result: Awaited<ReturnType<typeof getBbjp>> | null = null;
    let log = "";
    if (body.action === "topup") {
      result = await topUpBbjp(Number(body.amount), ctx.clubId);
      log = `Top-up +${Number(body.amount)}`;
    } else if (body.action === "enable" || body.action === "disable") {
      result = await setBbjpEnabled(body.action === "enable", ctx.clubId);
      log = body.action === "enable" ? "Turned on" : "Turned off";
    } else if (body.action === "trigger" && body.triggerHand) {
      result = await setBbjpTrigger(body.triggerHand, ctx.clubId);
      log = `Losing hand set to ${body.triggerHand}`;
    } else if (body.action === "freeze" || body.action === "unfreeze") {
      result = await setBbjpFrozen(body.action === "freeze", ctx.clubId);
      log = body.action === "freeze" ? `Frozen on ${result.minimum_hand}` : "Unfrozen";
    } else if (body.action === "dropEvery") {
      result = await setBbjpDropEvery(Number(body.dropEvery), ctx.clubId);
      log = `Drops a level every ${Number(body.dropEvery)}`;
    } else if (body.action === "rake") {
      result = await setBbjpRake({
        rakePercent: Number(body.rakePercent),
        rakeCapBb: Number(body.rakeCapBb),
        sharePct: Number(body.sharePct),
      }, ctx.clubId);
      log = `Rake ${Number(body.rakePercent)}% cap ${Number(body.rakeCapBb)} BB · ${Number(body.sharePct)}% of rake to BBJP`;
    }
    if (!result) return Response.json({ error: "Unknown action" }, { status: 400 });
    await logAdmin("BBJP", log, ctx.clubId);
    return Response.json(result);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
