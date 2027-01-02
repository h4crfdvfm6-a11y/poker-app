/** Late entry as the lobby shows it. No database code here, so the pages can use it. */
export type LateEntry = {
  /** entry is open until the end of this blind level */
  untilLevel: number;
  /** a new player can come in now */
  open: boolean;
  /** seconds until it closes; null before the start, when paused or when closed */
  secondsLeft: number | null;
};

/** In plain words, for the lobby. */
export function lateEntryWords(late: LateEntry | null | undefined, playing: boolean): string {
  if (!late) return "";
  if (!playing) return `Late entry until the end of level ${late.untilLevel}`;
  if (!late.open) return "Late entry is closed";
  if (late.secondsLeft == null) return `Late entry is open until the end of level ${late.untilLevel}`;
  const min = Math.ceil(late.secondsLeft / 60);
  const left = min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
  return `Late entry is open until the end of level ${late.untilLevel} · ${left} left`;
}
