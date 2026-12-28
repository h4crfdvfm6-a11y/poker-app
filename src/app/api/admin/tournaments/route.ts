import { readStartTime } from "@/lib/start-time";
import { runDueTournaments } from "@/lib/tournament-autostart";
import { logAdmin } from "@/lib/admin-audit";
import { requireClubAdmin } from "@/lib/admin-auth";
import { createTournament, listTournaments } from "@/lib/club";
import { assertSameOrigin } from "@/lib/csrf";
import { isGameType, isOfc, maxSeatsFor } from "@/lib/poker/variants";
import { setTournamentPayouts, tournamentResults } from "@/lib/mtt";
import { readPayoutInput } from "@/lib/payouts";
import { sql } from "@/lib/db";

export async function GET() {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  await runDueTournaments().catch(() => undefined);
  const tournaments = await listTournaments(ctx.clubId);
  // finishing places and prizes so far (running and finished tournaments)
  const withResults = await Promise.all(
    tournaments.map(async (t) =>
      t.status === "running" || t.status === "finished"
        ? { ...t, results: await tournamentResults(t.id).catch(() => []) }
        : t,
    ),
  );
  return Response.json({ tournaments: withResults });
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as {
    title?: string;
    buyIn?: number;
    fee?: number;
    startingStack?: number;
    maxPlayers?: number;
    blindMinutes?: number;
    /** with its time zone; empty = the admin presses Start */
    startsAt?: string | null;
    kind?: "mtt" | "spin";
    gameType?: string;
    rebuyUntilLevel?: number;
    /** e.g. "45, 27, 17, 11"; blank = automatic */
    payouts?: string | number[] | null;
    /** Bounty Hunters: % of each buy-in that becomes a bounty (50 = progressive knockout) */
    bountyPct?: number;
    /** repeating Sit & Go: starts when full, then an identical one opens (one table only) */
    repeats?: boolean;
    botsEnabled?: boolean;
  };
  const gameType = body.gameType && isGameType(body.gameType) ? body.gameType : "NLH";
  if (isOfc(gameType)) {
    return Response.json(
      { error: "Open Face Chinese can't be played as a tournament" },
      { status: 400 },
    );
  }
  let startsAt: string | null;
  try {
    startsAt = readStartTime(body.startsAt);
    if (startsAt && (body.kind === "spin" || body.repeats)) {
      throw new Error("A Spin & Gold or a repeating Sit & Go starts when it is full, so it can't have a start time");
    }
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
  // one table up to 9 (fewer for PLO5/PLO6); more players play on several tables
  const seatCap = Math.min(9, maxSeatsFor(gameType));
  const cap = body.kind === "spin" ? 3 : 200;
  const maxPlayers = Math.max(2, Math.min(cap, Math.floor(Number(body.maxPlayers) || seatCap)));
  const repeats = Boolean(body.repeats);
  if (repeats && maxPlayers > seatCap) {
    return Response.json(
      { error: `A repeating Sit & Go is one table: ${seatCap} players at most for this game` },
      { status: 400 },
    );
  }
  try {
    const payouts = body.kind === "spin" ? null : readPayoutInput(body.payouts);
    const tournament = await createTournament({
      title: body.title || (body.kind === "spin" ? "Spin & Gold" : "Club Sit & Go"),
      buyIn: Number(body.buyIn ?? 1000),
      fee: Number(body.fee ?? 100),
      startingStack: Number(body.startingStack ?? 10000),
      maxPlayers,
      blindMinutes: Number(body.blindMinutes ?? 10),
      startsAt,
      kind: body.kind === "spin" ? "spin" : "mtt",
      gameType,
      rebuyUntilLevel: Number(body.rebuyUntilLevel ?? 0),
      clubId: ctx.clubId,
      botsEnabled: Boolean(body.botsEnabled),
    });
    if (payouts) await setTournamentPayouts(tournament.id, payouts);
    const bountyPct =
      body.kind === "spin" ? 0 : Math.max(0, Math.min(90, Math.floor(Number(body.bountyPct) || 0)));
    if (bountyPct > 0) {
      await sql("update tournaments set bounty_pct = $2 where id = $1", [tournament.id, bountyPct]);
    }
    if (repeats) {
      await sql("update tournaments set repeats = true where id = $1", [tournament.id]);
    }
    await logAdmin(
      "Create tournament",
      `${tournament.title} · buy-in ${tournament.buy_in} + ${tournament.fee}${payouts ? ` · payouts ${payouts.join("/")}%` : ""}${bountyPct ? ` · bounty ${bountyPct}%` : ""}${repeats ? " · repeats" : ""}${body.botsEnabled ? " · bots" : ""}${startsAt ? ` · starts ${startsAt.slice(0, 16).replace("T", " ")} UTC` : ""}`,
      ctx.clubId,
    );
    return Response.json({ tournament: { ...tournament, bounty_pct: bountyPct, repeats, bots_enabled: Boolean(body.botsEnabled) } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}
