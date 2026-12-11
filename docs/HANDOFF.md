# Maces handoff (8 Dec 2026)

Hackathon: CoinGecko × Superteam "Long Tail", Trading track. **Deadline 15 Dec 2026.**
Live: https://maces-production.up.railway.app (Railway redeploys on every push to main and runs migrations when the server starts.)
Last commit: `adc8a42`. The working tree is clean and everything is pushed.

## Working rules
- Commit straight to main and push.
- No em-dashes; use commas.
- No keys or secrets in chat, code or the repo. They go in Railway Variables or a gitignored `.env`.
- No model names in commits.
- Sample data only, labelled as sample.
- Don't touch the coloured edge design.
- Follow DESIGN.md:
  - red and amber only for risk and errors;
  - shadows only on floating elements;
  - 2px line icons, no emoji;
  - motion lasts 0.2 to 0.3s;
  - tabular figures for money;
  - unknown data is never green.
- Keep the UI lean: put explanations behind the info "i" dots.
- Confirm instead of guessing. Rate and criticise ideas, don't just agree.

## Stack
- Server: Fastify 5, TypeScript ESM, Postgres.
- Frontend: vanilla JS in `src/web/app.js`, `app.css` and `app.html`, under a strict CSP.
- DOM helpers: `el()`, `icon()`, `infoDot()` and `popDot()`.
- App files are content-stamped (`/assets/app.js?v=<hash>`, served `immutable`).
- `src/web/sw.js`: page navigation tries the network first and falls back to the saved copy after 2.5s; files under `/assets` come from the cache first.
- Phone wallet sign-in uses the Phantom and Solflare deeplink protocol: `src/auth/mobile-wallet.ts`, plus the `/api/auth/mobile/*` routes in `src/app.ts`.

## Tests
There were 164 tests, all passing, at the last run.
```bash
TEST_DATABASE_URL=postgres://postgres@localhost:5499/postgres npx vitest run
```
Point the test database URL at any local Postgres you have.

## Open items
1. **Mercy missing from Send:** she signed in, linked WhatsApp and followed the chat. The `/api/pay/people` response now includes `missing: [{name, why}]`, and `why` is `not_following` or `other_copy`. The empty state shows the reason. **Waiting for the user to report the message they see**, then fix the root cause. If it says `other_copy`, check the server logs.
2. **Check the latest UI fixes on a phone:**
   - no caution tag on SOL, USDC or USDT in Send;
   - the portfolio drawer name clears the close button.
3. **Motion video (Remotion), not started:** the brief is in `docs/MOTION_VIDEO.md` (60s, 9:16). The user is collecting the James Wayne tweets, sounds and assets first.
4. **Before 15 Dec:** submit using `docs/WRITEUP.md` and `docs/PITCH_SCRIPT.md`, and refresh their `.docx` copies if either changes.

## Recent work (newest first)
- New pools radar: Market drawer, "See new pools". `GET /api/market/new-pools` (CoinGecko `new_pools`, cached 1 min, shared). Rows are "Not checked" or a liquidity warning; opening one runs the full risk checks.
- Coming next list: Settings, About. Sign out can't hang.
- Top callers by month: the big card has period chips (30 days, then each month with calls; UTC months). `GET /api/conversations/:id/scoreboard?month=YYYY-MM` returns `months` too. Chips show once a chat has calls in 2+ months.
- No risk tag on SOL, USDC or USDT when paying; the portfolio name wraps clear of the close button.
- Settings: chat options sit in one even row (open chat, unfollow, unpin calls).
- Send to: explains why a member can't be paid.
- Call card: shows as rows on phones, and money is never cut off with "...".
- Docs: the motion video brief; Dad's line ("Are ya winning, son?").
- Speed: stamped app files, the installed app opens from its saved copy, and startup requests run in parallel.
- Info dots open with one tap; the About section is lean.
- Search: chat list search and in-chat message search (`GET /api/conversations/:id/search`).
- Phone sign-in for Phantom and Solflare (the user confirmed it works).
