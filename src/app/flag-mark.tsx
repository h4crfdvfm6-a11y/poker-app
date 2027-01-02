import { flagEmoji, flagName } from "@/lib/flags";

/** A chosen flag next to a name. Renders nothing when the player has none. */
export function FlagMark({ code }: { code: string | null | undefined }) {
  const name = flagName(code);
  const mark = flagEmoji(code);
  if (!name || !mark) return null;
  return (
    <span className="cs-flag" title={name} aria-label={name}>
      {mark}
    </span>
  );
}
