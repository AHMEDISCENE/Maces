import { describe, expect, it } from "vitest";
import type { CgBalance, CgPnlTokenStat } from "../coingecko/types.js";
import { combineBalances, combineStats } from "./combine.js";

const bal = (address: string, balance: string, value: string): CgBalance => ({
  network: "solana", address, token_type: "spl", name: null, symbol: address, decimals: 0, coingecko_coin_id: null,
  balance_raw: balance, balance, price_usd: "1", value_usd: value, h24_price_change_percentage: null, total_reserve_in_usd: null,
});
const stat = (address: string, buyAmt: string, buyUsd: string): CgPnlTokenStat => ({
  network: "solana", address, name: null, symbol: address, decimals: 0, realized_pnl_usd: "1", unrealized_pnl_usd: "2",
  average_buy_price_usd: null, average_sell_price_usd: null, total_buy_count: 1, total_sell_count: 0,
  total_buy_token_amount: buyAmt, total_sell_token_amount: null, total_buy_usd: buyUsd, total_sell_usd: null,
});

describe("combining wallets", () => {
  it("adds up the same token across wallets and keeps the others", () => {
    const out = combineBalances([[bal("A", "2", "2"), bal("B", "1", "1")], [bal("A", "3", "3")]]);
    expect(out.find((b) => b.address === "A")).toMatchObject({ balance: "5", balance_raw: "5", value_usd: "5" });
    expect(out).toHaveLength(2);
  });
  it("adds up buys and works the average buy out from the totals", () => {
    const [s] = combineStats([[stat("A", "10", "10")], [stat("A", "10", "30")]]);
    expect(s).toMatchObject({ total_buy_count: 2, total_buy_usd: "40", average_buy_price_usd: "2", realized_pnl_usd: "2", unrealized_pnl_usd: "4" });
  });
});
