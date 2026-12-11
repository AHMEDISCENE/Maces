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
- Lean UI: explanations go behind the "i" info dots. Phone must not be crowded.

## Stack
Fastify 5 + TypeScript (ESM) + Postgres + zod on the server (`src/`). Vanilla JS frontend in `src/web/app.js`, `app.css`, `app.html` under a strict CSP (no inline scripts). Service worker `src/web/sw.js`. Migrations in `src/db/migrations/NNN_name.sql`, run in order on start.

## Check your work
```bash
npm install
npx tsc --noEmit
TEST_DATABASE_URL=postgres://USER@localhost:PORT/DB npx vitest run
```
Without `TEST_DATABASE_URL` the database tests are skipped, not passed. Look at UI changes in a browser on a phone width (390px) and a desktop width before committing.

## Before you finish
Add a short entry to "Recent work" in `docs/HANDOFF.md` and mention anything not yet tested live.
