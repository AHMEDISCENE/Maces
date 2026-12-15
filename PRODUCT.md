# Product

<!-- impeccable:product-schema 1 -->

## Platform

Installable web app for desktop and mobile, with an Android widget test build and an iOS companion project.

## Users

Friends, trading groups and tutors use selected WhatsApp and Telegram chats to discuss tokens. Judges can explore a read-only account through the [judge guide](README.md#for-judges).

## Product Purpose

Turn your WhatsApp and Telegram chats into a Solana trading workspace where friends discover long-tail tokens, track calls, assess risk and trade without leaving the conversation.

## Positioning

A call connects a message to a token, a time and an entry price. Readers can see how it performed, including losses, before deciding whether to trade.

## Operating Context

Sign in with a Solana wallet, link one or both messaging services and choose chats. CoinGecko and GeckoTerminal supply market data. Helius provides wallet activity. The desktop workspace keeps Overview beside the conversation. On phones, users switch between them.

## Capabilities and Constraints

- Follow selected chats, search messages, reply, react, forward and send voice notes, stickers or GIFs. Media availability varies by service.
- Pin Buy, Sell, Long or Short calls. Compare up to three tokens in Explore, check liquidity and holder risk, and review call markers on charts.
- Combine wallets for a private overview. Sharing lets approved viewers see visible holdings and dollar values. Hide coins or pause sharing. Profile rings respect those permissions.
- Review swaps, plans, leverage and chat payments before authorizing them on Solana. Earlier approvals can trigger orders later. Live plan execution remains unverified.
- Configure chat alerts, device notifications and read-only home screen widgets separately. See [widget support](mobile/README.md).
- See the [README](README.md) for installation, current integrations and limits. Planned features are listed separately in the [roadmap](docs/WRITEUP.md#coming-next).

## Brand Commitments

- Name: **maces.** (lowercase with a full stop in the logo).
- Tagline in use: "Lock in with your pals without leaving your chats to check apes."
- Voice: plain, friendly crypto-native language ("aped", "calls"), with risk explained in plain words.
- Figma file `N7QitGKRXQB8G4EoTllZUl` is the design source of truth, including three themes (Blue Hour, Pistachio, After Hours) and the Inter typeface.

## Evidence on Hand

- Live app: https://maces-production.up.railway.app
- Figma designs and `docs/workspace-design.png` (sample data, labelled as such).
- Label sample data and use only documented metrics and testimonials.
- [Official three-minute submission](https://x.com/Ah_medicine/status/2132911750341148847).

## Product Principles

1. **Unknown is never safe.** Missing or unavailable data is shown as unknown or caution, never as OK, and every risk rating carries a plain reason. (Binding.)
2. **Stay beside the chat.** The conversation comes first; Maces adds context next to it rather than pulling people away.
3. **Sharing is chosen.** What a person shares, with which chat, is their decision and easy to reverse.
4. **Show the facts behind a number.** Prices, PnL and calls show their source and time, so friends can check rather than trust.
