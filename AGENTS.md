# Maces: instructions for coding agents

Read `docs/HANDOFF.md` first: rules, stack, file map, recent work and open items. Then `DESIGN.md` before any UI change, and `PRODUCT.md` for what Maces is.

## The owner
Not an experienced developer. Explain plainly, flag problems as "⚠️ Alert: [category]", confirm instead of guessing, and don't override their ideas: develop them.

## Hard rules
- Never use em-dashes; use commas.
- Never put keys or secrets in chat, code or the repo. They live in Railway Variables or a gitignored `.env`.
- Commit straight to `main` and push; Railway redeploys on every push and runs migrations on start.
- No AI model names in commits.
- Sample data only, labelled as sample. Keep personal info private.
- Don't touch the coloured edge design.
- DESIGN.md: red/amber only for risk and errors; shadows only on floating elements; 2px line icons, no emoji as icons; motion 0.2 to 0.3s; tabular figures for money; unknown data is never green.
- No X icon anywhere (use `tuck()`), no dots between words, no all caps. Cut filler text, keep important text: see the end of DESIGN.md.
- Lean UI: explanations go behind the "i" info dots. Phone must not be crowded.

## Stack
Fastify 5 + TypeScript (ESM) + Postgres + zod on the server (`src/`). Vanilla JS frontend in `src/web/app.js`, `app.css`, `app.html` under a strict CSP (no inline scripts). Service worker `src/web/sw.js`. Migrations in `src/db/migrations/NNN_name.sql`, run in order on start.

## Check your work (cheaply: don't waste tokens)
Test only what you changed, and read only summary lines.
1. After each frontend edit: `node --check src/web/app.js` (or the file you touched).
2. After server edits: `npx tsc --noEmit` (silent when clean).
3. While building a feature: run only its test file, e.g. `npx vitest run src/plans.test.ts`.
4. Once, right before pushing: the full suite, filtered:
   `TEST_DATABASE_URL=postgres://USER@localhost:PORT/DB npx vitest run 2>&1 | grep -E "Tests |Test Files|FAIL"`
   Or `bash scripts/test-all.sh 1 2`, then `3 4`: it starts a throwaway database by itself.
   Without `TEST_DATABASE_URL` the database tests are skipped, not passed; say so if you can't run them.
5. Only for screen changes: one screenshot at 390px and one at desktop width of the part you changed. No screenshots for server-only work.
Don't re-run the whole suite after every small edit, don't print full test logs, and don't re-read big files you already know: search them with grep.

## Before you finish
For a new phase or feature, go through the owner's checklist in `docs/CHECKS.md` (`npm run check:site` runs most of it).
Add a short entry to "Recent work" in `docs/HANDOFF.md` and mention anything not yet tested live.
