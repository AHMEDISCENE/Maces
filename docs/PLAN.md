# Long Tail hackathon: product plan (working reference)

> **Historical draft.** Initial plan from 5 December 2026. See the [Official three-minute submission](https://x.com/Ah_medicine/status/2132911750341148847) and the [current product guide](WRITEUP.md).

Last updated: 5 Dec 2026. Status: planning complete, build starting.
Hackathon: CoinGecko x Superteam "Long Tail", **Trading & Financial Markets track (decided)**.
Deadline: **15 Dec 2026, 23:59:59 UTC** (verified on the official listing).

---

## 1. The idea in one line

Shared, permission-based portfolio monitoring that sits next to the conversations you already have on WhatsApp and Telegram. You see what your peers, clients or mentees are buying and selling, priced live by CoinGecko, **with the risk of every token and position visible**, without leaving the chat.

## 2. Who it is for

| Relationship | What they get |
|---|---|
| **Peers** ("me and my boys") | See each other's buys and sells live, in a group or a one-on-one chat |
| **Managed accounts** | The client watches the wallet holding their money: transparency by default. The manager sees all clients at a glance |
| **Advisers and mentors** | Monitor a mentee's portfolio and track record without touching their money |

Hackathon focus: **peers**, shown in both a group and a one-on-one chat. Managed accounts and mentoring are on the roadmap.

## 3. Decisions made

| Area | Decision |
|---|---|
| Track | **Trading & Financial Markets**, with **risk as a headline feature** (see section 5a) |
| Core premise | Active monitoring of buys **and** sells |
| Visibility | Visible by default, user can hide specific tokens |
| Sharing approval | **One chat or person at a time** by default: the first time a user is in a followed chat, one prompt ("Share your portfolio with *Lagos Degens* (5 members)? Allow / Not now"). After approval, everything in that chat is visible by default |
| Share with all | **Optional setting** that approves every current and future chat at once. Users can still exclude specific chats. Safeguard: groups above a size limit (suggested 50 members) still ask first. Turning it on shows a clear warning |
| Revoking | Un-sharing stops visibility from that moment. Alerts already posted into a chat stay there, and the app says so |
| Wallet addresses | Never shown to viewers. Hiding works inside the app only, and we say so |
| Chats | Linked sessions, **no bots**. WhatsApp via Baileys (QR scan in the browser). Telegram via the user API (GramJS: phone number and code, no Premium needed) |
| Chat in the hackathon | **WhatsApp only.** Telegram moved to the roadmap (scope cut, see section 14). The chat connector stays shared so Telegram plugs in later |
| Who connects a chat | Only people who want the workspace view. Friends just sign up, link a wallet, and get matched |
| Posting into chats | Per-user setting, **off by default**. Applies to buy alerts and calls |
| Portfolio data | Linked Solana wallets (read-only, ownership proven by signing a message). Nothing typed in by hand |
| Price alerts | **In the demo.** Set an alert on any token, on a person's position, or on a call. Types: price above or below a level (e.g. SOL below $40), or a position down X% from entry. **Amber** when within 5% of the level, **red** when crossed. Private by default; can be set as a shared alert for a chat so everyone in it sees it in the workspace. Posting the alert into the chat uses the same posting setting (off by default) |
| Calls | **In the demo.** Pin a call in a chat: token, pool, long or short, CoinGecko price with timestamp, optional note. Cannot be edited after saving, can be closed. Shows "James followed this call" when a member buys after it |
| Market drawer | Slide-out panel to search any token by name, ticker or contract address, with chart, liquidity and volume. Not tied to anyone's portfolio |
| Chains | **Solana only for wallets.** Market drawer and calls cover anything CoinGecko lists (section 9) |
| Networks | Build on devnet where possible, record the demo on mainnet with small amounts (about $15 to $20 total, 2 or 3 fresh wallets) |
| Demo video | Shows both a group chat and a one-on-one chat |
| Stack | TypeScript everywhere. Vite + React + Tailwind front end, Node + Fastify back end, Postgres, Socket.IO, TradingView Lightweight Charts |
| Hosting | Railway: one long-running back end plus Postgres. The laptop is for writing code only |

## 4. Open decisions

None. Decided on 5 Dec:
1. **Hidden tokens and totals:** friends see totals without hidden tokens; the owner always sees their real total.
2. **Pause sharing:** Pause button in the MVP. The new-token delay is on the roadmap.
3. **Risk cut-offs:** starting numbers in section 5a, checked against real tokens on day 1.

## 5. How the parts work

| # | Part | What it does |
|---|---|---|
| 1 | Accounts and identity | User, chat identities (WhatsApp ID, Telegram ID), wallets proven with Sign-In With Solana |
| 2 | Chat connectors | One shared interface: connect, list chats, follow selected chats, get members, read and send text. WhatsApp first, Telegram second |
| 3 | Trade detection | **Helius webhook** says "this wallet just traded" (free, fast). The server then calls **CoinGecko wallet trades** for the priced details |
| 4 | Pricing | CoinGecko on-chain token prices (up to 100 addresses per request), pool OHLCV for charts. Every price stored with the time it was fetched. Old or missing prices are flagged |
| 5 | Portfolio engine | Holdings from CoinGecko wallet balances. Entry prices and PnL from CoinGecko wallet PnL (average buy and sell price, realised and unrealised) |
| 6 | Risk | Risk badge on every holding, alert and call from CoinGecko token info: honeypot flag, mint and freeze authority, top-10 holder share, GeckoTerminal score, pool liquidity |
| 7 | Sharing | Permissions per circle, per-token hide list |
| 8 | Calls | As described in section 3, linked to trade detection for "followed" |
| 9 | Notifications | Live feed in the workspace, optional post to chat |
| 10 | Workspace | Left: followed chats. Centre: members' portfolios, calls, risk badges. Right: the conversation (text only). Plus the market drawer |

## 5a. Risk (headline feature)

Risk is shown everywhere a token appears: holdings, buy and sell alerts, calls and the market drawer. Every badge shows **the reasons**, not just a colour, plus when the data was fetched.

**Token risk** (from CoinGecko token info and pool data):

| Check | Source |
|---|---|
| Honeypot flag | Token info `is_honeypot` |
| Mint authority not revoked (more tokens can be created) | Token info `mint_authority` |
| Freeze authority active (holders can be frozen) | Token info `freeze_authority` |
| Top-10 holder concentration | Token info holder distribution |
| GeckoTerminal score | Token info `gt_score` |
| Thin liquidity | Pool reserve in USD |
| Stale or missing price | Our fetched-at timestamp |

**Position risk** (our own calculations, rules stated in the README):

| Check | Meaning |
|---|---|
| **Exit risk** | Position value as a % of the pool's liquidity: "your 40k BONK is 3% of the pool, selling it moves the price" |
| **Concentration** | Share of the portfolio in one token |
| **High-risk exposure** | Share of the portfolio in tokens rated danger |

**Starting cut-offs (agreed, to check on day 1):**

| Check | Caution | Danger |
|---|---|---|
| Honeypot flag | | Yes |
| Freeze authority active | | Yes |
| Mint authority not revoked | Yes | |
| Top-10 holders own | over 50% | over 80% |
| Pool liquidity | under $50,000 | under $10,000 |
| Exit risk (position as % of pool) | over 1% | over 5% |
| One token as % of portfolio | over 40% | over 70% |
| Price age | over 5 minutes | no price |

**Levels:** OK, caution, danger. Thresholds are our own rules, documented in the README and labelled as such, never presented as CoinGecko's verdict.

**Where it shows up:**
- **Buy alerts:** "Ada bought X ⚠ danger: freeze authority active, top 10 hold 78%". In a group of friends this is the most useful alert there is.
- **Calls:** the risk at the moment of the call is saved with the call and cannot be changed later, like the price.
- **Portfolio header:** total value, PnL, and % in danger-rated tokens.
- **Market drawer:** risk shown before anyone pins a call.

## 6. Core records

- **User** with **ChatIdentities** and **Wallets** (address, signature, linked time)
- **Conversation** (platform, chat ID, group or one-on-one, followed by which user) with **Members**, matched to users through invite links
- **Share** (user, conversation or person, approved at, revoked at, source: single approval or share-with-all)
- **SharingSettings** (user, share-with-all on or off, excluded chats, large-group limit, hidden tokens, posting setting)
- **Trade** (wallet, token, side, amounts, USD prices at trade time, pool, transaction ID, block time)
- **Holding** (wallet, token, amount, average entry, hidden or not)
- **PriceAlert** (owner, target: token, position or call, type: above, below or % drop, level, private or shared to a chat, status: watching, amber, red, cleared)
- **PriceSnapshot** (token, pool, price, fetched at, CoinGecko endpoint)
- **RiskSnapshot** (token, honeypot, mint and freeze authority, top-10 share, score, fetched at)
- **Call** (caller, conversation, token, pool, direction, price snapshot, note, status, closed at)
- **CallFollow** (call, trade that followed it)

## 7. How CoinGecko is used (for the README)

| Endpoint (Analyst plan) | Use |
|---|---|
| `/onchain/wallets/{address}/balances` | Holdings and USD values. Pool-size filter removes spam tokens |
| `/onchain/networks/solana/wallets/{address}/trades` | Buys and sells with USD prices at trade time (last 7 days by default, 30-day max range) |
| `/onchain/wallets/{address}/pnl` | Average buy and sell price, realised and unrealised PnL per token |
| `/onchain/simple/networks/solana/token_price/{addresses}` | Current prices, up to 100 tokens per request |
| Pool and token OHLCV | Charts in the portfolio view, calls and the market drawer |
| Token info by address | Risk badges |
| Search pools and tokens | Market drawer search by name, ticker or contract address |
| WebSocket (beta) | Live prices for **tokens on screen only** |

Attribution: "Data by CoinGecko" wherever CoinGecko data is shown (required).

## 8. How Solana is used (for the README)

- Users connect a Solana wallet and sign a message to prove ownership.
- Helius watches linked wallets on mainnet and signals each new transaction.
- Every trade, holding and PnL figure comes from on-chain Solana activity.
- Charts and prices come from real Solana DEX pools.

## 9. Scope of assets

- **Wallets: Solana only (decided).** The track and Helius are Solana-based. Tokenized stocks issued on Solana (such as AAPLX and TSLAX xStocks) are ordinary Solana tokens, so they show up in wallets automatically.
- **Market drawer and calls: any asset CoinGecko covers**, including tokenized stocks, ETFs, commodities and coins on other chains.
- **Tokenized stocks are labelled "token price"**, not the stock's exchange quote. The token trades around the clock while the stock market closes, so the two can differ.
- **Every record stores a `network` field**, so adding EVM wallets later (CoinGecko wallet endpoints already support Ethereum, Base, BNB Chain and others) does not need a redesign.

## 10. Hackathon rules (verified)

- Built during the hackathon. Existing work only with a new feature from 1 Dec, described in the README.
- CoinGecko data must be core. The project must use Solana.
- **Submit:** live app link, public GitHub repo, demo video up to 3 minutes, README (setup steps, `.env.example`, "How CoinGecko API is used", "How Solana is used", 2 to 4 screenshots or GIFs, prior-work section).
- **Judging:** usefulness, CoinGecko data at work, execution (a judge can run it from the README), Solana integration, design and demo. Track lens: **are the numbers right, and is the risk handled?**
- **Disqualified:** leaked API keys, fabricated results, mock-ups only, a reskinned Builder Kit recipe.
- Mainnet or devnet both allowed. Paper trading is fine.
- API key: 500,000 calls, 500 per minute, ends 31 Dec 2026. Winners announced 22 Dec.

## 11. Audit: known risks and fixes

### Blockers
| # | Risk | Fix |
|---|---|---|
| 1 | Devnet has almost no real swaps to test | Watch busy public mainnet wallets read-only during development. Replay saved real transactions as tests |
| 2 | Missed or unlabelled trades | CoinGecko wallet trades as the source of truth. Fall back to before/after token balances if needed |
| 3 | Fake requests to the webhook | Helius auth header, reject anything without it, verify every transaction on-chain |
| 4 | Missed or repeated webhooks | Transaction ID is unique. Catch-up job every few minutes. Late trades priced at trade time |
| 5 | Matching by phone number fails (hidden numbers in groups) and can be faked | Bind identities through invite links sent in the chat |
| 6 | Sharing too open by default | Approval per chat or person, optional share-with-all with exclusions and a large-group safeguard |
| 7 | Judges cannot run it | Hosted live app with a read-only judge login. README setup works with only a CoinGecko key |
| 8 | Sells not designed | Use CoinGecko wallet PnL (average cost, realised and unrealised). Token-to-token swaps count as a sell plus a buy |

### Serious
| # | Risk | Fix |
|---|---|---|
| 9 | Holdings from before linking | CoinGecko PnL gives the historical average buy price. Show "entry unknown" if missing |
| 10 | Transfers look like trades | Classify transfers separately. Moves between your own wallets count as neither |
| 11 | Spam and phishing tokens | Balance pool-size filter, never make token names into links |
| 12 | Ticker clashes ("SOL" clones) | Rank by CoinGecko listing and liquidity, always show the contract address |
| 13 | Brand-new or pump.fun tokens unpriced | "Entry unknown", fill in later from pool candles. Test pump.fun coverage on day 1 |
| 14 | "Live" is not tick-by-tick | Show fetched time everywhere, never say real-time |
| 15 | API credit burn | Event-driven calls only (no polling), batch prices, cache 30 to 60 s, stream only on-screen tokens. Budget about 19,000 credits a day to 31 Dec |
| 16 | Buy alert fires before the user can hide | "Pause sharing" and a new-token delay option |
| 17 | Totals and timing leak hidden tokens | Decide totals rule. Be honest that hiding is in-app only |
| 18 | Replayed wallet signatures | Sign-In With Solana: one-time code, domain, expiry |

### Infrastructure
| # | Risk | Fix |
|---|---|---|
| 19 | Two server instances duplicate WhatsApp sessions | Exactly one session-holding instance |
| 20 | Deploys drop sessions | Auto-reconnect. No deploys during recording |
| 21 | WhatsApp protocol changes break Baileys | Pin the version, budget half a day to update |
| 22 | Many sessions from one data-centre IP | Fine for a few sessions. Scaling risk noted |
| 23 | Stolen session logins | Encrypt in the database, key kept outside it, one-click disconnect, no keys in the repo |
| 24 | Chat pane empty on first connect | "Messages since you connected". Live conversation in the demo |

### Scope and ethics
| # | Risk | Fix |
|---|---|---|
| 25 | Chat pane becomes a full WhatsApp client | Text only, placeholders for media, "Open in WhatsApp" button |
| 26 | Storing messages of people who never agreed | Last 50 messages, 7-day retention, or memory only. State it in the README |
| 27 | Looks like a pump or signals group | "Not financial advice" notice, no public leaderboard yet |
| 28 | Unknown team size and skills | Cut Telegram early if needed |

### Demo
- Record segments separately. Alerts can lag a buy by around 30 seconds.
- Full mainnet run-through the day before recording.
- James's WhatsApp on a phone, his wallet in a second browser profile.

## 12. Build order

| Day | Date | Work |
|---|---|---|
| 1 | 5 to 6 Dec | Go/no-go tests: Baileys session on Railway with login stored in Postgres; Helius webhook reaching the server; CoinGecko wallet trades, balances and PnL for a Solana wallet, including **how quickly a new trade appears**; token info risk fields on real tokens; pump.fun token pricing |
| 2 to 3 | 7 to 8 Dec | Wallet sign-in, trade detection (Helius signal plus CoinGecko trades), pricing, portfolio engine, risk snapshots. API only, no UI yet |
| 4 to 5 | 9 to 10 Dec | WhatsApp connector, chat following, invite-link identity, sharing permissions, three-pane workspace |
| 6 | 11 Dec | Calls, "followed" detection and price alerts |
| 7 | 12 Dec | Market drawer, hide tokens, posting setting, attribution, risk badges in the UI |
| 8 | 13 Dec | Judge login and hosted demo. Catch-up buffer for anything that slipped |
| 9 | 13 to 14 Dec | Mainnet run-through, README, screenshots |
| 10 | 14 Dec | Record video, submit. 15 Dec kept as a spare day |

## 13. Roadmap (in the README, not built)

Telegram connector (user login via GramJS), new-token sharing delay, mentoring mode, managed accounts with one wallet per client, targets and stops on calls, caller leaderboard, EVM wallets, desktop app that keeps chat sessions on the user's own computer, WhatsApp scaling.

## 14. Team and working agreement

**Team:** one builder, not an experienced developer. Claude writes the code; the builder directs, tests, makes product decisions and handles accounts, phones, wallets and money.

**Scope cuts because of this:**
- Telegram moved to the roadmap.
- Chat pane is text only (already decided).
- Use a ready-made UI component kit (shadcn/ui) instead of custom design.
- One Node app serves both the back end and the front end, so there is one thing to deploy.
- Keep: calls, risk, market drawer (simple: search, chart, risk), judge login. These are needed to score.

**Alerts: Claude flags every irregularity immediately, in this format:**

> ⚠️ **Alert: [category]**: what happened, why it matters, what to do.

| Category | Examples |
|---|---|
| **Security** | A key about to be committed, session logins stored unencrypted, a webhook without auth |
| **Money** | API credits burning faster than about 19,000 a day, Railway costs rising, mainnet funds at risk |
| **Rules** | Anything that could disqualify the entry: leaked keys, sample data that looks real, prior work not described |
| **Ban risk** | WhatsApp sending patterns that could get a number banned |
| **Numbers** | PnL, prices or risk figures that do not match CoinGecko or the chain |
| **Schedule** | A day's work slipping, with what to cut |

**Daily check-in** at the end of each build day: done, not done, red/amber/green against the build order, and anything the builder must do next.

**Rules Claude follows:**
- Never puts API keys or secrets in code, chat or the repo. Keys live in Railway environment variables and a local `.env` that git ignores.
- Commits and pushes work at the end of every session. The cloud container is temporary, so anything not pushed is lost.
- Explains each step in plain language before asking the builder to do something on their side.

**Builder's checklist (things only the builder can do):**
- [ ] GitHub account (public repo for the submission)
- [ ] Railway account (Hobby plan, about $5 a month)
- [ ] Helius account and API key (free tier)
- [ ] CoinGecko Analyst key (claimed)
- [ ] 2 WhatsApp numbers for the demo (you and "James"), spare numbers, not your main one
- [ ] 2 or 3 fresh Phantom wallets, about $15 to $20 of SOL in total, for the mainnet demo only
- [ ] X handle for the submission form

## 15. Build approach: data first, design early

- **Day 1, two tracks in parallel:**
  - **Real data tests** (needs only the CoinGecko key): wallet balances, trades, PnL and risk fields on real public Solana wallets.
  - **Design mock-up** of the main workspace screen, so the look is agreed before building it. Clearly labelled sample data, never used in the demo or submission.
- **Days 2 to 3:** back end against real data. Numbers checked against CoinGecko and Solscan.
- **Days 4 to 7:** real UI built to the agreed design, fed by real data only.
- **Rule:** the UI never shows invented numbers. Sample data only in the design mock-up, labelled as such.

## 16. Day-1 test results (5 Dec, real mainnet data)

- **CoinGecko key works** (Analyst endpoints respond).
- **Speed:** a real buy at 11:23:50 UTC appeared in CoinGecko wallet trades by 11:24:05, **within 15 seconds**. Trades arrive with USD prices for both sides, pool and transaction ID.
- **Risk fields exist** on token info: `gt_score` with breakdown, `mint_authority`, `freeze_authority`, `is_honeypot`, top-10 holder share. Values are text: "yes", "no" or **"unknown"**. "Unknown" must show as "not checked", not as safe and not as danger.
- ⚠️ **Fake tokens confirmed:** a real wallet held several tokens named "USD Coin / USDC" that are not real USDC (different contract, no price, almost no liquidity). The pool-size filter and showing the contract address are required, not optional.
- ⚠️ **PnL endpoint's unrealized figure can disagree with real holdings:** one wallet showed 222 SOL still "held" in PnL (303 bought, 81 sold) but no SOL in its balances, likely because tokens moved out by transfer are not counted. **Fix:** use the PnL endpoint for average buy price and realized PnL only. Compute unrealized ourselves: actual balance × (current price − average buy price). To confirm with our own wallets.
- **Native SOL is included** in wallet balances (`token_type: "native"`, address `111...111`, symbol sometimes empty). Its buy history is recorded under wrapped SOL, so Maces maps native SOL to wSOL for the entry price.
- ⚠️ **Disguised token names confirmed:** a real wallet held a token named "CDSU" with a hidden right-to-left character, so it displays as "USDC". Maces strips hidden characters for display and rates such tokens danger.
- Still to test: pump.fun tokens, Helius webhook (needs the Railway URL), Baileys on Railway.

## 17. Back end built (5 Dec)

- Wallet sign-in (SIWS), Helius webhook with a shared secret, CoinGecko client with rate limit, retries and a daily call counter.
- Trade sync: waits for the exact Helius transaction to appear in CoinGecko trades, then refreshes balances, PnL and risk.
- Portfolio engine and risk rules, with 33 automated tests, including an end-to-end API test on Postgres.
- New rule added: share of a portfolio in danger-rated tokens, caution over 5%, danger over 25%. SOL and stablecoins are exempt from the concentration rule.

## 18. WhatsApp, chats and sharing built (5 Dec)

- Baileys 7 linked-device sessions, login encrypted in Postgres (survives Railway redeploys), reconnect with backoff, logout clears the login.
- Followed chats only; text only; messages shown only from when the viewer followed the chat.
- Members matched by phone ID or private LID (WhatsApp hides numbers in some groups). One-on-one chats keyed by both numbers so both sides share one record.
- Sharing rules, hidden tokens (removed before the maths), pause, share-with-all with exclusions and the 50-member limit, invites (7 days, single use, public page shows no names or numbers).
- Sending: queue, 5 to 8 seconds apart, 20 a day cap.
- 64 automated tests pass. **Not yet tested: a real QR scan.** This container cannot open WhatsApp's WebSocket, so the first real test happens on Railway.
- Cut for now: one wallet per user in shared views (the first linked wallet). Combining several wallets goes to the roadmap.

## 19. First live test and calls (5 Dec)

- Live on Railway: wallet sign-in, WhatsApp linking, the Helius webhook and CoinGecko pricing all worked on mainnet.
- Bug found and fixed: real USDC was graded danger because Circle keeps freeze and mint authority. The exact USDC and USDT contracts now show this as a fact; copies stay danger.
- Finding: the demo wallet's swaps (small SOL to USDC in Phantom) do not appear in CoinGecko wallet trades or PnL, while balances are correct. The likely cause is that the swaps were filled by a market maker (RFQ) rather than a DEX pool; CoinGecko on-chain data is built from pool trades. Maces shows "entry unknown" instead of guessing. For the demo, trade tokens that route through pools (memecoins on Raydium, Orca, Meteora, pump.fun).
- Built: calls. Tokens posted in followed chats are recorded with price and risk at the call; later buys by members are linked as "followed this call", under the same sharing rules as portfolios. Tested end to end (75 tests).

## 20. Swaps CoinGecko does not list (5 Dec)

- Built: Maces reads swaps straight from Helius enhanced transactions (exact balance changes, fee and rent excluded), prices the SOL/USDC/USDT side from a CoinGecko one-minute pool candle at the swap's minute (checked live: minute data exists 120 days back), and stores the trade as source "maces" with a plain-words price note.
- CoinGecko wins: a later CoinGecko record replaces Maces' copy; CoinGecko PnL is used for any token it has buys for. Maces' own average buy price fills in only the rest.
- History backfill: optional HELIUS_API_KEY; reads the last 1,000 transactions once per wallet on link and at server start; "Read past swaps" button re-runs it (once an hour).
- Not testable from the build container (Helius is blocked there): the real webhook payload and history API are covered by format-faithful fixtures; confirm on Railway with a real swap.

## 21. Personal alerts (5 Dec)

- Built: opt-in alerts to the user's own WhatsApp chat for a move of at least 15% (5 to 90%, user's choice) within 24 hours, and for a token's risk grade getting worse. One CoinGecko price call per 5-minute check for all users; token info cached 30 minutes. 3 alerts per person per check at most; send cap of 20 a day still applies. 95 tests.
- Confirmed live: the USDC entry is now $1.01 "from your transactions" on the demo wallet (CoinGecko still lists none of its swaps), and the USDC danger rating is gone.
