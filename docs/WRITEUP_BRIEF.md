# Maces: brief for the hackathon write-up

A finished draft of the write-up is in `docs/WRITEUP.md`. Use this file as the source of facts for the submission write-up, the README refresh, the demo video script and social posts. Everything here is true of the code on `main` as of 8 December 2026. If something is not in this file or the code, do not claim it.

## Ground rules for anything written from this

- **Never use em dashes.** Use commas, full stops or colons instead.
- **No invented numbers.** There are no real users, testimonials, revenue, volume or press yet. Do not write "thousands of traders", "used by", growth figures or quotes.
- **Sample data is labelled.** Screenshots and the Figma design use sample data; say so in captions.
- **No secrets.** Never include API keys, the judge access code, wallet seeds or `.env` values. The judge code goes only where the form asks for it.
- **Not financial advice.** Say it wherever trading, leverage or calls come up.
- Voice: plain, friendly, crypto-native ("aped", "calls", "long", "short"), with risk explained in plain words. Short sentences.

## The basics

| | |
|---|---|
| Name | Maces (logo: **maces.** with a full stop) |
| Hackathon | CoinGecko × Superteam "Long Tail" |
| Track | Trading & Financial Markets |
| Deadline | 15 December 2026 |
| Live app | https://maces-production.up.railway.app |
| Judge view | https://maces-production.up.railway.app/judge (read-only demo account; code is in the submission form, not here) |
| Repo | https://github.com/AHMEDISCENE/maces (MIT) |
| Demo video | not made yet |
| Tagline in use | "Lock in with your pals without leaving your chats to check apes." |
| One-line pitch | Your group chats, with the calls, trades and risk checks next to them. |

## The problem

People who trade Solana tokens coordinate in WhatsApp and Telegram groups. Someone posts a contract, friends ape in, and nobody checks whether the token can be frozen, has thin liquidity or is held by a few wallets until it is too late. Checking means leaving the chat for five different sites, and you can never see what your friends actually bought or how it is doing.

## What Maces does

Maces sits beside the chats people already use. It reads only the chats you choose, spots every token call, prices and risk-checks it with CoinGecko data, and lets you act on it (swap, trade with leverage, set alerts, pay a friend) without leaving the conversation. Your wallet signs everything; Maces never holds keys or funds.

### Features (all live)

**Chats**
- Link **WhatsApp** (as a linked device, like WhatsApp Web) and/or **Telegram** (your own account, like Telegram Desktop). Setup offers both side by side; you can add the other later.
- Follow only the chats you pick. Everything else is ignored and never stored.
- Read and reply, with emoji, stickers, GIFs and voice notes.
- Telegram bots work inside Maces: follow a private chat with a trading bot or a group with bots in it, see their messages marked "(bot)", press their buttons (Buy, Sell, menus), open their links, tap their quick-reply keyboards, tap their command menu, and answer their questions as real replies (Maces quotes the question automatically, which bots like BONKbot require). Bots are hidden from shared portfolios. When a bot updates its message after a button press, Maces updates too.
- Bots are never counted as callers, so buy bots and contract bots can't flood Top callers or use up a chat's token lookups.

**Calls**
- Any Solana token posted in a followed chat (contract, DEX Screener, Birdeye, pump.fun or GeckoTerminal link, or a known `$TICKER`) becomes a call: token, who posted it, price and risk at that moment.
- Pin long or short calls; price and risk are frozen at the time of the call and calls show on the market chart.
- Followers are tracked: when a member buys a called token within 7 days, the trade is linked to the call.
- Top callers leaderboard per chat (30 days).

**Risk checks** (Maces' own rules on CoinGecko facts)
- Honeypot, freeze authority, mint authority, liquidity, top-10 holder concentration, exit risk (position vs liquidity), portfolio concentration, stale prices, copycat names, hidden characters in names.
- Every rating has a plain reason. **Unknown is never treated as safe.**
- Real USDC and USDT are handled correctly (their freeze and mint authority is shown as a fact, not graded as danger).

**Shared portfolios, by permission**
- Each person chooses which chats see their portfolio, can hide tokens and pause sharing in one tap.
- Friends see holdings, PnL and risk, never wallet addresses. Perp positions show only market, side, leverage and percent, never dollar size.
- Multiple wallets add up into one portfolio.

**Market**
- Search any Solana token by name, ticker or contract, ranked by liquidity, with chart (1H, 4H, 1D, 1W), volume, holders and GeckoTerminal score.

**Swap** (Jupiter)
- Wallet-style swap box: pick what you pay with from your own coins, Half and Max, rate, price vs market, slippage, fee and route, and a risk warning on the token you receive.

**Leveraged trading** (Phoenix, on Solana)
- About 115 markets: crypto (SOL, BTC, ETH, DOGE and more), stocks (NVIDIA, Tesla, Apple, the S&P 500 fund and more), gold, silver, oil and currencies.
- Searchable market picker grouped by Crypto, Stocks, Commodities and Currencies, with each market's top leverage (for example BTC 40x, NVIDIA 20x, gold 25x).
- Leverage slider that turns green to yellow to red, with a plain warning of how big a move against you closes the trade, and an extra confirmation above 20x.
- Before signing you see trade size, price, fee and how much comes from your wallet.
- Each trade gets its own isolated account on Phoenix, so one trade going wrong cannot touch the others.
- First trade: one signature sets up the Phoenix account inside Maces (no invite, no leaving the app).
- Open trades show with PnL and a Close button; money left after closing can be moved back to the wallet in one tap.
- Older Jupiter Perps trades (SOL, ETH, BTC) still show and can be managed (close, take profit and stop loss, collateral).

**Pay a friend in the chat**
- Send or request tokens to a person in the chat with no addresses. The receiver controls which wallet can receive. Requests expire after 24 hours.

**Alerts**
- Price alerts ("SOL < $78") and big-move and risk-worsened alerts, delivered to your own WhatsApp ("Message yourself"), or to Telegram Saved Messages for people who only linked Telegram.

**App**
- Installable like a native app (Chrome, Edge, Android "Install", iPhone "Add to Home Screen" hint).
- Day and night themes; works on phone and desktop.
- Privacy and Terms pages, custom 404 page, link preview image.
- Sign out can also unlink WhatsApp and Telegram in one step.
- Judge view: a read-only demo account; the server refuses every change.

## How CoinGecko is used (the heart of the entry)

CoinGecko supplies the facts; Maces grades them. Endpoints used (all on-chain / GeckoTerminal):

| Endpoint | Use |
|---|---|
| `/onchain/wallets/{address}/balances` | Holdings, prices and liquidity, including native SOL |
| `/onchain/networks/solana/wallets/{address}/trades` | Buys and sells with USD prices at trade time |
| `/onchain/wallets/{address}/pnl` | Average buy price and realized PnL per token |
| `/onchain/networks/solana/tokens/{address}/info` | Risk facts: honeypot, authorities, holder spread, GeckoTerminal score |
| `/onchain/simple/networks/solana/token_price/{addresses}` | Current prices, up to 100 tokens per call |
| `/onchain/networks/solana/pools/{address}` | Turns a pool link posted in a chat into its token |
| `/onchain/networks/solana/pools/{address}/ohlcv/minute` | Price at the exact minute of a swap CoinGecko's trade list misses |
| `/onchain/networks/solana/tokens/{address}/pools` | Deep pool to price a token-for-token swap |
| `/onchain/search/pools` | Market search ranked by liquidity |
| `/onchain/networks/solana/tokens/{address}` | Market drawer: price, liquidity, volume, top pool |
| `/onchain/networks/solana/pools/{address}/ohlcv/{minute,hour}` | Candle charts |

Budget discipline worth mentioning:
- Every call is counted per day and endpoint (`/api/usage`).
- Two priorities: what a person is waiting for goes first; background work (alerts, call detection, backfill) pauses once the daily budget is used.
- Hard stop before the plan's total credits, keeping a reserve for judging day; saved data still shows.
- One price call covers every watched token per alert check; token risk is cached 30 minutes; spam tokens are never fetched.
- Call detection is capped (3 tokens per message, 20 lookups per chat per hour) so a busy group cannot burn the budget.

Accuracy details worth mentioning:
- Unrealized PnL is computed as balance × (price now − average buy price), because CoinGecko's own unrealized figure can count tokens that already left the wallet.
- Swaps filled by market makers (which CoinGecko's pool-based trade list misses) are read from the transaction itself and priced from that minute's CoinGecko candle, clearly marked; CoinGecko's record replaces it if it appears later.
- Money uses exact decimals, not floating point. Every raw CoinGecko response is stored with its fetch time.

## How Solana is used

- Sign in with Solana (signed message, no transaction, no cost); any Wallet Standard wallet.
- Helius webhooks signal each new wallet transaction; Helius history fills in past swaps.
- Jupiter for swaps; Phoenix (and Jupiter Perps) for leverage; plain SPL transfers for payments.
- **Security model for every transaction:** Maces builds it for the user's own wallet and simulates it on Solana first; the wallet signs in the browser; Maces sends it only if every step that moves money is exactly what it built, for that person, once, within two minutes. Wallets may add harmless steps (fee settings, Phantom's Lighthouse safety checks, memos); anything else is refused.

## Privacy and safety

- Only chats you follow are stored; messages as text (small stickers and GIFs kept 3 days).
- WhatsApp and Telegram logins stored encrypted (AES-256-GCM).
- Nothing is shared until the owner approves a chat; big groups always ask first.
- Maces posts into chats only when the user asks (invites, or a setting that is off by default), and slowly: one message every 5 to 8 seconds, at most 20 a day, plus a 20-messages-a-minute limit per person.
- Site-wide limit of 120 changes a minute per connection; sign-in limited to 10 tries per 10 minutes.
- HTTPS enforced (HSTS), strict Content Security Policy with no inline scripts, no analytics, no tracking cookies.
- Account deletion removes everything and unlinks WhatsApp and Telegram.
- Wallet private keys and secret phrases are never stored: Maces hides them before saving any message, and when a Telegram bot deletes a message (for example the key it showed), Maces deletes its copy too.

## Tech

- TypeScript, Fastify 5, Postgres (27 migrations), deployed on Railway.
- Front end: vanilla JavaScript and CSS, no build step, no framework, strict CSP.
- WhatsApp via Baileys (linked device); Telegram via GramJS (MTProto, the user's own account, not a bot).
- Solana web3.js and SPL Token; Phoenix SDK (`@ellipsis-labs/rise`); Jupiter APIs.
- About 9,400 lines of server TypeScript and about 5,000 lines of front-end JavaScript; 162 tests, all passing against a test Postgres.

## Honest limits (say these, briefly, where relevant)

- Solana only.
- Leverage and swaps are on mainnet with real money; Phoenix trading was verified by simulating real transactions on mainnet, and should be tried with a small amount before relying on it.
- Users need USDC and a little SOL to trade with leverage. Moving USDC back from Phoenix has a small fee and can wait in a queue.
- Phoenix trades opened directly on phoenix.trade show in Maces but must be closed there.
- Maces does not run its own bot. A few rare Telegram button types (share-to-chat, games, payments, password-protected buttons) only work in the Telegram app; Maces shows them greyed out.
- Risk checks are information, not a guarantee. Not financial advice.

## Judge walkthrough (suggested order for the video and write-up)

1. Open the judge link, enter the code.
2. A followed group chat: a token call appears with price and risk next to it.
3. Tap the call: Market drawer with chart, risk reasons and the call marked on the chart.
4. Shared portfolios: a friend's holdings, PnL and risk, no addresses.
5. Trade: pick NVIDIA or gold from 115 markets, see the leverage limit and the risk warning, see the preview.
6. Swap box and a price alert.
7. Overview: Top callers, Leveraged trades, alerts.
8. Install the app from the browser.

## What still needs doing before submission

- Update `README.md`: it still describes leverage as Jupiter Perps only (SOL, ETH, BTC). Add Phoenix (115 markets), the swap box, the installable app, Telegram choice at setup, bots handling, and the privacy and terms pages.
- Replace `JUDGE CODE GOES HERE` in `README.md` only if the form says to publish it; otherwise leave it in the form.
- Record the demo video and add its link.
- One small real-money Phoenix trade (open and close about $5) before the demo.

## Where things live in the code

| Area | Path |
|---|---|
| Server, pages, security headers | `src/app.ts`, `src/server.ts` |
| CoinGecko client and budget | `src/coingecko/` |
| Risk rules | `src/risk/rules.ts` |
| Portfolio maths | `src/portfolio/` |
| Calls | `src/calls/` |
| Sharing rules | `src/sharing/permissions.ts` |
| WhatsApp / Telegram | `src/whatsapp/`, `src/telegram/manager.ts` |
| Phoenix | `src/perps/phoenix.ts`, `src/routes/phoenix.ts` |
| Jupiter Perps | `src/perps/jupiter-perps.ts`, `src/routes/perps.ts` |
| Transaction checks | `src/pay/transfer.ts` |
| Front end | `src/web/app.html`, `src/web/app.js`, `src/web/app.css` |
| Product and design rules | `PRODUCT.md`, `DESIGN.md` |
