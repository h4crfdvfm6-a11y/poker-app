import { sql } from "./db";
import { id } from "./ids";

/** Write one line to the admin log. Never throws: logging must not break the action. */
export async function logAdmin(action: string, detail: unknown = "", clubId?: string) {
  try {
    const text = typeof detail === "string" ? detail : JSON.stringify(detail);
    await sql(`insert into admin_audit (id, action, detail, club_id) values ($1, $2, $3, $4)`, [
      id("aud"),
      action,
      text.slice(0, 2000),
      clubId ?? null,
    ]);
  } catch {
    /* ignore */
  }
}

/** The admin log of one club (lines written before clubs had their own log count as Shark Club). */
export async function listAdminAudit(limit = 100, clubId = "club_fa_poker") {
  return sql<{ id: string; action: string; detail: string; created_at: string }>(
    `select id, action, detail, created_at from admin_audit
     where coalesce(club_id, 'club_fa_poker') = $2
     order by created_at desc limit $1`,
    [Math.max(1, Math.min(500, limit)), clubId],
  );
}
