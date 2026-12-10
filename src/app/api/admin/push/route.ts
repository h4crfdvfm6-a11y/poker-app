import { logAdmin } from "@/lib/admin-audit";
import { requireClubAdmin } from "@/lib/admin-auth";
import { assertSameOrigin } from "@/lib/csrf";
import {
  listPushDevices,
  notifyOwners,
  removePushDevice,
  savePushDevice,
  setPushDeviceEnabled,
  vapidKeys,
} from "@/lib/web-push";

/** Shark Club's owners pick their name; a club owner / manager is named by their login. */
const APP_OWNERS = ["Kris", "Mikey", "Chelsie"];

/** The app's public notification key and every owner's phone in this club (name, on/off). */
export async function GET() {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const keys = await vapidKeys();
  return Response.json({
    publicKey: keys.publicKey,
    devices: await listPushDevices(ctx.clubId),
    owners: ctx.super ? APP_OWNERS : [ctx.name],
  });
}

/**
 * { action: "subscribe", subscription, label } — this phone gets notifications
 * { action: "set", endpoint, enabled }        — switch a phone on / off
 * { action: "remove", endpoint }              — forget a phone
 * { action: "test" }                          — send a test notification to the phones switched on
 */
export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    subscription?: { endpoint?: string; keys?: unknown };
    endpoint?: string;
    enabled?: boolean;
    label?: string;
  };
  try {
    if (body.action === "subscribe") {
      const label = ctx.super ? String(body.label ?? "") : ctx.name;
      await savePushDevice({
        endpoint: String(body.subscription?.endpoint ?? ""),
        keys: body.subscription?.keys,
        label,
        clubId: ctx.clubId,
      });
      await logAdmin("Notifications on", label, ctx.clubId);
    } else if (body.action === "set" && body.endpoint) {
      await setPushDeviceEnabled(body.endpoint, Boolean(body.enabled), ctx.clubId);
    } else if (body.action === "remove" && body.endpoint) {
      await removePushDevice(body.endpoint, ctx.clubId);
    } else if (body.action === "test") {
      const result = await notifyOwners(ctx.clubId);
      return Response.json({ ...result, devices: await listPushDevices(ctx.clubId) });
    } else {
      return Response.json({ error: "Unknown action" }, { status: 400 });
    }
    return Response.json({ devices: await listPushDevices(ctx.clubId) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
