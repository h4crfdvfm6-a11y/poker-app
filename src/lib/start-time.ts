/**
 * The set start time of a tournament: checking what the form sends, and the
 * words players see. No database here, so the pages can use it too.
 */

/** After the set time, a tournament has this long to start. Then it is cancelled and everyone is paid back. */
export const START_GRACE_MINUTES = 15;
const MAX_DAYS_AHEAD = 90;

/** What the form sends: empty means the admin presses Start. Gives back UTC, or throws in plain words. */
export function readStartTime(value: unknown, now = Date.now()): string | null {
  if (value === null || value === undefined || value === "") return null;
  // It must say its time zone, or the server would read it as its own.
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d.*(Z|[+-]\d\d:\d\d)$/.test(value)) {
    throw new Error("The start time is not a valid date and time");
  }
  const at = Date.parse(value);
  if (!Number.isFinite(at)) throw new Error("The start time is not a valid date and time");
  if (at <= now) throw new Error("The start time must be in the future");
  if (at > now + MAX_DAYS_AHEAD * 86_400_000) {
    throw new Error(`The start time can be up to ${MAX_DAYS_AHEAD} days ahead`);
  }
  return new Date(at).toISOString();
}

/** "Mon 28 Dec, 20:00" in the time zone of the phone (a test can name one). */
export function startLabel(startsAt: string, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).formatToParts(new Date(startsAt));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("weekday")} ${get("day")} ${get("month")}, ${get("hour")}:${get("minute")}`;
}

/** On the day itself: "2 h 05 min", "4 min 09 s". On other days, or once the time has come: null. */
export function startCountdown(startsAt: string, now: number, timeZone?: string): string | null {
  const at = Date.parse(startsAt);
  const day = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(ms);
  const left = Math.ceil((at - now) / 1000);
  if (!(left > 0) || day(at) !== day(now)) return null;
  const h = Math.floor(left / 3600);
  const m = Math.floor((left % 3600) / 60);
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h} h ${two(m)} min` : m > 0 ? `${m} min ${two(left % 60)} s` : `${left} s`;
}
