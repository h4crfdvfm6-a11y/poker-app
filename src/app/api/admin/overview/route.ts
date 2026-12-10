import { requireClubAdmin } from "@/lib/admin-auth";
import { getOverview } from "@/lib/club";

export async function GET() {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const overview = await getOverview(ctx.clubId);
  return Response.json({
    ...overview,
    // who is signed in: the app owners (PIN) or this club's owner / manager
    admin: { super: ctx.super, role: ctx.role, name: ctx.name },
  });
}
