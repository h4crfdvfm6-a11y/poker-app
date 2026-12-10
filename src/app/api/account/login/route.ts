import { checkLogin } from "@/lib/accounts";
import { throttleIdentityFromRequest, withThrottleCookie } from "@/lib/client-key";
import { assertSameOrigin } from "@/lib/csrf";
import { clearThrottle, recordThrottleFailure, throttleBlocked } from "@/lib/security-throttle";
import { setPlayerSession } from "@/lib/session";

const CLIENT_MAX = 10;
const USER_MAX = 10;
const GLOBAL_MAX = 300;

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const who = throttleIdentityFromRequest(request);
  const body = (await request.json().catch(() => ({}))) as { username?: string; password?: string };
  const username = String(body.username ?? "").trim().toLowerCase().slice(0, 40);
  const password = String(body.password ?? "");
  const keys = {
    client: `login:${who.key}`,
    user: `login-user:${username}`,
    global: "login:global",
  };
  const tooMany = (retryAfterSec: number) =>
    Response.json(
      { error: "Too many wrong tries — wait a few minutes and try again" },
      { status: 429, headers: withThrottleCookie({ "Retry-After": String(retryAfterSec) }, who.setCookie) },
    );

  for (const key of [keys.global, keys.client, keys.user]) {
    const blocked = await throttleBlocked(key);
    if (blocked) return tooMany(blocked.retryAfterSec);
  }
  if (!username || !password) {
    return Response.json(
      { error: "Type your username and password" },
      { status: 400, headers: withThrottleCookie(undefined, who.setCookie) },
    );
  }

  const memberId = await checkLogin(username, password);
  if (memberId === "pending") {
    return Response.json(
      { error: "Your club hasn't let you in yet — try again once the owner accepts you" },
      { status: 403, headers: withThrottleCookie(undefined, who.setCookie) },
    );
  }
  if (!memberId) {
    const results = await Promise.all([
      recordThrottleFailure(keys.global, GLOBAL_MAX),
      recordThrottleFailure(keys.client, CLIENT_MAX),
      recordThrottleFailure(keys.user, USER_MAX),
    ]);
    const locked = results.find((r) => r.locked);
    if (locked) return tooMany(locked.retryAfterSec);
    return Response.json(
      { error: "Wrong username or password" },
      { status: 401, headers: withThrottleCookie(undefined, who.setCookie) },
    );
  }
  await Promise.all([clearThrottle(keys.client), clearThrottle(keys.user)]);
  await setPlayerSession(memberId);
  return Response.json({ ok: true }, { headers: withThrottleCookie(undefined, who.setCookie) });
}
