# Orders on Hyperliquid: the plan

Status: designs drawn, **waiting for the owner's OK** (24 Dec 2026). No order code yet. Pictures: `docs/mocks/hyperliquid_phone.jpg`, `hyperliquid_desktop.jpg`; pieces in `docs/mocks/hyperliquid-source/`.

## How it would work
- A trading key ("agent wallet") made in the person's browser and approved once by their wallet. Orders can't be signed readably in a wallet, so the review page is ours. The key never reaches Maces' server, ends in 7 days, and can be turned off.
- Every order needs a review and a tap. Each trade uses only its own money (isolated). Opens on Market, with a price limit 0.5% away.
- Biggest order $250 until the person changes it. Hyperliquid's smallest order is $10.
- Location is checked in the person's own browser before every order, and closed when unsure. Closing and withdrawing always stay possible. Orders and the check never pass through our server.
- Maces adds no fee.

## Confirmed in Hyperliquid's docs
- Fees at the lowest tier: 0.045% when filled at once, 0.015% when waiting in the book.
- Take profit and stop loss trigger on the mark price, with up to 10% slippage.
- The old Arbitrum deposit bridge is being retired, and under 5 USDC sent there is lost. Circle's CCTP is the preferred route.
- Withdrawing needs a signature from the main wallet.

## Check before writing code
- In the docs or on testnet: that a trading key can't withdraw, how long it may last, and the $1 withdrawal fee.
- A working free deposit route from Base, Ethereum and HyperEVM. Leave out any that can't be proven.
- The terms, read in a real browser: the page doesn't load here. Other sites say the US and Ontario are closed, plus sanctioned places. Also how a third-party app is meant to check location.
- Accounts that keep one balance across all of Hyperliquid.
- Test on Hyperliquid's testnet first, then the owner's small real trade.
