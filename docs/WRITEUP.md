# Maces: Everything, everywhere, all at once, in one place.

**[Watch the official 3-minute submission video on X](https://x.com/Ah_medicine/status/2132911750341148847)** · [Open Maces](https://maces-production.up.railway.app/) · [Full walkthrough on YouTube](https://youtu.be/i95H74AILT4)

CoinGecko × Superteam Long Tail Hackathon · [Trading & Financial Markets Track](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data/)

**[Judge View](https://maces-production.up.railway.app/judge)** opens in read-only mode. Enter the code from **“Anything Else”** in the hackathon submission. We keep it out of this public repository as a privacy precaution.

## A quick tour for judges

Open a chat and select **Overview → Calls**. Pick a pinned call, compare its entry price with the current price, then open the chart to see where the call landed. In **Explore**, select two or three tokens to compare their returns and liquidity. Open an individual token to inspect its risk checks.

## Why we built Maces

Say a friend drops a memecoin call at $0.010. You copy the contract address, check the token and open the swap app. It's already at $0.012. **That's a 20% move in three steps.** And when memes, side conversations and hundreds of notifications bury the original call, you end up scrolling through messages you'd rather skip just to find the trade you came for.

That's the long tail of trading: small Solana tokens that move fast, often with thin liquidity and copycat names, called in group chats long before any big app lists them. It's where a few minutes and one bad contract cost the most.

You could move everyone to a Web3 messaging app, but you already have an app you check every day. So Maces comes to it. It brings the WhatsApp and Telegram chats you choose to follow into one workspace with your Solana trading tools. Pin a call to track its performance, review the available risk checks and sign any trade with your own wallet.

**Lock in with your pals without leaving your chats to check apes.**

---

## Features

### Your chats, the ones you choose

- Link **WhatsApp**, **Telegram** or both. WhatsApp links as a device, like WhatsApp Web. Telegram signs in as your own account, like Telegram Desktop. You can add the other one later.
- Pick which chats Maces follows. Maces saves messages from the chats you follow.
- Read and reply as normal, with emoji, stickers, GIFs and voice notes.
- Find a chat by typing its name or number above the chat list, and search any chat's messages from its menu: tap a result to jump straight to it.
- **Telegram trading bots work inside Maces.** Open your chat with a trading bot like BONKbot and use it as you would in Telegram: press its Buy and Sell buttons, tap its command menu (/start, /buy, /positions), and answer its questions ("How much SOL?"). Maces sends your answer as a proper reply, so the bot accepts it. When the bot updates a message after you tap a button, Maces updates too.

Type `$` and at least two letters to search for a token. Choose a result to include its ticker and contract in one message. Use the smiley for quick reactions or search for an emoji. On desktop, double-click a message to like it.

Organize chats into folders or forward a message to another chat with an optional note. For example, you can send a call to your trading group and ask what they think of the liquidity.

### Calls, out of the noise

- Maces detects Solana contracts, well-known tickers and links from DEX Screener, Birdeye, pump.fun and GeckoTerminal. It records the caller, price and risk grade when it identifies a call.
- Pinned calls stay visible above the conversation with their entry and current prices.
- Pin a Buy, Sell, Long or Short call. Use the arrow beside **Pin call** to include more chats. Turn off **Offer to buy after pinning** in Trading settings if you prefer to review calls first.
- When someone buys within seven days, Maces links the purchase to the first call for that token in the chat. Sharing permissions control what other members see.
- **Top callers** ranks the last 30 days or a past month with calls. Losses count and bots are excluded.

### From a message to a chart

A week later, someone asks, “Who called this first?” In **Overview**, the chat’s pinned calls show the caller, entry, current price and change since each call. Open the token chart to compare the timing of calls with price moves and alert levels. Switch between Calls, Trades, Portfolio, Alerts and Notes without losing the conversation.

### Risk checks before you ape

Open a token to see which checks have results and which are still unknown.

- **Can you sell it?** Honeypot checks, and whether the creator can freeze your tokens.
- **Can they print more?** Mint authority.
- **Is it real?** Copycat names that borrow a known token's name with a different contract, and hidden characters in names.
- **Can you get out?** Liquidity, and how big your position is against it.
- **Who holds it?** How much the top 10 wallets own.
- **Is the price fresh?** Stale prices are flagged.

Unknown is never shown as safe. Real USDC and USDT are recognised, so their issuer controls show as facts, not warnings.

When a shared trade is rated Caution or Danger, you can see a private notice in the chat. Missing checks appear as **Not checked**.

**Check developer and top 10 sales** looks for sales in a 24-hour sample. It includes wallets seen among the top ten holders in the 24 hours before a sale. An empty sample cannot rule out sales.

### Explore and compare tokens

Browse **Trending**, **New**, **Gainers** or **Volume**. Filter by liquidity, volume or pool age. Star up to 30 tokens to keep a watchlist in this browser.

The visible terminal refreshes every 30 seconds. Use **Compact** to keep the chat in view or switch to the full sortable table. Choose a time window where available, from five minutes to 24 hours. Tap a token on mobile to open its chart, watch it, copy the contract, pin a call, set an alert or start a purchase.

Select up to three tokens to compare their percentage moves over a day or a week. The shared scale makes it possible to compare tokens with very different prices. Check liquidity, trading volume, buys and sells alongside the chart. **Pool age** tells you how long that market has existed. **Coin age**, when available, helps distinguish a new token from an older one trading in a new pool.

Open a token to copy its contract address or inspect it on GeckoTerminal, DexScreener or Solscan.

### Market and swap

- Search any Solana token by name, ticker or contract, ranked by liquidity. See its chart (1H, 4H, 1D, 1W), volume, holders, GeckoTerminal score, every risk check, and the calls made on it, marked on the chart.
- Swap through **Jupiter** in a wallet-style box: pay with coins you hold, use Half or Max, and see the rate, price against the market, slippage, fee and route before you sign. If the token you're buying has risks, the warning sits right there.

**Compare routes** lets you choose among up to three Jupiter quotes. **Cost by size** compares quotes for $100, $1,000 and $10,000 against CoinGecko prices. A bigger gap on the larger order can help you spot thin liquidity.

### Trade plans and recurring buys

A Buy, Long or Short call can carry a plan. Choose **Follow plan**, **Edit plan** or trade without it. For a Solana spot purchase, split take profit into up to four steps and stop loss into up to three. Schedule extra buys on dips or rises, then review **Update targets** if your average entry changes. Open **Your plan** on the token page to review orders or stop the plan.

On Ethereum, Base and BNB Chain, each signed CoW limit order expires after 24 hours. Targets stay fixed to the chosen reference price. Downside levels and upward buy triggers send alerts only. Fills are never guaranteed.

**Spread it** divides a SOL or USDC purchase into 2 to 100 parts. For example, a $100 budget can fund ten daily $10 purchases. Other intervals are hourly, every four hours or weekly. Each scheduled part or Jupiter trigger order needs at least $10.

Live execution is unverified. Orders can go unfilled, and funds held in Jupiter’s vault may be absent from wallet totals.

### Trade with leverage: crypto, stocks, gold and more

- Phoenix markets include crypto, stocks, commodities and currencies. Availability and leverage limits vary by market.
- The market picker shows current leverage limits. Phoenix exit steps use the gain or loss on your margin. Review the trigger prices before applying them to an open trade.
- The leverage slider turns from green to yellow to red, tells you in plain words how big a move against you would close the trade, and asks you to confirm again above 20x.
- Before you sign, you see the trade size, price, fee and how much comes out of your wallet.
- Every trade sits in its own isolated account, so one trade going wrong can't touch the others.
- Your first trade sets up your Phoenix account with one signature, inside Maces. No invite code, no leaving the app.
- Close from your list of open trades, then move what's left back to your wallet in one tap.
- Trades on **Jupiter Perps** (SOL, ETH, BTC) also show up and can be managed: close, take profit, stop loss and collateral.

### Shared portfolios, only with permission

- You choose which chats can see your portfolio. Hide any token, or pause sharing in one tap.
- Approved viewers can see the total dollar value of visible holdings, individual coin values, returns and risk. Shared portfolios omit wallet addresses. Leveraged positions show market, side, leverage and percentage change without the dollar size.
- Link more than one wallet and they add up to one portfolio.

With **Share with all**, you can exclude individual chats. Groups above the size limit (50 members by default) still need approval. Hidden coins are excluded from shared totals. An empty shared wallet is marked as shared. You can ask a friend to share, then choose a preset period or custom dates to review their P&L.

### Profile rings

If you mentor a trader, you might want to follow their portfolio. In a group chat, you might care more about the group’s calls. Choose a default under **Settings → Look → Profile rings**, or long-press a direct chat and select **Ring preference** for that person.

- **Smart** shows the estimated 24-hour change in a shared portfolio when available and falls back to calls.
- **Calls** shows how active calls are performing.
- **Portfolio** shows the shared 24-hour change. If it’s unavailable, the photo stays plain.

The solid arc shows the size of the move. Changes within ±10% appear orange, larger gains green and larger losses red. Tap the photo for a token breakdown. Calls and portfolio returns stay separate, and your display preference never grants access to someone’s holdings.

### Your P&L

Choose **Your portfolio** in Overview to see combined value, daily change and gain since entry. Check how much of your money sits in one coin or in higher-risk tokens. Filter by gains, losses, risk or holdings under $1. Compare wallets, or see how your gain since entry compares with friends who share with you.

Select a date range for the P&L chart, streaks, win rate and biggest win. In **Call history**, switch between All, Mine, Taken and Friends. Taken shows calls you bought after. Ended calls use the price at expiry. Trade history totals your buys and sells for the period.

- Profit and loss, average buy price and green-day streaks come from your real on-chain trades. Anything Maces can't price is shown as unknown, never guessed.
- A shareable P&L card shows your multiples, never dollar amounts.

### Pay a friend in the chat

Send by name or post a request card that another Maces member in the chat can pay. Enable receiving on the wallet you want to use. If the recipient needs to choose a wallet, wait for their choice before selecting **Pay now**. Review the token risk before confirming. Requests and pending sends expire after 24 hours. Transfers are public on Solana, so a sender can look up the receiving address.

### Alerts

- Set price levels ("SOL < $78") and keep them to yourself or share them with the chat.
- Set a 24-hour move threshold from 5% to 90% for eligible holdings (15% by default). You can also receive worsening risk grades and sampled developer or top-holder sales. A separate one-time alert can warn you if your own call moves 70% against its direction.
- Alerts arrive in your own WhatsApp ("Message yourself"), or in your Telegram Saved Messages if you only use Telegram.

For a pinned call or a coin you add yourself, set a percentage move above or below the starting price. Personal chat alerts share a daily limit of 20 outgoing messages. For device notifications, open **Settings → Notifications → On this device**. Enable messages, calls, price alerts or payments separately. Hide message text on the lock screen and use **Send a test**. On supported devices, **Reply** opens the conversation and **Buy** opens a quote. On iPhone, add Maces to the Home Screen first.

### Works like an app

- Install it from the browser to your phone or computer. Once installed it opens from a saved copy, so it starts fast even on slow mobile data.
- Sign in on a phone from Chrome or Safari with the Phantom or Solflare app: the wallet opens, you approve, and it sends you back to Maces signed in.
- Choose Blue Hour, Pistachio or After Hours on phone or desktop.

### Home screen widgets

Follow a call after you close the chat. On Android, **Chat calls** shows performance for up to three chats. **Charts** tracks up to three pinned tokens. **Chats** gives you up to five conversation shortcuts, and **Price alerts** follows alerts you already set. You can also choose Overview, Portfolio, Spotlight or Watchlist.

In **Settings → Widgets**, choose what to display and download the Android test APK. Enter the single-use code in the companion app within five minutes. Pairing is read-only and unavailable in Judge View. Anyone who sees your home screen can see the details you enable.

For iPhone, the [companion project](../mobile/README.md) includes small, medium and large WidgetKit layouts for iOS 17 and later. Building it requires Xcode.

---

## How Solana is used

Sign a message to prove wallet ownership. Link additional Solana wallets in **Settings → Accounts**, name them and choose where to receive payments. Maces uses on-chain activity to track holdings and trades. Jupiter routes swaps, Phoenix supports leveraged positions and your wallet authorizes transactions. Helius supplies wallet activity and transaction history to help fill gaps in trade data.

## Powered by CoinGecko

Maces uses [CoinGecko API](https://www.coingecko.com/en/api) and GeckoTerminal on-chain data to price calls, chart what happened next and check the market behind each token. Maces calculates returns and caller rankings from those prices and the calls recorded in each chat.

- **Wallet balances, trades and P&L** for portfolios and streaks.
- **Token info** (honeypot, freeze and mint authority, holder spread, GeckoTerminal score) for the risk checks.
- **Live token prices**, up to 100 tokens in one request, for portfolios and alerts.
- **Pools and candles** for charts, for turning a pool link in a chat into its token, and for pricing a swap at the exact minute it happened.
- **Search** for the market view, ranked by liquidity.

Maces uses CoinGecko carefully:

- What you're waiting for goes first. Background work like alerts and call spotting pauses once the day's budget is used, and saved data still shows.
- Maces batches token price requests and caches risk checks so repeated mentions can reuse recent results.
- Money is calculated in exact decimals, and unrealised P&L is worked out from what you actually still hold.

---

## Privacy and wallet controls

- **Wallet approval.** You authorize transactions in your wallet. Review the amounts and fees before signing. Approved orders can execute later, and funds may sit in a protocol vault while orders are open.
- **Only the chats you pick.** Maces stores messages from followed chats and encrypts linked messaging sessions. Supported WhatsApp media can be cached for three days. Stickers you save remain until you remove them.
- **Sensitive messages.** Maces masks recognized private keys and recovery phrases before saving messages. Never send these in chat. When Telegram reports a deleted bot message, Maces removes its copy.
- **Portfolio access is optional.** Groups above your size limit require explicit approval.
- **Maces doesn't post for you.** It only sends what you send or ask for, and slowly, to keep your accounts safe.
- No analytics and no tracking cookies.

---

## How to get started

1. **Sign in with your Solana wallet.** You sign a message, which is free and isn't a transaction. On a phone, tap Phantom or Solflare and the app brings you back signed in.
2. **Link WhatsApp, Telegram or both.** WhatsApp: scan a QR code or enter a code with your phone number. Telegram: scan a QR code, or enter the code Telegram sends you, plus your two-step password if you use one.
3. **Choose the chats to follow** and decide what to share with each.

Then lock in with your group. Friends who opt in share trades, positions and P&L, with wallet addresses kept out of view. Hide tokens or pause sharing whenever you like.

**Good to know:** Maces is free, Solana only, and trades with real money on mainnet. Leverage needs USDC and a little SOL; start small. Risk checks are information, not a guarantee. Nothing in Maces is financial advice.

To change your sign-in wallet, add another one before removing the old one. Also remove Maces from **Connected apps** in the wallet app to disconnect it there. **Delete my account** removes your Maces data and unlinks WhatsApp and Telegram. Public blockchain records remain on Solana.

## Coming next

These items are planned and have no confirmed release dates.

- **Networks and markets** include trading on Hyperliquid, Bitcoin and Ordinals.
- **Chats and discovery** include Discord and chat summaries.
- **Trading and reporting** include exporting trade history for taxes.

## Media & Resources

- [Motion graphics promo on X](https://x.com/Ah_medicine/status/2132154240613118458)
- [Product presentation slides on X](https://x.com/Ah_medicine/status/2130655935718646125)
- [Mustapha Ayodeji (@Ah_medicine)](https://x.com/Ah_medicine)
- [Screenshots and mobile walkthrough](../README.md#maces-in-action) · [Local setup](../README.md#run-it-locally)
