import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { CoinGecko } from "./coingecko/client.js";
import { Jupiter } from "./swap/jupiter.js";

const sol = "So11111111111111111111111111111111111111112";
const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

it("uses only verified venue pages for the selected pair and marks overlapping liquidity", () => {
  const source = readFileSync(new URL("./web/app.js", import.meta.url), "utf-8");
  const options = runInNewContext(
    source.slice(source.indexOf("const EXPLORE_VENUES"), source.indexOf("function swapForm(")) + "\nexploreVenueOptions",
    { SOL_MINT: sol, URLSearchParams, num: (v: string | null) => v == null || v === "" ? null : Number(v) },
  );
  const pool = (dex: string, reserveUsd: string | null, quote = sol) => ({ dex, reserveUsd, base: usdc, quote });
  expect(options([
    pool("raydium", "20"), pool("raydium-clmm", "40"), pool("orca", null),
    pool("orca", "1000", "other-mint"), pool("unlisted", "5000"),
  ], sol, usdc, ["Raydium CLMM 100%"])).toEqual([
    { name: "Raydium", url: "https://raydium.io/swap/?inputMint=sol&outputMint=" + usdc, included: true, liquidity: 40 },
    { name: "Orca", url: "https://www.orca.so/trade", included: false, liquidity: null },
  ]);
  expect(options([pool("raydium", "20")], usdc, sol)[0].url).toBe("https://raydium.io/swap/?inputMint=" + usdc + "&outputMint=sol");
  expect(options([pool("raydium", "20")], "https://other.test", sol)).toEqual([]);
});

it("keeps CoinGecko DEX identity and missing liquidity separate from the quote", async () => {
  const cg = new CoinGecko({ apiKey: "test", fetchImpl: async () => Response.json({
    data: [{ attributes: { address: "sample-pool", reserve_in_usd: null }, relationships: {
      base_token: { data: { id: "solana_" + sol } },
      quote_token: { data: { id: "solana_" + usdc } },
      dex: { data: { id: "raydium-clmm" } },
    } }],
  }) });
  expect(await cg.tokenPools(sol)).toEqual([{ address: "sample-pool", reserveUsd: null, base: sol, quote: usdc, dex: "raydium-clmm" }]);
});

it("keeps unavailable Jupiter fees and slippage unknown", async () => {
  const jup = new Jupiter({ apiKey: "test", fetchImpl: async () => Response.json({
    outAmount: "1000000", feeBps: null, slippageBps: null,
  }) });
  expect(await jup.order({ inputMint: sol, outputMint: usdc, amount: "1000000000" })).toMatchObject({
    outAmount: "1000000", feeBps: null, slippageBps: null, priceImpactPct: null,
  });
});
