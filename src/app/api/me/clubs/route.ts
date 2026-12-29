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
import { withThrottleCookie } from "@/lib/client-key";
import {
  clearInviteGuessFailures,
  inviteGateState,
  recordInviteGuessFailure,
} from "@/lib/invite-limit";
import { sql } from "@/lib/db";
import { REPORT_REASONS, makeReport } from "@/lib/safety";
import { leaveAllTablesQuick } from "@/lib/seat-presence";
import { getPlayerId, setPlayerSession } from "@/lib/session";
import { leaveClub } from "@/lib/leave-club";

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
  return Response.json({ current: me.memberId, clubs, joins, applications, reasons: REPORT_REASONS });
}

/**
 * { action: "switch", memberId }            — play in another of my clubs
 * { action: "join", code, displayName }     — ask to join a club by its club ID
 * { action: "apply", clubName, logo, note } — ask the app owners to open a club
 * { action: "report", memberId, reason, note } — report one of my clubs to the app owners
 * { action: "leave", memberId }               — leave one of my clubs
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
    reason?: string;
  };
  try {
    if (body.action === "leave") {
      const target = String(body.memberId ?? "");
      const mine = await myClubs(me.accountId);
      if (!mine.some((c) => c.memberId === target)) {
        return Response.json({ error: "You are not in that club" }, { status: 400 });
      }
      const left = await leaveClub(target, me.accountId);
      if (target === me.memberId && left.nextMemberId) await setPlayerSession(left.nextMemberId);
      return Response.json({ ok: true, chips: left.chips, nextMemberId: left.nextMemberId });
    }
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
      try {
        const out = await requestToJoin(me.accountId, String(body.code ?? ""), String(body.displayName ?? ""));
        await clearInviteGuessFailures(request, gate.identity);
        if (out.joined) await setPlayerSession(out.memberId);
        return Response.json(out, { headers: withThrottleCookie(undefined, gate.setCookie) });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Failed";
        if (message === "No club has that club ID") {
          const result = await recordInviteGuessFailure(request, gate.identity);
          return Response.json(
            { error: result.locked ? "Too many failed invite attempts — try again later" : message },
            {
              status: result.locked ? 429 : 400,
              headers: withThrottleCookie(undefined, result.setCookie ?? gate.setCookie),
            },
          );
        }
        throw error;
      }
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
    if (body.action === "report") {
      const club = (await myClubs(me.accountId)).find((c) => c.memberId === body.memberId && !c.isSharkClub);
      if (!club) throw new Error("Pick one of your clubs");
      await makeReport({
        reporterId: club.memberId,
        reportedId: null,
        clubId: club.clubId,
        reason: String(body.reason ?? ""),
        note: body.note,
      });
      return Response.json({ ok: true });
    }
    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
