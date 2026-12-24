# NFT phase (Phase 7): the plan

Status: **built** (24 Dec 2026, migration 055). The owner added Sui, search, sending and receiving when approving the designs.

## What was built, and where
- Server: `src/nfts/` (`sources.ts` all outside sources, `links.ts` marketplace links, `service.ts` cards, calls, alerts, `send.ts` transfers, `art.ts` pictures), routes in `src/routes/nfts.ts`, tests in `src/nfts.test.ts`. App: the "NFTs" block in `app.js`.
- `NFTS=off` hides all of it. `/healthz` shows whether OpenSea and Helius have keys.
- Cards come only from marketplace links. Plain sentences are skipped because collection names are everyday words.
- A call is made only by tapping Pin, starts from a fresh floor, and can't be deleted.
- Alerts use the key `nft:<network>:<key>` in the alerts list.
- Sui: gallery, send and receive, through Sui's public GraphQL. No free source gives Sui floors, so they show "Not known".
- Sending: the server builds one exact transfer, runs it as a test, and the person's own wallet signs it. Solana covers standard, programmable and Core NFTs; compressed ones are refused with a reason. Sui is built in the app (`suiTx`).
- Not proven with real money: a transfer on any chain. No programmable Solana NFT has fully passed a dry run (those tried were locked or listed for sale).
- OpenSea's terms ask for attribution and written permission for commercial use.

## The owner's rules for this phase
- A native card in chat: artwork, name, Floor, 24h volume, Floor change, Owners, and three buttons: Track, Collection, Share.
- Always separate a collection's **floor price** from the **value of someone's own NFT**. Say "Floor", never "worth". An estimate for one NFT needs a real source, or it shows "No price".
- No new navigation buttons. NFTs live inside what exists: chat cards, Market (one tab beside Tokens, Perps, Predictions), Portfolio, Alerts.
- NFTs behave like coins everywhere: same actions, same order, through `rowActs` and `actBar`. Until buying exists, its place is "View" on the marketplace.
- Free sources only. Maces must keep working if a plan ends. CoinGecko is only a spare.
- Nothing posts to a chat without a preview and "Post now".

## Step 0: sources (check first, write down what you find)
Confirm each with a real request and its current terms: price, key, limits, chains. None of this is confirmed yet.
- Solana: Magic Eden's public API (floor, volume, listings); Helius, already used here, for what a wallet holds.
- Ethereum and Base: OpenSea's API (check the free key and limits); the Blockscout hosts already used here for what a wallet holds.
- Spare: CoinGecko's NFT endpoints, if the current plan allows them.
Put every source behind one interface, so one can fail or be swapped. If a chain has no free source, leave it out and say so.
**Stop and ask the owner** if a key is needed. Keys go only in Railway Variables.

### What step 0 found (Codex, 23 Dec 2026, real requests)
| Source | Works | Limits |
|---|---|---|
| Magic Eden | Solana floor, listings, average sale, weekly volume. No key. Holder stats failed | 120 a minute, 2 a second |
| CoinGecko | Collection stats on all three chains, including owners. No key tested. History is paid only | 10,000 a month on the free plan |
| OpenSea | Ethereum and Base stats, artwork, owners, daily volume | Needs a key. Instant keys end after 7 days. Terms ask for attribution and written permission for commercial use |
| Helius | Solana wallet NFTs, with the key Maces already uses | 2 NFT requests a second |
| Blockscout | Needs a key now. Ethereum only on the free plan | 100,000 credits a day |

So: keep our own floor history from the first day a collection is seen. OpenSea is optional: without it, Ethereum and Base use CoinGecko, and their wallet galleries stay off.

## Step 1: designs, phone and desktop, light and dark
Chat card; collection page (chart, traits only if free, warnings); Market tab; portfolio gallery and one NFT; Track and floor alert; share preview; empty, loading and "source is down" states. Send pictures to the owner and **wait for an OK**.
Drawn: `docs/mocks/nft_phone.jpg`, `nft_phone_dark.jpg`, `nft_desktop.jpg`. The pieces they were drawn with, on top of the real app, are in `docs/mocks/nft-source/`.

## Step 2: build, one push per part
1. **Lookup and card.** Detect Magic Eden, OpenSea and Tensor links, and collection calls. Parse the link and ask the API: never fetch a URL from a chat. Migration `055_*.sql`: collections, floor history, tracked collections, calls, hidden NFTs.
2. **Collection page and Market tab.** Search, floor history (from the source, otherwise saved from the first day we see it, labelled "since"), and the action bar.
3. **Track, floor alerts, calls.** Reuse the coin alert and call code. A call records the floor and the currency at the first price after the message. Keep NFT calls out of the main ranking until the owner decides.
4. **Portfolio gallery.** Grouped by collection, hidden spam, floor per NFT labelled "Floor". Not added to total net worth: show it as a separate line.
5. **Trust.** Verified only when the marketplace says so. Warn on: same name as a verified collection, very new, few owners, almost no volume, one wallet holding a lot. Unknown is "Not checked", never green.
Buying and selling NFTs is **not** in this phase.

## Safety
- Artwork and names come from strangers. Serve artwork through our server: fixed hosts, size and type limits, no redirects to private addresses, no raw SVG or HTML. Keep the page's CSP as it is.
- Never open links found in NFT names or descriptions. Clean text the way prediction titles are cleaned.
- Spam NFTs are hidden by default and never raise a notification.
- Each source gets a timeout, a shared cache and a rate limit. One failing never blocks a chat or the portfolio.
- Update `privacy.html` with each new source.

## Done means
`npx tsc --noEmit`, `node --check src/web/app.js`, tests for the new code, the full suite once before the push, `npm run check:site` after deploy, screens checked at 320, 390 and 1440 with no sideways scroll, `docs/HANDOFF.md` updated, "NFTs" removed from `ROADMAP`.

## Ask the owner
1. Which chains first? Suggested: Solana, Ethereum, Base.
2. Should NFT calls count in Top callers, or get their own tab like predictions? Suggested: their own tab.
