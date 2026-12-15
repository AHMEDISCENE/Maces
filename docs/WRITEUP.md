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
- Pick which chats Maces follows. Everything else is ignored and never stored.
- Read and reply as normal, with emoji, stickers, GIFs and voice notes.
- Find a chat by typing its name or number above the chat list, and search any chat's messages from its menu: tap a result to jump straight to it.
- **Telegram trading bots work inside Maces.** Open your chat with a trading bot like BONKbot and use it as you would in Telegram: press its Buy and Sell buttons, tap its command menu (/start, /buy, /positions), and answer its questions ("How much SOL?"). Maces sends your answer as a proper reply, so the bot accepts it. When the bot updates a message after you tap a button, Maces updates too.

Organize chats into folders or forward a message to another chat with an optional note. For example, you can send a call to your trading group and ask what they think of the liquidity.

### Calls, out of the noise

- Maces can recognize contract addresses, supported trading links and known $TICKER symbols in followed chats. Pin a Buy, Sell, Long or Short call to track it.
- Pinned calls stay visible above the conversation with their entry and current prices.
- Pin your own long or short call from the market view. Price and risk are locked in when you pin, so nobody can edit history.
- When a friend buys a called token within 7 days, Maces links the trade to the call, so you see how the people who followed it did.
- **Top callers** ranks the last 30 days of calls in each chat by how they actually did. Losses count as much as wins. Bots are never ranked, so buy bots and contract bots can't flood the board.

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

**Check developer and top 10 sales** looks for sales in a 24-hour sample. It includes wallets seen among the top ten holders in the 24 hours before a sale. An empty sample cannot rule out sales.

### Explore and compare tokens

Browse **Trending**, **New**, **Gainers** or **Volume**. Filter by liquidity, volume or pool age. Star up to 30 tokens to keep a watchlist in this browser.

Select up to three tokens to compare their percentage moves over a day or a week. The shared scale makes it possible to compare tokens with very different prices. Check liquidity, trading volume, buys and sells alongside the chart. **Pool age** tells you how long that market has existed. **Coin age**, when available, helps distinguish a new token from an older one trading in a new pool.

Open a token to copy its contract address or inspect it on GeckoTerminal, DexScreener or Solscan.

### Market and swap

- Search any Solana token by name, ticker or contract, ranked by liquidity. See its chart (1H, 4H, 1D, 1W), volume, holders, GeckoTerminal score, every risk check, and the calls made on it, marked on the chart.
- Swap through **Jupiter** in a wallet-style box: pay with coins you hold, use Half or Max, and see the rate, price against the market, slippage, fee and route before you sign. If the token you're buying has risks, the warning sits right there.

**Trade plans and recurring buys.** Set staged take-profit and stop-loss orders or use **Spread it** to schedule smaller purchases with SOL or USDC. Live execution is unverified. Orders can go unfilled, and funds held in Jupiter’s vault may be absent from wallet totals.

### Trade with leverage: crypto, stocks, gold and more

- Phoenix markets include crypto, stocks, commodities and currencies. Availability and leverage limits vary by market.
- Each market shows its top leverage (for example BTC 40x, NVIDIA 20x, gold 25x).
- The leverage slider turns from green to yellow to red, tells you in plain words how big a move against you would close the trade, and asks you to confirm again above 20x.
- Before you sign, you see the trade size, price, fee and how much comes out of your wallet.
- Every trade sits in its own isolated account, so one trade going wrong can't touch the others.
- Your first trade sets up your Phoenix account with one signature, inside Maces. No invite code, no leaving the app.
- Close from your list of open trades, then move what's left back to your wallet in one tap.
- Trades on **Jupiter Perps** (SOL, ETH, BTC) also show up and can be managed: close, take profit, stop loss and collateral.

### Shared portfolios, only with permission

- You choose which chats can see your portfolio. Hide any token, or pause sharing in one tap.
- Friends see your holdings, P&L and risk, but never your wallet address. Leveraged trades show only the market, side, leverage and percentage, never the dollar size.
- Link more than one wallet and they add up to one portfolio.

### Profile rings

If you mentor a trader, you might want to follow their portfolio. In a group chat, you might care more about the group’s calls. Choose a default under **Settings → Look → Profile rings**, or long-press a direct chat and select **Ring preference** for that person.

- **Smart** shows the estimated 24-hour change in a shared portfolio when available and falls back to calls.
- **Calls** shows how active calls are performing.
- **Portfolio** shows the shared 24-hour change. If it’s unavailable, the photo stays plain.

The solid arc shows the size of the move. Changes within ±10% appear orange, larger gains green and larger losses red. Tap the photo for a token breakdown. Calls and portfolio returns stay separate, and your display preference never grants access to someone’s holdings.

### Your P&L

- Profit and loss, average buy price and green-day streaks come from your real on-chain trades. Anything Maces can't price is shown as unknown, never guessed.
- A shareable P&L card shows your multiples, never dollar amounts.

### Pay a friend in the chat

Send or request tokens from someone in the chat by name, with no addresses to copy. The person receiving chooses which of their wallets gets it. Requests expire after 24 hours.

### Alerts

- Set price levels ("SOL < $78") and keep them to yourself or share them with the chat.
- Get told when a coin you hold or a call you follow moves sharply, or when its risk gets worse.
- Alerts arrive in your own WhatsApp ("Message yourself"), or in your Telegram Saved Messages if you only use Telegram.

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

## Safe by design

- **Your keys, your funds.** Every transaction is built for your own wallet, checked on Solana first, and signed by you. Maces sends it only if it's exactly what was built, for you, once, within two minutes.
- **Only the chats you pick.** Messages are stored as text. WhatsApp and Telegram logins are stored encrypted.
- **Private keys are never stored.** If a bot shows your wallet's private key or a secret phrase, Maces hides it. When the bot deletes that message in Telegram, Maces deletes its copy too.
- **Nothing is shared until you say so.** Big groups always ask first.
- **Maces doesn't post for you.** It only sends what you send or ask for, and slowly, to keep your accounts safe.
- No analytics and no tracking cookies.

---

## How to get started

1. **Sign in with your Solana wallet.** You sign a message, which is free and isn't a transaction. On a phone, tap Phantom or Solflare and the app brings you back signed in.
2. **Link WhatsApp, Telegram or both.** WhatsApp: scan a QR code or enter a code with your phone number. Telegram: scan a QR code, or enter the code Telegram sends you, plus your two-step password if you use one.
3. **Choose the chats to follow** and decide what to share with each.

Then lock in with your group. Friends who opt in share trades, positions and P&L, with wallet addresses kept out of view. Hide tokens or pause sharing whenever you like.

**Good to know:** Maces is free, Solana only, and trades with real money on mainnet. Leverage needs USDC and a little SOL; start small. Risk checks are information, not a guarantee. Nothing in Maces is financial advice.

## Media & Resources

- [Motion graphics promo on X](https://x.com/Ah_medicine/status/2132154240613118458)
- [Product presentation slides on X](https://x.com/Ah_medicine/status/2130655935718646125)
- [Mustapha Ayodeji (@Ah_medicine)](https://x.com/Ah_medicine)
- [Screenshots and mobile walkthrough](../README.md#maces-in-action) · [Local setup](../README.md#run-it-locally)
