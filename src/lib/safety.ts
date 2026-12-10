import { DEFAULT_CLUB_ID, closeTable } from "./club";
import { sql } from "./db";
import { id } from "./ids";
import { cancelScheduledTournament } from "./tournament-cancel";

/**
 * Safety (clubs stage 4): players block and report each other (or a whole
 * club); club owners see reports about their players; the app owners see every
 * report and can pause (suspend) a club.
 */

export const REPORT_REASONS = [
  "Rude or abusive",
  "Cheating or teaming up",
  "Bad name or picture",
  "Selling chips or real money",
  "Something else",
] as const;

const MAX_REPORTS_PER_DAY = 10;

/** Real players sitting at this table, other than me (by seat). */
export async function playersAtTable(tableId: string, viewerId: string) {
  return sql<{ seat: number; member_id: string; name: string; blocked: boolean }>(
    `select s.seat_no as seat, s.member_id, s.display_name as name,
            exists (select 1 from player_blocks b where b.blocker_id = $2 and b.blocked_id = s.member_id) as blocked
     from table_seats s
     where s.table_id = $1 and s.member_id is not null and s.member_id <> $2 and not s.is_bot
     order by s.seat_no`,
    [tableId, viewerId],
  );
}

export async function seatMember(tableId: string, seat: number, viewerId: string) {
  const players = await playersAtTable(tableId, viewerId);
  const p = players.find((x) => x.seat === seat);
  if (!p) throw new Error("That player isn't at the table any more");
  return p;
}

export async function blockPlayer(blockerId: string, blockedId: string) {
  if (blockerId === blockedId) throw new Error("You can't block yourself");
  await sql(
    "insert into player_blocks (blocker_id, blocked_id) values ($1, $2) on conflict do nothing",
    [blockerId, blockedId],
  );
}

export async function unblockPlayer(blockerId: string, blockedId: string) {
  await sql("delete from player_blocks where blocker_id = $1 and blocked_id = $2", [blockerId, blockedId]);
}

export async function myBlocks(blockerId: string) {
  return sql<{ id: string; name: string }>(
    `select m.id, m.display_name as name from player_blocks b join members m on m.id = b.blocked_id
     where b.blocker_id = $1 order by b.created_at desc`,
    [blockerId],
  );
}

/** Member ids this player has blocked (their reactions are hidden). */
export async function blockedIds(blockerId: string): Promise<Set<string>> {
  const rows = await sql<{ blocked_id: string }>(
    "select blocked_id from player_blocks where blocker_id = $1",
    [blockerId],
  );
  return new Set(rows.map((r) => r.blocked_id));
}

/** Report a player (reportedId) or, with reportedId null, a whole club. */
export async function makeReport(input: {
  reporterId: string;
  reportedId: string | null;
  clubId: string;
  tableId?: string | null;
  reason: string;
  note?: string;
}) {
  if (!(REPORT_REASONS as readonly string[]).includes(input.reason)) throw new Error("Pick a reason");
  if (input.reportedId === input.reporterId) throw new Error("You can't report yourself");
  if (input.reportedId === null && input.clubId === DEFAULT_CLUB_ID) throw new Error("Pick a club to report");
  const [today] = await sql<{ n: number }>(
    "select count(*)::int as n from player_reports where reporter_id = $1 and created_at > now() - interval '1 day'",
    [input.reporterId],
  );
  if (Number(today?.n ?? 0) >= MAX_REPORTS_PER_DAY) throw new Error("You've sent a lot of reports today — try tomorrow");
  const same = await sql(
    `select 1 from player_reports where reporter_id = $1 and club_id = $2 and status = 'open'
       and reported_id is not distinct from $3::text`,
    [input.reporterId, input.clubId, input.reportedId],
  );
  if (same.length) throw new Error("You already reported this — the team will look at it");
  await sql(
    `insert into player_reports (id, club_id, reporter_id, reported_id, table_id, reason, note)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id("rep"),
      input.clubId,
      input.reporterId,
      input.reportedId,
      input.tableId ?? null,
      input.reason,
      String(input.note ?? "").trim().slice(0, 300),
    ],
  );
}

export type ReportRow = {
  id: string;
  club_id: string;
  club_name: string;
  reporter: string;
  reported: string | null;
  reason: string;
  note: string;
  created_at: string;
};

/**
 * Open reports an admin can see. The app owners see all of them; a club's
 * owner / manager sees reports about players in their club (not club reports,
 * and not reports about the club's own owner or managers).
 */
export async function listReports(viewer: { super: boolean; clubId: string }) {
  return sql<ReportRow>(
    `select r.id, r.club_id, case when c.id = $3 then 'Shark Club' else c.name end as club_name,
            rep.display_name as reporter, rd.display_name as reported, r.reason, r.note, r.created_at
     from player_reports r
     join clubs c on c.id = r.club_id
     join members rep on rep.id = r.reporter_id
     left join members rd on rd.id = r.reported_id
     where r.status = 'open'
       and ($1::boolean or (r.club_id = $2 and r.reported_id is not null and rd.role not in ('owner', 'manager')))
     order by r.created_at asc limit 100`,
    [viewer.super, viewer.clubId, DEFAULT_CLUB_ID],
  );
}

export async function closeReport(reportId: string, viewer: { super: boolean; clubId: string }) {
  const visible = await listReports(viewer);
  if (!visible.some((r) => r.id === reportId)) throw new Error("Report not found");
  await sql("update player_reports set status = 'closed', handled_at = now() where id = $1", [reportId]);
}

/**
 * Pause or restore a club (never Shark Club). Pausing closes its cash tables
 * (players get their chips back) and cancels tournaments that haven't started
 * (with refunds); its owner can't use the admin pages until it's restored.
 */
export async function setClubSuspended(clubId: string, suspend: boolean) {
  if (clubId === DEFAULT_CLUB_ID) throw new Error("Shark Club can't be paused");
  const rows = await sql<{ name: string }>(
    `update clubs set status = $2::text, suspended_at = case when $2::text = 'suspended' then now() else null end
     where id = $1 and status in ('active', 'suspended') returning name`,
    [clubId, suspend ? "suspended" : "active"],
  );
  if (!rows.length) throw new Error("Club not found");
  let tables = 0;
  let tournaments = 0;
  if (suspend) {
    const open = await sql<{ id: string }>(
      "select id from cash_tables where club_id = $1 and status = 'open' and format <> 'tournament'",
      [clubId],
    );
    for (const t of open) {
      await closeTable(t.id, clubId);
      tables += 1;
    }
    const waiting = await sql<{ id: string }>(
      "select id from tournaments where club_id = $1 and status = 'scheduled'",
      [clubId],
    );
    for (const t of waiting) {
      await cancelScheduledTournament(t.id).catch(() => undefined);
      tournaments += 1;
    }
  }
  return { name: rows[0]!.name, tables, tournaments };
}

export async function clubIsPaused(clubId: string): Promise<boolean> {
  const [row] = await sql<{ status: string }>("select status from clubs where id = $1", [clubId]);
  return row?.status === "suspended";
}
