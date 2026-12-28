import { describe, expect, it, vi } from "vitest";
import { CoinGecko } from "../coingecko/client.js";
import type { Db } from "../db/pool.js";
import type { WalletSync } from "../trades/sync.js";
import { parseNetworks } from "./networks.js";
import { MarketService, matchesSearch } from "./service.js";

const cake = "0x" + "c".repeat(40), wbnb = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const token = (id: string, symbol: string, coin: string | null = null) => ({ id, type: "token", attributes: { address: id.split("_")[1], symbol, name: symbol, coingecko_coin_id: coin } });
const pool = (base: string, quote: string, reserve = "90000") => ({ attributes: { address: "p", name: "x", reserve_in_usd: reserve, base_token_price_usd: "2", volume_usd: { h24: "5" } },
  relationships: { base_token: { data: { id: base } }, quote_token: { data: { id: quote } } } });
function market(answer: (u: URL) => unknown) {
  const urls: URL[] = [];
  const cg = new CoinGecko({ apiKey: "t", sleep: async () => {}, fetchImpl: (async (u: URL) => { urls.push(u); const a = answer(u); return a ? Response.json(a) : new Response("", { status: 404 }); }) as unknown as typeof fetch });
  return { svc: new MarketService({ query: vi.fn().mockResolvedValue({ rows: [] }) } as unknown as Db, cg, {} as WalletSync), urls };
}

describe("one market across chains", () => {
  it("keeps callers that don't ask for chains on Solana, and drops the rest when multichain is off", () => {
    expect(parseNetworks(undefined, true)).toEqual(["solana"]);
    expect(parseNetworks("bsc,solana,evil", true)).toEqual(["solana", "bsc"]);
    expect(parseNetworks("bsc,base", false)).toEqual(["solana"]);
  });

  it("finds a coin's picture once, on its own chain, and only from a safe address", async () => {
    const other = "0x" + "d".repeat(40), row = (address: string, image_url: string) => ({ id: "bsc_" + address, type: "token", attributes: { address, symbol: "X", name: "X", image_url } });
    const { svc, urls } = market(() => ({ data: [row(cake, "https://assets.coingecko.com/coins/images/1/small/cake.png"), row(other, "javascript:alert(1)")] }));
    const want = { [cake]: "https://assets.coingecko.com/coins/images/1/small/cake.png", [other]: null };
    expect(await svc.pictures([cake, other, "nonsense"], "bsc")).toEqual(want);
    expect(await svc.pictures([cake, other], "bsc")).toEqual(want);
    expect(urls).toHaveLength(1);
    expect(urls[0]!.pathname).toContain("/networks/bsc/");
  });

  it("explores every chain in one CoinGecko call and never mixes the same address on two chains", async () => {
    const { svc, urls } = market(() => ({ data: [pool("bsc_" + cake, "bsc_" + wbnb), pool("eth_" + cake, "eth_0xusd"), pool("solana_" + bonk, "solana_x"), pool("bsc_" + wbnb, "bsc_0x55d398326f99059ff775485246999027b3197955")],
      included: [token("bsc_" + cake, "CAKE"), token("eth_" + cake, "OTHER"), token("solana_" + bonk, "BONK")] }));
    const rows = await svc.explore("trending", "1h", ["solana", "ethereum", "base", "bsc"]);
    expect(urls).toHaveLength(1);
    expect(urls[0]!.searchParams.get("networks")).toBe("solana,eth,base,bsc");
    expect(rows.map((r) => [r.network, r.symbol])).toEqual([["bsc", "CAKE"], ["ethereum", "OTHER"], ["solana", "BONK"]]);
  });

  it("shows GME on Base and Ethereum even when one network has many matching pools", async () => {
    const { svc } = market((u) => {
      const net = u.searchParams.get("network")!;
      const ids = Array.from({ length: net === "eth" ? 8 : 1 }, (_, i) => net + "_0x" + String(i + 1).repeat(40));
      return { data: ids.map(id => pool(id, net + "_0xusd", net === "eth" ? "90000" : "9000")),
        included: ids.map(id => token(id, "GME")) };
    });
    const r = await svc.searchAll(1, "gme", ["ethereum", "base"]);
    expect(r.results.slice(0, 2).map(x => x.network)).toEqual(["ethereum", "base"]);
    expect(r.results).toHaveLength(9);
  });

  it("searches BNB with BNB Chain's own coin first, and names a chain it couldn't reach", async () => {
    const { svc } = market((u) => {
      if (u.pathname.includes("/tokens/multi/")) return { data: [{ attributes: { address: wbnb, symbol: "WBNB", name: "Wrapped BNB", price_usd: "600", total_reserve_in_usd: "1000" } }] };
      if (u.searchParams.get("network") === "eth") return null;
      if (u.searchParams.get("network") === "bsc") return { data: [pool("bsc_" + cake, "bsc_" + wbnb, "99999999")], included: [token("bsc_" + cake, "BNB")] };
      return { data: [] };
    });
    const r = await svc.searchAll(1, "BNB", ["solana", "ethereum", "bsc"]);
    expect(r.missing).toEqual(["ethereum"]);
    expect(r.results.map((x) => [x.network, x.symbol])).toEqual([["bsc", "WBNB"], ["bsc", "BNB"]]);
    expect(r.results[0]!.verified).toBe(true);
  });

  it("drops busy coins that have nothing to do with the search, and doesn't wait for a slow chain", async () => {
    const analos = "0x" + "a".repeat(40);
    const { svc } = market((u) => ({ data: u.searchParams.get("network") === "bsc" ? [pool("bsc_" + cake, "bsc_" + wbnb, "9999999"), pool("bsc_" + analos, "bsc_" + wbnb, "10")] : [], included: [token("bsc_" + cake, "SKYAI", "sky"), token("bsc_" + analos, "ANALOS")] }));
    expect((await svc.searchAll(1, "Analos", ["bsc"])).results.map((x) => x.symbol)).toEqual(["ANALOS"]);
    expect([matchesSearch("$wif", "WIF", null), matchesSearch("baby doge", "BD", "Baby Doge Coin"), matchesSearch("manchester", "KTA", "Keeta"), matchesSearch("币安", "币安人生", null)]).toEqual([true, true, false, true]);
    vi.useFakeTimers();
    const real = (svc as any).searchEvm.bind(svc); (svc as any).searchEvm = (q: string, n: string) => (n === "base" ? new Promise(() => {}) : real(q, n));
    const asked = svc.searchAll(1, "Analos", ["bsc", "base"]); await vi.advanceTimersByTimeAsync(4000); vi.useRealTimers();
    expect(await asked).toMatchObject({ missing: ["base"], results: [{ symbol: "ANALOS" }] });
  });

  it("sends a contract only to chains it can be on", async () => {
    const { svc, urls } = market((u) => ({ data: u.searchParams.get("network") === "bsc" ? [pool("bsc_" + cake, "bsc_" + wbnb)] : [], included: [token("bsc_" + cake, "CAKE")] }));
    const r = await svc.searchAll(1, cake, ["solana", "base", "bsc"]);
    expect(urls.map((u) => u.searchParams.get("network"))).toEqual(["base", "bsc"]);
    expect(r.results).toMatchObject([{ network: "bsc", address: cake }]);
  });
});
