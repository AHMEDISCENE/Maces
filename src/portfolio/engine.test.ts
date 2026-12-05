import { describe, expect, it } from "vitest";
import type { CgBalance, CgPnlTokenStat, CgTokenInfo } from "../coingecko/types.js";
import { buildPortfolio } from "./engine.js";

// Test data only. Shapes match real CoinGecko responses; values are invented for the arithmetic.
const bal = (o: Partial<CgBalance> & Pick<CgBalance, "address" | "balance">): CgBalance => ({
  network: "solana",
  token_type: "spl",
  name: null,
  symbol: null,
  decimals: 6,
  coingecko_coin_id: null,
  balance_raw: "0",
  price_usd: null,
  value_usd: null,
  h24_price_change_percentage: "0",
  total_reserve_in_usd: null,
  ...o,
});
const stat = (address: string, avg: string, realized = "0"): CgPnlTokenStat => ({
  network: "solana",
  address,
  name: null,
  symbol: null,
  decimals: 6,
  realized_pnl_usd: realized,
  unrealized_pnl_usd: "999999", // deliberately wrong: the engine must ignore it
  average_buy_price_usd: avg,
  average_sell_price_usd: null,
  total_buy_count: 1,
  total_sell_count: 0,
  total_buy_token_amount: null,
  total_sell_token_amount: null,
  total_buy_usd: null,
  total_sell_usd: null,
});
const safe = (address: string): CgTokenInfo => ({
  address,
  name: null,
  symbol: null,
  gt_score: 60,
  holders: { count: 1000, distribution_percentage: { top_10: "30" } },
  mint_authority: "no",
  freeze_authority: "no",
  is_honeypot: "no",
});

const WSOL = "So11111111111111111111111111111111111111112";
const NATIVE = "11111111111111111111111111111111";
const JUP = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const RUG = "RugToken111111111111111111111111111111111111";
const FAKE_USDC = "FakeUsdc11111111111111111111111111111111111";
const fetchedAt = new Date("2026-12-05T12:00:00Z");

describe("buildPortfolio", () => {
  const view = buildPortfolio({
    walletAddress: "Wallet",
    fetchedAt,
    now: fetchedAt,
    balances: [
      bal({ address: NATIVE, token_type: "native", symbol: null, balance: "10", price_usd: "80", value_usd: "800", total_reserve_in_usd: "1000000000" }),
      bal({ address: JUP, symbol: "JUP", balance: "500", price_usd: "0.4", value_usd: "200", total_reserve_in_usd: "5000000" }),
      bal({ address: RUG, symbol: "RUG", balance: "1000000", price_usd: "0.0002", value_usd: "200", total_reserve_in_usd: "2000" }),
      bal({ address: FAKE_USDC, symbol: "USDC", balance: "5000", price_usd: null, value_usd: null }),
    ],
    pnl: [stat(WSOL, "60", "12.5"), stat(JUP, "0.5"), stat(RUG, "0.0002")],
    tokenInfo: new Map([
      [JUP, safe(JUP)],
      [RUG, { ...safe(RUG), freeze_authority: "yes" }],
    ]),
  });

  it("counts only priced, non-spam holdings in the total", () => {
    expect(view.totalValueUsd).toBe("1200.00");
    expect(view.spam.map((h) => h.symbol)).toEqual(["USDC"]);
  });

  it("computes unrealized PnL from the balance, ignoring CoinGecko's unrealized figure", () => {
    const sol = view.holdings.find((h) => h.isNative)!;
    expect(sol.symbol).toBe("SOL");
    expect(sol.avgBuyUsd).toBe("60"); // taken from wSOL buy history
    expect(sol.unrealizedPnlUsd).toBe("200.00"); // 10 x (80 - 60)
    expect(sol.unrealizedPnlPct).toBe("33.33");
    const jup = view.holdings.find((h) => h.symbol === "JUP")!;
    expect(jup.unrealizedPnlUsd).toBe("-50.00"); // 500 x (0.4 - 0.5)
    expect(jup.unrealizedPnlPct).toBe("-20.00");
  });

  it("portfolio PnL % is over the cost basis", () => {
    // cost = 600 + 250 + 200 = 1050; unrealized = 200 - 50 + 0 = 150
    expect(view.unrealizedPnlUsd).toBe("150.00");
    expect(view.unrealizedPnlPct).toBe("14.29");
    expect(view.realizedPnlUsd).toBe("12.50");
  });

  it("grades the risky token and the portfolio exposure", () => {
    const rug = view.holdings.find((h) => h.symbol === "RUG")!;
    expect(rug.risk.level).toBe("danger");
    expect(rug.risk.reasons).toEqual(
      expect.arrayContaining(["Creator can freeze tokens", "Pool only $2,000", "Position is 10% of the pool"]),
    );
    expect(view.dangerExposurePct).toBe("16.67"); // 200 / 1200
    expect(view.level).toBe("caution");
    expect(view.summary).toBe("17% danger-rated");
  });

  it("sorts holdings by value", () => {
    expect(view.holdings[0]!.symbol).toBe("SOL");
  });

  it("a token received without a buy has no entry and no PnL", () => {
    const v = buildPortfolio({
      walletAddress: "W",
      fetchedAt,
      now: fetchedAt,
      balances: [bal({ address: JUP, symbol: "JUP", balance: "1", price_usd: "1", value_usd: "1", total_reserve_in_usd: "5000000" })],
      pnl: [],
      tokenInfo: new Map([[JUP, safe(JUP)]]),
    });
    expect(v.holdings[0]!.unrealizedPnlUsd).toBeNull();
    expect(v.unrealizedPnlPct).toBeNull();
  });
});
