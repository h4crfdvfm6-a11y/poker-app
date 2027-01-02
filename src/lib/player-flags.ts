import { sql } from "./db";
import { isFlagCode } from "./flags";

/** Each player's chosen country flag. Missing means off. */
let ready: Promise<void> | null = null;
function ensureTable() {
  ready ??= sql(
    `create table if not exists member_flags (
       member_id text primary key,
       flag text not null,
       updated_at timestamptz not null default now()
     )`,
  )
    .then(() => undefined)
    .catch((error) => {
      ready = null;
      throw error;
    });
  return ready;
}

/** Save a flag the player picked, or clear it. Never fills one in. */
export async function setFlag(memberId: string, flag: string | null) {
  await ensureTable();
  if (flag == null || flag === "") {
    await sql(`delete from member_flags where member_id = $1`, [memberId]);
    return null;
  }
  if (!isFlagCode(flag)) throw new Error("Unknown flag");
  await sql(
    `insert into member_flags (member_id, flag) values ($1, $2)
     on conflict (member_id) do update set flag = excluded.flag, updated_at = now()`,
    [memberId, flag],
  );
  return flag;
}

/** seat number → chosen flag, for the players at a table who picked one */
export async function flagsAtTable(tableId: string) {
  await ensureTable();
  const rows = await sql<{ seat_no: number; flag: string }>(
    `select s.seat_no, f.flag from table_seats s
     join member_flags f on f.member_id = s.member_id
     where s.table_id = $1`,
    [tableId],
  );
  return Object.fromEntries(rows.map((r) => [String(r.seat_no), r.flag]));
}

export async function myFlag(memberId: string) {
  await ensureTable();
  const [r] = await sql<{ flag: string }>(
    `select flag from member_flags where member_id = $1`,
    [memberId],
  );
  return r?.flag ?? null;
}
