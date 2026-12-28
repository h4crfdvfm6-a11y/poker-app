import { DeleteAccountError, deleteAccount, deleteAccountInfo, deleteThrottleKey } from "@/lib/account-delete";
import { accountOf } from "@/lib/club-network";
import { assertSameOrigin } from "@/lib/csrf";
import { recordThrottleFailure, throttleBlocked } from "@/lib/security-throttle";
import { clearPlayerSession, getActivePlayerId } from "@/lib/session";

const MAX_TRIES = 10;

/** What deleting this account would remove, and whether it can be deleted now. */
export async function GET() {
  const memberId = await getActivePlayerId();
  const info = memberId ? await deleteAccountInfo(memberId) : null;
  if (!info) return Response.json({ error: "Log in first" }, { status: 401 });
  return Response.json(info);
}

/** { password } — delete the signed-in player's own account. */
export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const memberId = await getActivePlayerId();
  if (!memberId) return Response.json({ error: "Log in first" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { password?: string };
  const password = String(body.password ?? "");
  if (!password) return Response.json({ error: "Type your password" }, { status: 400 });

  const accountId = await accountOf(memberId);
  const key = accountId ? deleteThrottleKey(accountId) : null;
  const tooMany = (retryAfterSec: number) =>
    Response.json(
      { error: "Too many wrong tries — wait a few minutes and try again" },
      { status: 429, headers: { "Retry-After": String(retryAfterSec) } },
    );
  if (key) {
    const blocked = await throttleBlocked(key);
    if (blocked) return tooMany(blocked.retryAfterSec);
  }

  try {
    await deleteAccount(memberId, password);
  } catch (error) {
    if (!(error instanceof DeleteAccountError)) {
      console.error("delete account", error);
      return Response.json({ error: "Could not delete your account. Try again." }, { status: 500 });
    }
    if (error.code === "password" && key) {
      const result = await recordThrottleFailure(key, MAX_TRIES);
      if (result.locked) return tooMany(result.retryAfterSec);
    }
    return Response.json({ error: error.message, code: error.code }, { status: error.status });
  }
  await clearPlayerSession();
  return Response.json({ ok: true });
}
