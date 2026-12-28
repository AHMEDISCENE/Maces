# Leverage on Ethereum, through Morpho

Status: Enabled by default with ZEROEX_API_KEY and EVM support. No real trade verified.

## What it is
Someone holding ETH (or WETH, cbBTC, WBTC, USDC) on Ethereum mainnet opens a leveraged long or short without leaving Ethereum. The coin is supplied to a Morpho lending market under the person's own address, Morpho lends against it, and Morpho's leverage contract swaps the loan for more of the coin in the same transaction.

- Long ETH: collateral WETH, borrow USDC, buy WETH. Long BTC: collateral cbBTC or WBTC, the deeper market wins.
- Short ETH or BTC: collateral USDC, borrow the coin, sell it for USDC. Only shown where such a market has money to lend.
- Leverage from 1.1× to 0.10 below Morpho's liquidation line (4.1× on 86% markets). No Maces dollar cap. Market liquidity and risk checks still apply.
- No funding: the borrow rate is paid instead. No stop loss yet. Liquidation is Morpho's.
- Maces adds no fee.

## Contracts (Ethereum mainnet)
- Morpho Blue `0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb`
- ZeroExLeverageBundlesV1 `0x6e9ad40d9340b6115354b219eb77e438b9f48d60`, "Morpho: ZeroEx Leverage Bundles V1" on Etherscan, source verified. Audits by Sherlock, Cergyk and Cantina dated 2 Dec 2026 are in morpho-org/bundles. It had no transactions when this was built.
- 0x AllowanceHolder `0x0000000000001ff3684f28c67538d4d072c22734`, the only swap target the bundle calls. Quotes whose transaction goes elsewhere are refused.

## How it works
- `src/perps/morpho.ts`: market discovery (Morpho's public list suggests ids, then every market is read from Ethereum: params, totals, oracle price, borrow rate), encoding, maths, 0x quotes.
- `src/routes/morpho.ts`: `GET /api/morpho/markets`, `GET /api/morpho/positions`, `POST /api/morpho/preview` (numbers from a real quote, builds nothing), `POST /api/morpho/next` (the next transaction: allow, authorize, open, close or revoke).
- Browser: `openMorTrade`, `openMorReview`, `openMorPositions` in `src/web/app.js`, plus an "Ethereum" choice in Trade, Leverage. Every step is sent by the person's wallet with `evmSender`.
- First trade asks up to three signatures: approve the exact amount, `setAuthorization` for the bundle on Morpho, then open. Authorization lets the bundle manage all of the wallet's Morpho positions until taken back; positions shows "Take back permission" once nothing is open.
- Checks before building: market id equals keccak of its params, IRM is Morpho's adaptive curve, LLTV is 77, 86 or 91.5%, the 0x price is within 3% of Morpho's oracle, the start LTV is at least 0.10 below the line, and `maxLtv` is passed to the contract.
- Location: the same closed places as Hyperliquid, read from Polymarket's public answer in the browser before opening. Closing never checks.

## Switching it on
1. Create a free key at dashboard.0x.org and set `ZEROEX_API_KEY` in Railway.
2. Set `MORPHO_TRADES=on` or leave unset. Use off to disable. `/healthz` shows `morphoTrades`: off, testers, on, missing ZEROEX_API_KEY or wrong format.
3. Try one small long (about $20) and close it, then check it on Etherscan and app.morpho.org.

## Not proven
Everything that needs the live services: Morpho's market list from Railway, a 0x quote for the bundle, a real open and close, gas use, and phone wallets. Phone and desktop checked using sample accounts.
