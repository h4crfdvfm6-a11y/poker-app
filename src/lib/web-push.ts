import { createPrivateKey, generateKeyPairSync, sign, type JsonWebKey } from "node:crypto";
import { sql } from "./db";

/**
 * Phone notifications for the owners (Web Push). The app makes its own signing
 * key (VAPID) the first time and keeps it in app_settings, so nothing has to be
 * set up on the host. Pushes carry no data: the phone shows a fixed message
 * ("A player is asking for chips") from public/sw.js.
 */

type Vapid = { publicKey: string; privateJwk: JsonWebKey };

let cached: Vapid | null = null;

function b64url(buf: Buffer) {
  return buf.toString("base64url");
}

export async function vapidKeys(): Promise<Vapid> {
  if (cached) return cached;
  const read = async () => {
    const [row] = await sql<{ value: string }>("select value from app_settings where key = 'vapid'");
    return row ? (JSON.parse(row.value) as Vapid) : null;
  };
  let keys = await read();
  if (!keys) {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwk = privateKey.export({ format: "jwk" }) as JsonWebKey;
    const pub = Buffer.concat([
      Buffer.from([4]),
      Buffer.from(String(jwk.x), "base64url"),
      Buffer.from(String(jwk.y), "base64url"),
    ]);
    const made: Vapid = { publicKey: b64url(pub), privateJwk: jwk };
    // two servers at once: the first one wins, both use the stored key
    await sql("insert into app_settings (key, value) values ('vapid', $1) on conflict (key) do nothing", [
      JSON.stringify(made),
    ]);
    keys = await read();
  }
  cached = keys!;
  return cached;
}

/** Signed token that tells the push service this server is allowed to send. */
export function vapidJwt(endpoint: string, keys: Vapid, nowSec = Math.floor(Date.now() / 1000)) {
  const header = b64url(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(
    Buffer.from(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: nowSec + 12 * 60 * 60,
        sub: "https://sharkclub.uk",
      }),
    ),
  );
  const input = `${header}.${claims}`;
  const key = createPrivateKey({ key: keys.privateJwk, format: "jwk" });
  const sig = sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" });
  return `${input}.${b64url(sig)}`;
}

/** Notify every phone that has notifications switched on. Never throws. */
export async function notifyOwners(clubId = "club_fa_poker"): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  try {
    const devices = await sql<{ endpoint: string }>(
      "select endpoint from push_devices where enabled = true and club_id = $1",
      [clubId],
    );
    if (!devices.length) return { sent, failed };
    const keys = await vapidKeys();
    await Promise.all(
      devices.map(async ({ endpoint }) => {
        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: {
              TTL: String(24 * 60 * 60),
              Urgency: "high",
              "Content-Length": "0",
              Authorization: `vapid t=${vapidJwt(endpoint, keys)}, k=${keys.publicKey}`,
            },
            signal: AbortSignal.timeout(8000),
          });
          if (res.status === 404 || res.status === 410) {
            // the phone turned notifications off or removed the app
            await sql("delete from push_devices where endpoint = $1", [endpoint]);
            failed++;
          } else if (res.ok) {
            sent++;
          } else {
            failed++;
          }
        } catch {
          failed++;
        }
      }),
    );
  } catch {
    /* notifications must never break a request */
  }
  return { sent, failed };
}

export async function listPushDevices(clubId = "club_fa_poker") {
  return sql<{ endpoint: string; label: string; enabled: boolean; created_at: string }>(
    "select endpoint, label, enabled, created_at from push_devices where club_id = $1 order by created_at asc",
    [clubId],
  );
}

export async function savePushDevice(input: { endpoint: string; keys?: unknown; label?: string; clubId?: string }) {
  const endpoint = String(input.endpoint || "");
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000) throw new Error("Bad subscription");
  await sql(
    `insert into push_devices (endpoint, keys_json, label, enabled, club_id)
     values ($1, $2, $3, true, $4)
     on conflict (endpoint) do update set keys_json = excluded.keys_json, label = excluded.label,
       enabled = true, club_id = excluded.club_id, updated_at = now()`,
    [endpoint, JSON.stringify(input.keys ?? {}), String(input.label ?? "").trim().slice(0, 40), input.clubId ?? "club_fa_poker"],
  );
}

export async function setPushDeviceEnabled(endpoint: string, enabled: boolean, clubId = "club_fa_poker") {
  await sql("update push_devices set enabled = $2, updated_at = now() where endpoint = $1 and club_id = $3", [
    endpoint,
    enabled,
    clubId,
  ]);
}

export async function removePushDevice(endpoint: string, clubId = "club_fa_poker") {
  await sql("delete from push_devices where endpoint = $1 and club_id = $2", [endpoint, clubId]);
}
