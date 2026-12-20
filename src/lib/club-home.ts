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

export const POPUP_MAX = 300;

/** The pop-up notice and when it was last changed (players see each version once). */
export async function clubPopup(clubId: string) {
  const [row] = await sql<{ popup: string | null; popup_at: Date | string | null }>(
    `select popup, popup_at from clubs where id = $1`,
    [clubId],
  );
  const text = row?.popup ?? "";
  return { text, at: text && row?.popup_at ? new Date(row.popup_at).toISOString() : null };
}

export async function setClubPopup(clubId: string, text: string) {
  const popup = String(text ?? "").replace(/\r/g, "").trim().slice(0, POPUP_MAX);
  await sql(`update clubs set popup = $2, popup_at = now() where id = $1`, [clubId, popup]);
  return clubPopup(clubId);
}

/** Club level (◆ Lv 1–5): grows with the hands played in the club's cash games. */
export const LEVEL_HANDS = [0, 1_000, 5_000, 25_000, 100_000];
export async function clubLevel(clubId: string) {
  const [row] = await sql<{ n: string }>(`select count(*) as n from hand_fees where club_id = $1`, [clubId]);
  const hands = Number(row?.n ?? 0);
  let level = 1;
  LEVEL_HANDS.forEach((need, i) => {
    if (hands >= need) level = i + 1;
  });
  const next = LEVEL_HANDS[level] ?? null;
  return { level, hands, next };
}

export type LeaderRow = { rank: number; memberId: string; name: string; net: number; hands: number; me: boolean };

/** Leaderboard: the club's players by win/loss or hands, last `days` days (0 = all time). */
export async function leaderboard(
  clubId: string,
  days: number,
  by: "net" | "hands",
  meId: string | null,
): Promise<LeaderRow[]> {
  const since = days > 0 ? new Date(Date.now() - days * 86_400_000).toISOString() : null;
  const rows = await sql<{ member_id: string; display_name: string; net: string; hands: string }>(
    `select f.member_id, m.display_name, sum(f.net) as net, count(*) as hands
     from member_fees f join members m on m.id = f.member_id
     where f.club_id = $1 and m.role not in ('bot', 'system') and m.status <> 'removed'
       and ($2::timestamptz is null or f.created_at >= $2::timestamptz)
     group by f.member_id, m.display_name
     order by ${by === "hands" ? "count(*) desc, sum(f.net) desc" : "sum(f.net) desc, count(*) desc"}
     limit 50`,
    [clubId, since],
  );
  return rows.map((r, i) => ({
    rank: i + 1,
    memberId: r.member_id,
    name: r.display_name,
    net: Math.round(Number(r.net) * 100) / 100,
    hands: Number(r.hands),
    me: r.member_id === meId,
  }));
}
