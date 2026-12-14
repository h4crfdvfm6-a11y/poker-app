import { sql } from "./db";
import { avatarsFor } from "./avatars";
import { memberFeeTotals } from "./club-fees";

/**
 * Members page (ClubGG style): everyone in the club with their chips, the fee
 * (rake) they have paid, their win/loss, their login and the admins' note.
 */

export const ALIAS_MAX = 40;

/** A short number players can be found by, e.g. "4821-0937" (the same every time). */
export function playerNumber(memberId: string) {
  let h = 2166136261;
  for (const ch of memberId) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const n = String(h % 100_000_000).padStart(8, "0");
  return `${n.slice(0, 4)}-${n.slice(4)}`;
}

export type ClubMember = {
  id: string;
  number: string;
  name: string;
  username: string | null;
  role: string;
  chips: number;
  fee: number;
  net: number;
  hands: number;
  alias: string;
  avatar: string | null;
  joined: string;
};

export async function clubMemberList(clubId: string): Promise<ClubMember[]> {
  const rows = await sql<{
    id: string;
    display_name: string;
    role: string;
    chip_balance: string;
    alias: string | null;
    created_at: Date | string;
    username: string | null;
  }>(
    `select m.id, m.display_name, m.role, m.chip_balance, m.alias, m.created_at, a.username
     from members m left join accounts a on a.id = m.account_id
     where m.club_id = $1 and m.status <> 'removed' and m.role not in ('bot', 'system')
     order by m.created_at asc`,
    [clubId],
  );
  const fees = await memberFeeTotals(clubId);
  const avatars = await avatarsFor(rows.map((r) => r.id)).catch(() => ({}) as Record<string, string>);
  return rows.map((r) => {
    const f = fees.get(r.id);
    return {
      id: r.id,
      number: playerNumber(r.id),
      name: r.display_name,
      username: r.username ?? null,
      role: r.role,
      chips: Number(r.chip_balance),
      fee: f?.fee ?? 0,
      net: f?.net ?? 0,
      hands: f?.hands ?? 0,
      alias: r.alias ?? "",
      avatar: avatars[r.id] ?? null,
      joined: new Date(r.created_at).toISOString(),
    };
  });
}

/** The admins' private note about a player in their own club. */
export async function setMemberAlias(clubId: string, memberId: string, alias: string) {
  const clean = String(alias ?? "").replace(/\s+/g, " ").trim().slice(0, ALIAS_MAX);
  const rows = await sql(
    `update members set alias = $3 where id = $2 and club_id = $1 and status <> 'removed' returning id`,
    [clubId, memberId, clean],
  );
  if (!rows.length) throw new Error("Player not found");
  return clean;
}
