import { after } from "next/server";
import {
  accountOf,
  applyForClub,
  memberForSwitch,
  myApplications,
  myClubs,
  myJoinRequests,
  requestToJoin,
} from "@/lib/club-network";
import { assertSameOrigin } from "@/lib/csrf";
import { sql } from "@/lib/db";
import { leaveAllTablesQuick } from "@/lib/seat-presence";
import { getPlayerId, setPlayerSession } from "@/lib/session";

async function who() {
  const memberId = await getPlayerId();
  if (!memberId) return null;
  const accountId = await accountOf(memberId);
  return accountId ? { memberId, accountId } : null;
}

/** My clubs (with chips in each), my waiting join requests and club applications. */
export async function GET() {
  const me = await who();
  if (!me) return Response.json({ error: "Log in first (set your login in the lobby)" }, { status: 401 });
  const [clubs, joins, applications] = await Promise.all([
    myClubs(me.accountId),
    myJoinRequests(me.accountId),
    myApplications(me.accountId),
  ]);
  return Response.json({ current: me.memberId, clubs, joins, applications });
}

/**
 * { action: "switch", memberId }            — play in another of my clubs
 * { action: "join", code, displayName }     — ask to join a club by its club ID
 * { action: "apply", clubName, logo, note } — ask the app owners to open a club
 */
export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const me = await who();
  if (!me) return Response.json({ error: "Log in first (set your login in the lobby)" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    memberId?: string;
    code?: string;
    displayName?: string;
    clubName?: string;
    logo?: string;
    note?: string;
  };
  try {
    if (body.action === "switch") {
      const next = await memberForSwitch(me.accountId, String(body.memberId ?? ""));
      // leaving a club = off its cash tables (chips go back to that club's balance)
      await leaveAllTablesQuick(me.memberId, (task) => after(() => task().catch(() => undefined))).catch(
        () => 0,
      );
      await setPlayerSession(next);
      return Response.json({ ok: true });
    }
    if (body.action === "join") {
      const out = await requestToJoin(me.accountId, String(body.code ?? ""), String(body.displayName ?? ""));
      if (out.joined) await setPlayerSession(out.memberId);
      return Response.json(out);
    }
    if (body.action === "apply") {
      const [m] = await sql<{ display_name: string }>("select display_name from members where id = $1", [
        me.memberId,
      ]);
      const app = await applyForClub({
        accountId: me.accountId,
        ownerName: m?.display_name ?? "",
        clubName: String(body.clubName ?? ""),
        logo: body.logo,
        note: body.note,
      });
      return Response.json({ ok: true, application: app });
    }
    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
