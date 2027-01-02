import { sql } from "./db";
import { myAvatar } from "./avatars";
import { myFlag } from "./player-flags";
import { defaultAvatar } from "./looks";

export type PublicProfile = {
  tableName: string;
  avatar: string;
  /** null until the player picks a flag */
  flag: string | null;
};

/** What other players see: table name, avatar, and flag if one was chosen. */
export async function publicProfile(memberId: string): Promise<PublicProfile | null> {
  const [row] = await sql<{ display_name: string }>(
    `select display_name from members where id = $1 and status <> 'removed'`,
    [memberId],
  );
  if (!row) return null;
  const tableName = row.display_name;
  const chosen = await myAvatar(memberId).catch(() => null);
  const flag = await myFlag(memberId).catch(() => null);
  return {
    tableName,
    avatar: chosen ?? defaultAvatar(tableName),
    flag,
  };
}
