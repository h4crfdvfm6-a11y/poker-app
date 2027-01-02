import { actionClock, enforceActionTimeout } from "@/lib/action-timeout";
import { applyShownCards } from "@/lib/hand-shows";
import { orderHands } from "@/lib/poker/hand-order";
import { keepOtherTablesMoving, markSeen, mySeatedTables, processPendingLeaves, recentLeave } from "@/lib/seat-presence";
import { returnStack } from "@/lib/return-stack";
import { straddleView } from "@/lib/straddle-settings";
import { getTableView } from "@/lib/table-play";
import { manageTestBots, TEST_BOTS } from "@/lib/test-bots";
import { getPlayerId, isAdmin } from "@/lib/session";
import { timeBankCards } from "@/lib/time-bank";
import { waitsFor } from "@/lib/mini-table";
import { movedTableFor } from "@/lib/mtt";
import { tournamentInfo } from "@/lib/tournament-info";
import { runDueTournamentsNowAndThen } from "@/lib/tournament-autostart";
import { after } from "next/server";
import { sql } from "@/lib/db";
import { enforceMinimumVpip, minimumVpipWarning, logMinimumVpipError } from "@/lib/minimum-vpip";
import { rabbitOffer } from "@/lib/rabbit-hunt";

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  try {
    const playerId = await getPlayerId();
    const admin = await isAdmin();
    // tournaments whose start time has come, without making this table wait
    after(() => runDueTournamentsNowAndThen().catch(() => undefined));
    // the viewer is here; players who went to the lobby or away are taken off
    if (playerId) await markSeen(id, playerId).catch(() => undefined);
    if (playerId) await keepOtherTablesMoving(playerId, id).catch(() => undefined);
    // a player out of time (10 s / 15 s + a free Time Bank card) is checked or folded
    await enforceActionTimeout(id).catch(() => undefined);
    await processPendingLeaves(id).catch(() => undefined);
    await enforceMinimumVpip(id).catch(logMinimumVpipError);
    // test mode: bots keep the table full and free a seat for anyone joining
    await manageTestBots(id, playerId).catch(() => undefined);
    // Omaha hands are shown sorted high to low, for everyone
    const view = orderHands(
      await getTableView(id, playerId, {
        advance: true,
        admin,
      }),
    );
    // cards players chose to show after the hand
    await applyShownCards(id, view.hand as Parameters<typeof applyShownCards>[1], view.meSeat).catch(
      () => undefined,
    );
    // time left for the player to act (drives the ring around their name box)
    const clock = await actionClock(id).catch(() => null);
    // your free Time Bank cards (+10 s each, used automatically)
    const timeBank = playerId && view.meSeat != null ? await timeBankCards(playerId).catch(() => null) : null;
    // straddle settings for this table and your ticks
    const straddle = await straddleView(id, playerId).catch(() => null);
    // you were taken off this table (went to the lobby, away too long, sat out too long)
    const left = playerId && view.meSeat == null ? await recentLeave(id, playerId) : null;
    // tables with the "come back with the same chips" rule: what you need to sit down again
    const back =
      playerId && view.meSeat == null && view.rules?.returnHours ? await returnStack(id, playerId).catch(() => null) : null;
    // tournament lines in the middle of the table (next blinds, places paid, average, your rank)
    const tourneyInfo = view.tournament
      ? await tournamentInfo(view.tournament.id, playerId).catch(() => null)
      : null;
    const myTables = playerId
      ? await Promise.all(
          (await mySeatedTables(playerId).catch(() => [])).filter((table) => !table.leaving).map(async (table) => {
            const [rt] = await sql<{ state_json: string }>(
              "select state_json from table_runtime where table_id = $1",
              [table.table_id],
            ).catch(() => []);
            let yourTurn = false;
            try {
              yourTurn = waitsFor(JSON.parse(rt?.state_json || "{}"), playerId);
            } catch {
              yourTurn = false;
            }
            return { id: table.table_id, title: table.title, yourTurn };
          }),
        )
      : [];
    return Response.json({
      leftReason: left ? `${left.reason}@${left.at}` : null,
      myTables,
      ...view,
      returnStack: back,
      minimumVpipWarning: await minimumVpipWarning(id, playerId).catch((error) => { logMinimumVpipError(error); return null; }),
      rabbit: await rabbitOffer(id, playerId).catch(() => null),
      // you can tap SIT at any time: during a hand you are dealt in from the next one
      botFill: true,
      actionMsLeft: clock?.msLeft ?? null,
      actionTotalMs: clock?.totalMs ?? null,
      timeBankInUse: clock?.timeBank ?? false,
      timeBank,
      straddle,
      tourneyInfo,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed";
    // a tournament table that just closed (broken up): no error, say where they go
    if (message === "Table not open") {
      const playerId = await getPlayerId().catch(() => null);
      const where = await movedTableFor(id, playerId).catch(() => null);
      if (where?.movedTo) {
        return Response.json({ error: "Table change · moving you to your new table…", movedTo: where.movedTo }, { status: 409 });
      }
      if (where?.tournament) {
        return Response.json({ error: "This table has closed" }, { status: 409 });
      }
      // a cash table that reached its end time
      if (playerId && (await recentLeave(id, playerId))?.reason === "ended") {
        return Response.json(
          { error: "This table has reached its end time. Your chips are back in your club balance." },
          { status: 409 },
        );
      }
    }
    return Response.json({ error: message }, { status: 400 });
  }
}
