import { logAdmin } from "@/lib/admin-audit";
import { assertSameOrigin } from "@/lib/csrf";
import { requireAdmin } from "@/lib/session";
import {
  listPushDevices,
  notifyOwners,
  removePushDevice,
  savePushDevice,
  setPushDeviceEnabled,
  vapidKeys,
} from "@/lib/web-push";

/** The app's public notification key and every owner's phone (name, on/off). */
export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  const keys = await vapidKeys();
  return Response.json({ publicKey: keys.publicKey, devices: await listPushDevices() });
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
  const denied = await requireAdmin();
  if (denied) return denied;
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    subscription?: { endpoint?: string; keys?: unknown };
    endpoint?: string;
    enabled?: boolean;
    label?: string;
  };
  try {
    if (body.action === "subscribe") {
      await savePushDevice({
        endpoint: String(body.subscription?.endpoint ?? ""),
        keys: body.subscription?.keys,
        label: body.label,
      });
      await logAdmin("Notifications on", String(body.label ?? ""));
    } else if (body.action === "set" && body.endpoint) {
      await setPushDeviceEnabled(body.endpoint, Boolean(body.enabled));
    } else if (body.action === "remove" && body.endpoint) {
      await removePushDevice(body.endpoint);
    } else if (body.action === "test") {
      const result = await notifyOwners();
      return Response.json({ ...result, devices: await listPushDevices() });
    } else {
      return Response.json({ error: "Unknown action" }, { status: 400 });
    }
    return Response.json({ devices: await listPushDevices() });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
