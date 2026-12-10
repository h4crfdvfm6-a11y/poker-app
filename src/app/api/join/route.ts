import { joinWithLogin } from "@/lib/accounts";
import { withThrottleCookie } from "@/lib/client-key";
import { assertSameOrigin } from "@/lib/csrf";
import {
  clearInviteGuessFailures,
  inviteGateState,
  recordInviteGuessFailure,
} from "@/lib/invite-limit";
import { setPlayerSession } from "@/lib/session";

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;

  const gate = await inviteGateState(request);
  if (gate.blocked) {
    return Response.json(
      { error: "Too many failed invite attempts — try again later" },
      {
        status: 429,
        headers: withThrottleCookie(
          { "Retry-After": String(gate.blocked.retryAfterSec) },
          gate.setCookie,
        ),
      },
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    inviteCode?: string;
    displayName?: string;
    username?: string;
    password?: string;
  };
  if (!body.inviteCode?.trim() || !body.displayName?.trim() || !body.username?.trim() || !body.password) {
    return Response.json(
      { error: "Name, invite code, username and password are required" },
      {
        status: 400,
        headers: withThrottleCookie(undefined, gate.setCookie),
      },
    );
  }
  try {
    const { member, loginError, pendingClub } = await joinWithLogin({
      inviteCode: body.inviteCode,
      displayName: body.displayName,
      username: body.username,
      password: body.password,
    });
    await clearInviteGuessFailures(request, gate.identity);
    // another club's club ID: the request waits for that club's owner
    if (!member) {
      return Response.json(
        { pending: pendingClub },
        { headers: withThrottleCookie(undefined, gate.setCookie) },
      );
    }
    await setPlayerSession(member.id);
    return Response.json(
      { member, loginError },
      { headers: withThrottleCookie(undefined, gate.setCookie) },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed";
    if (message.toLowerCase().includes("invalid club invite")) {
      const result = await recordInviteGuessFailure(request, gate.identity);
      if (result.locked) {
        return Response.json(
          { error: "Too many failed invite attempts — try again later" },
          {
            status: 429,
            headers: withThrottleCookie(
              { "Retry-After": String(result.retryAfterSec) },
              result.setCookie ?? gate.setCookie,
            ),
          },
        );
      }
      return Response.json(
        { error: message },
        {
          status: 400,
          headers: withThrottleCookie(undefined, result.setCookie ?? gate.setCookie),
        },
      );
    }
    return Response.json(
      { error: message },
      {
        status: 400,
        headers: withThrottleCookie(undefined, gate.setCookie),
      },
    );
  }
}
