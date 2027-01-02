import {
  DEFAULT_CLUB_ID,
  getBbjp,
  getOverview,
  listMyTournamentIds,
  listPublicTables,
  listTournaments,
} from "@/lib/club";
import { after } from "next/server";
import { runDueTournaments } from "@/lib/tournament-autostart";
import { keepLeavingTablesMoving, mySeatedTables } from "@/lib/seat-presence";
import { getPlayerId, isAdmin } from "@/lib/session";
import { tidyStalledTables } from "@/lib/stalled-tables";
import { sql } from "@/lib/db";
import { lateEntries } from "@/lib/late-entry";
import { readManyOptions } from "@/lib/option-store";
import { tableRules } from "@/lib/table-rules";
import { shownNotices } from "@/lib/notice-store";
import { loginNameFor } from "@/lib/accounts";
import { clubIsPaused } from "@/lib/safety";
import { latestBbjpHit } from "@/lib/bbjp-hits";
import { reopenMissedRepeats } from "@/lib/sng-repeat";
import { clubLevel, clubNotice, clubPlayerCount, clubPopup, seatedByTable } from "@/lib/club-home";

export async function GET() {
  const playerId = await getPlayerId();
  // A player can sit at more than one table, so opening the lobby does not take their seats.
  // the lobby shows the player's own club (Shark Club for visitors)
  const [mine] = playerId
    ? await sql<{ club_id: string }>("select club_id from members where id = $1 and status <> 'removed'", [playerId])
    : [];
  const clubId = mine?.club_id ?? DEFAULT_CLUB_ID;
  // Hands that stopped because everyone at the table closed the app are finished in the background.
  tidyStalledTables(clubId, (task) => after(() => task().catch(() => undefined)));
  const overview = await getOverview(clubId);
  // tournaments whose start time has come
  await runDueTournaments().catch(() => undefined);
  // a club the app owners paused shows no games
  const paused = clubId !== DEFAULT_CLUB_ID && (await clubIsPaused(clubId));
  const tables = paused ? [] : (await listPublicTables(clubId)).filter((t) => t.status === "open");
  const openTournaments = async () =>
    (await listTournaments(clubId)).filter((t) => ["scheduled", "running"].includes(t.status));
  let tournaments = paused ? [] : await openTournaments();
  // a repeating Sit & Go whose next one could not be opened when it started
  if (await reopenMissedRepeats(tournaments)) tournaments = await openTournaments();
  const bbjp = await getBbjp(clubId);
  let me = null;
  let myTournamentIds: string[] = [];
  if (playerId) {
    const rows = await sql(
      "select id, display_name, chip_balance, role, status from members where id = $1",
      [playerId],
    );
    // a player the admin removed is treated as not in the club
    me = rows[0] && rows[0].status !== "removed" ? rows[0] : null;
    const fresh = await sql("select chip_balance from members where id = $1", [playerId]);
    if (me && fresh[0]) me = { ...me, chip_balance: fresh[0].chip_balance };
    if (me) me = { ...me, username: await loginNameFor(playerId) };
    myTournamentIds = await listMyTournamentIds(playerId);
  }
  const late = await lateEntries(tournaments as Parameters<typeof lateEntries>[0]).catch(() => null);
  const seated = await seatedByTable(tables.map((t) => t.id));
  const options = await readManyOptions("table", tables.map((t) => t.id)).catch(() => null);
  const seatedAt = playerId ? await mySeatedTables(playerId).catch(() => []) : [];
  // said leave during a hand: gone from the lobby now, the chips follow when the hand ends
  const leaving = seatedAt.filter((t) => t.leaving);
  if (leaving.length) after(() => keepLeavingTablesMoving(leaving.map((t) => t.table_id)).catch(() => undefined));
  const role = String((me as { role?: string } | null)?.role ?? "");
  const canAdmin =
    (clubId === DEFAULT_CLUB_ID && (await isAdmin())) || role === "owner" || role === "manager";
  const [codeRow] = await sql<{ invite_code: string }>("select invite_code from clubs where id = $1", [clubId]);
  return Response.json({
    canAdmin,
    club: {
      notice: await clubNotice(clubId),
      notices: await shownNotices(clubId).catch(() => []),
      popup: await clubPopup(clubId).catch(() => ({ text: "", at: null })),
      level: (await clubLevel(clubId).catch(() => ({ level: 1 }))).level,
      players: await clubPlayerCount(clubId),
      // the club ID players type to join — Shark Club's invite stays private
      code: clubId === DEFAULT_CLUB_ID ? null : (codeRow?.invite_code ?? null),
      id: clubId,
      name: clubId === DEFAULT_CLUB_ID ? "Shark Club" : overview.club.name,
      isSharkClub: clubId === DEFAULT_CLUB_ID,
      paused,
      hasLogo: clubId !== DEFAULT_CLUB_ID && (await sql("select 1 from clubs where id = $1 and logo is not null", [clubId])).length > 0,
      // Invite is typed by the player — do not publish it on the anonymous lobby.
    },
    tables: tables.map((t) => ({
      ...t,
      seated: seated[t.id] ?? 0,
      rules: tableRules(options?.get(t.id), t),
    })),
    tournaments: tournaments.map((t) => ({ ...t, late: late?.get(t.id) ?? null })),
    bbjp: {
      balance: bbjp.balance,
      enabled: bbjp.enabled,
      trigger_hand: bbjp.trigger_hand,
      cycle_collections: bbjp.cycle_collections,
      minimum_hand: bbjp.minimum_hand,
      omaha_balance: bbjp.omaha_balance,
      // the newest win of the last 2 days: every player sees a "jackpot hit" pop-up once
      last_hit: await latestBbjpHit(clubId),
    },
    me,
    myTournamentIds,
    myTables: seatedAt.filter((t) => !t.leaving),
    leavingTables: leaving,
  });
}
