# Automatic exits

Existing price alerts stay private and never sell tokens. The separate Automatic orders screen uses Orbs for eligible tokens on Ethereum, Base, BNB Chain and HyperEVM. It supports daily USDC purchases, stop losses, take profits and limit sells. Each order needs a wallet signature. An allowance alone does not create an order.

A stop triggers a market sale. It can fail or fill below the trigger. Orders are independent. Maces checks for an existing open Orbs order spending the same token. This cannot reserve funds or prevent competing orders elsewhere. Check open orders before retrying. Cancellation costs gas and cannot reverse a fill. Wallet execution is unverified.

A sell limit below the current bid can fill immediately. Never use one as a stop.

## Provider checks

- [CoW stop guide](https://docs.cow.fi/build/advanced/programmatic-orders/stop-loss) and [deployment list](https://github.com/cowprotocol/composable-cow/blob/main/networks.json). Ethereum and BNB Chain list a stop contract. Base and HyperEVM do not appear under StopLoss. The guide uses a Safe, two current price feeds and a service that submits the order when triggered. The Ethereum guide warns that the listed contract may be ignored by that service. Confirm support for the exact contract and wallet first. Safe setup and changes can cost gas.
- [1inch](https://github.com/1inch/limit-order-protocol). A condition can restrict when a fill is allowed. That alone does not confirm that someone will monitor and fill it. We have no verified end-to-end route for the requested networks.
- [Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl). A trigger tied to a leveraged position uses its mark price. It cannot close a separate token holding on HyperEVM.
- [Aftermath on Sui](https://docs.aftermath.finance/for-developers/typescript-sdk/products/limit-orders) supports a stop rate on a deposited limit order. [The trading guide](https://docs.aftermath.finance/trade/limit-orders) describes closing the order. Verify whether this returns unsold tokens or sells them and what minimum proceeds apply. The example uses mainnet. Do not infer wallet protection from the field name.

## Before enabling automatic exits

Use test assets to confirm how much is deposited, total fees, cancellation and expiry. Check stale prices, missed triggers, partial fills and whether a second exit can still spend after the first fills. Verify the actual token balances and order status while Maces is closed. Require separate approval for any real funds.

## Order history

[CoW account orders](https://github.com/cowprotocol/services/blob/main/crates/orderbook/openapi.yml) accepts up to 1,000 orders per page. Continue until a short page. Recheck the first ID after multiple pages. This catches new entries during the scan but cannot prevent changes after review.
