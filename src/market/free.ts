import { safeImage } from "./images.js";
import { CoinGecko, CoinGeckoError } from "../coingecko/client.js";
import type { CgBalance, CgBalancesResponse, CgPnlResponse, CgTokenInfoResponse, CgTradesResponse, TriState } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import type { EvmCoin } from "../evm/wallets.js";
import { KNOWN_TOKENS, NATIVE_SOL } from "../risk/rules.js";
import { EVM_KEY, EVM_MAJORS, splitId, type EvmChain, type Network } from "./networks.js";

/**
 * Maces' market data without a paid plan. Every method answers in the same shape as the CoinGecko
 * client, so the rest of the app doesn't know or care which one it is talking to.
 *
 *   Solana coins, search, Explore   Jupiter, then DEX Screener
 *   Ethereum, Base, BNB coins       DEX Screener
 *   Explore on those chains         GeckoTerminal (its free limit is tiny, so lists are kept)
 *   Price history                   DefiLlama, then GeckoTerminal for coins it doesn't know
 *   Contract facts                  GoPlus and Jupiter
 *   Wallet balances                 the Solana network itself
 *   P&L                             Maces' own record of the wallet's swaps
 *
 * Something no free service answers comes back as unknown, never as a guess.
 */

const SOL = KNOWN_TOKENS.SOL!, USDC = KNOWN_TOKENS.USDC!, USDT = KNOWN_TOKENS.USDT!;
const DEX = "https://api.dexscreener.com", LLAMA = "https://coins.llama.fi", GOPLUS = "https://api.gopluslabs.io/api/v1", GECKO = "https://api.geckoterminal.com/api/v2";
const MINUTE = 60_000, HOUR = 60 * MINUTE;
const LLAMA_ID: Record<Network, string> = { solana: "solana", ethereum: "ethereum", base: "base", bsc: "bsc", hyperevm: "hyperliquid" };
const CHAIN_NO: Record<EvmChain, number> = { ethereum: 1, base: 8453, bsc: 56, hyperevm: 999 };
/** CoinGecko's public token lists: static files, no key. They say which contracts are listed coins. */
const LISTS: Record<EvmChain, string> = { ethereum: "uniswap", base: "base", bsc: "binance-smart-chain", hyperevm: "hyperevm" };
const WINDOWS = ["m5", "h1", "h6", "h24"] as const;
type W = (typeof WINDOWS)[number];
const JUP_WINDOW: Record<W, string> = { m5: "5m", h1: "1h", h6: "6h", h24: "24h" };
type PerWindow<T> = Partial<Record<W, T>>;

/** The chain behind a CoinGecko network id ("eth"); callers of this client use those ids. */
const chainOf = (id: string): Network => splitId(id + "_x").network ?? "solana";
const num = (v: unknown): number | null => { const n = typeof v === "string" && v.trim() === "" ? NaN : v == null ? NaN : Number(v); return Number.isFinite(n) ? n : null; };
/** Plain decimals: tiny prices must never reach the screen or the database as "1.8e-6" cut short. */
export const text = (v: unknown): string | null => {
  const n = num(v);
  if (n == null) return null;
  if (typeof v === "string") return v;
  const s = String(n);
  return /e-/.test(s) ? n.toFixed(Math.min(100, Number(s.split("e-")[1]) + 17)).replace(/0+$/, "") : /e\+/.test(s) ? n.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 0 }) : s;
};
const unavailable = (endpoint: string, status = 503) => new CoinGeckoError("Live data is temporarily unavailable. Please try again later.", status, endpoint);

/** One coin, whoever described it. */
interface Coin {
  address: string; name: string | null; symbol: string | null; image: string | null; decimals: number | null;
  price: number | null; liquidity: number | null; fdv: number | null; mcap: number | null;
  volume: PerWindow<number>; change: PerWindow<number>; txns: PerWindow<{ buys: number; sells: number }>;
  pool: string | null; createdAt: string | null;
  holders?: number | null; top?: number | null; canMint?: boolean | null; canFreeze?: boolean | null;
  dev?: string | null; twitter?: string | null; website?: string | null;
}

function fromJupiter(x: any): Coin | null {
  if (typeof x?.id !== "string") return null;
  const volume: Coin["volume"] = {}, change: Coin["change"] = {}, txns: Coin["txns"] = {};
  for (const w of WINDOWS) {
    const s = x["stats" + JUP_WINDOW[w]];
    if (!s) continue;
    const vol = (num(s.buyVolume) ?? 0) + (num(s.sellVolume) ?? 0), ch = num(s.priceChange);
    if (num(s.buyVolume) != null || num(s.sellVolume) != null) volume[w] = vol;
    if (ch != null) change[w] = ch;
    if (num(s.numBuys) != null || num(s.numSells) != null) txns[w] = { buys: num(s.numBuys) ?? 0, sells: num(s.numSells) ?? 0 };
  }
  // Jupiter lists the disabled flags only when it has read the mint: missing means unknown.
  const off = (v: unknown) => (typeof v === "boolean" ? !v : null);
  return { address: x.id, name: x.name ?? null, symbol: x.symbol ?? null, image: x.icon ?? null, decimals: num(x.decimals), price: num(x.usdPrice), liquidity: num(x.liquidity),
    fdv: num(x.fdv), mcap: num(x.mcap), volume, change, txns, pool: x.firstPool?.id ?? null, createdAt: x.firstPool?.createdAt ?? null,
    holders: num(x.holderCount), top: num(x.audit?.topHoldersPercentage),
    canMint: off(x.audit?.mintAuthorityDisabled) ?? (x.mintAuthority ? true : null), canFreeze: off(x.audit?.freezeAuthorityDisabled) ?? (x.freezeAuthority ? true : null),
    dev: x.dev ?? null, twitter: x.twitter ?? null, website: x.website ?? null };
}

/** A chain's own coin is often only the side others are priced in. Its price is still in the pair, but only well-known coins are read that way. */
function quoteSide(address: string, pairs: any[], same: (a: unknown) => boolean): Coin | null {
  const known = EVM_MAJORS.find((m) => m.address === address);
  if (!known) return null;
  const top = pairs.filter((p) => same(p?.quoteToken?.address) && (num(p.priceUsd) ?? 0) > 0 && (num(p.priceNative) ?? 0) > 0).sort((a, b) => (num(b.liquidity?.usd) ?? 0) - (num(a.liquidity?.usd) ?? 0));
  if (!top.length) return null;
  const liq = top.map((p) => num(p.liquidity?.usd)).filter((v): v is number => v != null);
  return { address, name: top[0].quoteToken.name ?? null, symbol: known.symbol, image: null, decimals: null, price: num(top[0].priceUsd)! / num(top[0].priceNative)!,
    liquidity: liq.length ? liq.reduce((a, b) => a + b, 0) : null, fdv: null, mcap: null, volume: {}, change: {}, txns: {}, pool: top[0].pairAddress ?? null, createdAt: null };
}
/** A coin from its DEX Screener pairs. Only pairs where it is the base side: prices are for that side. */
function fromPairs(address: string, pairs: any[]): Coin | null {
  const same = (a: unknown) => a === address || (address.startsWith("0x") && String(a).toLowerCase() === address);
  const mine = pairs.filter((p) => same(p?.baseToken?.address)).sort((a, b) => (num(b.liquidity?.usd) ?? 0) - (num(a.liquidity?.usd) ?? 0));
  const top = mine[0];
  if (!top) return quoteSide(address, pairs, same);
  const volume: Coin["volume"] = {}, change: Coin["change"] = {}, txns: Coin["txns"] = {};
  for (const w of WINDOWS) {
    const vols = mine.map((p) => num(p.volume?.[w])).filter((v): v is number => v != null);
    if (vols.length) volume[w] = vols.reduce((a, b) => a + b, 0);
    if (num(top.priceChange?.[w]) != null) change[w] = num(top.priceChange[w])!;
    if (top.txns?.[w]) txns[w] = { buys: num(top.txns[w].buys) ?? 0, sells: num(top.txns[w].sells) ?? 0 };
  }
  const liq = mine.map((p) => num(p.liquidity?.usd)).filter((v): v is number => v != null);
  return { address, name: top.baseToken.name ?? null, symbol: top.baseToken.symbol ?? null, image: top.info?.imageUrl ?? null, decimals: null, price: num(top.priceUsd),
    liquidity: liq.length ? liq.reduce((a, b) => a + b, 0) : null, fdv: num(top.fdv), mcap: num(top.marketCap), volume, change, txns,
    pool: top.pairAddress ?? null, createdAt: num(top.pairCreatedAt) ? new Date(num(top.pairCreatedAt)!).toISOString() : null };
}

/** The longest Explore list sent to a screen. */
const LIST_MAX = 200;

/** Spaces calls out to a service's free limit. A caller who would wait too long is told no instead. */
class Lane {
  private next = 0;
  private stamps: number[] = [];
  constructor(private readonly perMinute: number, private readonly maxWait: number, private readonly now: () => number, private readonly sleep: (ms: number) => Promise<void>) {}
  /** The service said slow down: hold everyone back for a moment. */
  pause(ms: number) { this.next = Math.max(this.next, this.now() + ms); }
  async take(name: string, wait = this.maxWait) {
    const t = this.now();
    this.stamps = this.stamps.filter((s) => s > t - MINUTE);
    const at = Math.max(t, this.next, this.stamps.length >= this.perMinute ? this.stamps[this.stamps.length - this.perMinute]! + MINUTE : 0);
    if (at - t > wait) throw unavailable(name, 429);
    this.stamps.push(at);
    if (at > t) await this.sleep(at - t);
  }
}

export interface FreeOptions {
  db?: Db;
  /** Optional free keys: each raises that service's limit. */
  jupiterKey?: string;
  jupiterUrl?: string;
  /** CoinGecko's free Demo plan. Used only where GeckoTerminal would be. */
  demoKey?: string;
  rpc?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class FreeMarket extends CoinGecko {
  private readonly o: Required<Pick<FreeOptions, "fetchImpl" | "now" | "sleep">> & FreeOptions;
  private readonly lanes: Record<"jup" | "dex" | "llama" | "plus" | "gecko" | "rpc" | "list", Lane>;
  private readonly kept = new Map<string, { at: number; value: unknown }>();
  private readonly flying = new Map<string, Promise<unknown>>();

  constructor(opts: FreeOptions = {}) {
    super({ apiKey: "" });
    this.o = { ...opts, fetchImpl: opts.fetchImpl ?? fetch, now: opts.now ?? Date.now, sleep: opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))) };
    const lane = (perMinute: number, wait: number) => new Lane(perMinute, wait, this.o.now, this.o.sleep);
    // Jupiter's limit is shared with swaps, so prices leave room for them.
    this.lanes = { jup: lane(opts.jupiterKey ? 45 : 24, 4000), dex: lane(240, 3000), llama: lane(120, 4000), plus: lane(25, 5000), gecko: lane(opts.demoKey ? 25 : 6, 8000), rpc: lane(120, 4000), list: lane(30, 8000) };
  }

  override background(): CoinGecko { return this; }
  override get listsTrades() { return false; }

  // ---- Talking to the services ----

  /** `patient` is for shared lists loaded in the background: they queue longer and try again once when told to slow down. */
  private async ask(lane: keyof FreeMarket["lanes"], url: string, init: RequestInit = {}, patient = false): Promise<any> {
    try { return await this.once(lane, url, init, patient ? 4 * MINUTE : undefined); }
    catch (e) {
      if (!patient || (e as CoinGeckoError).status !== 429) throw e;
      return this.once(lane, url, init, 4 * MINUTE);
    }
  }
  private async once(lane: keyof FreeMarket["lanes"], url: string, init: RequestInit, wait?: number): Promise<any> {
    await this.lanes[lane].take(lane, wait);
    let res: Response;
    try { res = await this.o.fetchImpl(url, { ...init, headers: { accept: "application/json", ...(init.headers as Record<string, string>) }, signal: AbortSignal.timeout(8000) }); }
    catch { throw unavailable(lane); }
    if (!res.ok) {
      if (res.status === 429) this.lanes[lane].pause(Math.min(60_000, (Number(res.headers.get("retry-after")) || (lane === "gecko" ? 30 : 5)) * 1000));
      await res.body?.cancel().catch(() => {});
      throw unavailable(lane, res.status);
    }
    return res.json().catch(() => { throw unavailable(lane); });
  }

  /**
   * One answer shared by everyone who asks within `ttl`. With `stale`, an old answer is returned at
   * once while a new one is fetched, and kept through an outage; `save` also keeps it across restarts.
   */
  private async keep<T>(key: string, ttl: number, load: () => Promise<T>, { stale = 0, save = false } = {}): Promise<T> {
    let hit = this.kept.get(key) as { at: number; value: T } | undefined;
    if (!hit && save && this.o.db) {
      const row = (await this.o.db.query<{ payload: T; fetched_at: Date }>("SELECT payload, fetched_at FROM market_cache WHERE key = $1", [key]).catch(() => null))?.rows[0];
      if (row) this.kept.set(key, hit = { at: new Date(row.fetched_at).getTime(), value: row.payload });
    }
    const age = hit ? this.o.now() - hit.at : Infinity;
    if (hit && age < ttl) return hit.value;
    let task = this.flying.get(key) as Promise<T> | undefined;
    if (!task) {
      task = load().then(async (value) => {
        if (this.kept.size >= 3000) this.kept.delete(this.kept.keys().next().value!);
        this.kept.delete(key); this.kept.set(key, { at: this.o.now(), value });
        if (save && this.o.db) await this.o.db.query("INSERT INTO market_cache (key, payload) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET payload = excluded.payload, fetched_at = now()", [key, JSON.stringify(value)]).catch(() => {});
        return value;
      }).finally(() => this.flying.delete(key));
      this.flying.set(key, task);
    }
    if (hit && age < ttl + stale) { task.catch(() => {}); return hit.value; }
    return task;
  }

  private jupiter(path: string, patient = false) {
    return this.ask("jup", (this.o.jupiterUrl || (this.o.jupiterKey ? "https://api.jup.ag" : "https://lite-api.jup.ag")).replace(/\/+$/, "") + path, this.o.jupiterKey ? { headers: { "x-api-key": this.o.jupiterKey } } : {}, patient);
  }
  /** GeckoTerminal, or the same data through a free CoinGecko Demo key when there is one. */
  private gecko(path: string, patient = false) {
    return this.o.demoKey ? this.ask("gecko", "https://api.coingecko.com/api/v3/onchain" + path, { headers: { "x-cg-demo-api-key": this.o.demoKey } }, patient) : this.ask("gecko", GECKO + path, {}, patient);
  }
  private async rpc(method: string, params: unknown[]): Promise<any> {
    if (!this.o.rpc) throw unavailable("rpc");
    const r = await this.ask("rpc", this.o.rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    if (r?.error || r?.result === undefined) throw unavailable("rpc");
    return r.result;
  }

  // ---- Coins ----

  private queue: { mints: Set<string>; done: Promise<Map<string, Coin>> } | null = null;
  /** Solana coins by mint. Requests made at the same moment travel together, 100 mints to a call. */
  private async solana(mints: string[]): Promise<Map<string, Coin>> {
    const out = new Map<string, Coin>(), ask: string[] = [];
    for (const m of new Set(mints)) {
      const hit = this.kept.get("sol|" + m);
      if (hit && this.o.now() - hit.at < 30_000) out.set(m, hit.value as Coin); else ask.push(m);
    }
    if (!ask.length) return out;
    if (!this.queue) {
      const batch = new Set<string>();
      const done = new Promise<void>((r) => setTimeout(r, 25)).then(() => { this.queue = null; return this.loadSolana([...batch]); });
      this.queue = { mints: batch, done };
    }
    ask.forEach((m) => this.queue!.mints.add(m));
    const got = await this.queue.done;
    for (const m of ask) if (got.has(m)) out.set(m, got.get(m)!);
    return out;
  }
  private async loadSolana(mints: string[]): Promise<Map<string, Coin>> {
    const out = new Map<string, Coin>();
    for (let i = 0; i < mints.length; i += 100) {
      const chunk = mints.slice(i, i + 100);
      let coins: (Coin | null)[];
      try { const rows = await this.jupiter("/tokens/v2/search?query=" + chunk.join(",")); coins = Array.isArray(rows) ? rows.map(fromJupiter) : []; }
      catch { coins = await this.pairsFor("solana", chunk); }
      for (const c of coins) if (c && chunk.includes(c.address)) { out.set(c.address, c); this.remember(c); }
    }
    return out;
  }
  private remember(c: Coin) {
    if (this.kept.size >= 3000) this.kept.delete(this.kept.keys().next().value!);
    this.kept.set("sol|" + c.address, { at: this.o.now(), value: c });
  }

  /** Coins by contract from DEX Screener, 30 to a call, each from its main pair. */
  private async pairsFor(n: Network, addresses: string[]): Promise<Coin[]> {
    const out: Coin[] = [];
    const chunks: string[][] = [];
    for (let i = 0; i < addresses.length; i += 30) chunks.push(addresses.slice(i, i + 30));
    const got = await Promise.all(chunks.map((chunk) => this.keep(`pairs|${n}|${chunk.join()}`, 30_000, () => this.ask("dex", `${DEX}/tokens/v1/${n}/${chunk.join(",")}`))));
    for (const [i, chunk] of chunks.entries()) {
      const rows = got[i];
      for (const a of chunk) { const c = Array.isArray(rows) ? fromPairs(a, rows) : null; if (c) out.push(c); }
    }
    return out;
  }
  private allPairs(n: Network, address: string): Promise<any[]> {
    return this.keep(`all|${n}|${address}`, MINUTE, async () => { const r = await this.ask("dex", `${DEX}/token-pairs/v1/${n}/${address}`); return Array.isArray(r) ? r : []; });
  }

  /** Listed coins on a chain: contract to logo. Fetched once a day and kept for good. */
  private async listed(n: EvmChain): Promise<Record<string, string>> {
    return Object.fromEntries(Object.entries(await this.coinList(n)).map(([a, c]) => [a, c.logo]));
  }
  coinList(n: EvmChain): Promise<Record<string, { logo: string; decimals: number; symbol: string; name: string }>> {
    return this.keep("coins|" + n, 24 * HOUR, async () => {
      // A plain file with no tight limit: never held up when GeckoTerminal asks us to slow down.
      const r = await this.ask("list", `https://tokens.coingecko.com/${LISTS[n]}/all.json`, {}, true);
      const out: Record<string, { logo: string; decimals: number; symbol: string; name: string }> = {};
      for (const t of r?.tokens ?? []) if (t?.chainId === CHAIN_NO[n] && EVM_KEY.test(String(t.address).toLowerCase())) out[String(t.address).toLowerCase()] = { logo: String(t.logoURI ?? "").replace("/thumb/", "/small/"), decimals: num(t.decimals) ?? 18, symbol: String(t.symbol ?? ""), name: String(t.name ?? "") };
      if (!Object.keys(out).length) throw unavailable("list");
      return out;
    }, { stale: 365 * 24 * HOUR, save: true });
  }
  coinsSeen(n: EvmChain) { return this.seen(n); }
  /** Prices for a wallet's coins: DEX Screener, with DefiLlama for the majors and for anything it doesn't have. */
  async evmCoins(n: EvmChain, addresses: string[]): Promise<Map<string, EvmCoin>> {
    const all = [...new Set(addresses)], major = (a: string) => EVM_MAJORS.some((m) => m.network === n && m.address === a);
    const [pairs, list] = await Promise.all([this.pairsFor(n, all).catch(() => [] as Coin[]), this.listed(n).catch(() => ({}) as Record<string, string>)]);
    const by = new Map(pairs.map((c) => [c.address, c])), ask = all.filter((a) => major(a) || !by.get(a)?.price).slice(0, 200), live = new Map<string, number>();
    for (let i = 0; i < ask.length; i += 50) {
      const r = await this.ask("llama", `${LLAMA}/prices/current/${ask.slice(i, i + 50).map((a) => LLAMA_ID[n] + ":" + a).join(",")}`).catch(() => null);
      for (const a of ask) { const p = num(r?.coins?.[LLAMA_ID[n] + ":" + a]?.price); if (p && p > 0) live.set(a, p); }
    }
    return new Map(all.map((a) => { const c = by.get(a); return [a, { address: a, symbol: c?.symbol ?? null, name: c?.name ?? null, image: list[a] || c?.image || null, price: text(live.get(a) ?? c?.price), liquidity: text(c?.liquidity), change24h: text(c?.change.h24) }]; }));
  }
  private async listing(n: Network, address: string): Promise<{ id: string | null; image: string | null }> {
    if (n === "solana") return { id: null, image: null }; // Jupiter's own verified flag is asked separately
    const list = await this.listed(n).catch(() => ({}) as Record<string, string>);
    const known = address in list || EVM_MAJORS.some((m) => m.network === n && m.address === address);
    return { id: known ? "listed" : null, image: list[address] || null };
  }

  override async tokenPrices(addresses: string[], network = "solana") {
    const prices: Record<string, string | null> = {}, reserves: Record<string, string | null> = {};
    const n = chainOf(network), key = (a: string) => (n === "solana" ? (a === NATIVE_SOL ? SOL : a) : a.toLowerCase());
    const unique = [...new Set(addresses)], keys = unique.map(key);
    const by = n === "solana" ? await this.solana(keys) : new Map((await this.pairsFor(n, [...new Set(keys)])).map((c) => [c.address, c]));
    for (const a of unique) { const c = by.get(key(a)); prices[a] = text(c?.price); reserves[a] = text(c?.liquidity); }
    return { prices, reserves };
  }

  override async token(address: string, network = "solana") {
    const n = chainOf(network), a = n === "solana" ? (address === NATIVE_SOL ? SOL : address) : address.toLowerCase();
    const [main, pairs, list] = await Promise.allSettled([n === "solana" ? this.solana([a]).then((m) => m.get(a) ?? null) : null, this.allPairs(n, a), this.listing(n, a)]);
    if (pairs.status === "rejected" && (n !== "solana" || main.status === "rejected")) throw pairs.reason;
    const found = pairs.status === "fulfilled" ? pairs.value : [];
    const c = (main.status === "fulfilled" ? main.value : null) ?? fromPairs(a, found);
    if (!c) throw unavailable("token", 404);
    const l = list.status === "fulfilled" ? list.value : { id: null, image: null };
    const pools = found.map((p) => ({ address: String(p.pairAddress), reserveUsd: text(p.liquidity?.usd), change24hPct: text(p.priceChange?.h24),
      tokenIsBase: String(p.baseToken?.address).toLowerCase() === a.toLowerCase(), liq: num(p.liquidity?.usd) ?? 0 }))
      .sort((x, y) => Number(y.tokenIsBase) - Number(x.tokenIsBase) || y.liq - x.liq).map(({ liq, ...p }) => p);
    if (!pools.length && c.pool) pools.push({ address: c.pool, reserveUsd: text(c.liquidity), change24hPct: null, tokenIsBase: true });
    // The change across all of a coin's trading beats one pool's.
    if (pools[0]?.tokenIsBase && c.change.h24 != null) pools[0].change24hPct = text(c.change.h24);
    return { address: a, name: c.name, symbol: c.symbol, price_usd: text(c.price), image_url: l.image ?? c.image, total_reserve_in_usd: text(c.liquidity), volume_usd: { h24: text(c.volume.h24) },
      fdv_usd: text(c.fdv), market_cap_usd: text(c.mcap), decimals: c.decimals, coingecko_coin_id: l.id, pools };
  }

  override async tokensMulti(addresses: string[], network = "solana") {
    const n = chainOf(network), list = addresses.map((a) => (n === "solana" ? a : a.toLowerCase()));
    const coins = n === "solana" ? [...(await this.solana(list)).values()] : await this.pairsFor(n, list);
    return Promise.all(coins.map(async (c) => {
      const l = await this.listing(n, c.address);
      return { address: c.address, name: c.name, symbol: c.symbol, image_url: l.image ?? c.image, price_usd: text(c.price), total_reserve_in_usd: text(c.liquidity), volume_usd: { h24: text(c.volume.h24) },
        fdv_usd: text(c.fdv), coingecko_coin_id: l.id,
        pool: c.pool ? { address: c.pool, createdAt: c.createdAt, change: strings(c.change), txns: c.txns as Record<string, { buys?: number; sells?: number }>, tokenIsBase: true } : null };
    }));
  }

  override async tokenPools(tokenAddress: string, network = "solana") {
    const n = chainOf(network), low = (a: string) => (n === "solana" ? a : a.toLowerCase());
    return (await this.allPairs(n, low(tokenAddress))).filter((p) => p?.pairAddress && p.baseToken?.address && p.quoteToken?.address)
      .sort((x, y) => (num(y.liquidity?.usd) ?? 0) - (num(x.liquidity?.usd) ?? 0))
      .map((p) => ({ address: String(p.pairAddress), reserveUsd: text(p.liquidity?.usd), dex: typeof p.dexId === "string" ? p.dexId : null, base: low(p.baseToken.address), quote: low(p.quoteToken.address) }));
  }

  override async poolBaseToken(poolAddress: string, network = "solana") {
    const n = chainOf(network), r = await this.ask("dex", `${DEX}/latest/dex/pairs/${n}/${poolAddress}`);
    return (r?.pairs ?? []).find((p: any) => p?.chainId === n && p.pairAddress === poolAddress)?.baseToken?.address ?? null;
  }

  // ---- Search ----

  override async searchPools(query: string, network = "solana") {
    const n = chainOf(network);
    if (n === "solana") {
      try {
        const rows = await this.jupiter("/tokens/v2/search?query=" + encodeURIComponent(query));
        const coins = (Array.isArray(rows) ? rows : []).map(fromJupiter).filter((c): c is Coin => !!c);
        coins.forEach((c) => this.remember(c));
        return coins.map((c) => ({ pool: c.pool ?? "", reserveUsd: text(c.liquidity), volume24hUsd: text(c.volume.h24),
          base: { address: c.address, name: c.name, symbol: c.symbol, image_url: c.image, coingecko_coin_id: null as string | null }, quote: { address: USDC, name: "USD Coin", symbol: "USDC" } }));
      } catch { /* DEX Screener below */ }
    }
    const find = (q: string): Promise<any[]> => this.keep("find|" + q.toLowerCase(), MINUTE, async () => (await this.ask("dex", `${DEX}/latest/dex/search?q=${encodeURIComponent(q)}`))?.pairs ?? []);
    // One search answers for every chain at once and the busiest crowds out the rest, so each chain
    // is also asked for pairs against its own coin.
    const pairs = EVM_KEY.test(query.toLowerCase()) ? await this.allPairs(n, query.toLowerCase())
      : (await Promise.all([find(query), n === "solana" ? [] : find(`${query} ${n === "bsc" ? "WBNB" : n === "hyperevm" ? "WHYPE" : "WETH"}`)])).flat();
    const seen = new Set<string>(), low = (a: string) => (n === "solana" ? a : a.toLowerCase());
    const mine = pairs.filter((p) => p?.chainId === n && p.pairAddress && p.baseToken?.address && p.quoteToken?.address && !seen.has(p.pairAddress) && !!seen.add(p.pairAddress));
    const side = async (t: any, image: string | null) => { const l = await this.listing(n, low(t.address)); return { address: low(t.address), name: t.name ?? null, symbol: t.symbol ?? null, image_url: l.image ?? image, coingecko_coin_id: l.id }; };
    return Promise.all(mine.map(async (p) => ({ pool: String(p.pairAddress), reserveUsd: text(p.liquidity?.usd), volume24hUsd: text(p.volume?.h24),
      base: await side(p.baseToken, p.info?.imageUrl ?? null), quote: await side(p.quoteToken, null) })));
  }

  // ---- Explore ----

  private solanaList(sort: string, w: W): Promise<Coin[]> {
    const load = async (path: string) => { const r = await this.jupiter(path, true); return (Array.isArray(r) ? r : []).map(fromJupiter).filter((c): c is Coin => !!c); };
    return this.keep(`jl|${sort}|${w}`, 45_000, async () => {
      if (sort === "new") {
        const fresh = await load("/tokens/v2/recent");
        const now = await this.solana(fresh.map((c) => c.address)).catch(() => new Map<string, Coin>()); // "recent" has no prices of its own
        return fresh.map((c) => ({ ...c, ...now.get(c.address), createdAt: c.createdAt }));
      }
      if (sort === "volume") return load("/tokens/v2/toptraded/24h?limit=100");
      if (sort === "trending") return load(`/tokens/v2/toptrending/${JUP_WINDOW[w]}?limit=100`);
      const both = [...(await load(`/tokens/v2/toptrending/${JUP_WINDOW[w]}?limit=100`)), ...(await load(`/tokens/v2/toptraded/${JUP_WINDOW[w]}?limit=100`))];
      return [...new Map(both.map((c) => [c.address, c])).values()];
    }, { stale: 10 * MINUTE, save: true });
  }

  private evmList(n: EvmChain, sort: string, w: W) {
    const id = n === "ethereum" ? "eth" : n;
    const load = (what: string, key: string) => this.keep(`gl|${n}|${key}`, 7 * MINUTE, async () => {
      const rows = poolRows(await this.gecko(`/networks/${id}/${what}`, true));
      await this.notice(n, rows, sort === "new" ? "fresh" : "seen");
      return rows;
    }, { stale: 2 * HOUR, save: true });
    const trending = () => load(`trending_pools?include=base_token,quote_token&duration=${JUP_WINDOW[w]}`, "trending|" + w);
    const volume = () => load("pools?include=base_token,quote_token&sort=h24_volume_usd_desc", "volume");
    if (sort === "new") return load("new_pools?include=base_token,quote_token", "new");
    if (sort === "volume") return volume();
    if (sort === "trending") return trending();
    return Promise.allSettled([trending(), volume()]).then((got) => {
      const rows = got.flatMap((g) => (g.status === "fulfilled" ? g.value : []));
      if (!rows.length) throw unavailable("explore");
      return [...new Map(rows.map((r) => [r.pool, r] as const)).values()];
    });
  }

  /** Coins seen in any list on a chain, newest first, kept so Maces can make its own list from them. */
  private async seen(n: EvmChain, kind: "seen" | "fresh" = "seen"): Promise<string[]> { return this.keep(`${kind}|${n}`, 365 * 24 * HOUR, async () => [] as string[], { save: true }); }
  /** New coins are kept apart, so a rush of them never pushes out the ones people trade. */
  private async notice(n: EvmChain, rows: PoolRow[], kind: "seen" | "fresh" = "seen") {
    const all = [...new Set([...rows.map((r) => r.base.address.toLowerCase()).filter((a) => EVM_KEY.test(a)), ...(await this.seen(n, kind))])].slice(0, 300);
    this.kept.set(`${kind}|${n}`, { at: this.o.now(), value: all });
    await this.o.db?.query("INSERT INTO market_cache (key, payload) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET payload = excluded.payload, fetched_at = now()", [`${kind}|${n}`, JSON.stringify(all)]).catch(() => {});
  }
  /** Maces' own list, without GeckoTerminal: the coins it knows on this chain, with live figures from DEX Screener. */
  private async ownList(n: EvmChain, sort: string, w: W): Promise<PoolRow[]> {
    const fresh = sort === "new";
    const known = [...new Set([...(fresh ? [] : await this.leaders(n)), ...(await this.seen(n, fresh ? "fresh" : "seen")), ...(fresh ? [] : EVM_MAJORS.filter((m) => m.network === n).map((m) => m.address))])];
    if (known.length < 20) throw unavailable("explore");
    known.splice(450);
    const live = await this.keep(`own|${n}|${fresh}`, 2 * MINUTE, () => this.pairsFor(n, known), { stale: 10 * MINUTE });
    const coins = live.filter((c) => fresh ? Date.parse(c.createdAt ?? "") > this.o.now() - 48 * HOUR : (c.liquidity ?? 0) >= 5000);
    if (!coins.length) throw unavailable("explore");
    const quote = EVM_MAJORS.find((m) => m.network === n && m.quote)!;
    return coins.sort((a, b) => (b.volume[w] ?? 0) - (a.volume[w] ?? 0)).map((c) => ({ network: n, pool: c.pool ?? "", createdAt: c.createdAt, reserveUsd: text(c.liquidity), priceUsd: text(c.price), fdvUsd: text(c.fdv),
      volume: strings(c.volume), change: strings(c.change), txns: c.txns as PoolRow["txns"],
      base: { address: c.address, name: c.name, symbol: c.symbol, image_url: c.image }, quote: { address: quote.address, name: quote.symbol, symbol: quote.symbol, image_url: null } }));
  }
  /** GeckoTerminal's list (20 pools), made longer with the other coins Maces knows there. Without it, Maces' own at once, except for what is new. */
  private async evmReady(n: EvmChain, sort: string, w: W): Promise<PoolRow[]> {
    const list = this.evmList(n, sort, w);
    const [first, own] = await Promise.all([this.soon(list, 1500).catch(() => null), this.soon(this.ownList(n, sort, w), 4000).catch(() => [] as PoolRow[])]);
    const main = first ?? (own.length && sort !== "new" ? [] : await this.soon(list, 4500));
    const had = new Set(main.flatMap((r) => [r.base.address, r.quote.address].map((a) => a.toLowerCase())));
    return this.faces(n, [...main, ...own.filter((r) => !had.has(r.base.address))]);
  }
  /** Fills in missing pictures: the public coin list first, then DEX Screener. */
  private async faces<T extends { base: { address: string; image_url: string | null }; quote: { address: string; image_url: string | null } }>(n: Network, rows: T[]): Promise<T[]> {
    const key = (a: string) => (n === "solana" ? a : a.toLowerCase());
    const list = n === "solana" ? {} : await this.soon(this.listed(n), 2000).catch(() => ({}) as Record<string, string>);
    const known = (t: { address: string; image_url: string | null }) => safeImage(t.image_url) ?? safeImage((list as Record<string, string>)[key(t.address)]);
    const bare = [...new Set(rows.flatMap((r) => [r.base, r.quote]).filter((t) => !known(t)).map((t) => key(t.address)))].slice(0, 150);
    const found = new Map(bare.length ? (await this.soon(this.pairsFor(n, bare), 2500).catch(() => [] as Coin[])).map((c) => [c.address, c.image]) : []);
    return rows.map((r) => ({ ...r, base: { ...r.base, image_url: known(r.base) ?? found.get(key(r.base.address)) ?? null }, quote: { ...r.quote, image_url: known(r.quote) ?? found.get(key(r.quote.address)) ?? null } }));
  }

  private warming: ReturnType<typeof setInterval> | null = null;
  /**
   * Keeps the Explore lists for these chains ready, so nobody waits for GeckoTerminal. One list every
   * 25 seconds, the most used first, which leaves most of its small limit for charts.
   */
  private runId=0;
  warm(everyMs = 25_000) {
    const run=++this.runId;
    const jobs = ([["trending", "h1"], ["volume", "h24"], ["new", "h24"], ["trending", "h24"], ["trending", "h6"], ["trending", "m5"]] as [string, W][])
      .flatMap(([sort, w]) => (["ethereum", "base", "bsc", "hyperevm"] as EvmChain[]).map((n) => ({ n, sort, w })));
    // Further pages, a few times a day: they teach Maces more coins, which make every list longer.
    const deep = [2, 3, 4, 5].flatMap((page) => (["ethereum", "base", "bsc", "hyperevm"] as EvmChain[]).map((n) => ({ n, page })));
    let i = 0, d = 0;
    const step = () => {
      if (i % 3 === 2 && d < deep.length) { i++; const j = deep[d++]!; this.deeper(j.n, j.page).catch(() => {}); return; }
      if (i % 1500 === 0) d = 0;
      const j = jobs[i++ % jobs.length]!; this.evmList(j.n, j.sort, j.w).catch(() => {});
    };
    step();
    this.warming = setInterval(step, everyMs);
    this.warming.unref?.();
    const sweepAll = async () => { for (const n of ["hyperevm", "base", "bsc", "ethereum"] as EvmChain[]) { if(run!==this.runId)return; await this.sweep(n).catch(async()=>{ if(run!==this.runId)return; await this.o.sleep(90_000); if(run===this.runId)await this.sweep(n); }).catch(()=>{}); } };
    this.sweeping = setInterval(() => void sweepAll(), HOUR);
    this.sweeping.unref?.();
    void sweepAll();
  }
  /** The most traded of a chain's publicly listed coins, from the last sweep. */
  private leaders(n: EvmChain): Promise<string[]> { return this.keep(`top|${n}`, 365 * 24 * HOUR, async () => [] as string[], { save: true }); }
  /** Looks every listed coin of a chain up on DEX Screener, 30 at a time, and keeps the 250 with the most trading. Twice a day, unhurried. */
  async sweep(n: EvmChain, pauseMs = 1000): Promise<number> {
    const run=this.runId;
    return this.keep(`swept|${n}`, 12 * HOUR, async () => {
      const all = Object.keys(await this.coinList(n)), live: Coin[] = [];
      let asked = 0, failed = 0;
      for (let i = 0; i < all.length; i += 30, asked++) {
        if(run!==this.runId)throw unavailable("paused");
        const chunk = all.slice(i, i + 30);
        const rows = await this.ask("dex", `${DEX}/tokens/v1/${n}/${chunk.join(",")}`, {}, true).catch(() => { failed++; return null; });
        if (Array.isArray(rows)) for (const a of chunk) { const c = fromPairs(a, rows); if (c && (c.liquidity ?? 0) >= 5000 && (c.volume.h24 ?? 0) > 0) live.push(c); }
        if (pauseMs) await this.o.sleep(pauseMs);
      }
      if (!live.length || failed > asked / 4) throw unavailable("sweep");
      const top = live.sort((a, b) => b.volume.h24! - a.volume.h24!).slice(0, 250).map((c) => c.address);
      this.kept.set(`top|${n}`, { at: this.o.now(), value: top });
      await this.o.db?.query("INSERT INTO market_cache (key, payload) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET payload = excluded.payload, fetched_at = now()", [`top|${n}`, JSON.stringify(top)]).catch(() => {});
      return top.length;
    }, { save: true });
  }
  private deeper(n: EvmChain, page: number) {
    return this.keep(`deep|${n}|${page}`, 6 * HOUR, async () => {
      const rows = poolRows(await this.gecko(`/networks/${n === "ethereum" ? "eth" : n}/pools?include=base_token,quote_token&sort=h24_volume_usd_desc&page=${page}`, true));
      await this.notice(n, rows);
      return rows.length;
    }, { save: true });
  }
  private sweeping: ReturnType<typeof setInterval> | null = null;
  stopWarming() { this.runId++; if (this.warming) clearInterval(this.warming); if (this.sweeping) clearInterval(this.sweeping); }

  /** Waits a few seconds for a list. One still queued carries on loading and is there on the next look. */
  private async soon<T>(list: Promise<T>, ms = 6000): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    list.catch(() => {});
    try { return await Promise.race([list, new Promise<never>((_, no) => { timer = setTimeout(() => no(unavailable("explore")), ms); })]); }
    finally { clearTimeout(timer); }
  }

  /** Explore's list, in the shape of CoinGecko's filter. `missing` collects the chains that didn't answer. */
  override async megafilter(params: Record<string, string | number>, missing: string[] = []) {
    const sort = String(params.sort ?? ""), w = (WINDOWS.find((x) => sort.startsWith(x + "_")) ?? "h24") as W;
    const kind = sort.includes("trending") ? "trending" : sort.includes("created") ? "new" : sort.includes("price_change") ? "gainers" : "volume";
    const ids = String(params.networks ?? "solana").split(",");
    const got = await Promise.allSettled(ids.map(async (id) => {
      const n = chainOf(id);
      if (n !== "solana") return this.evmReady(n, kind, w);
      return this.faces("solana", (await this.soon(this.solanaList(kind, w))).map((c) => ({ network: n as Network | undefined, pool: c.pool ?? "", createdAt: c.createdAt, reserveUsd: text(c.liquidity), priceUsd: text(c.price), fdvUsd: text(c.fdv),
        volume: strings(c.volume), change: strings(c.change), txns: c.txns as Record<string, { buys?: number; sells?: number }>,
        base: { address: c.address, name: c.name, symbol: c.symbol, image_url: c.image }, quote: { address: USDC, name: "USD Coin" as string | null, symbol: "USDC" as string | null, image_url: null as string | null } })));
    }));
    got.forEach((g, i) => { if (g.status === "rejected") missing.push(ids[i]!); });
    if (missing.length >= ids.length) throw (got[0] as PromiseRejectedResult).reason;
    const lists = got.map((g) => (g.status === "fulfilled" ? g.value : []));
    const by = (f: (r: (typeof lists)[number][number]) => number) => lists.flat().sort((a, b) => f(b) - f(a));
    if (kind === "volume") return by((r) => num(r.volume.h24) ?? 0).slice(0, LIST_MAX);
    if (kind === "new") return by((r) => Date.parse(r.createdAt ?? "") || 0).slice(0, LIST_MAX);
    // A coin nobody can really trade shows any percentage it likes: gainers need some money behind them.
    if (kind === "gainers") return by((r) => num(r.change[w]) ?? -Infinity).filter((r) => (num(r.change[w]) ?? 0) > 0 && (num(r.reserveUsd) ?? 0) >= 5000).slice(0, LIST_MAX);
    // Trending has no score two services share, so the chains take turns, each in its own order.
    const out: (typeof lists)[number] = [];
    for (let i = 0; out.length < LIST_MAX && lists.some((l) => i < l.length); i++) for (const l of lists) if (l[i]) out.push(l[i]!);
    return out;
  }

  override async newPools(network = "solana") {
    const rows = await this.megafilter({ networks: network, sort: "pool_created_at_desc" });
    return rows.map((r) => ({ pool: r.pool, createdAt: r.createdAt, reserveUsd: r.reserveUsd, priceUsd: r.priceUsd, volume1hUsd: r.volume.h1 ?? null, change1hPct: r.change.h1 ?? null,
      buys1h: r.txns.h1?.buys ?? null, sells1h: r.txns.h1?.sells ?? null, dex: null, base: r.base, quote: r.quote }));
  }

  // ---- Price history ----

  private charts = new Map<string, { coins: Set<string>; done: Promise<any> }>();
  /** Prices over time from DefiLlama. Charts opened together (a portfolio) share calls, 5 coins each. */
  private async line(n: Network, token: string, start: number, span: number, period: string): Promise<{ timestamp: number; price: number }[]> {
    const id = LLAMA_ID[n] + ":" + (n === "solana" ? token : token.toLowerCase()), key = `${start}|${span}|${period}`;
    let batch = this.charts.get(key);
    if (!batch || batch.coins.size >= 5) {
      const coins = new Set<string>();
      const mine = { coins, done: new Promise<void>((r) => setTimeout(r, 25)).then(() => {
        if (this.charts.get(key) === mine) this.charts.delete(key);
        return this.ask("llama", `${LLAMA}/chart/${[...coins].join(",")}?start=${start}&span=${span}&period=${period}`);
      }) };
      this.charts.set(key, batch = mine);
    }
    batch.coins.add(id);
    const r = await batch.done;
    return (r?.coins?.[id]?.prices ?? []).filter((p: any) => num(p?.timestamp) != null && (num(p?.price) ?? 0) > 0);
  }

  override async poolCandles(pool: string, timeframe: "minute" | "hour" | "day", aggregate: number, limit: number, token: string, network = "solana") {
    const n = chainOf(network), step = (timeframe === "minute" ? 60 : timeframe === "hour" ? 3600 : 86400) * aggregate;
    const ttl = timeframe === "day" ? 2 * HOUR : timeframe === "hour" ? 20 * MINUTE : aggregate === 1 ? MINUTE : 4 * MINUTE;
    return this.keep(`c|${n}|${token}|${step}|${limit}`, ttl, async () => {
      // The same start for everyone in the same step, so charts opened together can share a call.
      const end = Math.floor(this.o.now() / 1000 / step) * step, start = end - (limit - 1) * step;
      const points = await this.line(n, token, start, limit, `${aggregate}${timeframe[0] === "m" ? "m" : timeframe[0]}`).catch(() => []);
      const tidy = (ps: { timestamp: number; price: number }[]) => [...new Map(ps.map((p) => [p.timestamp, p])).values()].sort((a, b) => a.timestamp - b.timestamp)
        .map((p) => ({ t: p.timestamp, o: p.price, h: p.price, l: p.price, c: p.price, v: 0 }));
      const line = tidy(points);
      if (line.length >= Math.min(8, limit / 4)) return line;
      // Too new or too small for DefiLlama: its pool's own candles.
      try {
        const r = await this.gecko(`/networks/${n === "ethereum" ? "eth" : n}/pools/${pool}/ohlcv/${timeframe}?aggregate=${aggregate}&limit=${limit}&currency=usd&token=${token}`);
        const candles = (r?.data?.attributes?.ohlcv_list ?? []).map((c: number[]) => ({ t: Number(c[0]), o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5]) })).reverse();
        return candles.length > line.length ? candles : line;
      } catch (e) {
        if (line.length >= 2) return line;
        // DefiLlama keeps only hourly prices for some chains: a rougher line beats none.
        const hours = Math.floor((limit * step) / 3600), rough = step < 3600 && hours >= 6 ? tidy(await this.line(n, token, start, hours, "1h").catch(() => [])) : [];
        if (rough.length >= 4) return rough;
        throw e;
      }
    }, { stale: timeframe === "day" ? 12 * HOUR : 0, save: timeframe === "day" });
  }

  /**
   * The dollar price at a past minute, to value a swap. Read in blocks of 4 hours at 5-minute steps,
   * so filling in a wallet's history costs a few calls, not one per swap.
   */
  override async poolMinuteClose(pool: string, beforeUnix: number, token: string, network = "solana"): Promise<{ price: string; at: Date; source?: string } | null> {
    const n = chainOf(network), coin = token === "base" ? SOL : token === "quote" ? (pool === "BZtgQEyS6eXUXicYPHecYQ7PybqodXQMvkjUbP4R8mUU" ? USDT : USDC) : token;
    const block = 4 * 3600, start = Math.floor(beforeUnix / block) * block, now = this.o.now() / 1000;
    const past = start + block < now - 600;
    const points = await this.keep(`m|${n}|${coin}|${start}`, past ? 24 * HOUR : MINUTE, () => this.line(n, coin, start, 49, "5m"));
    let best = points.filter((p) => p.timestamp <= beforeUnix).sort((a, b) => b.timestamp - a.timestamp)[0];
    // A swap from moments ago is newer than any history: the live price is the closest there is.
    let source = "DefiLlama";
    if (n === "solana" && now - beforeUnix < 240 && (!best || beforeUnix - best.timestamp > 300)) {
      const live = (await this.solana([coin])).get(coin)?.price;
      if (live) source = "Jupiter";
      if (live) best = { timestamp: Math.floor(beforeUnix / 60) * 60, price: live };
    }
    return best ? { price: text(best.price)!, at: new Date(best.timestamp * 1000), source } : null;
  }

  // ---- Contract facts ----

  private scan(n: Network, a: string): Promise<any> {
    return this.keep(`plus|${n}|${a}`, 30 * MINUTE, async () => {
      const r = await this.ask("plus", `${GOPLUS}/${n === "solana" ? "solana/token_security" : "token_security/" + CHAIN_NO[n]}?contract_addresses=${a}`);
      if (!r?.result?.[a]) throw unavailable("token_info"); // over its limit GoPlus answers 200 with no result: don't remember that
      return r.result[a];
    });
  }

  override async tokenInfo(tokenAddress: string, network = "solana"): Promise<CgTokenInfoResponse> {
    const n = chainOf(network), a = n === "solana" ? tokenAddress : tokenAddress.toLowerCase();
    const tri = (v: boolean | null | undefined): TriState => (v == null ? "unknown" : v ? "yes" : "no");
    const scan = await this.scan(n, a).catch(() => null);
    const top10 = Array.isArray(scan?.holders) && scan.holders.length ? Math.min(100, scan.holders.slice(0, 10).reduce((s: number, h: any) => s + (num(h?.percent) ?? 0), 0) * 100) : null;
    const flag = (v: unknown) => (v === "1" ? true : v === "0" ? false : null);
    const base = { address: a, gt_score: null, source: "free" as const };
    if (n !== "solana") {
      if (!scan) throw unavailable("token_info");
      return { data: { id: a, type: "token", attributes: { ...base, name: scan.token_name ?? null, symbol: scan.token_symbol ?? null, is_honeypot: tri(flag(scan.is_honeypot)), mint_authority: tri(flag(scan.is_mintable)), freeze_authority: null,
        holders: { count: num(scan.holder_count), distribution_percentage: { top_10: text(top10) } } } } };
    }
    const c = (await this.solana([a]).catch(() => null))?.get(a) ?? null;
    if (!scan && !c) throw unavailable("token_info");
    const facts = { address: a, name: c?.name ?? scan?.metadata?.name ?? null, symbol: c?.symbol ?? scan?.metadata?.symbol ?? null };
    return { data: { id: a, type: "token", attributes: { ...base, ...facts, is_honeypot: sellBlock(scan),
      mint_authority: tri(flag(scan?.mintable?.status) ?? c?.canMint), freeze_authority: tri(flag(scan?.freezable?.status) ?? c?.canFreeze),
      holders: { count: c?.holders ?? num(scan?.holder_count), distribution_percentage: { top_10: text(top10 ?? c?.top) } }, developer_address: c?.dev ?? null,
      ...({ twitter_handle: c?.twitter ?? null, websites: c?.website ? [c.website] : [] }) } } };
  }

  // ---- Wallets ----

  /** What a Solana wallet holds, read from the network, priced by Jupiter. */
  override async walletBalances(address: string, network = "solana"): Promise<CgBalancesResponse> {
    if (chainOf(network) !== "solana") throw unavailable("wallet_balances", 501);
    const programs = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
    const [lamports, ...accounts] = await Promise.all([this.rpc("getBalance", [address]), ...programs.map((programId) => this.rpc("getTokenAccountsByOwner", [address, { programId }, { encoding: "jsonParsed" }]))]);
    if (num(lamports?.value) == null) throw unavailable("wallet_balances");
    const held = new Map<string, { raw: bigint; decimals: number }>();
    for (const x of accounts.flatMap((r) => r?.value ?? [])) {
      const i = x?.account?.data?.parsed?.info, raw = /^\d+$/.test(i?.tokenAmount?.amount ?? "") ? BigInt(i.tokenAmount.amount) : 0n;
      if (!i?.mint || raw <= 0n || (i.tokenAmount.decimals === 0 && raw === 1n)) continue; // one of something indivisible is an NFT
      held.set(i.mint, { raw: raw + (held.get(i.mint)?.raw ?? 0n), decimals: i.tokenAmount.decimals });
    }
    const coins = await this.solana([SOL, ...held.keys()]);
    // Without SOL's price nothing here can be valued: keep the last good portfolio, don't show $0.
    if (!coins.get(SOL)?.price) throw unavailable("wallet_balances");
    const row = (id: string, c: Coin | undefined, raw: bigint, decimals: number): CgBalance => {
      const balance = units(raw, decimals), value = c?.price != null ? Number(balance) * c.price : null;
      return { network: "solana", address: id, token_type: id === NATIVE_SOL ? "native" : "spl", name: id === NATIVE_SOL ? "Solana" : (c?.name ?? null), symbol: id === NATIVE_SOL ? "SOL" : (c?.symbol ?? null), decimals,
        coingecko_coin_id: null, balance_raw: String(raw), balance, price_usd: text(c?.price), value_usd: text(value), h24_price_change_percentage: text(c?.change.h24), total_reserve_in_usd: text(c?.liquidity),
        ...(c?.image ? { image_url: c.image } : {}) } as CgBalance;
    };
    const balances = [row(NATIVE_SOL, coins.get(SOL), BigInt(lamports.value), 9), ...[...held].map(([mint, h]) => row(mint, coins.get(mint), h.raw, h.decimals))]
      .filter((b) => b.balance_raw !== "0").sort((a, b) => Number(b.value_usd ?? 0) - Number(a.value_usd ?? 0));
    const total = text(balances.reduce((s, b) => s + Number(b.value_usd ?? 0), 0))!;
    return { data: { id: address, type: "wallet_balance", attributes: { wallet_address: address, total_value_usd: total, total_holdings: balances.length,
      networks: [{ network: "solana", value_usd: total, holdings: balances.length, last_updated_at: new Date(this.o.now()).toISOString() }], balances } } };
  }

  /** No free service lists a wallet's trades. Maces reads them from the transactions themselves. */
  override async walletTrades(): Promise<CgTradesResponse> { return { data: [] }; }
  /** P&L comes from the swaps Maces has stored; there is nothing to add here, and `source` says so. */
  override async walletPnl(address: string): Promise<CgPnlResponse> {
    return { data: { id: address, type: "wallet_pnl", attributes: { wallet_address: address, total_realized_pnl_usd: null, total_unrealized_pnl_usd: null, token_stats: [], source: "free" } } };
  }

  // ---- The few raw lookups ----

  override async get<T>(endpoint: string, path: string): Promise<T> {
    const mint = path.match(/\/tokens\/([1-9A-HJ-NP-Za-km-z]{32,44})(?:\/|$)/)?.[1];
    if (!mint) throw unavailable(endpoint);
    if (endpoint === "token_trades") {
      const pool = (await this.tokenPools(mint)).find((p) => p.base === mint)?.address;
      if (!pool) throw unavailable(endpoint, 404);
      return this.keep("t|" + pool, 2 * MINUTE, () => this.gecko(`/networks/solana/pools/${pool}/trades`)) as Promise<T>;
    }
    if (endpoint === "top_holders") {
      const scan = await this.scan("solana", mint).catch(() => null);
      if (Array.isArray(scan?.holders) && scan.holders.length) return { data: { attributes: { holders: scan.holders.slice(0, 10).map((h: any, i: number) => ({ address: h.account, rank: i + 1 })) } } } as T;
      const largest = ((await this.rpc("getTokenLargestAccounts", [mint]))?.value ?? []).slice(0, 10);
      const info = await this.rpc("getMultipleAccounts", [largest.map((x: any) => x.address), { encoding: "jsonParsed" }]);
      const holders = largest.map((_: unknown, i: number) => ({ address: info?.value?.[i]?.data?.parsed?.info?.owner, rank: i + 1 })).filter((h: { address?: string }) => h.address);
      return { data: { attributes: { holders } } } as T;
    }
    if (endpoint === "token_history") {
      // A day's close is the price at the midnight that ends it.
      const today = Math.floor(this.o.now() / 86400_000) * 86400;
      const points = await this.line("solana", mint, today - 364 * 86400, 365, "1d");
      const list = points.map((p) => { const end = Math.round(p.timestamp / 86400) * 86400; return Math.abs(p.timestamp - end) <= 3600 ? [end - 86400, p.price, p.price, p.price, p.price, 0] : null; }).filter(Boolean);
      return { data: { attributes: { ohlcv_list: list } } } as T;
    }
    throw unavailable(endpoint);
  }
}

function strings(v: PerWindow<number>): Partial<Record<W, string | null>> {
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, text(x)]));
}
function units(raw: bigint, decimals: number): string {
  const s = String(raw).padStart(decimals + 1, "0"), i = s.length - decimals;
  const part = s.slice(i).replace(/0+$/, "");
  return s.slice(0, i) + (part ? "." + part : "");
}

/**
 * Whether the mint itself can stop a sale. Solana coins can only do that in a handful of ways, and
 * GoPlus reads each one. "no" needs every answer; one missing answer keeps it unknown. Freezing is
 * left out: it has its own check, and it is normal for a stablecoin like USDC.
 */
export function sellBlock(s: any): TriState {
  if (!s) return "unknown";
  if (s.non_transferable === "1" || s.default_account_state === "2") return "yes";
  const clear = s.non_transferable === "0" && s.default_account_state === "1" && s.balance_mutable_authority?.status === "0"
    && Array.isArray(s.transfer_hook) && !s.transfer_hook.length && s.transfer_hook_upgradable?.status === "0"
    && s.transfer_fee && !Object.keys(s.transfer_fee).length && s.transfer_fee_upgradable?.status === "0";
  return clear ? "no" : "unknown";
}

type PoolRow = Awaited<ReturnType<CoinGecko["megafilter"]>>[number];
/** GeckoTerminal's pool lists, in the shape of CoinGecko's filter (they share a format). */
function poolRows(res: any): PoolRow[] {
  const tokens = new Map<string, any>((res?.included ?? []).filter((t: any) => t?.type === "token").map((t: any) => [t.id, t.attributes]));
  const tok = (id: string) => ({ name: null as string | null, symbol: null as string | null, image_url: null as string | null, ...tokens.get(id), address: splitId(id).address });
  return (res?.data ?? []).filter((p: any) => p?.relationships?.base_token?.data?.id && p.relationships.quote_token?.data?.id).map((p: any) => ({
    network: splitId(p.relationships.base_token.data.id).network ?? undefined, pool: String(p.attributes.address), createdAt: (p.attributes.pool_created_at ?? null) as string | null,
    reserveUsd: (p.attributes.reserve_in_usd ?? null) as string | null, priceUsd: (p.attributes.base_token_price_usd ?? null) as string | null, fdvUsd: (p.attributes.fdv_usd ?? null) as string | null,
    volume: (p.attributes.volume_usd ?? {}) as PerWindow<string | null>, change: (p.attributes.price_change_percentage ?? {}) as PerWindow<string | null>,
    txns: (p.attributes.transactions ?? {}) as Record<string, { buys?: number; sells?: number }>, base: tok(p.relationships.base_token.data.id), quote: tok(p.relationships.quote_token.data.id),
  }));
}
