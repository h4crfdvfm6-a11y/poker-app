import { sql } from "./db";
import { id } from "./ids";

/** Write one line to the admin log. Never throws: logging must not break the action. */
export async function logAdmin(action: string, detail: unknown = "") {
  try {
    const text = typeof detail === "string" ? detail : JSON.stringify(detail);
    await sql(`insert into admin_audit (id, action, detail) values ($1, $2, $3)`, [
      id("aud"),
      action,
      text.slice(0, 2000),
    ]);
  } catch {
    /* ignore */
  }
}

export async function listAdminAudit(limit = 100) {
  return sql<{ id: string; action: string; detail: string; created_at: string }>(
    `select id, action, detail, created_at from admin_audit order by created_at desc limit $1`,
    [Math.max(1, Math.min(500, limit))],
  );
}
