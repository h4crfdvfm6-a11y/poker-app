import { sql, withTransaction } from "./db";
import { id } from "./ids";
import { checkNotice, MAX_NOTICES, readNotices, showingNow, type Notice } from "./notices";

/**
 * Where a club's notices are saved: one row for each club in app_settings.
 *
 * app_settings also holds the notification signing key. Every query here uses
 * the full key made by noticesKey(), so it can never touch another setting.
 * Never list the table or search it by pattern.
 */
export function noticesKey(clubId: string) {
  if (!clubId) throw new Error("club required");
  return `club-notices:${clubId}`;
}

export async function listNotices(clubId: string): Promise<Notice[]> {
  const [row] = await sql<{ value: string }>("select value from app_settings where key = $1", [noticesKey(clubId)]);
  return readNotices(row?.value);
}

/** For players: only the ones showing now, in the club's order. */
export async function shownNotices(clubId: string) {
  return showingNow(await listNotices(clubId));
}

/** Change the list with its row locked, so two admins saving at once both count. */
async function change(clubId: string, work: (list: Notice[]) => Notice[]): Promise<Notice[]> {
  const key = noticesKey(clubId);
  return withTransaction(async (q) => {
    await q("insert into app_settings (key, value) values ($1, '[]') on conflict (key) do nothing", [key]);
    const [row] = await q<{ value: string }>("select value from app_settings where key = $1 for update", [key]);
    const next = work(readNotices(row?.value));
    await q("update app_settings set value = $2 where key = $1", [key, JSON.stringify(next)]);
    return next;
  });
}

/** Add a notice, or change the one with `noticeId`. */
export async function saveNotice(clubId: string, sent: unknown, noticeId?: string) {
  const checked = checkNotice(sent);
  return change(clubId, (list) => {
    const changed = new Date().toISOString();
    if (!noticeId) {
      if (list.length >= MAX_NOTICES) throw new Error(`A club can have ${MAX_NOTICES} notices. Delete one first.`);
      return [...list, { id: id("ntc"), changed, ...checked }];
    }
    if (!list.some((n) => n.id === noticeId)) throw new Error("That notice was deleted");
    return list.map((n) => (n.id === noticeId ? { id: n.id, changed, ...checked } : n));
  });
}

export async function deleteNotice(clubId: string, noticeId: string) {
  return change(clubId, (list) => list.filter((n) => n.id !== noticeId));
}

/** Move a notice one place up or down. */
export async function moveNotice(clubId: string, noticeId: string, by: -1 | 1) {
  return change(clubId, (list) => {
    const from = list.findIndex((n) => n.id === noticeId);
    const to = from + by;
    if (from < 0 || to < 0 || to >= list.length) return list;
    const next = [...list];
    [next[from], next[to]] = [next[to]!, next[from]!];
    return next;
  });
}
