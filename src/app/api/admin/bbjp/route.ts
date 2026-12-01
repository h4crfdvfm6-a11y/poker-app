import { logAdmin } from "@/lib/admin-audit";
import {
  getBbjp,
  setBbjpDropEvery,
  setBbjpEnabled,
  setBbjpFrozen,
  setBbjpRake,
  setBbjpTrigger,
  topUpBbjp,
} from "@/lib/club";
import { requireAdmin } from "@/lib/session";
import { assertSameOrigin } from "@/lib/csrf";

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  return Response.json(await getBbjp());
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const denied = await requireAdmin();
  if (denied) return denied;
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
      result = await topUpBbjp(Number(body.amount));
      log = `Top-up +${Number(body.amount)}`;
    } else if (body.action === "enable" || body.action === "disable") {
      result = await setBbjpEnabled(body.action === "enable");
      log = body.action === "enable" ? "Turned on" : "Turned off";
    } else if (body.action === "trigger" && body.triggerHand) {
      result = await setBbjpTrigger(body.triggerHand);
      log = `Losing hand set to ${body.triggerHand}`;
    } else if (body.action === "freeze" || body.action === "unfreeze") {
      result = await setBbjpFrozen(body.action === "freeze");
      log = body.action === "freeze" ? `Frozen on ${result.minimum_hand}` : "Unfrozen";
    } else if (body.action === "dropEvery") {
      result = await setBbjpDropEvery(Number(body.dropEvery));
      log = `Drops a level every ${Number(body.dropEvery)}`;
    } else if (body.action === "rake") {
      result = await setBbjpRake({
        rakePercent: Number(body.rakePercent),
        rakeCapBb: Number(body.rakeCapBb),
        sharePct: Number(body.sharePct),
      });
      log = `Rake ${Number(body.rakePercent)}% cap ${Number(body.rakeCapBb)} BB · ${Number(body.sharePct)}% of rake to BBJP`;
    }
    if (!result) return Response.json({ error: "Unknown action" }, { status: 400 });
    await logAdmin("BBJP", log);
    return Response.json(result);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
