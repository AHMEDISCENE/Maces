# Maces

**[Watch the official 3-minute submission video on X](https://x.com/Ah_medicine/status/2132911750341148847)**

- **Live app:** https://maces-production.up.railway.app
- **[Judge View](https://maces-production.up.railway.app/judge)** · Explore Maces in read-only mode. The access code is provided in the **“Anything Else”** section of our hackathon submission. As an extra privacy precaution, we’ve kept it out of this public repository.
- [Watch the full walkthrough on YouTube](https://youtu.be/i95H74AILT4) (optional)

CoinGecko × Superteam Long Tail Hackathon · **[Trading & Financial Markets Track](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data/)**

**Lock in with your pals without leaving your chats to check apes.**

Turn your WhatsApp and Telegram chats into a Solana trading workspace where friends discover long-tail tokens, track calls, assess risk and trade without leaving the conversation. Maces brings the chats you choose into one workspace. Open a token chart to see who called it, check liquidity and review the price change since the call.

You decide which chats can see your portfolio. Friends can follow a call without sharing their own holdings.

The full write-up is in [docs/WRITEUP.md](docs/WRITEUP.md).

## Maces in action

**Overview terminal.** Follow a token from the message that mentioned it to the live call beside the chat. Compare the entry price with the current price and see how much it has moved since the call.

![Desktop Overview showing pinned HAMI and WEN calls, price charts and returns beside the Ahmedicine chat](docs/overview-terminal.png)

| Mobile walkthrough | Profile rings | Widget settings |
| --- | --- | --- |
| ![Recording of a switch from Chat to Overview showing pinned HAMI and WEN calls](docs/chat-overview.gif) | ![Ahmed’s profile ring with individual token returns and separate Calls and Portfolio tabs](docs/profile-ring.png) | ![Charts widget preview with phone pairing, balance visibility and pinned chart controls](docs/widget-settings.png) |
| Switch to **Overview** to review calls pinned in the conversation. | Tap a profile picture to see individual calls or a portfolio shared with you. | Preview a widget, pair an Android phone and choose which charts to pin. |

The profile ring and widget previews use sample data. The GIF shows the mobile app in use. Market data comes from the [free sources below](#where-market-data-comes-from).

[Shared portfolios](docs/shared-portfolios.png) · [Portfolio performance](docs/portfolio-performance.png) · [Original Figma concept](docs/workspace-design.png)

## Built during Long Tail (from 1 December 2026)

The repository history starts on 5 December 2026. During the build window we connected WhatsApp and Telegram to Solana wallet sign-in, turned token mentions into tracked calls and added permission-based portfolio sharing. We integrated CoinGecko pricing and risk checks, Jupiter swaps and Phoenix trading. The 15 December updates added home screen widgets and viewer controls for profile rings.

## For judges

1. Open the [judge view](https://maces-production.up.railway.app/judge) and enter the access code from **“Anything Else”** in our hackathon submission.
2. Choose a chat and open **Overview → Calls**. Compare a pinned call’s entry price with its current price. Open the token chart to see when the call was made.
3. Open **Explore** and select up to three tokens. Compare their percentage changes over a day or a week, then open a token to inspect the evidence behind its risk checks.

## What it does

### Follow a call from chat to chart

- **Chats.** Follow selected WhatsApp and Telegram conversations, organize them into folders, search messages and forward a message to another chat with an optional note. Telegram trading bots support commands, buttons and replies.
- **Calls.** Pin a Buy, Sell, Long or Short call. Maces records the entry price and risk, tracks performance and shows eligible followers under the chat’s sharing rules. Top callers ranks the last 30 days or a past month with calls, including losses. Bots are excluded.
- **Social.** Follow a caller for new calls and shared trades, see which coins your own chats are talking about, catch up with While you were away, and post a weekly recap.
- **Copy a caller.** See a caller's typical result, not only the average, then copy their real buys or their calls. Starts in Practice with no money. With Review & sign, Maces prepares each trade inside your limits and your own wallet signs it. It never signs for you.
- **Hyperliquid.** Live perp prices, funding and open interest beside your chats. A message like “Long ETH 5x, target 3800” becomes a tracked call, scored by how far the price moved, never by leverage. See your own positions, with a warning near liquidation. Railway enables long and short orders for eligible accounts by default. Set `HYPERLIQUID_TRADES=off` to disable them. Real deposits, orders and withdrawals have yet to be verified.
- **Prediction markets.** Live odds from Polymarket in Market, and a card under a message when it clearly matches a market. Tap Predict Yes or No to put it on your record: the odds you predicted at, how they moved, and separately whether you were right. Top callers ranks people against the odds, so safe picks don't win. Predicting is free. Trading with real money on Polymarket is separate and off by default: you turn it on in Settings, Polymarket checks your country, and your own wallet signs. Orders go straight from your browser to Polymarket, and Maces adds no fee.
- **NFTs.** A Magic Eden or OpenSea link in a chat becomes a card with the artwork, floor, volume and owners. Pin a collection as a call, track its floor, check it for copies, and see your own NFTs on Solana, Ethereum, Base and Sui. Send one from your own wallet or show an address to receive one. The floor is always named as the cheapest one for sale, never as what yours is worth.
- **Overview.** Search for tokens or messages, inspect a call and switch between Portfolio, Calls, Trades, Alerts and Notes. The market panel puts entry prices, current prices and changes since each call side by side.

Type `$` followed by at least two letters in the message box. Selecting a result inserts the ticker and contract together. Use the smiley to react or double-click a message on desktop to like it. Reactions go to the linked chat.

Use the arrow beside **Pin call** to pick additional chats. A Buy, Long or Short call can include a plan. Recipients can follow it, edit the steps or trade without it. **Settings → Trading** controls whether a swap opens after pinning. Opening a quote does not execute a trade.

### Track calls across chains

In **Settings → Chains**, choose Solana, Ethereum, Base and BNB Chain. All four start enabled. The filter in Overview narrows the current view. Hiding a network keeps its messages, saved history, wallets and existing alerts.

- Paste a contract in Maces and choose its network above the composer, or include the network in the message, for example `BNB 0x…`. Put different contracts on separate lines. Maces checks up to three EVM mentions per message.
- For an ambiguous address, the sender can use **Confirm chain**. This posts a confirmation to the chat. In WhatsApp or Telegram the original sender can also reply directly to a single pending contract with the network name. An unresolved mention earns no performance credit.
- EVM calls use DEX Screener prices and sampled charts. Entry starts at the first available observation after confirmation. **EVM callers** averages price changes on priced calls over the last 30 days within the latest 100 visible records. These are separate from directional Solana scores. Quotes can be delayed or missing.
- Open an EVM call for on-demand GoPlus checks or a one-time movement alert. Unknown checks cannot establish safety. Explore supports EVM ticker and contract search. You can swap on these chains from Maces. On Ethereum, Base and BNB Chain, open a token’s **Swap** panel and choose **Trade plan**, or select **Follow plan** on a Buy call. Review and sign each CoW limit separately. Stop levels and buys above the market send private alerts only.

### Explore the market

Browse Trending, New, Gainers and Volume. Star up to 30 tokens for a watchlist saved in this browser. Compare up to three on one percentage chart, with price, liquidity, volume, fully diluted valuation, buys and sells alongside it. **Pool age** refers to the trading pool. **Coin age** uses the token creation date from Jupiter and shows “Unavailable” when the date cannot be confirmed.

Turn **Compact** on for the side panel or off for the full sortable table. The browser remembers the choice. The visible terminal refreshes every 30 seconds. Where available, switch between 5m, 1h, 6h and 24h windows. Each row offers Buy, Pin call, Price alert and Copy contract. On mobile, tap the token for more actions.

Search by name, ticker or contract address. Open a token to see chart markers for pinned calls, alert levels, holder data and the GeckoTerminal score. Copy the contract or follow links to GeckoTerminal, DexScreener and Solscan.

Select **Check developer and top 10 sales** to look for sales in a 24-hour sample, including wallets seen in the top ten within 24 hours before a sale. Review related tokens linked by developers or major holders and their available returns. An empty sample cannot rule out sales. See [Risk rules](#risk-rules).

### Manage wallets and share performance

- **Accounts.** Add and rename Solana and Ethereum-style wallets (Phantom, Zerion, Base app, MetaMask, WalletConnect and other browser wallets), review combined holdings and choose where to receive payments. Send or request tokens by name in chat.
- **Portfolio.** Review realized and unrealized P&L, average entry, streaks and a personalized share card. Missing prices or cost data appear as unknown.
- **Sharing.** Choose who can see your portfolio by chat, hide individual tokens or pause sharing. Approved viewers can see dollar values and percentages for visible holdings. A viewer’s ring preference cannot grant access.

Open **Your portfolio** in Overview to see allocation by coin, risk exposure, individual wallets and friends who share with you. Filter holdings by performance, risk or value. Review call history across chats under All, Mine, Taken or Friends. Taken means you bought after the call. Ended calls use their end price. Trade history shows purchases and sales over the selected dates.

To remove your only sign-in wallet, add a replacement first. Removing a wallet from Maces leaves its connection in the wallet app until you remove Maces under **Connected apps**.

In **Settings → Look → Profile rings**, choose what you see around chat photos. Long-press a direct chat and choose **Ring preference** to override the default for that conversation.

| View | What the ring shows |
| --- | --- |
| Smart (default) | Estimated 24-hour portfolio change when shared and available, otherwise calls |
| Calls | Active call performance for the person or group |
| Portfolio | Shared 24-hour portfolio change. The photo stays plain if unavailable. |

Within ±10% the ring is orange. Larger gains appear green and larger losses red. The solid arc shows the size of the move, with a dotted remainder. Tap the photo to see the source and a breakdown by token. Calls and portfolio returns stay separate.

### Trade from the conversation

- **Jupiter swaps.** Choose a paying wallet, compare up to three routes and review slippage, fees and the receiving token’s risk before signing. **Cost by size** compares available $100, $1,000 and $10,000 quotes with CoinGecko prices.
- **Trade plans and recurring buys.** Set staged take-profit and stop-loss orders or use **Spread it** to split a SOL or USDC purchase into scheduled buys. Review progress or stop the plan from the token page. Live execution is unverified. Orders may go unfilled, and funds in Jupiter’s vault can be absent from wallet totals.
- **Leverage.** Phoenix supports isolated positions across crypto, stocks, commodities and currencies. Manage Jupiter Perps trades for SOL, ETH and BTC. See [How Solana is used](#how-solana-is-used).

A spot plan supports up to four take-profit steps and three stop-loss steps. Extra buys can trigger above or below the starting price. Review **Update targets** after a fill changes your average entry. **Spread it** divides a purchase into 2 to 100 equal parts, hourly, every four hours, daily or weekly. Each Jupiter order or scheduled part must be worth at least $10.

### Alerts and home screen widgets

Set a private price target or share one in chat. Personal alerts can flag sharp moves, worsening risk and sampled sales by developers or large holders. In **Settings → Notifications → On this device**, choose messages, calls, price alerts and payments separately. Turn off **Show message text** to hide previews. On iPhone, add the web app to the Home Screen first.

Device notifications are opt-in. Use **Send a test** to check delivery. Where notification actions are supported, **Reply** opens the chat and **Buy** opens a quote for review. These actions do not send a message or sign a transaction.

Maces supports Blue Hour, Pistachio and After Hours themes. Native widgets require the companion app. In **Settings → Widgets**, choose what to display, then enter the single-use code in the companion within five minutes. Pairing is read-only and unavailable in judge mode. Anyone looking at your home screen can see the details you enable.

- **Android.** Download the test APK from Widgets. Choose Overview, Portfolio, Spotlight, Charts, Watchlist, Chat calls, Chats or Price alerts. Pin up to three tokens for charts, follow calls from up to three chats or add five chat shortcuts. Tap a name to open the chat or a photo for the breakdown. Price alerts use existing alerts.
- **iPhone.** The repository includes small, medium and large WidgetKit layouts for iOS 17+. Building the companion requires Xcode. See [companion setup and verification](mobile/README.md).

## Run it locally

Needs Node 20 or newer and Postgres.

1. Install packages:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill it in. Never commit `.env`. Set a local Postgres URL and a random `SESSION_SECRET` of at least 32 characters. The [configuration template](.env.example) lists integration settings. Production also requires a CoinGecko key, a Helius webhook secret of at least 32 characters and a 64-character hexadecimal session encryption key.
3. Create the database tables:
   ```bash
   npm run migrate
   ```
4. Start the server:
   ```bash
   npm run dev
   ```

Check any public wallet against live CoinGecko data, without a database:

```bash
npm run check:wallet -- <solana-wallet-address>
```

Tests (the end-to-end test needs a throwaway Postgres database):

```bash
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/maces_test npm test
```

## Judge view setup

Judges open `/judge`, type the access code, and see the team's demo account read-only: chats, shared portfolios, calls, price alerts and the market drawer. They cannot send messages, pin calls, set alerts, change sharing, or see the demo phone's full chat list; the server refuses every change. Set `JUDGE_ACCESS_CODE` (12+ characters) and `JUDGE_USER_ID` (the demo account's `userId` from `/api/me`) to turn it on.

## First sign-in

Connect a Solana wallet, link WhatsApp, Telegram or both, then choose the chats you want to follow. Open a conversation to see its Overview. Portfolio sharing and device notifications are opt-in.

## How it works

1. **Sign in with your wallet.** You sign a plain-text message in a supported Solana wallet. It is not a transaction and costs nothing. The server checks the signature against the wallet's public key (`src/auth/siws.ts`).
2. **Helius says "this wallet just did something".** A Helius webhook, protected by a shared secret, sends the transaction signature (`/webhooks/helius`).
3. **CoinGecko supplies the priced facts.** Maces polls CoinGecko wallet trades until that exact transaction appears (about 15 seconds in tests), then refreshes balances, PnL and token risk (`src/trades/sync.ts`).
4. **Maces does the maths and grades the risk** (`src/portfolio/engine.ts`, `src/risk/rules.ts`). Every raw CoinGecko response is stored with its fetch time, so each number can be traced to its source.

### Numbers

- **Unrealized PnL** = balance × (current price − average buy price). Maces does not use CoinGecko's unrealized figure, because tests showed it can count tokens that already left the wallet by transfer. The average buy price and realized PnL come from CoinGecko's wallet PnL endpoint.
- **Swaps CoinGecko does not list.** CoinGecko builds wallet trades from DEX pools, so a swap filled by a market maker (common for small swaps in Phantom) never appears there. For those, Maces reads the swap from the transaction Helius sends: the exact amounts that left and arrived in the wallet (network fee and token-account rent excluded). It values the SOL, USDC or USDT side at that minute's price from a deep CoinGecko pool candle, and the other side follows from the amounts. These trades are marked "priced by Maces from the on-chain amounts", with the pool and minute used. CoinGecko's record always wins: if CoinGecko lists the swap later, it replaces Maces' copy, and CoinGecko's PnL is used for any token it has buys for.
- **History.** With a Helius API key, Maces reads the wallet's last 1,000 transactions once when it is linked and fills in past swaps the same way.
- Tokens received without a buy have **no entry and no PnL**, shown as "unknown", never guessed. A swap with no reliable price for its minute is kept without a price.
- **Not counted in totals:** tokens with no price, and dust under $1 in pools under $1,000 (usually airdropped spam). They are listed separately, not hidden.
- Money is calculated with exact decimals (`decimal.js`), not floating point.

### Risk rules

The chat can show a private notice when another member’s shared activity carries a Caution or Danger rating. Only you see the notice. Missing checks remain unknown.

Maces applies its own thresholds to CoinGecko data and on-chain checks. A paused or non-transferable mint triggers Danger. A custom transfer hook triggers Caution. If no block is detected, honeypot status can still be unverified.

| Check | Caution | Danger |
|---|---|---|
| Honeypot (can buy, cannot sell) | | Yes |
| Creator can freeze holders' tokens | | Yes |
| Creator can create more tokens | Yes | |
| Top 10 wallets own | over 50% | over 80% |
| Token liquidity | under $50,000 | under $10,000 |
| Exit risk: position as % of liquidity | over 1% | over 5% |
| One token as % of the portfolio (SOL and stablecoins exempt) | over 40% | over 70% |
| Share of the portfolio in danger-rated tokens | over 5% | over 25% |
| Price age | over 5 minutes | no price |
| Copies a well-known name (e.g. "USDC") at another contract | | Yes |
| Hidden or direction-changing characters in the name | | Yes |

Real USDC and USDT are the exception to the two authority checks: Circle and Tether keep freeze and mint authority by design, so on those exact contracts it is shown as a fact, not graded as danger. A token copying their name at another contract is still danger.

When CoinGecko answers "unknown", the check shows **not checked**: unknown is never treated as safe.

### WhatsApp, Telegram and privacy

- Each user links WhatsApp as a **linked device** by scanning a QR code, like WhatsApp Web (Baileys). Maces is not a bot and needs no business account. The login is stored **encrypted** (AES-256-GCM) in Postgres.
- Maces stores messages from followed chats. Supported WhatsApp photos, stickers, GIFs, short videos and voice notes can be cached for three days. Saved stickers remain until removed. Unsupported media may appear as placeholders. View-once photos and videos are excluded from the WhatsApp media cache.
- Members are matched to Maces users by phone ID or WhatsApp's private LID, so it works in groups that hide phone numbers.
- **Nothing is shared until the owner approves a chat.** "Share with all" covers every chat except excluded ones and groups over 50 members, which still ask first. "Pause" hides you everywhere. Hidden tokens are removed before totals are calculated, so they leave no trace. Friends never see wallet addresses. The rules live in `src/sharing/permissions.ts`.
- Maces sends messages only when the user asks (an invite, or a posting setting that is off by default): one message every 5 to 8 seconds, at most 20 a day.
- **Wallet keys are never stored.** Before any message is saved, Solana private keys (text or byte-list form), Ethereum-style keys and 12 to 24 word secret phrases are replaced with a note. When a Telegram bot deletes a message (for example the private key it showed), Maces deletes its copy too. The code is in `src/chats/secrets.ts`.
- Deleting your account removes Maces account data and unlinks WhatsApp and Telegram. Public transactions and delivered messages remain.

### Telegram

Telegram works the same way as WhatsApp. Each user signs in with their **own Telegram account** from Maces (scan a QR code from Settings, Devices in Telegram, or type their number and the login code Telegram sends), like Telegram Desktop. Maces is not a bot. A two-step password, if they have one, is passed to Telegram once and never kept. The login is stored encrypted with the same key as WhatsApp's. Groups, channels and direct chats can be followed; Maces stores messages from followed chats. Telegram supports sending GIFs, stickers and voice notes. Some incoming media appears as a placeholder. A WhatsApp / Telegram switch sits over the chat list and in Add chats.

**Telegram bots.** A chat with a bot (BONKbot and other trading bots) can be followed and used as in Telegram: its messages are marked "(bot)", its inline buttons are pressed through Telegram, its quick-reply keyboards and command menu (/start, /buy...) sit over the message box, and when it asks a question Maces quotes it so your answer goes as a real reply, which these bots require. When a bot edits its message, Maces updates too. Bot messages never count as calls, and bots are hidden from shared portfolios. A few rare button types (mini-apps, log-in, payments, games) only work in the Telegram app and show greyed out. To turn it on, set `TELEGRAM_API_ID` and `TELEGRAM_API_HASH` (from my.telegram.org, API development tools); without them the switch stays hidden.

### Calls

When someone posts a Solana token in a followed chat (an address, a DEX Screener, Birdeye, pump.fun or GeckoTerminal link, or a well-known ticker like `$BONK`), Maces records a **call**: the token, who posted it, and its price and risk grade at that moment. Wallet addresses are not calls: Maces checks each address with CoinGecko and ignores anything that is not a token or a pool. At most 3 tokens per message and 20 lookups per chat per hour, so a busy group cannot burn the API budget.

When a member buys that token within 7 days, the trade is linked to the first call of it in that chat ("followed this call"). The chat then shows how the token moved since the call and how each follower is doing. A follow is a member's trade, so it follows the same sharing rules as their portfolio: shown only if they share with that chat, and never for a token they hid. Hidden follows are left out, not counted. The code is in `src/calls/`.

### Alerts

Off until you turn them on. Every 5 minutes Maces checks the holdings of everyone with alerts on, batching up to 100 unique token addresses per CoinGecko price request. Risk data is cached for 30 minutes. It sends a message to your own WhatsApp "Message yourself" chat, or to your Telegram Saved Messages if you only linked Telegram, when:

- a token you hold (worth $1 or more) moves at least 15% (you choose 5 to 90%) within 24 hours. The move is then measured again from the new price, so one drop is one alert;
- a token's risk grade gets worse, with the reasons, or
- the trade sample shows a developer or current or recent top-ten holder selling a token you hold.

For a pinned call or a coin you add yourself, set a percentage move in either direction from the starting price. A separate one-time alert can notify the caller when a call moves at least 70% against its direction. This measures performance since the call, independently of the wallet price-move setting.

Sale monitoring rotates through up to four tokens per check. It sends at most one sale alert per user and token per hour. Some trades can be missed.

At most 3 alerts per user per check, through the same slow, capped send queue as everything else (20 messages a day). Alerts never include a wallet address. The code is in `src/alerts/`.

## Where market data comes from

Maces runs on free sources. CoinGecko is optional: with a `COINGECKO_API_KEY` it is a spare, asked only when a free source fails. If the key is refused or keeps failing it is left alone for ten minutes.

| Data | Free source | Backup |
|---|---|---|
| Solana prices, search, Explore | Jupiter | DEX Screener |
| Ethereum, Base and BNB prices and search | DEX Screener | none |
| Explore on those chains | GeckoTerminal | the last saved list |
| Price history | DefiLlama | GeckoTerminal |
| Contract checks | GoPlus | Jupiter (Solana) |
| Wallet balances | Solana RPC, priced by Jupiter | the last saved balances |
| Trades and P&L | the wallet's own transactions (Helius) | trades already saved |

Without `HELIUS_API_KEY`, new swaps come from CoinGecko's trade list instead. Set `MARKET_SOURCE=free` to never ask CoinGecko. The code is in `src/market/free.ts` and `src/market/source.ts`.

## How CoinGecko API was used in the hackathon build

The judged build used CoinGecko first for all of this. It is now the spare source for the same calls.

| Endpoint | Use |
|---|---|
| `/onchain/wallets/{address}/balances` | Holdings, prices and liquidity, including native SOL |
| `/onchain/networks/solana/wallets/{address}/trades` | Buys and sells with USD prices at trade time |
| `/onchain/wallets/{address}/pnl` | Average buy price and realized PnL per token |
| `/onchain/networks/solana/tokens/{address}/info` | Risk facts: honeypot, mint and freeze authority, holder spread, GeckoTerminal score |
| `/onchain/simple/networks/solana/token_price/{addresses}` | Current prices, up to 100 tokens per call |
| `/onchain/networks/solana/pools/{address}` | Turns a pool link posted in a chat into its token |
| `/onchain/networks/solana/pools/{address}/ohlcv/minute` | Price at the exact minute of a swap CoinGecko's trade list does not include |
| `/onchain/networks/solana/tokens/{address}/pools` | Finds a deep pool to price a token-for-token swap |
| `/onchain/search/pools` | Market search by name, ticker or address, ranked by liquidity |
| `/onchain/networks/solana/tokens/{address}` | Market drawer: price, liquidity, 24h volume and the top pool for the chart |
| `/onchain/networks/solana/pools/{address}/ohlcv/{minute,hour}` | Market drawer candle chart (1H, 4H, 1D, 1W) |

### Staying within the CoinGecko allowance

The server counts calls by day and endpoint internally.

- **Rate:** at most 400 calls a minute, below the plan's limit.
- **Two priorities.** Requests a person is waiting for (sign-in, Sync now, their own new trade) always go first. Maces' own background work (alerts, call detection, prices on the calls list, history backfill) pauses for the rest of the day once `COINGECKO_DAILY_BUDGET` (default 15,000) is used.
- **Hard stop:** all calls stop at `COINGECKO_TOTAL_BUDGET` (default 480,000 of the 500,000 credits), so a reserve is left for judging day. Saved data still shows; the API answers 503 with a plain message instead of failing.
- **Webhook savings:** a transaction Helius labels as not a swap (transfer, airdrop, staking) skips the trade-list polling and only refreshes balances; signals that arrive while a refresh is waiting join it.
- **Caching:** token risk 30 minutes, call prices 1 minute, watched tokens priced in batches of up to 100, nothing fetched for spam tokens.


## How Solana is used

- Users prove wallet ownership by signing a message (Sign-In With Solana).
- Helius watches linked wallets on mainnet and signals each new transaction. Maces reads swaps from those transactions when CoinGecko does not list them, and uses the Helius history API to fill in past swaps.
- Wallet totals and trading returns use available on-chain activity and market prices. Missing prices or cost data can leave gaps.
- **Leveraged trading with Phoenix.** The searchable picker shows available crypto, stock, commodity and currency markets and their leverage limits. The leverage slider turns green to yellow to red with a plain warning of how big a move against you closes the trade, and asks again above 20x. Each trade gets its own isolated Phoenix account; the first trade sets up the Phoenix account with one signature inside Maces. Maces builds each transaction for the user's own wallet with the Phoenix SDK, simulates it on Solana, and sends it only if every step that moves money is exactly what it built, for that person, once, within two minutes. Money left after closing moves back to the wallet in one tap. The code is in `src/perps/phoenix.ts` and `src/routes/phoenix.ts`.
- **Leveraged trading with Jupiter Perps.** On the SOL, ETH and BTC token pages, the Trade tab opens a long or short with leverage, paid in USDC or the coin itself, with an optional take profit and stop loss. Open trades show in a Leveraged trades card, where you can close all or part, set, move or cancel take profit and stop loss, and add or take out collateral. Jupiter's Perps API builds each transaction for the user's own wallet; the wallet signs it in the browser; Maces checks the signed transaction is byte for byte the one Jupiter built for that person, sends it once, and never holds keys or funds. In shared portfolios friends see only the market, side, leverage and percent, never dollar sizes. `PERPS=off` turns it off; `PERPS_API_URL` overrides the API address.
- **Send and request tokens in a chat, with no addresses.** Pick a person in the chat, a token and an amount; Maces builds a plain Solana transfer, your wallet signs it, and Maces sends it only if it is byte for byte the one it built. The person receiving decides where it lands: each wallet has a "Can receive payments" switch, and a switched-off (for example compromised) wallet is never paid. With one receiving wallet or a default, a send goes straight there; with several, they pick one first, then you tap Pay now. A request posts a card anyone in the chat on Maces can pay; requests and waiting sends expire after 24 hours. The token's risk grade shows before you confirm. Payments go through `SOLANA_RPC_URL` (default: Helius when `HELIUS_API_KEY` is set); `PAYMENTS=off` turns it off. Note: a transfer is public on Solana, so the sender can look up the receiving wallet on an explorer.

## Roadmap

**Settings → About → Coming next** lists planned work, including Discord and tax exports. See the [roadmap in the write-up](docs/WRITEUP.md#coming-next) for the full list.

## Media & Resources

| Resource | Link |
| --- | --- |
| Motion graphics promo | [Watch on X](https://x.com/Ah_medicine/status/2132154240613118458) |
| Product presentation | [View slides on X](https://x.com/Ah_medicine/status/2130655935718646125) |
| Builder | [Mustapha Ayodeji (@Ah_medicine)](https://x.com/Ah_medicine) |

## License

MIT

Emoji names and categories come from [emojibase](https://emojibase.dev) (MIT).
