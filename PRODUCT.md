# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Two audiences, weighted equally:

- **Friend groups** of people who trade Solana tokens together and already coordinate in WhatsApp chats (group chats and one-on-one).
- **Trading communities**: larger groups where members post and follow calls.

Both use Maces to see what everyone is actually buying, how it is doing, and how risky it is, without leaving the conversation.

Hackathon judges (CoinGecko × Superteam "Long Tail", Trading & Financial Markets track) are a secondary audience. They evaluate through a read-only demo account at `/judge`.

## Product Purpose

Maces sits beside WhatsApp. People choose to share their Solana portfolio with a chat, and everyone in it sees holdings, PnL and the risk of each token they buy, priced live by CoinGecko. When someone buys a token that can be frozen, has thin liquidity or is held by a few wallets, the chat finds out before the next message.

Success: a group makes faster, better-informed calls together, and nobody gets caught by a risky token a friend just bought.

## Positioning

Portfolio sharing, risk checks and trade calls live inside the chats people already use, by permission and per chat, not in a separate trading app or a public feed. Every member trade arrives with its risk and a plain reason.

## Operating Context

- Used on phone and desktop equally. On a phone it sits next to the WhatsApp app (quick glances between messages); on desktop next to WhatsApp Web.
- Setup: sign in with a Solana wallet (signed message, no transaction), link WhatsApp by QR or pairing code, pick which chats to follow.
- Daily loop: read the chat, see member trades and their risk, look up tokens in Market, pin long or short calls, set price alerts that arrive on the user's own WhatsApp.
- Prices and token data come from CoinGecko (onchain/GeckoTerminal); wallet activity arrives via Helius webhooks.

## Capabilities and Constraints

- Follow only chosen WhatsApp chats; everything else is ignored and never stored. Messages are text only (no files or media sending).
- Per-chat portfolio sharing with approval, hidden tokens and a pause switch.
- Risk checks: honeypot, freeze/mint authority, liquidity, holder concentration, exit risk, copycat names.
- Calls: long/short pins with price and risk frozen at the time of the call, followers tracked, shown on the Market chart; quotable in chat.
- Price alerts delivered to the user's own WhatsApp.
- Market drawer: search any Solana token by name, ticker or contract.
- Sign-in works with any Wallet Standard Solana wallet; on phones, via wallet in-app browsers.
- Judge view: read-only; the server refuses every change.
- Stack: TypeScript, Fastify, Postgres, baileys (WhatsApp), vanilla JS front end with no build step and a strict CSP (`script-src 'self'`).
- Solana only for now.

## Brand Commitments

- Name: **maces.** (lowercase with a full stop in the logo).
- Tagline in use: "Lock in with your pals without ever leaving WhatsApp to check apes."
- Voice: plain, friendly crypto-native language ("aped", "calls"), with risk explained in plain words.
- Figma file `N7QitGKRXQB8G4EoTllZUl` is the design source of truth, including three themes (Blue Hour, Pistachio, After Hours) and the Inter typeface.

## Evidence on Hand

- Live app: https://maces-production.up.railway.app
- Figma designs and `docs/workspace-design.png` (sample data, labelled as such).
- No real users, testimonials, metrics or press yet. Do not invent any; all demo data must be labelled as sample data.
- Demo video: not made yet.

## Product Principles

1. **Unknown is never safe.** Missing or unavailable data is shown as unknown or caution, never as OK, and every risk rating carries a plain reason. (Binding.)
2. **Stay beside the chat.** The conversation comes first; Maces adds context next to it rather than pulling people away.
3. **Sharing is chosen.** What a person shares, with which chat, is their decision and easy to reverse.
4. **Show the facts behind a number.** Prices, PnL and calls show their source and time, so friends can check rather than trust.
