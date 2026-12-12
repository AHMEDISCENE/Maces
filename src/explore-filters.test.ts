
import { describe, expect, it, vi } from "vitest";
import type { CoinGecko } from "./coingecko/client.js";
import type { Db } from "./db/pool.js";
import { MarketService, type ExploreRow } from "./market/service.js";
import type { WalletSync } from "./trades/sync.js";

describe("Explore filter data", () => {
  const now = Date.parse("2026-12-12T10:00:00Z");
  const row = (address: string, liquidityUsd = "60000"): ExploreRow => ({
    address, symbol: "SAMPLE", name: "Sample", imageUrl: null, pool: "sample", createdAt: null, priceUsd: null,
    changePct: null, liquidityUsd, volumeUsd: null, fdvUsd: null, buys: null, sells: null,
    ch5m: null, ch1h: null, ch6h: null, ch24h: null, vol24hUsd: null, buys24h: null, sells24h: null,
  });

  it("uses one query for recent risk snapshots and separates unavailable security data from red checks", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ token_address: "sample-red", payload: { freeze_authority: "yes" } }] });
    const svc = new MarketService({ query } as unknown as Db, {} as CoinGecko, {} as WalletSync, () => now);
    const rows = await svc.exploreRisk([row("sample-red"), row("sample-unknown"), row("sample-thin", "9999.99")]);
    expect(query).toHaveBeenCalledOnce();
    expect(rows.map((r) => r.riskLevel)).toEqual(["danger", "not_checked", "danger"]);
    expect(rows[0].riskReason).toMatch(/freeze/);
    expect(rows[1].riskChecked).toBe(false);
  });

  it("preserves precision and uses the requested volume window without borrowing a different window", async () => {
    const megafilter = vi.fn().mockResolvedValue([{
      base: { address: "sample", symbol: "SAMPLE", name: "Sample" }, quote: { address: "quote" },
      pool: "sample-pool", createdAt: "2026-12-11T10:00:00Z", priceUsd: "1", reserveUsd: "9999.99",
      volume: { h1: "42.01", h24: "5000" }, change: {}, txns: {},
    }]);
    const svc = new MarketService({} as Db, { megafilter } as unknown as CoinGecko, {} as WalletSync, () => now);
    expect(await svc.explore("gainers", "1h")).toMatchObject([{ liquidityUsd: "9999.99", volumeUsd: "42.01", vol24hUsd: "5000" }]);
    expect(await svc.explore("gainers", "5m")).toMatchObject([{ volumeUsd: null }]);
    expect(await svc.explore("new", "5m")).toMatchObject([{ volumeUsd: "5000" }]);
  });
});
