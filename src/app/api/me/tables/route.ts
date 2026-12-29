import { sql } from "@/lib/db";
import { mySeatedTables } from "@/lib/seat-presence";
import { getPlayerId } from "@/lib/session";

/** Tables this player is sitting at, and whether it is their turn there. */
export async function GET() {
  const playerId = await getPlayerId();
  if (!playerId) return Response.json({ error: "Log in first" }, { status: 401 });
  const tables = await mySeatedTables(playerId);
  const out = [];
  for (const table of tables) {
    const [rt] = await sql<{ state_json: string }>(
      "select state_json from table_runtime where table_id = $1",
      [table.table_id],
    );
    let yourTurn = false;
    try {
      const state = JSON.parse(rt?.state_json || "{}") as {
        toAct?: number | null;
        seats?: Array<{ seat: number; memberId?: string }>;
      };
      const seat = state.seats?.find((s) => s.memberId === playerId);
      yourTurn = seat != null && state.toAct === seat.seat;
    } catch {
      yourTurn = false;
    }
    out.push({ id: table.table_id, title: table.title, format: table.format, yourTurn });
  }
  return Response.json({ tables: out });
}
