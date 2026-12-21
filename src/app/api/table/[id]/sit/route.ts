import { chipsOnOtherTable, ensurePresenceSchema, leaveAllTables, markSeen } from "@/lib/seat-presence";
import { sitDown } from "@/lib/sit-down";
import { manageTestBots, waitForBetweenHands } from "@/lib/test-bots";
import { isRemoved } from "@/lib/admin-actions";
import { getPlayerId } from "@/lib/session";
import { assertSameOrigin } from "@/lib/csrf";
import { sql } from "@/lib/db";
import { orderHands } from "@/lib/poker/hand-order";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const { id } = await ctx.params;
  const playerId = await getPlayerId();
  if (!playerId) {
    return Response.json({ error: "Join the club lobby first" }, { status: 401 });
  }
  if (await isRemoved(playerId)) {
    return Response.json({ error: "You are no longer in this club" }, { status: 403 });
  }
  const body = (await request.json().catch(() => ({}))) as {
    seat?: number;
    buyIn?: number;
  };
  try {
    // one cash table at a time: leaving the others brings those chips back
    // (done first: it can take a few seconds if a hand is running there)
    await leaveAllTables(playerId, id).catch(() => undefined);
    // the seat you tapped may have been taken by a bot meanwhile: use a free one
    let seatNo = Number(body.seat ?? 0);
    const seatsNow = () =>
      sql<{ seat_no: number; member_id: string | null }>(
        `select seat_no, member_id from table_seats where table_id = $1 order by seat_no`,
        [id],
      );
    let seats = await seatsNow();
    if (seats.length && !seats.some((s) => !s.member_id)) {
      // test mode, table full of bots: wait for this hand to end so a bot makes room
      await waitForBetweenHands(id);
      await manageTestBots(id, playerId).catch(() => undefined);
      seats = await seatsNow();
    }
    if (seats.find((s) => s.seat_no === seatNo)?.member_id) {
      const free = seats.find((s) => !s.member_id);
      if (free) seatNo = free.seat_no;
    }
    // a hand being played: you take the seat now and are dealt in from the next hand
    const view = await sitDown(id, playerId, seatNo, Number(body.buyIn ?? 0));
    await ensurePresenceSchema().catch(() => undefined);
    await sql(
      `update table_seats set leave_requested = false where table_id = $1 and member_id = $2`,
      [id, playerId],
    ).catch(() => undefined);
    await markSeen(id, playerId).catch(() => undefined);
    return Response.json(orderHands(view));
  } catch (error) {
    let message = error instanceof Error ? error.message : "Failed";
    if (message === "Not enough club chips" && (await chipsOnOtherTable(playerId, id).catch(() => false))) {
      message = "Your chips are still on your other table — they come back as soon as that hand ends. Try again in a moment.";
    }
    return Response.json({ error: message }, { status: 400 });
  }
}
