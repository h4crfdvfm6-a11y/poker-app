import { sql } from "@/lib/db";

/** Liveness check. Returns query timing only. */
export async function GET() {
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    await sql("select 1");
    times.push(Math.round(performance.now() - t));
  }
  return Response.json({
    ok: true,
    dbQueryMs: times,
  });
}
