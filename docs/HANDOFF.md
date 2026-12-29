# Maces handoff (updated 28 Dec 2026)

> Start here, then read `AGENTS.md` (short rules) and `DESIGN.md` (before any screen change). Repo AHMEDISCENE/Maces, branch `main`.

Maces puts WhatsApp and Telegram group chats beside a trading workspace: calls, risk checks, portfolios, swaps, leverage, predictions and NFTs, on Solana, Ethereum, Base, BNB Chain, HyperEVM and Hyperliquid, with Sui for NFTs only.

Live: https://maces-production.up.railway.app. Every push to `main` goes live in 1 to 2 minutes and runs the migrations. The hackathon judging is over; this is now an ongoing product.

## Cross-chain trading work in progress

- Wallet testing is deferred by the owner. Only use read-only checks, unsigned orders and test data. No Arbitrum, new whale alerts or custom contracts.
- Market can pin network-specific tokens to widgets. Sell checks use a quote or a wallet simulation with an existing allowance. HyperEVM owner and pause checks cannot prove a sale will work. GoPlus creator history covers Ethereum, Base and BNB where available. Ethereum also samples up to two funding transfers. Shared funding does not prove ownership.
- Compare opening costs where quotes match. Positions brings venues together. Synthetix account data needs a signature. Check funding, withdrawals, leverage and protective exits separately. Gains on Base uses USDC for ETH and BTC. A submitted transaction does not prove a trade filled.
- See STOP_ORDERS.md for separate Orbs orders. Check cancellation and fill reporting before calling this complete. Remaining work includes linked plans, Morpho exits that repay debt, BNB native leverage, more complete cost and risk coverage, then automatic copy with revocable limits. Never store signing keys or treat a chat post as spending permission.

## Where things stand (28 Dec 2026)
Checked on commit 9614a8c: 465 tests pass with a database, the types are clean, the site checklist shows no failures, and that commit is live.

| Part | State | Tried with real money? |
|---|---|---|
| Solana swaps, plans, "Spread it" | On | Plans and "Spread it": no |
| Swaps on Ethereum, Base, BNB, HyperEVM (KyberSwap) | On | No |
| Limit buys and sells on Ethereum, Base, BNB (CoW) | On, one signature each | No |
| Automatic stop loss outside Solana | Not possible yet, private alerts only. See `STOP_ORDERS.md` | |
| Leverage on Phoenix | On | Check with the owner |
| Leverage on Hyperliquid | On for everyone eligible | No order, deposit or withdrawal yet |
| Buying predictions on Polymarket | On where the country allows | No |
| NFTs, including send and receive | On | No real transfer yet |
| Copy a caller | Practice, and Review & sign | Automatic copying needs the owner's yes first |
| Card payments (Stripe) | Off, on hold | |

⚠️ Hyperliquid is open to everyone eligible before anyone has placed a real order. `HYPERLIQUID_TRADES=off` in Railway switches it off, or a wallet address limits it to that person.

## What to do next
Nothing is half built. Ask the owner what they want; don't start a phase unasked.
1. **Owner's own steps, "well do this later"** (walk through one at a time when they bring it up): Railway, Postgres, Backups, switch on Daily and Weekly; add `OWNER_WALLET` with their own linked wallet address; watch the GitHub repo for "Maces is down" emails.
2. **Real use nobody has tried:** pinning a coin on Ethereum in a real chat, a real Sui wallet, the new filter and shorter text on a real phone, and the "no" rows above with small amounts.
3. **Text cut:** done on 25 Dec across the app. Not every small pop-up was looked at. If the owner misses a line, `git show 8570561` has the old wording.
4. **Limits to say plainly:** HyperEVM has limited contract checks and a separate Orbs limit sell flow in this build. Automatic price alerts from pins, and orders placed while you're away, need checking per chain before you promise them.
5. **Later, in the owner's order:** Bitcoin, tax export. Discord stays on the Coming next list but isn't being built. Five minute quick rounds: "not yet". Payments: on hold.

## What the owner has corrected (don't repeat these)
- **Read what they asked, then build exactly that.** They asked for Sui to be available in Add a wallet; it was built as a separate button and had to be undone. If a message can mean two things, ask one short question.
- **No X icon anywhere.** Close with `tuck()`. A test blocks it.
- **Cut filler, never important text.** Money, fees, limits, risk, privacy, security steps and what a tap will do all stay. The full writing rules are at the end of `DESIGN.md`.
- **No loose rows of icons.** Several chains together use the overlapping stack (`pinDisc`, `pf-face`).
- **One filter button** on the calls list, with a switch per chain, and Predictions and NFTs apart.
- **Same options on every chain.** If something works on Solana only, say why, and match it where possible.
- **Swap keeps its own button.** Trade opens on Spot.
- **Develop their ideas, don't replace them.** Say what is weak about an idea before building it.
- **Show designs first for a new phase, phone and desktop both.** Small fixes don't need it.
- **Nothing posts to a chat by itself.** A preview, then "Post now". No weekly auto posts.
- **Free data sources only.** CoinGecko is a spare, never the base.
- **Don't add a "WhatsApp can ban linked accounts" warning** to the terms. They ruled it out.
- **Don't waste tokens.** Test what you changed; the full suite once, before pushing.
- **Tell them plainly what wasn't tested.** They aren't an experienced developer: short sentences, no jargon, drafts in the chat so they can quote them.

## Lines never to cross
- No server route may trade on Hyperliquid, and Polymarket orders and location checks never pass through Maces' server. Each person's own browser does it, and blocked countries stay blocked.
- Maces never holds a key. Wallets sign.
- Ask before anything that spends real money or posts as the owner.

## Tools for the next session
- Tests: `bash scripts/test-all.sh 1 2`, then `bash scripts/test-all.sh 3 4`. Not at the same time: they share two databases. It starts a throwaway Postgres by itself.
- Screens without an account: `NODE_PATH=$(npm root -g) node scripts/screens/run.cjs p390,390 p320,320,night d,1440`. Choose what is opened in `scripts/screens/scene.cjs`. Everything is sample data. "undefined sharing" on the Overview there is a gap in the sample data, not a bug.
- Is it live? Compare a phrase from your change with `/assets/app.js`. The `?v=` stamps always differ from the repo.
- `el(..., { text: "a · b" })` shows a space instead of the dot. Text sent to a chat must keep the " · ", or quote cards break.
- More than one agent pushes here. Pull before you start and again before you push, and keep both sides in a conflict.

## Working rules
- Commit straight to main and push.
- No em-dashes; use commas.
- No keys or secrets in chat, code or the repo. They go in Railway Variables or a gitignored `.env`.
- No model names in commits.
- Sample data only, labelled as sample.
- Don't touch the coloured edge design.
- Follow DESIGN.md:
  - use the performance colors in DESIGN.md for returns and rings, and reserve warning colors elsewhere for risk and errors,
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
Use focused checks for changed files. Database tests require a disposable database. Skipped tests are unverified. For a full run when requested:
```bash
TEST_DATABASE_URL=postgres://postgres@localhost:5499/postgres npx vitest run
```
Use a dedicated throwaway database, separate from development and production.

## Open items
1. **Mercy missing from Send:** she signed in, linked WhatsApp and followed the chat. The `/api/pay/people` response now includes `missing: [{name, why}]`, and `why` is `not_following` or `other_copy`. The empty state shows the reason. **Waiting for the user to report the message they see**, then fix the root cause. If it says `other_copy`, check the server logs.
2. **Check on a phone:** the New pools radar, sign out with unlink on, and the remove-wallet note. Also the earlier fixes:
   - no caution tag on SOL, USDC or USDT in Send;
   - the portfolio drawer name clears the close button.
3. The promo and submission video are linked from the README. The video briefs are historical.
4. **Live tests still owed (user):** one small trade plan (about $15) and one "Spread it" DCA with 2 parts of $10 or more. Neither has run with real money.
5. **Notifications on Android:** the owner confirmed on 23 Dec 2026 that they work now. If they stop, Settings, Notifications shows when the server last handed one to this device (`push_subs.last_ok_at`) or the error code. The site address in the notification is added by Chrome and can't be removed.
6. **Hyperliquid orders** are enabled for eligible accounts on Railway unless explicitly overridden. Set `HYPERLIQUID_TRADES=off` to disable. See `docs/HYPERLIQUID_PLAN.md`. Discord is not being built now, but stays on the Coming next list (owner, 24 Dec 2026).
   **NFTs are built** (24 Dec 2026). See `docs/NFT_PLAN.md`.
   **Payments are on hold** (owner, 23 Dec 2026): no work on cards, naira or sending money. Stripe card code exists but stays off without `STRIPE_SECRET_KEY`. Notes: Stripe sells only in the US and EU; MoonPay may serve Nigeria again (unconfirmed); Partna and Daya take naira by bank transfer.
7. The submission is finished. README and WRITEUP hold what was sent.

## Recent work
- Trade now separates leverage, swaps and positions for EVM tokens. WETH opens ETH routes, with 0x explained inside Morpho. All markets lists exchanges separately. Synthetix keeps the chosen market and shows open profit or loss when supplied. Checked with sample data at 390 and 1280 pixels. No live signatures or trades.
- WETH Market now opens ETH leverage using its chain and contract. WBTC and cbBTC on Ethereum open BTC. Trade sits beside Swap and Share under the chart. Checked both Ethereum options with sample data at 390 and 1280 pixels. No live orders.
- Synthetix ETH and BTC via Trade > Leverage > Ethereum. A linked wallet signs margin and position reads, then separate immediate-or-cancel limit orders. Reduce-only exits. Account funding, withdrawals, leverage settings and protective orders stay on the official exchange. Synthetix verifies signatures. Maces relays signed requests without logging them. Live public book and account discovery checked. Simulated wallet screens at 390 and 1280. No real signatures or fills tested. Morpho is now on in production, live 0x quotes unverified.
- Pending before enabling 0x real-world asset (RWA) routing only. Block users located in the US, comprehensively sanctioned jurisdictions, places where the offering is prohibited, and places excluded by the issuer. Enforce on the server before quotes and order preparation, with trusted IP location and current asset-specific rules. Deny this route if eligibility is unknown. Test direct API access and the UI before claiming enforcement. Keep unrelated services separate.

- Leverage on Ethereum itself through Morpho, ETH and BTC, long and short, against USDC, using Morpho's ZeroExLeverageBundlesV1 (0x6e9a…8d60, verified, deployed 9 Dec 2026, no uses yet when built). Server builds each step from the chain, the browser signs. On by default with ZEROEX_API_KEY and EVM support. No Maces dollar cap. See `docs/MORPHO_PLAN.md`. Unit and route tests only: no live quote, market read, screenshot or real trade yet.
- Trade opens Leverage across enabled exchanges. EVM chat cards, call details and token pages now offer a market search by ticker, with explicit choice and an exact-contract spot shortcut. The chat card heading opens call risk details. Checked sample ETH and unavailable GME at 390 and 1280 pixels. Live Kyber quotes on all four networks and Hyperliquid market list checked. No signing or live orders.
- Risk checks cross-check GoPlus with Honeypot.is on Ethereum, Base and BNB Chain. Creator and top holder sales use one pool per token and current wallet ranks. Opted-in holdings rotate through the same sample for private alerts. HyperEVM lacks this coverage. Solana flags accounts frozen by default and samples more funding history within the existing limit. Transfers do not prove common ownership. Live reads checked PEPE, BRETT and CAKE. Browser checks used sample data at 390 and 1280 pixels. No real trades or messages.
- Chat token cards share the Solana layout. EVM cards use Pin call, Buy when available, and Trade when enabled. Both chat searches use enabled chains independently of Explore. Tests covered duplicate GME tickers and explicit network choices. Browser checks used sample data. Live signed-in sending and trading remain untested.
- Check existing features before proposing more work. Copy caller is under a different member’s name in a chat’s Top callers. Copying appears after a rule exists. Developer history and sampled sale alerts for eligible Solana holdings already exist. Verify gaps by network before expanding. Keep Phase 2 automation paused during the card and search fix.

- CoW now reads all pages before reviewing orders. Repeated IDs, a changed first order or a failed page block review. Read-only offset checks passed on Ethereum, Base, BNB Chain and Sepolia. Large histories and signed actions tested with simulated data only. See [stop order research](STOP_ORDERS.md).

- Ethereum, Base and BNB Chain support individual CoW limit orders from token Swap or a pinned Buy plan. USDC on Ethereum and Base, USDT on BNB Chain. Wallet signs each order separately. Check Orders and alerts before replacing. Automatic stop sales are unsupported. Above-market buys and stops are private alerts. No new contract or API key. Tested with sample wallets and read-only public orders. Live approvals, order acceptance, fills and cancellations remain unverified.

- Hyperliquid Add funds compares quoted transfer fees for the amount on Base, Ethereum and HyperEVM. Requires enough USDC and a network fee balance. The wallet shows the separate network cost. A manual choice stays selected through edits. Checked live Circle fee responses and simulated phone and desktop choices. No funds moved.

- Hyperliquid rollout. The owner chose all eligible accounts before live verification. Local trading remains off by default. Simulated a lost reply, wrong or partial stops and replacement failures. Check the exact exit orders before reporting protection or cancelling previous limits. No live trades or deposits tested.


- Trade opens Leverage on All enabled exchanges. Spot remembers a chosen network on this device. Hyperliquid stays gated by HYPERLIQUID_TRADES. On a shared market the Hyperliquid ticket suggests the lower estimated opening cost for comparable, funded market orders. Change exchanges explicitly. Network and ongoing fees are separate. GET /api/phoenix/comparison reads the linked Solana wallet and Phoenix book without building a transaction. Add funds opens a separate transfer review and checks the fee again before sending. Sample phone and desktop checks only. Real deposits, orders, stops, withdrawals and physical wallets still need live verification as described in docs/HYPERLIQUID_PLAN.md.


- Trade opens on Spot across enabled swap networks. Leverage uses Phoenix on Solana. The funding wallet is static for one EVM address and uses the shared picker for multiple addresses. Free predictions belong to a Maces account. Polymarket shows open positions for the linked trading wallet. Checked the UI at 390 and 1280 with sample accounts. Live signatures and real orders remain untested.

- Paying for a prediction (23 Dec):
  - The Buy ticket's "Pay with" lists the person's own coins (`ptPayWays`). Picking one opens the normal deposit for that amount plus 3%, waits for it to arrive, then returns to the ticket. Two approvals, by design: the price is checked again before buying.
  - Buy with card: Stripe's hosted onramp (`src/onramp/stripe.ts`, `src/routes/card.ts`). Off without `STRIPE_SECRET_KEY`. The coin (SOL, or ETH on Ethereum) goes only to the person's own linked wallet, locked. `/healthz` says `cardPayments`: off, test, on or wrong format.
  - US and EU buyers only; elsewhere the row is greyed out and says why. Never run against real Stripe yet: it needs the owner's approved application.

- Everything behaves like a coin (23 Dec, migration 054):
  - Sign-in message for Ethereum wallets (`src/evm/siwe.ts`): the sentence may only hold plain URL characters. Phantom refuses anything else, so `plain()` cleans it and a test checks the whole message against the standard.
  - `rowActs` and `actBar` in `app.js` give coins, perps and predictions the same actions in the same order: buy or trade, pin a call, alert, share or copy. Use them for anything new that is listed (NFTs too).
  - Coins outside Solana are pinned with the same `callPinForm` and the same route as Solana coins (see "One pin form for every chain"). Price alerts work there too: `coin_alerts.token_address` holds "base:0x…" (`splitKey`), priced by `AlertService.chainPrices`.
  - Predictions: `GET/PUT /api/predictions/events/:id/watch` sets alerts without predicting. Pin call opens the Predict sheet, still the only way a prediction is made.
  - Perps: Trade opens the same coin on Phoenix (`phxPerp`: same ticker, price within 3%), or the Hyperliquid ticket for people who may trade there (`htOn`).

- Before every release, go through `docs/CHECKS.md` (the owner's checklist) and run `npm run check:site`.
- Phase 6, prediction markets (migration 052). Server: `src/predictions/` (`polymarket.ts` is the free public API client, `match.ts` finds the market a message is about, `service.ts` keeps predictions, scores and alerts), routes in `src/routes/predictions.ts`, tests in `src/predictions.test.ts`. App: the "Prediction markets" block in `src/web/app.js` (`predCard`, `drawPredList`, `loadPredTable`, `openPred`, `openPredict`, `openPrediction`, `drawPredBoard`, `openPredSettings`). `PREDICTIONS=off` turns it off.
  - The owner's three rules: a prediction counts only when someone taps Predict; predictions have their own tab in Top callers, ranked against the odds; a prediction can't be deleted (there is no delete route), and a changed mind adds a second one.
  - Real trades on Polymarket (migration 053) were approved by the owner on 23 Dec 2026. Server: `src/predictions/trading.ts` and `src/routes/trading.ts`. Browser: `src/web/polymarket.js` (Polymarket's own library, its own bundle, loaded only when needed) and the `openPt…` functions in `src/web/app.js`. Tests: `src/trading.test.ts`. On only when `POLYMARKET_BUILDER_KEY`, `_SECRET` and `_PASSPHRASE` are set; `POLYMARKET_BUILDER_CODE` is optional. `/healthz` shows `predictionTrades`: on, off, missing a value, key refused or no answer.
    - Off for each person until they turn it on in Settings, Predictions. Their own browser asks Polymarket where they are, at switch-on and again before every buy. No answer means no trading. Countries Polymarket closes, and the ones it closes only on its site, stay closed.
    - Never send orders, or the location check, through Maces' server: that would hide where people really are. Orders go from the browser to Polymarket.
    - Maces' server only signs requests to Polymarket's relayer that `maySign` allows. Widen that list with care: it is what stops the key being used for anything else.
    - People in a closed country, or who switch trading off, can still sell, collect and take money out. Keep it that way.
    - Change `NOTICE` in `trading.ts` when the risks people accept change: everyone is asked again.
    - Not tested with real money yet: sign-in with a real wallet, a buy, a sell, collecting, adding and taking out money.
  - Matching runs in Maces. Messages never go to Polymarket, only typed searches do. The matcher prefers silence to a wrong suggestion: try real sentences on live data after any change to `match.ts`.
  - The score is right answers minus the sum of the odds, from 5 decided predictions. Odds movement is shown apart and never counts. A 50/50 result counts as nothing.
  - Sharing other people's predictions only goes back to the chat they were made in (`only` in `sharePost`).
  - Polymarket's old `/events` and `/markets` lists are being retired: use the `/keyset` ones, with gzip. Live odds come from the CLOB, because lists can be 5 minutes old. History is asked in pieces of 14 days.
- Phase 5, Hyperliquid (migration 051). Server: `src/perps/` (`read-call.ts` reads messages, `hyperliquid.ts` is the free public API client, `calls.ts` keeps the calls), routes in `src/routes/hyperliquid.ts`, tests in `src/perps.hyper.test.ts`. App: the "Hyperliquid" block in `src/web/app.js` (`drawPerpList`, `openPerp`, `perpCards`, `openPinPerp`, `openPerpCall`, `openHlPositions`). `/?coin=hyperliquid:ETH` opens a perp. `PERPS=off` turns it off.
  - Trading (migration 057, owner approved 24 Dec): `src/web/hyperliquid.js` signs and sends from the person's browser, the "Trading on Hyperliquid" block in `app.js` has the screens, tests in `src/hyperliquid-trading.test.ts`. The server never sees keys, orders or balances, and must stay that way. Phoenix stays.
  - Calls rank by price move, never by the leveraged result. A message counts by itself when it names a side, a coin, and leverage or a target.
  - The entry is the market price when the message is read. A named entry more than 0.3% away makes the call wait for that price, for up to a week.
  - Network `hyperliquid` is perps (address = coin name). Network `hyperevm` is tokens on its chain: swaps through KyberSwap like the other EVM chains (23 Dec), but never copied (`canTrade` is false), and risk stays "Not checked" because no free checker covers it. One Settings switch, `hyperevm`, covers both.
  - Shared positions never show dollars or the address. A wallet address goes to Hyperliquid only after its owner opens their positions.
- Phase 4, copy a caller (migration 050). Server: `src/copy/service.ts`, routes in `src/routes/copy.ts`, tests in `src/copy.test.ts`. App: the "Copy a caller" block in `src/web/app.js` (`openCaller`, `openCopySettings`, `openCopyLimits`, `openOffer`, `openSale`, `openCopying`). Links `/?copy=<id>` and `/?sale=<id>` open an offer or a sale.
  - Only Practice and Review & sign exist. Automatic copying is a later phase the owner must approve first. Maces never signs and never holds a key.
  - Every limit is checked in `judge` when an offer is made, when it is opened and again when it is signed. Limits are claimed under a lock per person, so two signatures at once can't pass them.
  - A swap made for a copy is held in `src/swap/orders.ts` with a tag, and can't be sent through the plain swap route.
  - Sales only cover what was copied. Coins the person bought themselves are shown and never touched.
  - Unknown outcomes are marked `unread` and never offered again, so nothing is bought twice.
  - Callers see only how many people copy them. Never return names.
  - Not tested with real money: the owner has no funds for it yet.
- Phase 3, social intelligence (migration 049). Server: `src/social/service.ts`, routes in `src/routes/social.ts`, tests in `src/social.test.ts`. App: `openBoardBig` (bell and caller rules), `awayCard`, `openRecap`, and the "Your chats" tab in Explore.
  - `SocialService.onCall` and `onTrade` send every call and trade notification, one per person, with hourly limits. Trade alerts obey the trader's sharing rules and never show amounts.
  - Callers are named to the browser only by `ref` (a call id). Never send `who` from `scoreboard()`; it can hold a phone id.
  - Posted recaps use public names only and never name the worst caller. Nothing posts by itself: the owner decided against posting every Monday, so don't add a schedule.
  - "Trending" place is per chain. `trend_seen` is filled every 10 minutes; "early" tags appear only for coins first seen trending after recording began.
  - No AI service reads messages: the away card and recap are counted from stored calls and coin mentions.

- Phase 2, wallets and swaps on Ethereum, Base and BNB Chain (migration 048). Server: `src/evm/` and `src/auth/evm-wallet.ts`, routes in `src/routes/evm.ts`. App: the "Ethereum-style wallets" block in `src/web/app.js` (`evmFound`, `linkEvm`, `openAddWallet`, `addHere`, `evmSwapForm`).
  - One EVM address covers all three chains and is stored once, with `network = 'evm'`. Use `solWallets()` for anything that signs on Solana. A coin outside Solana is identified by `chain:address` (`coinKey`, `key` on holdings).
  - Balances come from public nodes through Multicall3; override with `ETHEREUM_RPC_URL`, `BASE_RPC_URL`, `BSC_RPC_URL`. A brand-new coin is unknown until Maces meets it or the user adds its contract ("Missing a coin?").
  - Swaps use KyberSwap without a key. The server checks every built transaction (router, coins, amount, receiver, least received, no fee) before the wallet sees it. Allowances are for the exact amount.
  - Phones: `/add/<one-time token>` opens in the wallet's own browser and only adds that wallet; it does not sign in.
  - WalletConnect is on in production since 23 Dec 2026 (`WALLETCONNECT_PROJECT_ID`, 32 characters, public, on the Maces service in Railway). `/healthz` shows `walletConnect`: on, missing or wrong format. AppKit is not used. No real wallet has connected through it yet.
  - Not tested with real wallets or real money yet: Phantom, Zerion, Base app, MetaMask, WalletConnect.

- Nothing is based on CoinGecko (the owner's decision, 23 Dec 2026, judging is over). `FreeMarket` (`src/market/free.ts`) answers every market call, in the `CoinGecko` client's shape, from Jupiter, DEX Screener, DefiLlama, GoPlus, GeckoTerminal and Solana RPC. `MarketSource` (`src/market/source.ts`) asks it first and CoinGecko only when it fails. `MARKET_SOURCE=free` never asks CoinGecko. Build new features on the free path; add new market calls to `FreeMarket` and `MarketSource`.
  - Credits: never write "Data by CoinGecko" in new code. Server: `credit()`; app: `credit` and `dataSrc()`. The page template uses `%CREDIT%`.
  - Unknown stays unknown: `sellBlock` says "no" only when GoPlus answered every field.
  - GeckoTerminal allows only a few calls a minute, so `FreeMarket.warm()` refreshes one Explore list every 25 seconds and saves it in `market_cache`. Without a saved list, `ownList` ranks coins Maces has seen using DEX Screener (never for New), and a chain that is late is named by `missingNote`.
  - Trades need Helius on the free path (`WalletSync.history`). Without its key, new swaps are not found.
- Multichain, one market: Explore and Market search cover every chain switched on in Settings, "All chains" by default, with one chain filter (`chainMenu`). CoinGecko's megafilter takes all networks in one call (`src/market/networks.ts` maps names and well-known contracts). `/api/market/search` stays Solana-only unless `chains` is sent: swap, pay, pin and alert pickers must never send it. Coins elsewhere open the same Market page (`?net=`), read-only, with GoPlus and CoinGecko checks. One caller ranking (`SCORED` in `src/calls/service.ts`), and a viewer's chain settings never change a score. Migration 046 keeps the caller on `evm_calls`. The separate EVM search, EVM callers and "Solana only" are gone. Tested with sample data; live CoinGecko answers for Ethereum, Base and BNB Chain not yet seen.

- Migration 045 adds separate EVM calls, sampled quotes, preferences and one-time alerts. DEX Screener receives public contracts and searches, GoPlus receives contracts on risk lookup. Set MACES_MULTICHAIN=0 and restart to pause. No EVM execution. Validate native reply delivery on linked test accounts before relying on it.

- Developer history loads public profiles on demand, cached ten minutes. SNS wallet records are separate from CoinGecko or DEX Screener project links. Shared links among 500 recent tokens are leads only. Tested locally, authenticated production data unverified.

- Both sell checks use about $0.10 in the UI, rounded down. Wallet traces group sampled transfers and earlier Pump launches by sender. No ownership inference. Tested with sample data, live authenticated usage unverified.

- Market and call details now offer an optional unsigned sale simulation under Can I sell? Uses the selected wallet, its associated token balance, Jupiter and standard Solana RPC. No executable order is saved. Tested with mocked providers and PostgreSQL. Live funded-wallet simulation still needs verification.

- Compact risk rows in Market and call details, comparison checks and timed seller counts. On-demand /trace uses standard RPC, up to 3 wallets and 8 sampled transactions each. Migration 044 caches public evidence only. Supports direct SOL, Pump create/create_v2 and sell, Raydium CPMM withdraw. Never promotes transfers into verified links. RPC limits are per process. Live authenticated wallet traces, provider coverage and alert delivery still need verification.

- Risk checks now accept CoinGecko boolean and legacy honeypot flags. The optional Jupiter sell quote uses no wallet and never clears an unknown verdict. Developer history uses saved CoinGecko addresses alongside Jupiter observations, reports coverage and needs three measured returns for summaries. Links still require verified evidence.

15 Dec 2026. Updated public privacy and terms copy, configuration example, product and design references and Word exports. Older entries below record past states. Use current source and README for present behavior. No live transactions tested.

Cross-checked README and WRITEUP against the December feature inventory, earlier product write-up and current implementation. Kept planned features separate.

Updated WRITEUP.md with the judge tour, comparison, rings, widget availability and submission media.

README leads with the submission video and links to the promo, slides and builder profile under Media & Resources.

Updated the README Overview image with the supplied redacted PNG.

15 Dec 2026: Jupiter token creation dates in Market stats, token and call risk details and Compare. Pool age stays separate. Age is informational and does not change risk levels. Live date coverage unverified.

Replaced the README Overview example with the supplied desktop PNG and updated its description.

README gallery now embeds three desktop captures and one mobile GIF. Earlier portfolio and concept images remain linked.

README links the X submission first and keeps YouTube optional. Added two sample app screenshots from the walkthrough and retained the original concept. Judge access and form submission unverified.

README refreshed against main through 887ad56. Covers Overview, sales sampling, profile rings and companion setup. Original design labelled as a concept. Documentation checks only, no live app tests.

Web UI approved for release. Live notification delivery untested. Restored unobstructed online dots, removed the P/C badges and added a blue gradient to the ring breakdown. Slice sizes are unchanged. Settings groups notification switches, folds delivery tests and starts Chats collapsed unless opened directly.

Railway 1.4 release. Migration 043 adds viewer defaults and per-follow overrides. The old owner preference remains untouched for rollback. Smart prefers authorized portfolio data, then calls. Settings > Look > Profile rings, direct chat menu and Android widget header provide three scopes. Test-signed APK built. Physical Android testing and live pairing pending.

Railway 1.3 release. 229 tests passed. Migration 042 adds a per-user Calls, Portfolio or Both preference. Chat pictures and Android widgets use one broken ring. Tapping opens the signed-in breakdown. See mobile/README.md for weighting, privacy and backward compatibility. Browser layouts checked and APK signature matched 1.2. Physical Android rotation and live pairing pending.

Android widgets 1.2, Railway release. Apply migration 041. Chat calls supports three followed chats, Chats supports five shortcuts and Price alerts shows three personal thresholds. Settings and the signed-in download require the matching server. Test-signed APK verified. Physical Android checks, and live pairing pending. iOS unchanged.

Android widget 1.1 release. 226 tests passed locally. Settings > Widgets saves per session without re-pairing. Apply migration 040 after 039. Android 1.1 adds six themed providers and per-instance Spotlight selection. The authenticated download serves the test-signed APK in mobile/android. See mobile/README.md. Verify on a phone before distribution. iOS layouts unchanged.

14 Dec 2026, Railway release. Android and iPhone home widgets in mobile/ with opt-in pairing under Settings > Appearance. Migration 039 and src/routes/widgets.ts are required. See mobile/README.md. Android test APK compiled and signature checked. Swift syntax checked only. 225 tests passed in 38 files with disposable PostgreSQL. No Xcode build, physical phone checks or live pairing yet. Native store distribution is pending.

14 Dec 2026: Share PNG uses the linked WhatsApp nickname and chosen Maces avatar or WhatsApp photo. Taller chart layout on phones. Migration 038 adds dated top-ten ranks for sale reports and alerts, plus cached 30-day price backfills on report reads for known related mints. 222 tests passed locally. Live provider coverage remains unverified.

14 Dec 2026: Overview chat search and platform icons, chart caller photos and tap details, 1M/1Y price history. Unknown honeypot results no longer count as clear. On-demand sales sample matches current top 10 addresses and Jupiter developer against CoinGecko sales. Live API coverage unverified. Personal alerts sample up to four distinct held mints per cycle on rotation, using the background budget. Migration 037 stores per-user scan times and public token performance. Verified links require documented evidence. History starts with observations, no backfill.

- 13 Dec 2026. Removed the usage API and credit counts in Settings. Server-side metering still enforces budgets. HTTP and worker logs omit diagnostic payloads. Existing logs and external infrastructure logging have not been inspected or erased. No live wallet sign-in tested.

- 13 Dec 2026. Migration 036 handles WhatsApp revocations and Telegram channel deletes. Personal deletions hide messages per viewer, including previews, search and media. Telegram uses per-account ids. Prior missed events and old delivery logs are not purged. New outgoing chat text stays out of the outbox log. Independent calls and alerts survive. Pinned Jayson 5.1.0 and a JS bigint conversion shim under Solana. Test with real linked devices after release. No live wallet or messaging tests performed.

- 13 Dec 2026. Migration 035 adds revocable browser sessions. Existing cookies require a new wallet sign-in. Judges get two hours. Wallet, receiving and deletion changes require a wallet signature within five minutes. Settings > Accounts groups devices with messaging links. Re-enable browser push after signing in again. Checked sample Accounts at 390 and 1280px. 207 tests passed on local PostgreSQL. Live multi-device wallet flows remain untested.

- 13 Dec 2026. Chat shows Received for the recipient of a completed payment. Copy is available for messages, captions and payment summaries. The primary composer button switches from voice to send when there is text on mobile and desktop. Live voice delivery and payments have not been tested.

- After Hours only: restored contrast for account-linking and setup notes, pairing codes and steps, portfolio filters, unread counts, long chart pins and Judge view. Checked sample states in Chrome at 390 and 1280px. No live account linking.

- Only the folded calls notice uses a compact themed Show action. Verified locally with sample data at 320, 390 and 1280px. Physical phone check pending.

- Added one-shot payment and swap checks, toast transitions, copy feedback, search clear, payment amount validation shake, reactions, unread and streak feedback, shared avatar hover and Explore loading placeholders. Local sample checks at 320, 390 and 1280px, including reduced motion. No live payment or swap tested.

- Phone wallet sign-in refreshes stale links and offers a clean retry for expired attempts. Payment requests can open while recipients load and show a way back to followed chats if the selected chat is unavailable. Signed-in device verification is pending.

- The allocation legend keeps token symbols and dollar amounts in separate columns, including in narrow portfolio panels. Signed-in device verification is pending.

- Your coins uses its original Sort control size and opens a styled options list within the card. Other pickers and portfolio spacing are restored to their layout before the previous update. This correction has not been checked on a signed-in device.

- The swap arrow plays one short flip per tap and respects reduced motion. Verified at mobile and desktop widths in a local browser.

- Android Chrome uses Solana Mobile Wallet Adapter for native transaction approval when there is no browser signer. Swap and Pay request keep their existing submission paths, and the swap-to-pay flow still requires two approvals. Live Android approval is pending.

- Request funding quotes start at the requested token amount, use SOL or USDC, and refresh on edits. A payer can send more than requested. Payment cards show the actual transfer and retain the original request (migration 034). Live Jupiter and wallet signing verification pending.

- After Hours keeps its gradient behind the whole mobile chat list. Background chat updates preserve the visible row, and the theme icons retain their original bounce timing.

- Restored the original desktop sidebar footer layout and removed its duplicate on mobile. The mobile list reserves space for the floating dock. Theme reveals use a 240 ms linear sweep. Verified locally at phone and desktop widths, live device performance pending.

- Requests use public token suggestions and token search, with no requester balances. A payer short of the requested token can use a Jupiter swap followed by a separately approved transfer. Live payment verification is pending.

- The mobile reaction picker sits next to the selected chat item. Paid cards support private sender and recipient reactions in Maces (migration 033). Browser checks use sample payments. Live verification is pending.

- Desktop refresh restores the selected chat and its overview. First visits and refreshes from Your portfolio keep the portfolio start view. Verified in a local browser with sample chats, live verification pending.

- Compact and full-screen Explore share liquidity, minimum pool age, window-specific USD volume, list search, Hide flagged and Reset filters. Filters apply to loaded rows. Risk uses current list data and fresh stored snapshots, with no per-token risk fetch. The discovery feed does not supply reliable unique-trader counts or top-10 holder share across its rows. Verified in local browser fixtures, live feed verification pending.

- Explore token details compare the existing Jupiter quote with verified venue links and CoinGecko pool context. Live quote and wallet execution verification is pending.

- Your portfolio, round 2: P&L card (`GET /api/me/pnl`, quick range or `from`/`to` days, `Span` in `portfolio/history.ts`), donut for allocation, coin filters (up/down today, profit/loss, risky, under $1) and sort (value, 24h, since entry, 24h volume and liquidity via `/api/market/watch`, name), call history (`GET /api/me/call-history?who=all|mine|taken|friends&from&to`, `CallsService.history`, ended calls scored at their end price), trade history (`/api/me/activity?from&to`, up to 200). `rangeBar()` in app.js is the shared quick-pick plus dates control, also used in the shared portfolio drawer. Native SOL now opens Market with the SOL mint (`addrOf`).

- Message reactions: `message_reactions` table (032), `store.saveReaction` (one per person, pn and LID merged), WhatsApp in and out (`reactionOf`, `reactMessage`), Telegram out only (`messages.SendReaction`), route `POST /api/conversations/:id/messages/:mid/react {emoji}` ("" removes), `reactions` on each message. UI: smile button in `.m-act`, `reactMenu` (8 quick + search), `reactChips`, double-click to 👍 on desktop. Incoming Telegram reactions are not read yet.

- Your portfolio overview scope: `body[data-ov="all"][data-me="1"]`, `loadMeFull()` / `meSections()` in app.js, `#me-full` in app.html, `.me-*` CSS. Default on desktop until you click a chat; phone nav Overview opens it first. Sections: total with today and since-entry change, allocation bar, stat tiles, every coin, each wallet, you vs friends who share (from up to 12 chats), latest trades.

- Kept the WhatsApp photo action visible in the avatar picker and checked the photo before replacing the profile picture. Live WhatsApp verification is pending.

- Fixed private portfolio invites so WhatsApp and Telegram messages include the generated URL. Delivery checked with mocked chat transports, live resend pending.

- Aligned the folder popup to its chevron at all app text sizes and kept the list within the viewport. Live device verification is pending.

- Added surface-only frost to the shared portfolio, inline leverage trade and expanded price alerts panels. Removed the nested trade outline and aligned Overview info icons. Live device verification is pending.

- All notes supports editing in place with the existing note composer. Live device verification is pending.

- Removed the caption below "Stop sharing here" and matched the chat options menu to the folder menu frost. Live device verification is pending.

- Restored the original popout styling by removing the shared blur and translucent surface override. Live device verification is pending.

- Restored per-chat sharing descriptions and applied Gaussian blur to popout panels, including Top callers. Live device verification is pending.

- Confined popout blur to the panel surface and restored the visible pane-switch label. Live device verification is pending.

- **11 Dec 2026:** Overview and Settings portfolio rows load coin logos, normalizing native SOL and sharing concurrent logo lookups. Chats gain an unread boundary and a jump-to-latest button. Kebab sharing text is shorter, pane switching uses opposing arrows, and popout backgrounds are blurred. Local previews checked; live phone verification pending.

- **11 Dec 2026:** Mobile Follow more chats uses the same people icon as desktop, with each theme's accent color and a raised shadow. Local phone and desktop previews checked; live phone verification pending.

- **11 Dec 2026:** Folder dropdown stays beside the scrolling chips and lists folders with edit and create controls. Mobile Follow more chats is a compact floating plus above the dock. Focused control checks and syntax check passed. Live phone verification still pending.

- **12 Dec 2026:** `AGENTS.md` added for other coding agents. NFTs added to Coming next. Notes can be deleted from All notes and the Overview notes card. Notifications: Reply button (opens the chat, cursor in the message box) and Buy button on calls (opens the buy sheet), high priority delivery, white "M." status bar badge (`img/badge-96.png`), vibration, "Send a test" and "Test in 15 s" buttons (`POST /api/push/test`, `?later=1`), and the last hand-off status per device. A typed reply inside the notification isn't possible for websites.

- **Notifications (Web Push)**, 11 Dec: Settings, Notifications, "On this device" (off by default). Kinds: chat messages, calls, price alerts, payments, plus "Show message text". `src/lib/push.ts` (VAPID keys made once and kept in `app_keys`, or set VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY), migration 030, routes `/api/push*` in `src/app.ts`, hooks in `src/server.ts` (messages, calls), `alerts/service.ts`, `routes/pay.ts`. The sender is never notified. `sw.js` shows them only when no Maces window is focused; tapping opens `/?chat=N`. iPhone needs Maces added to the Home Screen first.

- **DCA ("Spread it")**, 11 Dec: in the buy box, "Spread it" splits a SOL or USDC buy into 2 to 100 equal parts, one every hour, 4 hours, day or week, through Jupiter Trigger V2 (`/orders/dca`). Each part must be $10 or more; at most 10 active per wallet. Routes `/api/dca/prepare|submit`, `GET /api/dca?token=`, `/api/dca/:id/cancel(/confirm)` in `src/routes/plans.ts`. The token page shows "Spreading a buy" cards with progress and Stop. Not yet tested with real money. (newest first)
- **Trade plans, round 2 (12 Dec 2026), from the user's feedback:**
  - Plan shape is now `{ buys: [{at, part}], sells: [{up, part}], stops: [{down, part}] }`. `at` is signed: extra buys can be lower (dip) or higher ("buy more if it jumps 20%", a trigger order with `triggerCondition: "above"`). Stop loss can be split into up to 3 steps. Old saved plans (`down`, single `stop`) are read through `upgradePlan`.
  - Exits are cut into slices so each slice has at most one take profit and one stop (one OCO order). Sells 30/70 with stops 50/50 make three orders: (tp1, sl1), (tp2, sl1), (tp2, sl2).
  - Each exit order remembers its `tpStep`/`slStep`, so "Update targets" re-prices it from the new average. Extra-buy orders get `covered: true` once exits protect their coins.
  - Editor rewritten to read as sentences: "▼ Down 15% → buy 25%", grouped as "Buy · of your money" and "Sell · of your coins". Leverage version: "Profit 50% → close 50%", "Loss 40% → close 100%".
  - Plans on Long and Short calls (exits only). Follow plan opens the leverage form with the plan; after the trade opens, a "Set exits" button appears (a tap, because wallets only open for a press). The trade form has its own Plan row too.
  - Buying SOL with USDC now offers a plan (SOL was wrongly treated as a pay-only coin).
  - Pin a call in several chats: the open chat is the default; the arrow beside "Pin to …" lists the other chats with tick boxes. One request per chat.
  - Phoenix exits: several stop steps; take-profit and stop steps use exact lots, the last step of a set that adds to 100% uses `sizePercent: 100`.
- **Trade plans built (11 Dec 2026). Not tested against live Jupiter or Phoenix:** no key, wallet or network access from the build machine. Needs `JUPITER_API_KEY` (create it at developers.jup.ag/portal) in Railway Variables; without it `/api/plans/*` answers 503 and nothing else changes.
  - Server: `src/plans/plan.ts` (plan shape, checks, order maths), `src/plans/trigger.ts` (Jupiter Trigger V2 client; access tokens live in server memory only, so a restart means one more sign-in message), `src/routes/plans.ts`, migration `029_trade_plans.sql` (`trade_plans` table, `calls.plan`). Tests: `src/plans.test.ts` with a fake Jupiter.
  - Routes: `GET /api/plans`, `POST /api/plans/auth` + `/auth/verify`, `/prepare`, `/submit`, `/:id/update`, `/:id/cancel` + `/cancel/confirm`.
  - Swap box: a collapsed "Plan · None · Add" row shows only when buying a coin with SOL or USDC. With dip steps, only the "now" share is swapped; the rest is deposited into buy-below orders. After the swap: sign-in message (once), then one wallet prompt for all orders.
  - Calls: the pin form's Buy call has "Add a trade plan". A call with a plan shows a small "Plan" tag; its detail card lists the steps with Follow plan, Edit plan, Just buy.
  - Token page: "Your plan" card (order states, average entry, stop price, "Update targets" after a dip fills, "Stop plan").
  - Leverage: "Take profit and stop loss" on Phoenix trades Maces opened (`POST /api/phoenix/exits`, `place-position-conditional-order`, side `ask`/`bid`, orderKind `ioc`, confirmed in Phoenix's OpenAPI). Take-profit steps use exact lots; the stop uses `sizePercent: 100`. Percent is profit on the money in the trade (divided by leverage). Checked on Solana before the wallet sees it. Not built yet: removing exits from Maces, and Jupiter Perps partial take profit (field name unconfirmed).
  - Known limits: coins in waiting orders sit in Jupiter's vault (not in the portfolio); dip-bought coins are unprotected until "Update targets"; fills are not guaranteed.
- Historical planning note, superseded by the implementation of trade plans and Spread it. Live execution remains unverified.
  - Use Trigger API V2 (beta). Trigger V1 is deprecated and the Recurring API is unmaintained; DCA now lives in Trigger V2.
  - Stop loss is supported: `single` orders fire above or below a USD price, plus trailing stop loss (`trailingBps` 0.5% to 90%). `oco` pairs a take profit and stop loss; `otoco` buys first, then arms a TP/SL pair.
  - A laddered plan (sell 50% at +50%, rest at +100%, all at -40%) = split the coins into one OCO order per take-profit step, each with the same stop loss.
  - Minimums: 10 USD per price order; DCA 10 USD per round, 2+ rounds, interval 1 minute to 1 year, max 10 active DCA orders.
  - Price orders must expire (renew by editing; about 30 days is the suggested long expiry). DCA has no expiry.
  - Funds sit in a Privy-managed custodial vault per wallet (Jupiter's, not Maces'). Must be said plainly in the app.
  - Auth: wallet signs a challenge for a JWT, plus an api.jup.ag API key. Orders are private off-chain until they fire. Fills are not guaranteed, partial fills happen. No integrator fees.
  - Providers: Jupiter Trigger V2 is the only verified option for spot stop loss on Solana. Titan (limit orders) and Definitive (claims stop loss and take profit) were not verified; Prism routes through Jupiter.
  - Leverage: the same plans work natively. Phoenix supports laddered exits (several take profit / stop loss levels, each with a size: `place-position-conditional-order`, `set-tpsl --tp-level PRICE:SIZE`). Jupiter Perps `/tpsl` takes `entirePosition: false` with `sizeUsd`, so a partial take profit is possible. Exact limits on how many levels to be confirmed.
  - Plan design (decided by the user, 11 Dec 2026): dip and rise steps are measured from the plan's start price; take profit and stop loss follow the average entry after each buy, confirmed with one tap. A plan can be attached to a call; the receiver picks Follow plan, Edit plan, or Just buy.
- Market terminal (full-screen, live). Opened from the Explore button on the Market card. A "Compact" switch (on by default) keeps Explore in the side panel; turning it off opens the full-screen terminal, and the choice is saved on the device (`maces.exploreFull`). The Overview header no longer has an Explore button.
  - One sortable table: price, 5m / 1h / 6h / 24h change, liquidity, 24h volume, FDV, buys/sells, age, risk tag, then Buy, Pin, Alert, Copy. The token column stays pinned while the table scrolls sideways on phones.
  - Live: refreshes every 30 s while the tab is visible ("Live · Ns ago"), a changed price flashes for 0.3 s. Esc closes it. The small Explore list in the drawer also refreshes itself every 30 s now.
  - Watchlist tab: the star on any row (kept in the browser, up to 30 coins), served by `GET /api/market/watch?a=addr,addr` (CoinGecko tokens/multi with top pools, cached 30 s).
  - Compare: tick up to 3 rows, then Compare. Chart of % change from the start of 1D or 1W (one shared scale, direct end labels, legend, hover crosshair) and a side-by-side table with Buy for each.
  - Actions open the normal Market drawer over the terminal; closing it returns to the terminal.
  - Desktop: Buy, Pin, Alert and Copy stay pinned on the right; the numbers scroll under them.
  - "Safer only" was removed (not needed); the Compact switch sits where it was, in both the side panel and the terminal.
  - Phones: each row keeps only a pinned one-tap Buy. Tapping a coin opens an action sheet: Buy, Open, Pin call, Alert, Copy, Watch, Compare.
  - Phones: once you swipe the table sideways, the name column scrolls away so the numbers get the room; it comes back at the left edge.
- Settings: "Offer to buy after pinning" switch (Trading) and Text size, Small to Larger (Appearance). Both are kept in the browser.
- Market Explore (default view of the Market drawer; "Shortcuts" holds the old quick picks). Opened from the Explore button in the Overview header on desktop, or the Explore button on the Market card on phones:
  - Tabs: Trending, New, Gainers, Volume, with a 5m/1h/6h/24h window for Trending and Gainers.
  - Every row has Buy (opens the swap with a live quote), Pin call, Price alert and Copy contract. Tapping the row opens the full token page, and "Back to Explore" returns.
  - Server: `GET /api/market/explore?tab&w`, from CoinGecko Pools Megafilter (Analyst plan). One shared copy per combination, cached 60 s; the app keeps its own copy for 30 s.
  - The New tab replaces the old radar button. `/api/market/new-pools` still exists but nothing in the app uses it.
- Swap sheet:
  - Route: each quote shows where it goes (for example "Raydium CLMM 71% + Whirlpool 29%"), from Jupiter's `routePlan`.
  - "Compare routes": `GET /api/swap/routes` asks Jupiter for the best order, then the best without that router, up to 3. Router names come from Jupiter's own answers, using `excludeRouters` on Ultra `/order`. Every option is a real, signable order, and the user picks one.
  - "Cost by size": quotes at $100, $1k and $10k, compared with CoinGecko's price.
  - Not yet tried against live Jupiter. Jupiter's docs disagree on router names ("iris" or "metis"), which is why nothing is hard-coded. Jupiter also marks Ultra as superseded by Swap V2.
- $ token search in the chat box: type `$` plus 2+ letters (`buy $fis`) for up to 5 Solana tokens (`/api/market/search`). Picking one writes `$TICKER <contract>`, which shows as a token card. Arrow keys, Enter or Tab pick; Escape closes. `$100` doesn't trigger it (a letter must follow `$`). Code: `tokQuery`/`drawTokPick`/`useTokPick` in `src/web/app.js`.
- Remove wallet: every wallet now has a bin icon. On your only wallet it explains you must add a new wallet first (it's how you sign in) and offers "Add a wallet".
- Remove wallet: the confirm box now says the wallet app still lists Maces as connected, and to remove it there too (Phantom: Settings, Connected apps).
- New pools radar (the Long Tail demo moment):
  - Where: Market drawer with no token picked, "See new pools".
  - Server: `GET /api/market/new-pools`, from CoinGecko `/onchain/networks/solana/new_pools`. One shared copy, refreshed at most once a minute.
  - Each row: age, liquidity, 1h volume, 1h buys and sells, 1h change.
  - Tags: "Low liquidity" (red) under $10k, "Thin pool" (amber) under $50k, otherwise "Not checked". Nothing is shown as safe until it's opened, and opening one runs every risk check.
  - Code: `newPools` in `src/coingecko/client.ts` and `src/market/service.ts`; `showRadar` in `src/web/app.js`. Tested in `src/workspace.test.ts`.
  - Not yet checked on a phone or against live CoinGecko data.
- Coming next (Settings, About, "See"): a planned-features list in `ROADMAP` in `src/web/app.js`. Shipped items are removed from the list.
- Sign out can't hang: each step waits 8 s at most. Unlinking WhatsApp or Telegram gives up waiting after 5 s and unlinks anyway.
- A hidden private key's note names the chat's own app (WhatsApp or Telegram).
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

## 24 Dec 2026: search, pins and the dock
- Search keeps only coins whose name or ticker has the words typed (`matchesSearch` in `src/market/service.ts`). DEX Screener answers "Analos WETH" with every busy WETH pair, which is what people were seeing. One chain can hold a search up for 3.5 seconds at most.
- The coin sources are Jupiter (Solana) and DEX Screener (the rest). CoinGecko's public token list only decides the "verified" tick on EVM chains and supplies pictures.
- Predictions are in the pinned list (`/api/predictions/pinned`), the phone card stack and Attach. One filter (`pinFilter`, `PINS.off`) has a switch for each chain, and separate ones for Predictions and NFTs. Choices are kept in that browser. Keep it one button (owner).
- A polymarket.com link in a message shows as an icon, or not at all when its card is there. The message sent to WhatsApp still has the address, or friends there couldn't open it.
- Leverage has Solana (Phoenix) and Hyperliquid. Orders on Hyperliquid show only for people `HYPERLIQUID_TRADES` lets in.
- The phone dock has its own icons (`DOCK`). The highlight waits on Swap or Trade while the sheet is open.
- An NFT as your picture (migration 056): a 256 pixel copy in `nft_pictures` under a random name, served at `/assets/av/nft-….jpg`. Only an NFT found in your wallets can be set. It is looked up twice a day and dropped after two misses in a row.
- Search in Market shows All, Coins, Perps, NFTs or Predictions. Each part loads by itself (`parts` in `openMarket`).

## Safety work, 24 December 2026
- `docs/OPERATIONS.md`: crashes, uptime check, backups. `src/lib/watchdog.ts`, `src/perps/phoenix-watch.ts` and `src/safety.test.ts`.
- Alert notifications open what they are about: `/?alert=<the token key given to deliver()>`, read by `openAlertLink`. New alert kinds need a line there.
- Phoenix opens with the slippage from Settings and closes with at least 4%.

## Moving numbers and matches, 24 December 2026
- Shared pieces in `src/web/app.js`, just before `feedback()`: `roll`, `pctRoll`, `glide` (rows need `data-g`, still parts `data-still`), `turns`, `morph`. Each number has a key, so it compares with what was last shown.
- Predictions: `GET /api/predictions/matches`, `matchOf` in `src/predictions/polymarket.ts`, `predMatch` and `raceChart` in the app. The payout line uses Polymarket's own fee for that market and is left out when the fee is unknown. "Up or down" five minute markets stay hidden (`noise()`); quick rounds are not approved yet.
- `nearLiq` in the app repeats `nearPct` and `awayPct` from `src/perps/calls.ts`. Change both together.
- Swap keeps the last answer on screen, faded and not usable, while the next price loads. The review on Ethereum, Base, BNB and HyperEVM looks again every 15 seconds and says when the price moved. Hyperliquid's order check does the same every 12.

## Linking wallets on a phone (24 Dec 2026)
- Adding or removing a wallet still needs a signature from an already linked wallet within five minutes. On a phone that step now offers Phantom and Solflare (they open and come back), not only WalletConnect, and then goes straight on to Add a wallet.
- `/api/auth/mobile/*` works while signed in. The attempt remembers the browser session that started it: finishing in any other browser changes nothing (`mw_err`). It returns `?mw_ok=confirmed|added`, handled by `walletReturn()`.
- The one-time `/add/<token>` link adds a Solana wallet as well as an Ethereum one, once, and never signs that browser in.
- Sui wallets are in Settings, Your wallets and in Add a wallet. Never give Sui its own button in Settings (owner). It is a row in Add a wallet, and on the confirm step before it, because it needs no signature. They are address only, for NFTs. `GET /api/nfts/sui` lists them.

## One pin form for every chain (24 Dec 2026)
- `POST /api/conversations/:id/calls` takes `network` for Ethereum, Base, BNB Chain and HyperEVM. `pinOn` in `src/calls/evm.ts` saves side, note, end, plan, price and risk in `evm_calls` (migration 060) and sends nothing to the chat. Ten pins an hour, all chains together.
- A pinned call has `pinned_by` and no `message_id`. A call read from a chat message still needs that message to be visible to the viewer.
- `DELETE /api/chains/calls/:id` ends your own call and keeps the price at that moment. "Unpin all" covers every chain.
- `netCall()` in `app.js` gives these calls the Solana shape, for the pinned cards, quotes and chart marks.
- Since 25 Dec, Ethereum, Base and BNB Chain can turn a pinned Buy plan into CoW limit orders, signed one by one (`cowPlan`, `src/web/cow.js`). Stops there are private alerts. On HyperEVM a plan is shown only.
