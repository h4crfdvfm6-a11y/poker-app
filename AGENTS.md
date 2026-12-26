<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Chip amounts

Chips are play chips with no value. The owner chose Shark Club's own chip sign (a shark fin rising from two waves) on 26 December 2026. Never use a £ or any other real money sign.

- Club chips on a page: `gbp(n)` from `src/lib/money.ts`
- Pop-up boxes (`confirm`, `alert`) and `<option>` lists can't show the sign: use `chipWords(n)`, "1,250 chips"
- Tournament chips are plain numbers: `plainChips(n)`
- A label on its own: `CHIP_SIGN`
- Every `font-family` must start with `"Shark Chip"`, or use `inherit`. A test checks this
- Save plain numbers in logs and the database, never the sign. Add it when the line is shown (`src/lib/chip-lines.ts`)
