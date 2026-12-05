import { describe, expect, it } from "vitest";
import type { CgPnlTokenStat } from "../coingecko/types.js";
import { mergeStats, statsFromTrades, type TradeRow } from "./costbasis.js";

const SOL = "So11111111111111111111111111111111111111112";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const t = (min: number, from: string, to: string, fa: string, ta: string, pf: string | null, pt: string | null): TradeRow => ({
  from_token: from, to_token: to, from_amount: fa, to_amount: ta, price_from_usd: pf, price_to_usd: pt, block_time: new Date(Date.UTC(2026, 11, 1, 0, min)),
});
const stat = (list: CgPnlTokenStat[], a: string) => list.find((s) => s.address === a)!;

describe("cost basis from the wallet's own trades", () => {
  it("average buy price is USD spent over tokens bought", () => {
    // 1 SOL at $80 for 40 WIF ($2 each), then 1 SOL at $80 for 20 WIF ($4 each): average $2.6667
    const s = statsFromTrades([t(1, SOL, WIF, "1", "40", "80", "2"), t(2, SOL, WIF, "1", "20", "80", "4")]);
    expect(Number(stat(s, WIF).average_buy_price_usd)).toBeCloseTo(160 / 60, 10);
    expect(stat(s, WIF).total_buy_count).toBe(2);
    expect(stat(s, WIF).source).toBe("maces");
  });

  it("realized PnL uses the average cost at the time of each sale", () => {
    // Buy 40 WIF at $2, sell 10 at $3: realized 10 x (3 - 2) = $10
    const s = statsFromTrades([t(1, SOL, WIF, "1", "40", "80", "2"), t(2, WIF, SOL, "10", "0.375", "3", "80")]);
    expect(stat(s, WIF).realized_pnl_usd).toBe("10");
  });

  it("an unpriced buy makes the entry unknown, and selling more than was bought has no realized figure", () => {
    const s = statsFromTrades([t(1, SOL, WIF, "1", "40", null, null)]);
    expect(stat(s, WIF).average_buy_price_usd).toBeNull();
    expect(stat(s, WIF).total_buy_count).toBe(0);
    // SOL received by transfer then sold: no buy is known, so no realized figure
    expect(stat(s, SOL).realized_pnl_usd).toBeNull();
  });

  it("CoinGecko's stats win; Maces fills in only tokens CoinGecko has no buys for", () => {
    const cg = [{ address: WIF, total_buy_count: 3, average_buy_price_usd: "1.5" } as CgPnlTokenStat];
    const own = statsFromTrades([t(1, SOL, WIF, "1", "40", "80", "2")]);
    const merged = mergeStats(cg, own);
    expect(stat(merged, WIF).average_buy_price_usd).toBe("1.5");
    expect(stat(merged, SOL).source).toBe("maces");
  });
});
