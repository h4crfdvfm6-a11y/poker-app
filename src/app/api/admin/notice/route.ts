import { logAdmin } from "@/lib/admin-audit";
import { requireClubAdmin } from "@/lib/admin-auth";
import { setClubNotice, setClubPopup } from "@/lib/club-home";
import { assertSameOrigin } from "@/lib/csrf";

/** The club's owner/managers change the notice on the club home page. { text } */
export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as { text?: string; popup?: string };
  // the pop-up notice (shown once to each player): { popup }
  if (typeof body.popup === "string") {
    const popup = await setClubPopup(ctx.clubId, body.popup);
    await logAdmin("Club pop-up changed", popup.text.slice(0, 80) || "(cleared)", ctx.clubId);
    return Response.json({ popup });
  }
  const notice = await setClubNotice(ctx.clubId, String(body.text ?? ""));
  await logAdmin("Club notice changed", notice.slice(0, 80), ctx.clubId);
  return Response.json({ notice });
}
