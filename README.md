# Maces

**Lock in with your pals without leaving your chats to check apes.**

Maces brings the WhatsApp and Telegram chats you choose into one workspace with your Solana trading tools. Every token call is pulled out of the chatter, priced and risk-checked the moment it's posted with CoinGecko data, and one tap away from a swap or a leveraged trade you sign with your own wallet. Friends choose to share their portfolios with a chat, so when someone apes into a token that can be frozen, has thin liquidity or a few wallets holding most of it, the chat knows before the next message.

The full write-up is in [docs/WRITEUP.md](docs/WRITEUP.md).

Entry for the CoinGecko × Superteam "Long Tail" hackathon, Trading & Financial Markets track.

- **Live app:** https://maces-production.up.railway.app
- **Judges:** https://maces-production.up.railway.app/judge (read-only demo account, access code below)
- **Demo video:** _link coming_

![Maces workspace design](docs/workspace-design.png)
_The workspace design (Figma, sample data). The live app follows it._

## For judges

1. Open https://maces-production.up.railway.app/judge
2. Type the access code: `JUDGE CODE GOES HERE`
3. You land in the team's demo account, read only. Nothing you do posts anywhere, and every trade links to Solscan so the numbers can be checked.

## What it does

- **Shared portfolios, by permission.** Each person decides which chats see their portfolio, can hide tokens and can pause sharing with one click. Wallet addresses are never shown to friends.
- **Risk on every trade.** Honeypots, freeze or mint authority, thin liquidity, holder concentration, exit risk and copycat names, each with a plain reason (see [Risk rules](#risk-rules)). Unknown is never treated as safe.
- **Calls and pins.** Pin a long or short call into a chat. Price and risk are frozen at the moment of the call, followers are tracked, and calls show on the market chart where they were made.
- **Top callers.** Each chat ranks the last 30 days of calls by how they actually did, losses included. Bots are never ranked.
- **Alerts.** Set a price level ("SOL < $78") and share it with the chat or keep it to yourself. Maces messages your own WhatsApp ("Message yourself"), or your Telegram Saved Messages if you only use Telegram, when it is crossed, when a token you hold moves sharply, or when its risk gets worse.
- **WhatsApp, Telegram or both.** You pick which chats Maces follows (search by name or number). Everything else is ignored and never stored.
- **Telegram trading bots work inside Maces.** Use a bot like BONKbot as in Telegram: its buttons, its command menu, and answers to its questions sent as real replies.
- **Market drawer.** Search any Solana token by name, ticker or address, ranked by liquidity, with chart, volume, holders and GeckoTerminal score.
- **Swap** through Jupiter in a wallet-style box, with rate, slippage, fee, route and a risk warning on the token you receive.
- **Leverage on about 115 markets with Phoenix:** crypto, stocks (NVIDIA, Tesla, Apple, the S&P 500 fund), gold, silver, oil and currencies. Each trade sits in its own isolated account. Jupiter Perps trades (SOL, ETH, BTC) show and can be managed too.
- **Pay a friend** in the chat by name, with no addresses. The receiver chooses the wallet.
- **Your P&L, streaks and a share card** from on-chain trades, with gaps shown as unknown, never guessed.
- **Installable** on phone and desktop, with day and night themes.

## Run it locally

Needs Node 20 or newer and Postgres.

1. Install packages:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill it in. Never commit `.env`.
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

## The workspace

Open the app's address and it walks you through three steps: connect a Solana wallet, link WhatsApp, Telegram or both, choose chats. Then:

- **Left:** the chats you follow, and whether your portfolio is shared (one click to pause).
- **Middle:** the conversation (text, stickers and GIFs), a box to reply, emoji, and GIFs from Giphy when `GIPHY_API_KEY` is set (searches go through the server, so the key is never sent to browsers). Maces adds private notices when someone in the chat buys a token rated Danger or Caution.
- **Right:** the newest member trade with its risk and plain reasons, everyone's shared portfolio (click for holdings, entry, PnL, risk and exit risk), the latest call and your price alerts.
- **Market drawer:** search any Solana token, see its chart, liquidity, volume, holders, GeckoTerminal score and every risk check, then pin a long or short call into the chat or set a price alert ("SOL < $78"). Maces messages you on WhatsApp or Telegram when the level is crossed.

The old plain setup page is gone: its tools are in Settings, under Help & advanced.

## How it works

1. **Sign in with your wallet.** You sign a plain-text message in Phantom. It is not a transaction and costs nothing. The server checks the signature against the wallet's public key (`src/auth/siws.ts`).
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

These thresholds are **Maces' own rules**, not CoinGecko's verdict. CoinGecko supplies the facts; Maces grades them.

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
- Only chats the user chooses to follow are stored, and only as **text** (media becomes "[image]", "[voice note]"). The one exception: small stickers (up to 500 KB) and GIFs (up to 2 MB) are kept for 3 days so they show in the chat, then deleted. Everything else in their WhatsApp or Telegram is ignored.
- Members are matched to Maces users by phone ID or WhatsApp's private LID, so it works in groups that hide phone numbers.
- **Nothing is shared until the owner approves a chat.** "Share with all" covers every chat except excluded ones and groups over 50 members, which still ask first. "Pause" hides you everywhere. Hidden tokens are removed before totals are calculated, so they leave no trace. Friends never see wallet addresses. The rules live in `src/sharing/permissions.ts`.
- Maces sends messages only when the user asks (an invite, or a posting setting that is off by default): one message every 5 to 8 seconds, at most 20 a day.
- **Wallet keys are never stored.** Before any message is saved, Solana private keys (text or byte-list form), Ethereum-style keys and 12 to 24 word secret phrases are replaced with a note. When a Telegram bot deletes a message (for example the private key it showed), Maces deletes its copy too. The code is in `src/chats/secrets.ts`.
- Deleting your account removes everything and unlinks WhatsApp and Telegram.

### Telegram

Telegram works the same way as WhatsApp. Each user signs in with their **own Telegram account** from Maces (scan a QR code from Settings, Devices in Telegram, or type their number and the login code Telegram sends), like Telegram Desktop. Maces is not a bot. A two-step password, if they have one, is passed to Telegram once and never kept. The login is stored encrypted with the same key as WhatsApp's. Groups, channels and direct chats can be followed; only followed chats are stored, as text, and calls, sharing, members, sending, pins, GIFs, stickers and voice notes work as they do for WhatsApp. A WhatsApp / Telegram switch sits over the chat list and in Add chats.

**Telegram bots.** A chat with a bot (BONKbot and other trading bots) can be followed and used as in Telegram: its messages are marked "(bot)", its inline buttons are pressed through Telegram, its quick-reply keyboards and command menu (/start, /buy...) sit over the message box, and when it asks a question Maces quotes it so your answer goes as a real reply, which these bots require. When a bot edits its message, Maces updates too. Bot messages never count as calls, and bots are hidden from shared portfolios. A few rare button types (mini-apps, log-in, payments, games) only work in the Telegram app and show greyed out. To turn it on, set `TELEGRAM_API_ID` and `TELEGRAM_API_HASH` (from my.telegram.org, API development tools); without them the switch stays hidden.

### Calls

When someone posts a Solana token in a followed chat (an address, a DEX Screener, Birdeye, pump.fun or GeckoTerminal link, or a well-known ticker like `$BONK`), Maces records a **call**: the token, who posted it, and its price and risk grade at that moment. Wallet addresses are not calls: Maces checks each address with CoinGecko and ignores anything that is not a token or a pool. At most 3 tokens per message and 20 lookups per chat per hour, so a busy group cannot burn the API budget.

When a member buys that token within 7 days, the trade is linked to the first call of it in that chat ("followed this call"). The chat then shows how the token moved since the call and how each follower is doing. A follow is a member's trade, so it follows the same sharing rules as their portfolio: shown only if they share with that chat, and never for a token they hid. Hidden follows are left out, not counted. The code is in `src/calls/`.

### Alerts

Off until you turn them on. Every 5 minutes Maces checks the holdings of everyone with alerts on, using **one** CoinGecko price call for all tokens together, and token risk refreshed at most every 30 minutes. It sends a message to your own WhatsApp "Message yourself" chat, or to your Telegram Saved Messages if you only linked Telegram, when:

- a token you hold (worth $1 or more) moves at least 15% (you choose 5 to 90%) within 24 hours. The move is then measured again from the new price, so one drop is one alert;
- a token's risk grade gets worse (OK to Caution, or to Danger), with the reasons.

At most 3 alerts per check, through the same slow, capped send queue as everything else (20 messages a day). Alerts never include a wallet address. The code is in `src/alerts/`.

## How CoinGecko API is used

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

Every call is counted per day and endpoint in the database (`GET /api/usage`, also on the setup page).

- **Rate:** at most 400 calls a minute, below the plan's limit.
- **Two priorities.** Requests a person is waiting for (sign-in, Sync now, their own new trade) always go first. Maces' own background work (alerts, call detection, prices on the calls list, history backfill) pauses for the rest of the day once `COINGECKO_DAILY_BUDGET` (default 15,000) is used.
- **Hard stop:** all calls stop at `COINGECKO_TOTAL_BUDGET` (default 480,000 of the 500,000 credits), so a reserve is left for judging day. Saved data still shows; the API answers 503 with a plain message instead of failing.
- **Webhook savings:** a transaction Helius labels as not a swap (transfer, airdrop, staking) skips the trade-list polling and only refreshes balances; signals that arrive while a refresh is waiting join it.
- **Caching:** token risk 30 minutes, call prices 1 minute, one price call for all watched tokens per alert check, nothing fetched for spam tokens.

Data by CoinGecko.

## How Solana is used

- Users prove wallet ownership by signing a message (Sign-In With Solana).
- Helius watches linked wallets on mainnet and signals each new transaction. Maces reads swaps from those transactions when CoinGecko does not list them, and uses the Helius history API to fill in past swaps.
- Every trade, holding and PnL figure comes from on-chain Solana activity, priced from real Solana DEX pools.
- **Leveraged trading with Phoenix.** About 115 markets (crypto, stocks, commodities, currencies) in a searchable picker showing each market's top leverage. The leverage slider turns green to yellow to red with a plain warning of how big a move against you closes the trade, and asks again above 20x. Each trade gets its own isolated Phoenix account; the first trade sets up the Phoenix account with one signature inside Maces. Maces builds each transaction for the user's own wallet with the Phoenix SDK, simulates it on Solana, and sends it only if every step that moves money is exactly what it built, for that person, once, within two minutes. Money left after closing moves back to the wallet in one tap. The code is in `src/perps/phoenix.ts` and `src/routes/phoenix.ts`.
- **Leveraged trading with Jupiter Perps.** On the SOL, ETH and BTC token pages, the Trade tab opens a long or short with leverage, paid in USDC or the coin itself, with an optional take profit and stop loss. Open trades show in a Leveraged trades card, where you can close all or part, set, move or cancel take profit and stop loss, and add or take out collateral. Jupiter's Perps API builds each transaction for the user's own wallet; the wallet signs it in the browser; Maces checks the signed transaction is byte for byte the one Jupiter built for that person, sends it once, and never holds keys or funds. In shared portfolios friends see only the market, side, leverage and percent, never dollar sizes. `PERPS=off` turns it off; `PERPS_API_URL` overrides the API address.
- **Send and request tokens in a chat, with no addresses.** Pick a person in the chat, a token and an amount; Maces builds a plain Solana transfer, your wallet signs it, and Maces sends it only if it is byte for byte the one it built. The person receiving decides where it lands: each wallet has a "Can receive payments" switch, and a switched-off (for example compromised) wallet is never paid. With one receiving wallet or a default, a send goes straight there; with several, they pick one first, then you tap Pay now. A request posts a card anyone in the chat on Maces can pay; requests and waiting sends expire after 24 hours. The token's risk grade shows before you confirm. Payments go through `SOLANA_RPC_URL` (default: Helius when `HELIUS_API_KEY` is set); `PAYMENTS=off` turns it off. Note: a transfer is public on Solana, so the sender can look up the receiving wallet on an explorer.

## License

MIT

Emoji names and categories come from [emojibase](https://emojibase.dev) (MIT).
