/**
 * Club notices: the rules, shared by the server and the admin page.
 * Keep database code out of this file (it is in notice-store.ts).
 */

export const MAX_NOTICES = 10;
export const TITLE_MAX = 60;
export const TEXT_MAX = 600;

export type Notice = {
  id: string;
  title: string;
  text: string;
  /** exact moments, so they are right in every time zone and when the clocks change */
  from: string;
  to: string;
  /** also show it once to each player as a pop-up */
  popup: boolean;
  /** when it was last changed: a changed notice pops up again */
  changed: string;
};

/** What players get: only notices showing now, without their dates. */
export type ShownNotice = Pick<Notice, "id" | "title" | "text" | "popup" | "changed">;

export type NoticeState = "waiting" | "showing" | "ended";

export function noticeState(n: Pick<Notice, "from" | "to">, now = Date.now()): NoticeState {
  if (now < Date.parse(n.from)) return "waiting";
  return now < Date.parse(n.to) ? "showing" : "ended";
}

const clean = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/\r/g, "")
    // no invisible characters that could hide or reorder text
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069]/g, " ")
    .trim()
    .slice(0, max);

function moment(v: unknown): string | null {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  const year = Number.isFinite(t) ? new Date(t).getUTCFullYear() : 0;
  return year >= 2020 && year <= 2100 ? new Date(t).toISOString() : null;
}

/** What an admin sent, checked. Throws a message the admin can read. */
export function checkNotice(sent: unknown): Omit<Notice, "id" | "changed"> {
  const v = (sent && typeof sent === "object" ? sent : {}) as Record<string, unknown>;
  const title = clean(v.title, TITLE_MAX).replace(/\n+/g, " ");
  const text = clean(v.text, TEXT_MAX);
  if (!title) throw new Error("Give the notice a title");
  if (!text) throw new Error("Write the notice");
  const from = moment(v.from);
  const to = moment(v.to);
  if (!from || !to) throw new Error("Choose when it starts and ends");
  if (Date.parse(to) <= Date.parse(from)) throw new Error("It must end after it starts");
  return { title, text, from, to, popup: v.popup === true };
}

/** Saved text made safe: anything damaged is left out, never an error. */
export function readNotices(saved: string | null | undefined): Notice[] {
  let list: unknown;
  try {
    list = JSON.parse(saved ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: Notice[] = [];
  for (const item of list) {
    try {
      const { id, changed } = item as Notice;
      const at = moment(changed);
      if (typeof id !== "string" || !id || !at || out.some((n) => n.id === id)) continue;
      out.push({ id, changed: at, ...checkNotice(item) });
    } catch {
      /* leave it out */
    }
  }
  return out.slice(0, MAX_NOTICES);
}

export function showingNow(list: Notice[], now = Date.now()): ShownNotice[] {
  return list
    .filter((n) => noticeState(n, now) === "showing")
    .map(({ id, title, text, popup, changed }) => ({ id, title, text, popup, changed }));
}
