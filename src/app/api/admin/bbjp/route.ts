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
    if (body.action === "topup") {
      return Response.json(await topUpBbjp(Number(body.amount)));
    }
    if (body.action === "enable") {
      return Response.json(await setBbjpEnabled(true));
    }
    if (body.action === "disable") {
      return Response.json(await setBbjpEnabled(false));
    }
    if (body.action === "trigger" && body.triggerHand) {
      return Response.json(await setBbjpTrigger(body.triggerHand));
    }
    if (body.action === "freeze" || body.action === "unfreeze") {
      return Response.json(await setBbjpFrozen(body.action === "freeze"));
    }
    if (body.action === "dropEvery") {
      return Response.json(await setBbjpDropEvery(Number(body.dropEvery)));
    }
    if (body.action === "rake") {
      return Response.json(
        await setBbjpRake({
          rakePercent: Number(body.rakePercent),
          rakeCapBb: Number(body.rakeCapBb),
          sharePct: Number(body.sharePct),
        }),
      );
    }
    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
