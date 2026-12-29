import { sql } from "@/lib/db";
import { enforceActionTimeout } from "@/lib/action-timeout";
import { processPendingLeaves } from "@/lib/seat-presence";
import { getTableView } from "@/lib/table-play";
import { manageTestBots } from "@/lib/test-bots";
import { runDueTournaments } from "@/lib/tournament-autostart";

/** Advance open tables when nobody has the page open. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return Response.json({ error: "Not found" }, { status: 404 });
  const auth = request.headers.get("authorization") ?? "";
  if (auth !== `Bearer ${secret}`) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  await runDueTournaments().catch(() => undefined);
  const tables = await sql<{ id: string }>(
    "select id from cash_tables where status = 'open'",
  );
  let advanced = 0;
  for (const table of tables) {
    await enforceActionTimeout(table.id).catch(() => undefined);
    await processPendingLeaves(table.id).catch(() => undefined);
    await manageTestBots(table.id, null).catch(() => undefined);
    await getTableView(table.id, null, { advance: true, trusted: true }).catch(() => undefined);
    advanced++;
  }
  return Response.json({ ok: true, advanced });
}
