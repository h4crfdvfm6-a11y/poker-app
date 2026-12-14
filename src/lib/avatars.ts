import { sql } from "./db";
import { isAvatarId } from "./looks";

/** Each player's chosen avatar (everyone at the table sees it). */
let ready: Promise<void> | null = null;
function ensureTable() {
  ready ??= sql(
    `create table if not exists member_avatars (
       member_id text primary key,
       avatar text not null,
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

export async function setAvatar(memberId: string, avatar: string) {
  if (!isAvatarId(avatar)) throw new Error("Unknown avatar");
  await ensureTable();
  await sql(
    `insert into member_avatars (member_id, avatar) values ($1, $2)
     on conflict (member_id) do update set avatar = excluded.avatar, updated_at = now()`,
    [memberId, avatar],
  );
}

/** seat number → chosen avatar, for the players at a table who picked one */
export async function avatarsAtTable(tableId: string) {
  await ensureTable();
  const rows = await sql<{ seat_no: number; avatar: string }>(
    `select s.seat_no, a.avatar from table_seats s
     join member_avatars a on a.member_id = s.member_id
     where s.table_id = $1`,
    [tableId],
  );
  return Object.fromEntries(rows.map((r) => [String(r.seat_no), r.avatar]));
}

/** member id → chosen avatar, for the given players who picked one */
export async function avatarsFor(memberIds: string[]) {
  if (!memberIds.length) return {} as Record<string, string>;
  await ensureTable();
  const rows = await sql<{ member_id: string; avatar: string }>(
    `select member_id, avatar from member_avatars where member_id = any($1)`,
    [memberIds],
  );
  return Object.fromEntries(rows.map((r) => [r.member_id, r.avatar])) as Record<string, string>;
}

export async function myAvatar(memberId: string) {
  await ensureTable();
  const [r] = await sql<{ avatar: string }>(
    `select avatar from member_avatars where member_id = $1`,
    [memberId],
  );
  return r?.avatar ?? null;
}
