import { requireClubAdmin } from "@/lib/admin-auth";
import { clubDataCsv, clubDataFileName } from "@/lib/club-data-csv";
import { clubAdminStats, clubData } from "@/lib/club-fees";
import { sql } from "@/lib/db";

/**
 * Club Data (games, profit & loss and fees for 1, 7 or 14 days) and
 * Club Admin (all-time totals for each game group). Club admins only.
 *   GET ?days=1|7|14&end=YYYY-MM-DD
 *   GET ?days=...&end=...&format=csv  the same figures as a spreadsheet file
 *   GET ?view=admin
 */
export async function GET(request: Request) {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const url = new URL(request.url);
  const [club] = await sql<{ name: string }>(`select name from clubs where id = $1`, [ctx.clubId]);
  if (url.searchParams.get("view") === "admin") {
    return Response.json({ club: club?.name ?? "", ...(await clubAdminStats(ctx.clubId)) });
  }
  const days = Number(url.searchParams.get("days") || 1);
  const end = url.searchParams.get("end") || undefined;
  const data = await clubData(ctx.clubId, days, end);
  if (url.searchParams.get("format") === "csv") {
    return new Response(clubDataCsv(data), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${clubDataFileName(data)}"`,
        "cache-control": "private, no-store",
      },
    });
  }
  return Response.json({ club: club?.name ?? "", ...data });
}
