import { logAdmin } from "@/lib/admin-audit";
import { requireClubAdmin } from "@/lib/admin-auth";
import { assertSameOrigin } from "@/lib/csrf";
import { deleteNotice, listNotices, moveNotice, saveNotice } from "@/lib/notice-store";

/** The club's notices, for its owner and managers. */
export async function GET() {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  return Response.json({ notices: await listNotices(ctx.clubId) });
}

/** { notice } adds, { id, notice } changes, { id, move: -1 | 1 } moves, { id, remove: true } deletes. */
export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as {
    id?: unknown;
    notice?: { title?: unknown };
    move?: unknown;
    remove?: unknown;
  };
  const id = typeof body.id === "string" && body.id ? body.id : undefined;
  try {
    if (body.notice) {
      const notices = await saveNotice(ctx.clubId, body.notice, id);
      const title = notices.find((n) => (id ? n.id === id : n === notices[notices.length - 1]))?.title ?? "";
      await logAdmin(id ? "Notice changed" : "Notice added", title, ctx.clubId);
      return Response.json({ notices });
    }
    if (!id) throw new Error("Nothing to change");
    const title = (await listNotices(ctx.clubId)).find((n) => n.id === id)?.title ?? "";
    if (body.remove === true) {
      const notices = await deleteNotice(ctx.clubId, id);
      if (title) await logAdmin("Notice deleted", title, ctx.clubId);
      return Response.json({ notices });
    }
    if (body.move !== 1 && body.move !== -1) throw new Error("Nothing to change");
    const notices = await moveNotice(ctx.clubId, id, body.move);
    if (title) await logAdmin("Notice moved", `${title} · ${body.move < 0 ? "up" : "down"}`, ctx.clubId);
    return Response.json({ notices });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}
