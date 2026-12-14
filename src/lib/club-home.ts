import { sql } from "./db";

/**
 * Club home page (ClubGG style): the notice board, how many players a club has,
 * and how many people sit at each table.
 */

export const NOTICE_MAX = 400;

export async function clubNotice(clubId: string) {
  const [row] = await sql<{ notice: string | null }>(`select notice from clubs where id = $1`, [clubId]);
  return row?.notice ?? "";
}

export async function setClubNotice(clubId: string, text: string) {
  const notice = String(text ?? "").replace(/\r/g, "").trim().slice(0, NOTICE_MAX);
  await sql(`update clubs set notice = $2 where id = $1`, [clubId, notice]);
  return notice;
}

/** Players in the club (not bots, not removed). */
export async function clubPlayerCount(clubId: string) {
  const [row] = await sql<{ n: string }>(
    `select count(*) as n from members
     where club_id = $1 and status <> 'removed' and role not in ('bot', 'system')`,
    [clubId],
  );
  return Number(row?.n ?? 0);
}

/** How many seats are taken at each table. */
export async function seatedByTable(tableIds: string[]) {
  if (!tableIds.length) return {} as Record<string, number>;
  const rows = await sql<{ table_id: string; n: string }>(
    `select table_id, count(*) filter (where member_id is not null) as n
     from table_seats where table_id = any($1) group by table_id`,
    [tableIds],
  );
  return Object.fromEntries(rows.map((r) => [r.table_id, Number(r.n)])) as Record<string, number>;
}
