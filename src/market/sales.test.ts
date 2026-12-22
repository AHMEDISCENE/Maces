import { describe, expect, it } from "vitest";
import { CoinGecko } from "../coingecko/client.js";
import { recentSales } from "./sales.js";

const mint = "A".repeat(44), dev = "B".repeat(44), holder = "C".repeat(44);
const now = Date.UTC(2026, 11, 14);
function sample(sender: string, hash: string, changes = {}) {
  return { attributes: { tx_hash: hash, kind: "sell", tx_from_address: sender, from_token_address: mint,
    to_token_address: "D".repeat(44), block_timestamp: new Date(now - 1000).toISOString(), volume_in_usd: "12", ...changes } };
}
function client(fail = false) {
  return new CoinGecko({ apiKey: "", fetchImpl: async input => {
    if (String(input).includes("/top_holders")) {
      if (fail) return new Response("", { status: 403 });
      return Response.json({ data: { attributes: { holders: [{ address: holder, rank: 4 }] } } });
    }
    return Response.json({ data: [sample(dev, "a"), sample(dev, "a"), sample(holder, "b"),
      sample(holder, "c", { kind: "buy" }), sample(holder, "d", { from_token_address: "other" }),
      sample(dev, "e", { block_timestamp: new Date(now - 86401000).toISOString() })] });
  } });
}
describe("sampled sales", () => {
  it("uses exact accounts and excludes buys, other mints, old and duplicate transactions", async () => {
    const result = await recentSales(client(), mint, Promise.resolve(dev), now);
    expect(result.sales).toBe(2);
    expect(result.sellersInMinute).toBe(2);
    expect(result.matches).toMatchObject([{ developer: true, usd: 12 }, { developer: false, rank: 4 }]);
  });
  it("reports unavailable identities separately from an empty result", async () => {
    expect(await recentSales(client(true), mint, Promise.resolve(null), now)).toMatchObject({
      developerKnown: false, holdersKnown: false, matches: [], sales: 2,
    });
  });
});
