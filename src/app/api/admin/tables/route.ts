import { logAdmin } from "@/lib/admin-audit";
import { notMine, requireClubAdmin } from "@/lib/admin-auth";
import { closeTable, createTable, listTables } from "@/lib/club";
import { deleteTable } from "@/lib/admin-actions";
import { assertSameOrigin } from "@/lib/csrf";
import { readManyOptions, saveOptions } from "@/lib/option-store";
import { editTable } from "@/lib/play-edits";
import { checkOptions, TABLE_OPTIONS } from "@/lib/play-options";
import { ensureStraddleSchema, setTableStraddle } from "@/lib/straddle-settings";

export async function GET() {
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const tables = (await listTables(ctx.clubId)).filter((t) => t.status !== "deleted");
  const options = await readManyOptions("table", tables.map((t) => t.id));
  return Response.json({ tables: tables.map((t) => ({ ...t, options: options.get(t.id) })) });
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as {
    title?: string;
    gameType?: string;
    sb?: number;
    bb?: number;
    seats?: number;
    buyinMin?: number;
    buyinMax?: number;
    rakePercent?: number;
    rakeCapBb?: number;
    bbjpEnabled?: boolean;
    isPrivate?: boolean;
    squidEnabled?: boolean;
    squidTarget?: number;
    cucuruchoEnabled?: boolean;
    cucuruchoAnteBb?: number;
    cucuruchoEveryHands?: number;
    straddleEnabled?: boolean;
    mississippiEnabled?: boolean;
    botsEnabled?: boolean;
    /** extra options, see play-options.ts */
    options?: unknown;
  };
  try {
    checkOptions(TABLE_OPTIONS, body.options); // a wrong value stops here, before the table opens
    const { getBbjp } = await import("@/lib/club");
    const clubRake = await getBbjp(ctx.clubId);
    await ensureStraddleSchema();
    let straddle = { straddle: false, mississippi: false };
    const table = await createTable({
      title: body.title || "",
      gameType: body.gameType || "NLH",
      sb: Number(body.sb ?? 25),
      bb: Number(body.bb ?? 50),
      seats: Number(body.seats ?? 6),
      buyinMin: Number(body.buyinMin ?? 2000),
      buyinMax: Number(body.buyinMax ?? 10000),
      rakePercent: Number(body.rakePercent ?? clubRake.club_rake_percent ?? 5),
      rakeCapBb: Number(body.rakeCapBb ?? clubRake.club_rake_cap_bb ?? 3),
      bbjpEnabled: Boolean(body.bbjpEnabled),
      isPrivate: Boolean(body.isPrivate),
      squidEnabled: Boolean(body.squidEnabled),
      squidTarget: Number(body.squidTarget ?? 3),
      cucuruchoEnabled: Boolean(body.cucuruchoEnabled),
      cucuruchoAnteBb: Number(body.cucuruchoAnteBb ?? 5),
      cucuruchoEveryHands: Number(body.cucuruchoEveryHands ?? 1),
      botsEnabled: body.botsEnabled !== false,
      clubId: ctx.clubId,
    }, async (q, tableId) => {
      // one step with opening the table: if a setting can't be saved, there is no table
      straddle = await setTableStraddle(
        tableId,
        { straddle: Boolean(body.straddleEnabled), mississippi: Boolean(body.mississippiEnabled) },
        q,
      );
      await saveOptions("table", tableId, ctx.clubId, body.options, TABLE_OPTIONS, q);
    });
    await logAdmin(
      "Open table",
      `${table.title} · ${table.game_type} ${table.sb}/${table.bb} · rake ${table.rake_percent}% cap ${table.rake_cap_bb} BB`,
      ctx.clubId,
    );
    return Response.json({ table: { ...table, straddle_enabled: straddle.straddle, mississippi_enabled: straddle.mississippi } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed" },
      { status: 400 },
    );
  }
}

/** Change straddles, bots or extra options on an existing cash table. */
export async function PATCH(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => ({}))) as {
    id?: string;
    straddleEnabled?: unknown;
    mississippiEnabled?: unknown;
    botsEnabled?: unknown;
    options?: unknown;
  };
  if (!body.id) return Response.json({ error: "id required" }, { status: 400 });
  const other = await notMine(ctx, "table", body.id);
  if (other) return other;
  const flag = (v: unknown) => (typeof v === "boolean" ? v : undefined);
  try {
    return Response.json(
      await editTable(body.id, ctx.clubId, {
        straddle: flag(body.straddleEnabled),
        mississippi: flag(body.mississippiEnabled),
        botsEnabled: flag(body.botsEnabled),
        options: body.options,
      }),
    );
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed" }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const ctx = await requireClubAdmin();
  if (ctx instanceof Response) return ctx;
  const { searchParams } = new URL(request.url);
  const tableId = searchParams.get("id");
  if (!tableId) {
    return Response.json({ error: "id required" }, { status: 400 });
  }
  const other = await notMine(ctx, "table", tableId);
  if (other) return other;
  // ?delete=1 removes the table for good; otherwise it is just closed
  if (searchParams.get("delete") === "1") await deleteTable(tableId, ctx.clubId);
  else await closeTable(tableId, ctx.clubId);
  await logAdmin(searchParams.get("delete") === "1" ? "Delete table" : "Close table", tableId, ctx.clubId);
  return Response.json({ ok: true });
}
