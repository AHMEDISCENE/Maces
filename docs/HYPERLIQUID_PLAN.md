# Orders on Hyperliquid

Status: **built, off by default** (24 Dec 2026). No order has been placed with real money yet. Pictures: `docs/mocks/hyperliquid_phone.jpg`, `hyperliquid_desktop.jpg`.

## Switching it on
`HYPERLIQUID_TRADES` in Railway: `off` (default), one or more wallet addresses separated by commas (only those accounts), or `on`. `/healthz` shows `off`, `testers`, `on` or `wrong format`.

## How it works
- `src/web/hyperliquid.js` runs in the browser: location, signing, the trading key, orders, deposits, withdrawals. Maces' server keeps only who accepted the risks and the country (`hl_trading`), and reads the person's own USDC balances from public chains.
- The trading key ("agent wallet") is made in the browser, approved once by the wallet, named "Maces", ends in 7 days, stored encrypted in IndexedDB, deleted at sign out. It can't send money out: Hyperliquid only lets it move money within the same account.
- Every order needs a review and a tap. Isolated margin only, one trade per coin, 0.5% price limit on Market, 3% when closing. Biggest position $250 until the person changes it. Smallest order $10. Orders expire after 20 seconds, and a lost answer is looked up by its own id, never sent twice.
- After opening, the stop loss is read back. If it isn't there it is set again, and if that fails the screen says so. New limits go in before the old ones come out.
- Location: Polymarket's public answer, used only for country and region, because Hyperliquid has no public check. Read before every opening order. Closed for the US and its territories, Ontario, Cuba, Iran, North Korea, Syria, Myanmar, Russia, Belarus, occupied parts of Ukraine, and whenever unsure. Closing, limits and withdrawing are never blocked.
- Money in: USDC from Base or Ethereum through Circle (CCTP), or straight from HyperEVM. The forwarder address must stay both recipient and caller, or the money is lost. Money out: to the same wallet on Base or Ethereum, signed by the wallet itself. Fees are read live. Hyperliquid keeps $1 once from a new account.
- Maces adds no fee.

## Proven, and not
- Proven: signatures match an independent toolkit byte for byte, and Hyperliquid itself recognised the signer on orders, cancels, margin, key approval and withdrawal. Deposit calls match real Circle deposits and passed a dry run on all three chains.
- **Not proven, needs real money:** a deposit landing, a filled order, limits triggering, a withdrawal arriving (including whether a balance with no HYPE can pay the tiny HyperEVM cost), and any of it on a real phone wallet.
