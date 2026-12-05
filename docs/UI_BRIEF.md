# Maces: UI and product brief

This document describes the product, its users, its screens and the information each screen must show. It is a reference for anyone designing the interface. All names and numbers in it are sample data.

---

## 1. What Maces is

Maces is a desktop web workspace that sits beside your WhatsApp conversations. It shows the Solana crypto portfolios of the people you are talking to, with their permission, and updates live when they buy or sell.

- People keep chatting in WhatsApp as normal. Maces does not replace the chat app.
- Portfolios come from linked Solana wallets, so they are real and verified. Nobody types in their holdings.
- Prices, charts and risk data come from CoinGecko.
- Every token and every position carries a visible risk rating. **Risk is the headline feature.**

Built for the CoinGecko x Superteam "Long Tail" hackathon, Trading & Financial Markets track. The judges' lens: "are the numbers right, and is the risk handled?"

## 2. Who uses it

| User | Situation |
|---|---|
| **Peers** (main use case) | A group of friends who trade together on WhatsApp and want to see each other's buys and sells live, in a group chat or a one-on-one chat |
| **Managers** | Someone trading on behalf of others. Clients watch the wallet holding their money; the manager sees every client at a glance |
| **Mentors** | Someone advising mentees, watching their portfolios and calls without touching their money |

Users are crypto traders, mostly young, used to WhatsApp, fast-moving markets and small "long tail" tokens with thin liquidity.

## 3. Platform and layout

- **Desktop web app**, designed for a 1440 x 900 screen.
- **Three columns:**

| Column | Width | Contents |
|---|---|---|
| **Left** | about 260 px | The chats the user follows (not their whole WhatsApp inbox) |
| **Centre** | flexible | Portfolios, alerts, calls and price alerts for the selected chat |
| **Right** | about 360 px | The conversation itself, text only |

- A **top bar** with the product name, the selected chat's name, member count and platform.
- A **market drawer** that slides out over the centre column (see section 8).
- Selecting a different chat on the left updates both the centre and the right column.

## 4. Left column: followed chats

Each chat row shows:
- Chat name (for example "Lagos Degens" or "James")
- Type: group (with member count) or one-on-one
- An alert dot: red for a danger alert, amber for an approaching price alert, none when quiet
- The selected chat is clearly highlighted

At the bottom: the user's sharing status, **"Sharing: ON"**, with a **Pause** control. When paused, the status changes to "Sharing paused" and should be very visible, because nobody can see the user's portfolio while paused.

## 5. Centre column: the selected chat

### 5.1 Live buy and sell alerts
A strip at the top for the newest alert. Example:

> **DANGER** · Ada bought 2.1M ZBRS · $210 · 12s ago
> Freeze authority active · top 10 hold 81% · pool $1,598

Each alert shows: who, bought or sold, token, amount, USD value, how long ago, and the token's risk level with **the reasons** in plain words. Older alerts can stack as a feed.

### 5.2 Members' portfolios
A table or list of everyone in the chat who shares with the user:

| Field | Example |
|---|---|
| Name | Kunle (you), James, Ada, Tobi |
| Total value | $4,820 |
| PnL | +6.2% or −3.4% |
| Risk summary | "OK", "54% in BONK" (concentration), "31% danger-rated" |

Clicking a member opens their holdings:
- Token name, symbol and **contract address** (always visible, because fake tokens copy real names)
- Amount, value, average entry price, PnL
- Risk badge with reasons
- Exit risk, for example "your 40k BONK is 3% of the pool"

Members who have not shared, or have not signed up, appear with an invite state, not a portfolio.

### 5.3 Pinned calls
A call is a public prediction made in the chat, for example **LONG SOL**.

Shows: direction and token, who made it, the price when it was made, when, a small price chart since then, the result so far (+2.1%), and the risk level at the moment of the call.

Special state: **"James followed this call · bought 3.2 SOL, 4 min later"**, when a member actually buys the called token afterwards. This is a key moment in the product.

A call cannot be edited after it is made. It can be closed, which locks the result.

### 5.4 Price alerts
Example: **SOL < $78**, now $80.95, 3.8% away.

- Can be set on a token, on someone's position ("James's BONK down 20%") or on a call
- Private, or shared with the whole chat
- States: watching, **amber** (within 5% of the level, "getting close"), **red** (level crossed), cleared
- A progress indicator showing how close the price is to the level

### 5.5 Footer
**"Data by CoinGecko · prices fetched 14s ago"**. Attribution is required wherever CoinGecko data appears, and the fetched time must always be visible.

## 6. Right column: the conversation

- Messages with sender name and text. Own messages visually distinct.
- **Text only.** Images, voice notes and stickers appear as placeholders like "[image]" or "[voice note]".
- An **"Open in WhatsApp"** link at the top.
- A message input at the bottom.
- System notices from Maces can appear in the flow, for example "⚠ Ada's buy is rated DANGER".
- Note: only messages since the user connected are shown. Empty state: "Messages since you connected will appear here."

## 7. Risk: the visual language

Three levels: **OK**, **Caution (amber)**, **Danger (red)**. Every badge shows its reasons, never just a colour.

| Check | Caution | Danger |
|---|---|---|
| Honeypot (can buy but cannot sell) | | Yes |
| Creator can freeze holders' tokens | | Yes |
| Creator can create more tokens | Yes | |
| Top 10 wallets own | over 50% | over 80% |
| Money in the trading pool | under $50,000 | under $10,000 |
| Position as % of the pool (hard to exit) | over 1% | over 5% |
| One token as % of a portfolio | over 40% | over 70% |
| Price last updated | over 5 minutes | no price |

A check can also be **"not checked"** when the data is unknown. This must look different from both safe and dangerous.

Design principle: **red and amber are reserved for risk.** Ordinary gains and losses should not compete with risk colours, so the danger signal is always the loudest thing on screen.

## 8. Market drawer

A panel that slides out over the centre column, not tied to anyone's portfolio.

- Search by name, ticker or contract address. Results ranked by real listing and liquidity, each showing its contract address (many fake tokens share names like "SOL" or "USDC").
- Selected token shows: price, 24h change, candle chart, liquidity, 24h volume, full risk breakdown, CoinGecko attribution and fetched time.
- Actions: **Pin call** (long or short, optional note) and **Set price alert**.
- Tokenized stocks (for example Apple xStock, AAPLX) appear here too, labelled **"token price"**, not the stock market price.

## 9. Other screens

| Screen | Contents |
|---|---|
| **Onboarding** | Sign in, connect a Solana wallet (Phantom) and sign a message to prove ownership, connect WhatsApp by scanning a QR code, choose which chats to follow |
| **Sharing approval prompt** | "Share your portfolio with *Lagos Degens* (5 members)? Allow / Not now" |
| **Sharing settings** | Share with all chats (on or off, with a warning), excluded chats, large-group limit, hidden tokens, post alerts into chats (off by default), Pause sharing |
| **Invite** | Link sent through the chat so a friend can join and be matched |
| **Judge view** | Read-only login for hackathon judges, same workspace with real demo data |

## 10. States to design

- **Loading** prices and portfolios
- **Stale price** (older than 5 minutes): flagged, never hidden
- **Missing price** (brand-new token): "price unavailable" or "entry unknown"
- **Sharing paused**
- **Member not signed up** (invite state)
- **WhatsApp disconnected** (reconnect prompt)
- **Empty chat list** (first use)

## 11. Rules the interface must follow

- Never show a user's wallet address to other people.
- Always show token contract addresses.
- Never make token names clickable links (scam tokens put links in their names).
- Never call data "real-time". Show when it was fetched.
- "Not financial advice" notice on calls.
- CoinGecko attribution wherever its data appears.
- Hidden tokens are left out of the totals other people see.

## 12. Design direction (options under consideration)

| Option | Description |
|---|---|
| **A. Trading terminal** | Dark background, monospaced numbers, green and red. Familiar but common among crypto tools |
| **B. Swiss editorial** | Light warm background, strict grid, large bold numbers, black type, one accent colour, red and amber only for risk. Feels like a financial newspaper |
| **C. Brutalist** | Thick black borders, heavy type, bright lime accent, hard shadows. Memorable, but denser to read |

Current recommendation: **B**, because it makes risk the most visible thing on the screen.

General principles: strong graphic design over generic dashboard looks; bold, intentional contrast; numbers large and easy to compare; clarity over decoration, because the track is judged on whether the numbers are right.

## 13. Sample content for designs

Chats: Lagos Degens (group, 5), James (one-on-one), Ada (one-on-one), Weekend Calls (group, 3).
Members: Kunle (you) $4,820 +6.2% OK · James $2,140 −3.4% "54% in BONK" · Ada $1,310 +18.9% "31% danger-rated" · Tobi $880 +1.1% OK.
Call: LONG SOL by Kunle at $82.40, 2h ago, +2.1%, James followed 4 min later.
Price alert: SOL < $78, now $80.95, amber.
Buy alert: Ada bought 2.1M ZBRS, $210, danger (freeze authority active, top 10 hold 81%, pool $1,598).
Messages: "SOL looking heavy today" (James), "Pinned a long on SOL, check it" (You), "just aped something new 👀" (Ada), "Ada bro, freeze authority is on 😭" (Tobi).

All of the above is sample data, for design work only.
