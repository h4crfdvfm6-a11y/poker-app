import { createLoginForMember } from "@/lib/accounts";
import { assertSameOrigin } from "@/lib/csrf";
import { getPlayerId } from "@/lib/session";

/** A player who joined before logins existed picks a username and password. */
export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const memberId = await getPlayerId();
  if (!memberId) return Response.json({ error: "Join the club first" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { username?: string; password?: string };
  try {
    const login = await createLoginForMember(memberId, String(body.username ?? ""), String(body.password ?? ""));
    return Response.json({ ok: true, username: login.username });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not save your login" },
      { status: 400 },
    );
  }
}
