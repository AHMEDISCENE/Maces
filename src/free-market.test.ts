import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CoinGecko, CoinGeckoError } from "./coingecko/client.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { BudgetError } from "./lib/usage.js";
import { FREE_CREDIT, PAID_CREDIT } from "./market/credit.js";
import { FreeMarket, sellBlock, text } from "./market/free.js";
import { MarketSource } from "./market/source.js";
import { KNOWN_TOKENS, NATIVE_SOL } from "./risk/rules.js";
import { WalletSync } from "./trades/sync.js";

const SOL = KNOWN_TOKENS.SOL!, BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", NFT = "2m3WekQxZHvHPm81ZucxeCYAs55ywviTk93gU9qYjCRP";
const CAKE = "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82", FAKE = "0x1111111111111111111111111111111111111111", WALLET = "9AhKqLR67hwapvG8SA2JFXaCshXc9nALJjpKaHZrsbkw";
// Shapes copied from real answers, 23 December 2026.
const jup = (id: string, symbol: string, usdPrice: number, more = {}) => ({ id, name: symbol, symbol, icon: "https://static.datapi.jup.ag/x.webp", decimals: 5, usdPrice, liquidity: 5431397, fdv: 1.6e8, mcap: 1.6e8, holderCount: 1000,
  audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 40 }, stats24h: { priceChange: 2.1, buyVolume: 10, sellVolume: 5, numBuys: 3, numSells: 1 }, firstPool: { id: "p1", createdAt: "2026-12-01T00:00:00Z" }, ...more });
const pair = (address: string, symbol: string, liq: number, chainId = "bsc") => ({ chainId, dexId: "pancakeswap", pairAddress: "0xpair" + symbol + liq, baseToken: { address, name: symbol, symbol }, quoteToken: { address: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", name: "Wrapped BNB", symbol: "WBNB" },
  priceUsd: "1.42", txns: { h24: { buys: 5, sells: 4 } }, volume: { h24: 900 }, priceChange: { h24: -1.5 }, liquidity: { usd: liq }, fdv: 1, marketCap: 1, pairCreatedAt: 1700000000000 });
const NOW = Date.parse("2026-12-23T15:00:00Z");

type Answer = unknown | number;
function market(answer: (url: string, body: any) => Answer, opts = {}) {
  const urls: string[] = [];
  const m = new FreeMarket({ rpc: "https://rpc.test", now: () => NOW, sleep: async () => {}, ...opts, fetchImpl: (async (u: any, init: any) => {
    const url = decodeURIComponent(String(u)); urls.push(url);
    const a = answer(url, init?.body ? JSON.parse(init.body) : null);
    return typeof a === "number" ? new Response("", { status: a }) : Response.json(a ?? {});
  }) as typeof fetch });
  return { m, urls };
}

describe("free market data", () => {
  it("never writes a tiny price in a shortened form", () => {
    expect(text(1.8855e-6)).toBe("0.0000018855");
    expect(text("0.000003825")).toBe("0.000003825");
    expect(text(null)).toBeNull();
    expect(text("")).toBeNull();
  });

  it("prices Solana coins from Jupiter in one call, and from DEX Screener when Jupiter fails", async () => {
    const a = market((u) => (u.includes("jup.ag") ? [jup(BONK, "Bonk", 1.8855e-6), jup(SOL, "SOL", 58.1)] : 500));
    const [x, y] = await Promise.all([a.m.tokenPrices([BONK, NATIVE_SOL]), a.m.tokenPrices([BONK, NFT])]);
    expect(x.prices).toEqual({ [BONK]: "0.0000018855", [NATIVE_SOL]: "58.1" });
    expect(y.prices[NFT]).toBeNull(); // unknown stays unknown
    expect(a.urls).toHaveLength(1);

    const b = market((u) => (u.includes("jup.ag") ? 429 : [{ ...pair(BONK, "Bonk", 100, "solana"), priceUsd: "0.0000019" }]));
    expect((await b.m.tokenPrices([BONK])).prices[BONK]).toBe("0.0000019");
    const c = market(() => 500);
    await expect(c.m.tokenPrices([BONK])).rejects.toBeInstanceOf(CoinGeckoError); // an outage is not "no price"
  });

  it("searches a chain, marking only listed contracts", async () => {
    const { m } = market((u) => u.includes("tokens.coingecko.com") ? { tokens: [{ chainId: 56, address: CAKE, logoURI: "https://assets.coingecko.com/coins/images/1/thumb/cake.png" }] }
      : u.includes("/search?q=cake WBNB") ? { pairs: [pair(CAKE, "Cake", 600000), pair(FAKE, "Cake", 9e9)] } : { pairs: [pair(BONK, "Cake", 5, "solana")] });
    const rows = await m.searchPools("cake", "bsc");
    expect(rows.map((r) => [r.base.address, r.base.coingecko_coin_id])).toEqual([[CAKE, "listed"], [FAKE, null]]);
    expect(rows[0]!.base.image_url).toContain("/small/");
  });

  it("names the chains that don't answer in Explore, and fails only when none do", async () => {
    const { m } = market((u) => (u.includes("jup.ag") ? [jup(BONK, "Bonk", 1)] : 500));
    const missing: string[] = [];
    const rows = await m.megafilter({ sort: "h1_trending", networks: "solana,eth" }, missing);
    expect(rows.map((r) => r.base.symbol)).toEqual(["Bonk"]);
    expect(missing).toEqual(["eth"]);
    await expect(m.megafilter({ sort: "h1_trending", networks: "eth,bsc" })).rejects.toBeInstanceOf(CoinGeckoError);
  });

  it("leaves worthless pools out of the gainers", async () => {
    const day = (priceChange: number) => ({ stats24h: { priceChange } });
    const { m } = market(() => [jup(BONK, "Real", 1, day(50)), jup(NFT, "Empty", 1, { ...day(90000), liquidity: 12 }), jup(SOL, "Down", 1, day(-5))]);
    expect((await m.megafilter({ sort: "h24_price_change_percentage_desc", networks: "solana" })).map((r) => r.base.symbol)).toEqual(["Real"]);
  });

  it("says a coin can be sold only when every way to block a sale was checked", () => {
    const clear = { non_transferable: "0", default_account_state: "1", balance_mutable_authority: { status: "0" }, transfer_hook: [], transfer_hook_upgradable: { status: "0" }, transfer_fee: {}, transfer_fee_upgradable: { status: "0" } };
    expect(sellBlock(clear)).toBe("no");
    expect(sellBlock({ ...clear, non_transferable: "1" })).toBe("yes");
    expect(sellBlock({ ...clear, transfer_hook: [{}] })).toBe("unknown");
    for (const k of Object.keys(clear)) expect(sellBlock({ ...clear, [k]: undefined }), k).toBe("unknown");
    expect(sellBlock(null)).toBe("unknown");
  });

  it("keeps contract facts unknown when nobody has them", async () => {
    const { m } = market((u) => (u.includes("jup.ag") ? [jup(BONK, "Bonk", 1, { audit: {} })] : 500));
    const i = (await m.tokenInfo(BONK)).data.attributes;
    expect([i.is_honeypot, i.mint_authority, i.freeze_authority, i.holders?.distribution_percentage?.top_10]).toEqual(["unknown", "unknown", "unknown", null]);
    await expect(m.tokenInfo(CAKE, "bsc")).rejects.toBeInstanceOf(CoinGeckoError);
  });

  const held = (mint: string, amount: string, decimals: number) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { amount, decimals } } } } } });
  const chain = (_u: string, b: any) => b.method === "getBalance" ? { result: { value: 2_500_000_000 } }
    : { result: { value: b.params[1].programId.startsWith("TokenkegQ") ? [held(BONK, "150000", 5), held(BONK, "50000", 5), held(NFT, "1", 0)] : [] } };
  it("reads a wallet from the network: adds accounts up, skips NFTs", async () => {
    const { m } = market((u, b) => (b ? chain(u, b) : [jup(SOL, "SOL", 58), jup(BONK, "Bonk", 3)]));
    const a = (await m.walletBalances(WALLET)).data.attributes;
    expect(a.balances.map((x) => [x.address, x.balance, x.value_usd])).toEqual([[NATIVE_SOL, "2.5", "145"], [BONK, "2", "6"]]);
    expect(a.total_value_usd).toBe("151");
  });
  it("fails, not $0, when prices are down", async () => {
    const { m } = market((u, b) => (b ? chain(u, b) : 500));
    await expect(m.walletBalances(WALLET)).rejects.toBeInstanceOf(CoinGeckoError);
  });

  it("draws history from DefiLlama, and a new coin's from its pool", async () => {
    const at = NOW / 1000 - 3600, prices = Array.from({ length: 40 }, (_, i) => ({ timestamp: at + i * 60, price: 1 + i }));
    const a = market((u) => (u.includes("llama") ? { coins: { ["solana:" + BONK]: { prices } } } : 500));
    const line = await a.m.poolCandles("p", "minute", 1, 60, BONK);
    expect([line.length, line[0]!.c, line.at(-1)!.c]).toEqual([40, 1, 40]);
    const b = market((u) => (u.includes("llama") ? { coins: {} } : { data: { attributes: { ohlcv_list: [[200, 2, 3, 1, 2, 9], [100, 1, 2, 1, 2, 9]] } } }));
    expect((await b.m.poolCandles("p", "minute", 1, 60, BONK)).map((c) => c.t)).toEqual([100, 200]);
  });

  it("prices a past swap with the last price before it, never one after", async () => {
    const swap = Date.parse("2026-12-20T10:07:30Z") / 1000;
    const { m } = market(() => ({ coins: { ["solana:" + SOL]: { prices: [{ timestamp: swap - 150, price: 60 }, { timestamp: swap + 30, price: 99 }] } } }));
    expect(await m.poolMinuteClose("p", swap, "base")).toEqual({ price: "60", at: new Date((swap - 150) * 1000), source: "DefiLlama" });
  });
});

describe("the switch between CoinGecko and the free sources", () => {
  const free = { tokenPrices: async () => ({ prices: { x: "free" }, reserves: {} }) } as unknown as FreeMarket;
  const setup = (fail: () => Error | null) => {
    let asked = 0, now = 0;
    const paid = new CoinGecko({ apiKey: "" });
    paid.tokenPrices = async () => { asked++; const e = fail(); if (e) throw e; return { prices: { x: "paid" }, reserves: {} }; };
    const s = new MarketSource(paid, free, () => {}, () => now);
    return { s, asked: () => asked, wait: (ms: number) => { now += ms; }, price: async (from: CoinGecko = s) => (await from.tokenPrices([])).prices.x };
  };

  it("moves over by itself when the key is refused, and tries again later", async () => {
    let ended = false;
    const t = setup(() => (ended ? new CoinGeckoError("no", 401, "x") : null));
    expect([await t.price(), t.s.credit()]).toEqual(["paid", PAID_CREDIT]);
    ended = true;
    expect([await t.price(), await t.price(), t.s.credit(), t.s.listsTrades]).toEqual(["free", "free", FREE_CREDIT, false]);
    expect(t.asked()).toBe(2); // the refused key isn't asked again
    ended = false; t.wait(11 * 60_000);
    expect([await t.price(), t.s.credit()]).toEqual(["paid", PAID_CREDIT]);
  });

  it("covers a single failure without giving up on the plan", async () => {
    const t = setup(() => new CoinGeckoError("busy", 500, "x"));
    expect(await t.price()).toBe("free");
    expect(t.s.resting).toBe(false);
    for (let i = 0; i < 4; i++) await t.price();
    expect(t.s.resting).toBe(true);
  });

  it("an unknown coin is not a fault", async () => {
    const t = setup(() => new CoinGeckoError("none", 404, "x"));
    for (let i = 0; i < 9; i++) await t.price();
    expect(t.s.resting).toBe(false);
  });

  it("background work over the day's budget goes free while people keep the plan", async () => {
    const t = setup(() => new BudgetError("used up"));
    expect(await t.price(t.s.background())).toBe("free");
    expect(t.s.resting).toBe(false);
    expect(await t.price()).toBe("free"); // for a person, it means the whole plan is spent
    expect(t.s.resting).toBe(true);
  });
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("a wallet on the free sources", () => {
  const schema = "free_" + Date.now(); let admin: Db, db: Db, id: number;
  const quiet = { info() {}, warn() {}, error() {} } as any;
  beforeAll(async () => {
    admin = createPool(url!); await admin.query(`CREATE SCHEMA ${schema}`);
    db = createPool(`${url}?options=-csearch_path%3D${schema}`); await migrate(db);
    const u = (await db.query("INSERT INTO users DEFAULT VALUES RETURNING id")).rows[0].id;
    id = Number((await db.query("INSERT INTO wallets (user_id, address, network, signed_message, signature) VALUES ($1,$2,'solana','test','test') RETURNING id", [u, WALLET])).rows[0].id);
  });
  afterAll(async () => { await db.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });

  it("finds new swaps in the transactions and keeps the entries CoinGecko worked out", async () => {
    const old = { address: BONK, average_buy_price_usd: "2", total_buy_count: 1 };
    await db.query("INSERT INTO wallet_snapshots (wallet_id, kind, payload) VALUES ($1,'pnl',$2)", [id, JSON.stringify({ data: { attributes: { token_stats: [old] } } })]);
    const { m } = market((u, b) => b ? { result: { value: b.method === "getBalance" ? 1e9 : [] } } : u.includes("llama") ? {} : u.includes("jup.ag") ? [jup(SOL, "SOL", 58)] : 500, { db });
    const sync = new WalletSync(db, m, quiet, async () => {});
    let reads = 0;
    sync.history = { transactions: async () => { reads++; return []; } } as any;
    const w = { id, address: WALLET, network: "solana" };
    await sync.syncNow(w); await sync.syncNow(w);
    expect(reads).toBe(2);
    expect((await sync.pnlStats(w)).find((s) => s.address === BONK)?.average_buy_price_usd).toBe("2");
    expect((await sync.portfolio(w))?.holdings.length).toBe(1);
  });

  it("keeps the last good Explore list across a restart", async () => {
    const good = market(() => [jup(BONK, "Bonk", 1)], { db });
    await good.m.megafilter({ sort: "h24_volume_usd_desc", networks: "solana" });
    await db.query("UPDATE market_cache SET fetched_at = $1", [new Date(NOW - 120_000)]);
    const down = market(() => 500, { db });
    expect((await down.m.megafilter({ sort: "h24_volume_usd_desc", networks: "solana" })).map((r) => r.base.symbol)).toEqual(["Bonk"]);
  });
});
