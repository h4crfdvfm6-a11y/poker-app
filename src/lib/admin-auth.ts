import { DEFAULT_CLUB_ID } from "./club";
import { sql } from "./db";
import { getPlayerId, isAdmin } from "./session";

/**
 * Who is using the admin pages, and for which club.
 * - super: signed in with the admin PIN (the app's owners) — works on Shark Club
 * - club: a player whose role in their club is "owner" or "manager" — works on their own club only
 */
export type AdminCtx = {
  clubId: string;
  super: boolean;
  memberId: string | null;
  role: "super" | "owner" | "manager";
  name: string;
};

export const CLUB_ADMIN_ROLES = ["owner", "manager"] as const;

export async function adminContext(): Promise<AdminCtx | null> {
  if (await isAdmin()) {
    return { clubId: DEFAULT_CLUB_ID, super: true, memberId: null, role: "super", name: "" };
  }
  const playerId = await getPlayerId();
  if (!playerId) return null;
  const [m] = await sql<{ club_id: string; role: string; status: string; display_name: string; club_status: string }>(
    `select m.club_id, m.role, m.status, m.display_name, c.status as club_status
     from members m join clubs c on c.id = m.club_id where m.id = $1`,
    [playerId],
  );
  if (!m || m.status === "removed") return null;
  // a club the app owners paused can't be run until it's restored
  if (m.club_status !== "active") return null;
  if (m.role !== "owner" && m.role !== "manager") return null;
  return { clubId: m.club_id, super: false, memberId: playerId, role: m.role as "owner" | "manager", name: m.display_name };
}

/** The admin context, or a 401 response to return. */
export async function requireClubAdmin(): Promise<AdminCtx | Response> {
  const ctx = await adminContext();
  if (ctx) return ctx;
  return Response.json({ error: "Admin login required" }, { status: 401 });
}

const OWNED: Record<"table" | "tournament" | "member" | "request", string> = {
  table: "select club_id from cash_tables where id = $1",
  tournament: "select club_id from tournaments where id = $1",
  member: "select club_id from members where id = $1",
  request: "select m.club_id from chip_requests r join members m on m.id = r.member_id where r.id = $1",
};

/** Does this table / tournament / player / chip request belong to the admin's club? */
export async function inMyClub(
  ctx: AdminCtx,
  kind: keyof typeof OWNED,
  id: string | null | undefined,
): Promise<boolean> {
  if (!id) return false;
  const [row] = await sql<{ club_id: string }>(OWNED[kind], [id]);
  return Boolean(row && row.club_id === ctx.clubId);
}

/** 404 when the thing isn't in the admin's club (or doesn't exist), else null. */
export async function notMine(
  ctx: AdminCtx,
  kind: keyof typeof OWNED,
  id: string | null | undefined,
): Promise<Response | null> {
  if (await inMyClub(ctx, kind, id)) return null;
  return Response.json({ error: "Not found in your club" }, { status: 404 });
}
