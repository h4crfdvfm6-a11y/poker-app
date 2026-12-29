import type { OptionDef, OptionDraft } from "@/lib/play-options";

/** "Extra options" in the create-table and create-tournament forms. Fills itself from the list in play-options.ts. */
export function ExtraOptions({
  defs,
  draft,
  onChange,
}: {
  defs: readonly OptionDef[];
  draft: OptionDraft;
  onChange: (draft: OptionDraft) => void;
}) {
  return (
    <fieldset className="grid gap-3 border-t border-white/10 pt-3">
      <legend className="label !mb-0 pr-2">Extra options</legend>
      {defs.length === 0 ? (
        <p className="text-xs text-[var(--muted)]">None yet. New options will show here.</p>
      ) : null}
      {defs.map((def) =>
        def.type === "switch" ? (
          <label key={def.key} className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={draft[def.key] === true}
              onChange={(e) => onChange({ ...draft, [def.key]: e.target.checked })}
            />
            <span>
              <b>{def.label}</b>
              {def.help ? <span className="block text-xs text-[var(--muted)]">{def.help}</span> : null}
            </span>
          </label>
        ) : (
          <label key={def.key} className="block">
            <span className="label">{def.label}</span>
            <input
              type="number"
              className="field"
              min={def.min}
              max={def.max}
              step={def.decimals ? "any" : 1}
              placeholder={String(def.default)}
              value={String(draft[def.key] ?? "")}
              onChange={(e) => onChange({ ...draft, [def.key]: e.target.value })}
            />
            {def.help ? <span className="mt-1 block text-xs text-[var(--muted)]">{def.help}</span> : null}
          </label>
        ),
      )}
    </fieldset>
  );
}
