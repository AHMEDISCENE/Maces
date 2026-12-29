import { safeImage } from "./images.js";
export { safeImage };
import { socials } from "./socials.js";
import { backfill } from "./backfill.js";
import { TraceCache, fundingPath } from "./trace.js";
import { inspectMint } from "./transfer-check.js";
import { history, observe } from "./observations.js";
import { recentSales } from "./sales.js";
import { Decimal } from "decimal.js";
import type { CoinGecko } from "../coingecko/client.js";
import type { CgTokenInfo } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { cleanTokenText, combine, KNOWN_TOKENS, NATIVE_SOL, tokenChecks, tokenRisk, type RiskResult } from "../risk/rules.js";
import type { WalletSync } from "../trades/sync.js";
import { contractChecks, creatorHistory, evmSales } from "../calls/evm.js";
import { splitKey } from "../evm/chain.js";
import { CG_ID, EVM_KEY, EVM_MAJORS, evmMajorsFor, isEvmQuote, knownOn, type EvmChain, type Network } from "./networks.js";

/**
 * The market drawer: search any Solana token and see its price, chart, liquidity and full risk
 * breakdown. Answers are cached and shared between everyone, so ten people opening SOL costs
 * one CoinGecko call a minute, not ten.
 */

const SEARCH_TTL_MS = 5 * 60_000;
const TOKEN_TTL_MS = 60_000;
const CANDLES_TTL_MS = 5 * 60_000;
/** Searches per person per minute (the box searches as you type). */
export const SEARCHES_PER_MINUTE = 20;
const SOLANA_KEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** Quote-side tokens: in a "X / SOL" pool the token people mean is X. */
const QUOTES = new Set([KNOWN_TOKENS.SOL, KNOWN_TOKENS.USDC, KNOWN_TOKENS.USDT]);

export interface SearchResult {
  address: string;
  symbol: string | null;
  name: string | null;
  liquidityUsd: string | null;
  volume24hUsd: string | null;
  /** Shares a ticker with a deeper token in the results: "possible copy, check the contract". */
  possibleCopy: boolean;
  /** Listed on CoinGecko, verified by Jupiter, or a well-known mint. Shown first. */
  verified: boolean;
  /** Which sources say so: "coingecko", "jupiter". */
  verifiedBy?: string[];
  imageUrl?: string | null;
  /** Which chain it is on. Left out for Solana-only searches. */
  network?: Network;
}

/** Verified = CoinGecko lists it as a coin, or it is one of the well-known mints (SOL, USDC, ...). */
export function isVerified(address: string, coingeckoCoinId: string | null | undefined): boolean {
  return !!coingeckoCoinId || Object.values(KNOWN_TOKENS).includes(address);
}

export type Timeframe = "1h" | "4h" | "1d" | "1w" | "1m" | "3m" | "1y";
const FRAMES: Record<Timeframe, { tf: "minute" | "hour" | "day"; agg: number; limit: number }> = {
  "1h": { tf: "minute", agg: 1, limit: 60 },
  "4h": { tf: "minute", agg: 5, limit: 48 },
  "1d": { tf: "minute", agg: 15, limit: 96 },
  "1w": { tf: "hour", agg: 4, limit: 42 },
  // Daily candles for P&L history
  "1m": { tf: "day", agg: 1, limit: 31 },
  "3m": { tf: "day", agg: 1, limit: 91 },
  "1y": { tf: "day", agg: 1, limit: 365 },
};

export interface TokenDetail {
  network?: Network;
  tokenCreatedAt?: string | null;
  address: string;
  symbol: string | null;
  name: string | null;
  priceUsd: string | null;
  change24hPct: string | null;
  liquidityUsd: string | null;
  volume24hUsd: string | null;
  /** Market cap when CoinGecko reports it, else the fully diluted value (marketCapIsFdv says which). */
  marketCapUsd: string | null;
  marketCapIsFdv: boolean;
  /** Listed on CoinGecko, verified by Jupiter, or a well-known mint. */
  verified: boolean;
  verifiedBy: string[];
  /** Token decimals, for turning "1.5" into base units for a swap. Null when CoinGecko has none. */
  decimals: number | null;
  holders: number | null;
  gtScore: number | null;
  risk: RiskResult;
  imageUrl: string | null;
  chartPool: string | null;
  fetchedAt: string;
}

/**
 * Major coins people search for by name. Their pools are named by ticker ("SOL / USDC"), so a pool
 * search for "solana" or "bitcoin" often misses them, while look-alike tokens come back instead.
 * A search that matches one of these words puts the real contract first. Each is still looked up
 * on CoinGecko before it is shown, so a wrong entry here is dropped rather than promoted.
 */
const MAJORS: { address: string; words: string[] }[] = [
  { address: "So11111111111111111111111111111111111111112", words: ["sol", "solana", "wsol", "wrapped sol"] },
  { address: "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij", words: ["btc", "bitcoin", "cbbtc", "coinbase wrapped btc"] },
  { address: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh", words: ["btc", "bitcoin", "wbtc", "wrapped bitcoin"] },
  { address: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs", words: ["eth", "ethereum", "weth", "wrapped ether"] },
  { address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", words: ["usdc", "usd coin"] },
  { address: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", words: ["usdt", "tether"] },
  { address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", words: ["jup", "jupiter"] },
  { address: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", words: ["jto", "jito"] },
  { address: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", words: ["pyth", "pyth network"] },
  { address: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", words: ["ray", "raydium"] },
  { address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", words: ["bonk"] },
  { address: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", words: ["wif", "dogwifhat"] },
];
/** Majors for a query: an exact word, or the start of a word of 3+ letters ("sola" finds Solana). */
export function majorsFor(q: string): string[] {
  const k = q.trim().toLowerCase();
  if (k.length < 2) return [];
  return MAJORS.filter((m) => m.words.some((w) => w === k || (k.length >= 3 && w.startsWith(k)))).map((m) => m.address);
}
/** How closely a token's ticker or name matches the search: 2 exact, 1 starts with, 0 otherwise. */
function matchScore(q: string, symbol: string | null, name: string | null): number {
  const k = q.trim().toLowerCase(); const sy = (symbol ?? "").toLowerCase(); const nm = (name ?? "").toLowerCase();
  if (sy === k || nm === k) return 2;
  if (sy.startsWith(k) || nm.startsWith(k)) return 1;
  return 0;
}

const plain = (t: string | null | undefined) => (t ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/**
 * Whether a coin has anything to do with the search. The free sources answer "Analos WETH" with every
 * busy WETH pair, so a coin only counts when each word typed is somewhere in its ticker or name.
 */
export function matchesSearch(q: string, symbol: string | null | undefined, name: string | null | undefined): boolean {
  const sy = plain(symbol), nm = plain(name), whole = plain(q), words = q.trim().split(/\s+/).map(plain).filter(Boolean);
  if (!words.length) return !!q.trim() && [symbol, name].some((t) => (t ?? "").toLowerCase().includes(q.trim().toLowerCase()));
  return sy.includes(whole) || nm.includes(whole) || words.every((w) => sy.includes(w) || nm.includes(w));
}

export class RateLimited extends Error {}
/** The longest one chain may hold up a search. Its answer is still kept for the next time it is asked. */
const CHAIN_WAIT_MS = 3500;
const inTime = <T>(p: Promise<T>, ms: number): Promise<T> => {
  p.catch(() => {});
  let t: NodeJS.Timeout;
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("This chain is slow to answer")), ms); })]).finally(() => clearTimeout(t));
};

const RADAR_TTL_MS = 60_000;
export const EXPLORE_TABS = ["trending", "new", "gainers", "volume"] as const;
export const EXPLORE_WINDOWS = ["5m", "1h", "6h", "24h"] as const;
export type ExploreTab = (typeof EXPLORE_TABS)[number];
export type ExploreWindow = (typeof EXPLORE_WINDOWS)[number];
export interface ExploreRow {
  network?: Network;
  address: string; symbol: string | null; name: string | null; imageUrl: string | null;
  pool: string; createdAt: string | null; priceUsd: string | null;
  changePct: string | null; liquidityUsd: string | null; volumeUsd: string | null; fdvUsd: string | null;
  buys: number | null; sells: number | null;
  /** Every window at once, for the full-screen terminal. Null when the token is the pool's quote side. */
  ch5m: string | null; ch1h: string | null; ch6h: string | null; ch24h: string | null;
  vol24hUsd: string | null; buys24h: number | null; sells24h: number | null;
}
const EXPLORE_TTL_MS = 30_000;
export interface NewPool {
  address: string; symbol: string | null; name: string | null; imageUrl: string | null;
  pool: string; dex: string | null; createdAt: string | null;
  liquidityUsd: string | null; volume1hUsd: string | null; change1hPct: string | null;
  buys1h: number | null; sells1h: number | null;
}

export class MarketService {
  private searches = new Map<string, { at: number; results: SearchResult[] }>();
  private tokens = new Map<string, { at: number; detail: TokenDetail }>();
  private candleCache = new Map<string, { at: number; candles: { t: number; o: number; h: number; l: number; c: number }[] }>();
  private perUser = new Map<number, number[]>();
  private radar: { at: number; pools: NewPool[] } | null = null;
  private explores = new Map<string, { at: number; rows: ExploreRow[] }>();

  private poolContext = new Map<string, { expires: number; data: ReturnType<CoinGecko["tokenPools"]> }>();

  tradePools(address: string) {
    const cached = this.poolContext.get(address);
    if (cached && cached.expires > this.now()) return cached.data;
    const data = this.cg.tokenPools(address).catch((err) => {
      if (this.poolContext.get(address)?.data === data) this.poolContext.delete(address);
      throw err;
    });
    if (this.poolContext.size >= 256) this.poolContext.delete(this.poolContext.keys().next().value!);
    this.poolContext.set(address, { expires: this.now() + 60_000, data });
    return data;
  }

  mintRpc?: string;
  private traces = new TraceCache();

  private profiles = new Map<string, { until: number; task: ReturnType<typeof socials> }>();

  async publicProfiles(userId: number, mint: string) {
    this.limit(userId);
    const hit = this.profiles.get(mint);
    if (hit && hit.until > this.now()) return hit.task;
    const task = (async () => {
      const info = await this.latestInfo(mint);
      const sales = this.salesCache.get(mint);
      const sample = sales && sales.until > this.now() ? await sales.data.catch(() => null) : null;
      const dev = sample?.developer ?? await this.jupiter?.developer?.(mint).catch(() => null) ?? info?.developer_address;
      return socials(this.db, this.mintRpc, mint, dev && SOLANA_KEY.test(dev) ? dev : null, info);
    })();
    if (this.profiles.size >= 256) this.profiles.delete(this.profiles.keys().next().value!);
    this.profiles.set(mint, { until:this.now()+600_000, task });
    try { return await task; }
    catch (error) { this.profiles.delete(mint); throw error; }
  }

  async investigate(userId: number, mint: string) {
    this.limit(userId);
    if (!this.mintRpc) throw Error("RPC unavailable");
    const hit = this.salesCache.get(mint);
    const sample = hit && hit.until > this.now() ? await hit.data.catch(() => null) : null;
    const developer = sample?.developer ?? await this.jupiter?.developer?.(mint).catch(() => null)
      ?? (await this.latestInfo(mint))?.developer_address;
    if (!developer || !SOLANA_KEY.test(developer)) return { trace: null };
    const trace = await this.traces.get(this.db, this.mintRpc, mint, developer);
    const path = fundingPath(trace);
    const wallets = [developer, ...path.map(step => step.sender)];
    // Only include explicit creator observations. Never turn these into verified links.
    const known = await this.db.query<{wallet:string; mint:string}>(`
      SELECT wallet,mint FROM (
        SELECT wallet,mint,row_number() OVER (PARTITION BY wallet ORDER BY first_seen DESC,mint) AS rn
        FROM market_observations WHERE role='creator' AND wallet=ANY($1::text[]) AND mint<>$2
      ) t WHERE rn<=5`, [wallets,mint]);
    return { trace: { ...trace, path, known: known.rows } };
  }

  private salesCache = new Map<string, { until: number; data: ReturnType<typeof recentSales> }>();

  async creatorTrace(userId:number,network:EvmChain,address:string){
    this.limit(userId);
    return {trace:await creatorHistory(network,address)};
  }

  async networkSales(userId: number, network: EvmChain, address: string) {
    this.limit(userId);
    const report = await evmSales(network,address);
    if (!report) throw Error("Recent sales unavailable");
    return report;
  }

  async sales(userId: number, mint: string) {
    this.limit(userId);
    const hit = this.salesCache.get(mint);
    if (!hit || hit.until <= this.now()) {
      const data = recentSales(this.cg, mint, this.jupiter?.developer?.(mint) ?? Promise.resolve(null), this.now(), this.db).then(async sample => {
        // A rate-limited history request must not hold up the sales report.
        // Its lease and cached result survive this short wait.
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            backfill(this.db, this.cg, mint, sample),
            new Promise<void>(resolve => { timer = setTimeout(resolve, 1800); }),
          ]);
        } finally { clearTimeout(timer); }
        return sample;
      });
      if (this.salesCache.size >= 256) this.salesCache.delete(this.salesCache.keys().next().value!);
      this.salesCache.set(mint, { until: this.now() + 60_000, data });
    }
    const sample = await this.salesCache.get(mint)!.data;
    const token = this.tokens.get(mint);
    if (token && this.now() - token.at < TOKEN_TTL_MS) await observe(this.db, mint, sample, token.detail.priceUsd);
    const { developer, holders, ...summary } = sample;
    return { ...summary, developerAddress: developer, history: await history(this.db, mint, sample).catch(() => null) };
  }

  private jupVerified = new Map<string, { at: number; ok: boolean; created?: string }>();
  /** Optional second "verified" source; set by the app when swaps are on. */
  jupiter: { verified(mints: string[], creationDates?: Map<string, string>): Promise<Set<string>>; developer?(mint: string): Promise<string | null> } | null = null;

  constructor(
    private readonly db: Db,
    private readonly cg: CoinGecko,
    private readonly sync: WalletSync,
    private readonly now: () => number = Date.now,
  ) {}

  /** Jupiter's verified flag for these mints, cached for an hour. Missing answers are left out. */
  private async jupiterVerified(mints: string[]): Promise<Set<string>> {
    const out = new Set<string>();
    if (!this.jupiter || !mints.length) return out;
    const ask = mints.filter((m) => { const h = this.jupVerified.get(m); if (h && this.now() - h.at < 3600_000) { if (h.ok) out.add(m); return false; } return true; });
    if (ask.length) {
      try {
        const dates = new Map<string, string>();
        const yes = await this.jupiter.verified(ask, dates);
        for (const m of ask) { this.jupVerified.set(m, { at: this.now(), ok: yes.has(m), created: dates.get(m) }); if (yes.has(m)) out.add(m); }
      } catch { /* Jupiter unreachable: CoinGecko's listing still counts */ }
    }
    return out;
  }

  /**
   * One search across several chains, in one list. A chain that can't be reached is named in
   * `missing` instead of looking like "nothing found". Contracts only go to chains they can be on.
   */
  async searchAll(userId: number, raw: string, networks: readonly Network[]): Promise<{ results: SearchResult[]; missing: Network[] }> {
    const q = raw.trim().slice(0, 64);
    if (q.length < 2) return { results: [], missing: [] };
    const evm = EVM_KEY.test(q.toLowerCase()), mint = !evm && SOLANA_KEY.test(q);
    const on = networks.filter((n) => (n === "solana" ? !evm : !mint));
    if (!on.length) return { results: [], missing: [] };
    this.limit(userId);
    const got = await Promise.allSettled(on.map((n) => inTime(n === "solana" ? this.search(userId, q, false) : this.searchEvm(q, n), CHAIN_WAIT_MS)));
    const missing = on.filter((_, i) => got[i]!.status === "rejected");
    if (missing.length === on.length) throw (got[0] as PromiseRejectedResult).reason;
    const home = new Set(EVM_MAJORS.filter((m) => m.home).map((m) => m.network + ":" + m.address));
    const solMajors = majorsFor(q), evmMajors = new Set(on.flatMap((n) => evmMajorsFor(q, n).map((m) => n + ":" + m.address)));
    // The coin on its own chain, then other well-known contracts, then verified, closest name, deepest.
    const rank = (r: SearchResult) => {
      const id = r.network + ":" + r.address;
      if (r.network === "solana") return r.address === KNOWN_TOKENS.SOL && solMajors.includes(r.address) ? 0 : solMajors.includes(r.address) ? 1 : 2;
      return evmMajors.has(id) ? (home.has(id) ? 0 : 1) : 2;
    };
    const all = got.flatMap((g, i) => (g.status === "fulfilled" ? g.value.map((r) => ({ ...r, network: on[i]! })) : []));
    all.sort((a, b) => rank(a) - rank(b) || Number(b.verified) - Number(a.verified)
      || matchScore(q, b.symbol, b.name) - matchScore(q, a.symbol, a.name) || Number(b.liquidityUsd ?? 0) - Number(a.liquidityUsd ?? 0));
    // Keep one exact ticker per network in the first screen of results.
    // Preserve the provider ranking for other matches, including known assets.
    const first = new Map<string, SearchResult>();
    for (const row of all) {
      if (row.network && !first.has(row.network) && row.symbol?.replace(/^\$/, "").toLowerCase() === q.toLowerCase())
        first.set(row.network, row);
    }
    const results = first.size > 1 ? [...new Set([all[0]!, ...first.values(), ...all])] : all;
    return { results: results.slice(0, on.length > 1 ? 20 : 10), missing };
  }

  private async searchEvm(q: string, network: EvmChain): Promise<SearchResult[]> {
    const key = network + "|" + q.toLowerCase();
    const hit = this.searches.get(key);
    if (hit && this.now() - hit.at < SEARCH_TTL_MS) return hit.results;
    const exact = EVM_KEY.test(q.toLowerCase()) ? q.toLowerCase() : null;
    const majors = exact ? [] : evmMajorsFor(q, network);
    const [pools, sure] = await Promise.all([this.cg.searchPools(exact ?? q, CG_ID[network]),
      majors.length ? this.cg.tokensMulti(majors.map((m) => m.address), CG_ID[network]).catch(() => []) : []]);
    const by = new Map<string, SearchResult & { liq: Decimal; vol: Decimal }>();
    for (const t of sure) {
      const address = t.address.toLowerCase();
      by.set(address, { address, symbol: cleanTokenText(t.symbol, 16), name: cleanTokenText(t.name, 48), liquidityUsd: null, volume24hUsd: null, possibleCopy: false,
        imageUrl: safeImage(t.image_url), verified: true, verifiedBy: ["coingecko"], liq: new Decimal(t.total_reserve_in_usd ?? 0), vol: new Decimal(t.volume_usd?.h24 ?? 0) });
    }
    const listed = new Set(by.keys());
    for (const p of pools) {
      const side = exact ? [p.base, p.quote].find((t) => t.address.toLowerCase() === exact)
        : [isEvmQuote(network, p.base.address.toLowerCase()) && !isEvmQuote(network, p.quote.address.toLowerCase()) ? p.quote : p.base, p.quote].find((t) => matchesSearch(q, t.symbol, t.name));
      if (!side) continue;
      const address = side.address.toLowerCase();
      if (!EVM_KEY.test(address) || listed.has(address) || /^0x0{40}$/.test(address)) continue;
      const verified = !!(side as { coingecko_coin_id?: string | null }).coingecko_coin_id;
      const cur = by.get(address) ?? { address, symbol: cleanTokenText(side.symbol, 16), name: cleanTokenText(side.name, 48), liquidityUsd: null, volume24hUsd: null,
        possibleCopy: false, imageUrl: safeImage((side as { image_url?: string | null }).image_url), verified, verifiedBy: verified ? ["coingecko"] : [], liq: new Decimal(0), vol: new Decimal(0) };
      cur.liq = cur.liq.plus(p.reserveUsd ?? 0); cur.vol = cur.vol.plus(p.volume24hUsd ?? 0);
      by.set(address, cur);
    }
    const known = knownOn(network), seen = new Set<string>();
    const results = [...by.values()].sort((a, b) => Number(listed.has(b.address)) - Number(listed.has(a.address)) || Number(b.verified) - Number(a.verified)
      || matchScore(q, b.symbol, b.name) - matchScore(q, a.symbol, a.name) || b.liq.cmp(a.liq)).slice(0, 10).map(({ liq, vol, ...r }) => {
      const ticker = (r.symbol ?? "").toUpperCase();
      const possibleCopy = !r.verified && ((known[ticker] != null && known[ticker] !== r.address) || (ticker !== "" && seen.has(ticker)));
      seen.add(ticker);
      return { ...r, liquidityUsd: liq.toFixed(0), volume24hUsd: vol.toFixed(0), possibleCopy };
    });
    this.searches.set(key, { at: this.now(), results });
    return results;
  }

  async search(userId: number, raw: string, count = true): Promise<SearchResult[]> {
    const q = raw.trim().slice(0, 64);
    if (q.length < 2) return [];
    const key = q.toLowerCase();
    const hit = this.searches.get(key);
    if (hit && this.now() - hit.at < SEARCH_TTL_MS) return hit.results;
    if (count) this.limit(userId);

    if (SOLANA_KEY.test(q)) {
      const d = await this.token(q).catch(() => null);
      const results = d ? [{ address: d.address, symbol: d.symbol, name: d.name, liquidityUsd: d.liquidityUsd, volume24hUsd: d.volume24hUsd, possibleCopy: false, verified: d.verified }] : [];
      this.searches.set(key, { at: this.now(), results });
      return results;
    }

    const pools = await this.cg.searchPools(q);
    const byToken = new Map<string, SearchResult & { liq: Decimal; vol: Decimal }>();
    for (const p of pools) {
      const t = QUOTES.has(p.base.address) && !QUOTES.has(p.quote.address) ? p.quote : p.base;
      if (!matchesSearch(q, t.symbol, t.name)) continue;
      const cur = byToken.get(t.address) ?? {
        address: t.address, symbol: cleanTokenText(t.symbol, 16), name: cleanTokenText(t.name, 48),
        liquidityUsd: null, volume24hUsd: null, possibleCopy: false, imageUrl: safeImage((t as { image_url?: string | null }).image_url), liq: new Decimal(0), vol: new Decimal(0),
        verified: isVerified(t.address, (t as { coingecko_coin_id?: string | null }).coingecko_coin_id),
      };
      cur.liq = cur.liq.plus(p.reserveUsd ?? 0);
      cur.vol = cur.vol.plus(p.volume24hUsd ?? 0);
      byToken.set(t.address, cur);
    }
    // Verified tokens first (deepest first among them), then the rest by liquidity. A ticker that
    // already appeared above is flagged as a possible copy, so the verified one always wins the name.
    const jup = await this.jupiterVerified([...byToken.keys()]);
    for (const r of byToken.values()) {
      const by = [...(r.verified ? ["coingecko"] : []), ...(jup.has(r.address) ? ["jupiter"] : [])];
      r.verified = by.length > 0; (r as { verifiedBy?: string[] }).verifiedBy = by;
    }
    // Majors the words point to come first, confirmed on CoinGecko (cached), replacing any pool-search copy.
    const majors = majorsFor(q);
    const confirmed = (await Promise.all(majors.map((a) => this.token(a).catch(() => null))))
      .filter((d): d is TokenDetail => d != null && d.verified);
    for (const d of confirmed) {
      const had = byToken.get(d.address);
      if (had) { had.verified = true; (had as { verifiedBy?: string[] }).verifiedBy = d.verifiedBy.length ? d.verifiedBy : ["coingecko"]; continue; }
      byToken.set(d.address, { address: d.address, symbol: d.symbol, name: d.name, liquidityUsd: null, volume24hUsd: null, possibleCopy: false,
        imageUrl: d.imageUrl, verified: true, liq: new Decimal(d.liquidityUsd ?? 0), vol: new Decimal(d.volume24hUsd ?? 0) });
      (byToken.get(d.address) as { verifiedBy?: string[] }).verifiedBy = d.verifiedBy.length ? d.verifiedBy : ["coingecko"];
    }
    const majorRank = (a: string) => { const i = confirmed.findIndex((d) => d.address === a); return i < 0 ? 99 : i; };
    // Then verified before unverified; within each, an exact ticker or name match first, then liquidity.
    const sorted = [...byToken.values()].sort((a, b) => majorRank(a.address) - majorRank(b.address)
      || Number(b.verified) - Number(a.verified)
      || matchScore(q, b.symbol, b.name) - matchScore(q, a.symbol, a.name)
      || b.liq.cmp(a.liq));
    const seen = new Set<string>();
    const results = sorted.slice(0, 10).map((r) => {
      const ticker = (r.symbol ?? "").toUpperCase();
      const known = KNOWN_TOKENS[ticker];
      const majorTicker = confirmed.some((d) => d.address !== r.address && (d.symbol ?? "").toUpperCase() === ticker);
      const possibleCopy = !r.verified && ((known != null && known !== r.address) || majorTicker || (ticker !== "" && seen.has(ticker)));
      seen.add(ticker);
      return { address: r.address, symbol: r.symbol, name: r.name, liquidityUsd: r.liq.toFixed(0), volume24hUsd: r.vol.toFixed(0), possibleCopy, verified: r.verified, verifiedBy: (r as { verifiedBy?: string[] }).verifiedBy, imageUrl: r.imageUrl };
    });
    this.searches.set(key, { at: this.now(), results });
    return results;
  }

  /** Price, liquidity, volume and the full risk check for one token. */
  /**
   * New pools radar: the newest Solana pools from CoinGecko, shared by everyone and cached for a
   * minute. The token is the side that isn't SOL, USDC or USDT. Nothing here is risk checked yet:
   * the app says so, and opening a token runs the full checks.
   */
  async newPools(): Promise<NewPool[]> {
    if (this.radar && this.now() - this.radar.at < RADAR_TTL_MS) return this.radar.pools;
    const raw = await this.cg.newPools();
    const pools: NewPool[] = [];
    const seen = new Set<string>();
    for (const p of raw) {
      const t = QUOTES.has(p.base.address) && !QUOTES.has(p.quote.address) ? p.quote : p.base;
      if (QUOTES.has(t.address) || seen.has(t.address)) continue;
      seen.add(t.address);
      pools.push({
        address: t.address, symbol: cleanTokenText(t.symbol, 16), name: cleanTokenText(t.name, 48), imageUrl: safeImage(t.image_url),
        pool: p.pool, dex: p.dex, createdAt: p.createdAt,
        liquidityUsd: p.reserveUsd != null ? new Decimal(p.reserveUsd).toFixed(0) : null,
        volume1hUsd: p.volume1hUsd != null ? new Decimal(p.volume1hUsd).toFixed(0) : null,
        change1hPct: p.change1hPct, buys1h: p.buys1h, sells1h: p.sells1h,
      });
    }
    this.radar = { at: this.now(), pools };
    return pools;
  }

  /**
   * Explore: what's moving on Solana without searching. One tab (trending, new, gainers, volume),
   * one time window. Shared by everyone and cached per combination.
   */
  async explore(tab: ExploreTab, w: ExploreWindow, networks: readonly Network[] = ["solana"]): Promise<ExploreRow[]> {
    if (tab === "new" || tab === "volume") w = "24h";
    const key = `${tab}|${w}|${networks.join()}`;
    const hit = this.explores.get(key);
    // A list with a chain missing is only good for a moment: the rest is on its way.
    if (hit && this.now() - hit.at < (this.gaps.get(key)?.length ? 5000 : EXPLORE_TTL_MS)) return hit.rows;
    const mw = w === "5m" ? "m5" : w === "1h" ? "h1" : w === "6h" ? "h6" : "h24";
    const sort = tab === "trending" ? `${mw}_trending` : tab === "new" ? "pool_created_at_desc" : tab === "gainers" ? `${mw}_price_change_percentage_desc` : "h24_volume_usd_desc";
    const params: Record<string, string | number> = { sort, networks: networks.map((n) => CG_ID[n]).join(",") };
    const missing: string[] = [];
    const raw = await this.cg.megafilter(params, missing);
    const rows: ExploreRow[] = [];
    const seen = new Set<string>();
    for (const p of raw) {
      const network = p.network ?? "solana";
      const quote = (a: string) => (network === "solana" ? QUOTES.has(a) : isEvmQuote(network, a));
      const t = quote(p.base.address) && !quote(p.quote.address) ? p.quote : p.base;
      const id = network + ":" + t.address;
      if (quote(t.address) || seen.has(id)) continue;
      seen.add(id);
      // The pool's price and change are for its base token; when the token is the quote side they don't apply.
      const isBase = t.address === p.base.address;
      const usd = (v: string | null | undefined) => (v != null && v !== "" ? new Decimal(v).toFixed(0) : null);
      const tx = p.txns[w === "5m" ? "m5" : w === "1h" ? "h1" : w === "6h" ? "h6" : "h24"];
      rows.push({
        network, address: t.address, symbol: cleanTokenText(t.symbol, 16), name: cleanTokenText(t.name, 48), imageUrl: safeImage(t.image_url),
        pool: p.pool, createdAt: p.createdAt, priceUsd: isBase ? p.priceUsd : null,
        changePct: isBase ? (p.change[mw] ?? null) : null,
        liquidityUsd: p.reserveUsd ?? null, volumeUsd: p.volume[mw] ?? null, fdvUsd: usd(p.fdvUsd),
        buys: tx?.buys ?? null, sells: tx?.sells ?? null,
        ch5m: isBase ? (p.change.m5 ?? null) : null, ch1h: isBase ? (p.change.h1 ?? null) : null,
        ch6h: isBase ? (p.change.h6 ?? null) : null, ch24h: isBase ? (p.change.h24 ?? null) : null,
        vol24hUsd: p.volume.h24 ?? null, buys24h: p.txns.h24?.buys ?? null, sells24h: p.txns.h24?.sells ?? null,
      });
    }
    this.explores.set(key, { at: this.now(), rows });
    this.gaps.set(key, networks.filter((n) => missing.includes(CG_ID[n])));
    return rows;
  }
  private gaps = new Map<string, Network[]>();
  /** Chains this Explore list had to leave out because their source didn't answer in time. */
  exploreMissing(tab: ExploreTab, w: ExploreWindow, networks: readonly Network[]): Network[] { return this.gaps.get(`${tab}|${w}|${networks.join()}`) ?? []; }

  /**
   * Watchlist rows for up to 30 tokens in one CoinGecko call, shaped like Explore rows and drawn
   * from each token's deepest pool. Cached 30 s per list.
   */
  private pics = new Map<string, { until: number; url: string | null }>();
  /** Just the pictures of these coins, by address. One is kept a day; "nobody has one" is asked again after ten minutes. */
  async pictures(addresses: string[], network: Network = "solana"): Promise<Record<string, string | null>> {
    const shape = network === "solana" ? SOLANA_KEY : EVM_KEY, now = this.now(), key = (a: string) => network + "|" + a;
    const list = [...new Set(addresses.filter((a) => shape.test(a)))].slice(0, 30);
    const ask = list.filter((a) => !(this.pics.get(key(a))?.until! > now)).sort();
    if (ask.length) {
      const got = new Map((await this.cg.tokensMulti(ask, CG_ID[network])).map((t) => [network === "solana" ? t.address : t.address.toLowerCase(), safeImage(t.image_url)]));
      for (const a of ask) {
        const url = got.get(a) ?? null;
        if (this.pics.size >= 5000) this.pics.delete(this.pics.keys().next().value!);
        this.pics.set(key(a), { until: now + (url ? 24 * 60 : 10) * 60_000, url });
      }
    }
    return Object.fromEntries(list.map((a) => [a, this.pics.get(key(a))?.url ?? null]));
  }

  async watch(addresses: string[], precise = false, network: Network = "solana"): Promise<ExploreRow[]> {
    const shape = network === "solana" ? SOLANA_KEY : EVM_KEY;
    const list = [...new Set(addresses.filter((a) => shape.test(a)))].slice(0, 30).sort();
    if (!list.length) return [];
    const key = (precise ? "explore-watch|" : "w|") + network + "|" + list.join(",");
    const hit = this.explores.get(key);
    // A list with a chain missing is only good for a moment: the rest is on its way.
    if (hit && this.now() - hit.at < (this.gaps.get(key)?.length ? 5000 : EXPLORE_TTL_MS)) return hit.rows;
    const raw = await this.cg.tokensMulti(list, CG_ID[network]);
    const usd = (v: string | null | undefined) => (v != null && v !== "" ? new Decimal(v).toFixed(0) : null);
    const metric = (v: string | null | undefined) => precise ? v ?? null : usd(v);
    const rows: ExploreRow[] = raw.map((t) => {
      const p = t.pool; const base = !!p?.tokenIsBase;
      return {
        network, address: network === "solana" ? t.address : t.address.toLowerCase(), symbol: cleanTokenText(t.symbol, 16), name: cleanTokenText(t.name, 48), imageUrl: safeImage(t.image_url),
        pool: p?.address ?? "", createdAt: p?.createdAt ?? null, priceUsd: t.price_usd,
        changePct: base ? (p?.change.h24 ?? null) : null, liquidityUsd: metric(t.total_reserve_in_usd), volumeUsd: metric(t.volume_usd?.h24), fdvUsd: usd(t.fdv_usd),
        buys: base ? (p?.txns.h24?.buys ?? null) : null, sells: base ? (p?.txns.h24?.sells ?? null) : null,
        ch5m: base ? (p?.change.m5 ?? null) : null, ch1h: base ? (p?.change.h1 ?? null) : null, ch6h: base ? (p?.change.h6 ?? null) : null, ch24h: base ? (p?.change.h24 ?? null) : null,
        vol24hUsd: metric(t.volume_usd?.h24), buys24h: base ? (p?.txns.h24?.buys ?? null) : null, sells24h: base ? (p?.txns.h24?.sells ?? null) : null,
      };
    });
    this.explores.set(key, { at: this.now(), rows });
    return rows;
  }

  /** Explore uses existing security snapshots plus current list data, without fetching token reports. */
  async exploreRisk<T extends ExploreRow>(rows: T[]) {
    if (!rows.length) return [];
    const now = new Date(this.now());
    const { rows: saved } = await this.db.query<{ network?: Network; token_address: string; payload: CgTokenInfo }>(
      `SELECT DISTINCT ON (network, token_address) network, token_address, payload FROM risk_snapshots
       WHERE token_address = ANY($1) AND fetched_at >= $2
       ORDER BY network, token_address, fetched_at DESC`,
      [rows.map((row) => row.address), new Date(now.getTime() - 30 * 60_000)],
    );
    const snapshots = new Map(saved.map((row) => [(row.network ?? "solana") + ":" + row.token_address, row.payload]));
    return rows.map((row) => {
      const checks = tokenChecks({
        address: row.address, symbol: row.symbol, name: row.name, info: snapshots.get((row.network ?? "solana") + ":" + row.address) ?? null,
        totalReserveUsd: row.liquidityUsd, priceUsd: null, priceFetchedAt: null, now,
        ...(row.network && row.network !== "solana" ? { known: knownOn(row.network) } : {}),
      }).filter((check) => check.id !== "price_age"); // Pool rows do not always include a token price.
      const risk = combine(checks);
      return { ...row, riskLevel: risk.level, riskReason: risk.reasons[0] ?? null,
        riskChecked: risk.checks.every((check) => check.level !== "not_checked") };
    });
  }

  async token(address: string): Promise<TokenDetail> {
    if (!SOLANA_KEY.test(address)) throw new Error("Not a Solana token address");
    const hit = this.tokens.get(address);
    if (hit && this.now() - hit.at < TOKEN_TTL_MS) return hit.detail;

    const native = address === NATIVE_SOL || address === KNOWN_TOKENS.SOL;
    const mintTask = this.mintRpc && !native ? inspectMint(this.mintRpc, address) : Promise.resolve(null);
    const t = await this.cg.token(address).catch(async error => {
      const mint = await mintTask;
      if (!mint) throw error;
      return { symbol: null, name: null, price_usd: null, total_reserve_in_usd: null, pools: [],
        volume_usd: null, market_cap_usd: null, fdv_usd: null, decimals: mint.decimals,
        image_url: null, coingecko_coin_id: null };
    });
    await this.sync.ensureRisk([address]);
    const mint = await mintTask;
    const saved = await this.latestInfo(address);
    const info: CgTokenInfo | null = mint ? {
      address, symbol: t.symbol, name: t.name, gt_score: null, is_honeypot: null, ...saved,
      freeze_authority: mint.freeze ? "yes" : "no", mint_authority: mint.issue ? "yes" : "no",
    } : saved;
    const fetchedAt = new Date(this.now());
    const top = t.pools[0] ?? null;
    let risk = tokenRisk({
      address, symbol: t.symbol, name: t.name, info, totalReserveUsd: t.total_reserve_in_usd,
      priceUsd: t.price_usd, priceFetchedAt: fetchedAt, now: fetchedAt,
    });
    const hp = risk.checks.find(c => c.id === "honeypot");
    if (mint && hp && hp.level !== "danger") {
      const check = mint.check;
      if (check && (check.level !== "not_checked" || hp.level === "not_checked")) risk = combine(risk.checks.map(c => c.id === "honeypot" ? check : c));
    }
    if (mint?.maxBps) risk = combine([...risk.checks, { id: "transfer_fee", level: "caution",
      reason: "Configured transfer fees up to " + mint.maxBps / 100 + "%" }]);
    const detail: TokenDetail = {
      address,
      symbol: cleanTokenText(t.symbol, 16),
      name: cleanTokenText(t.name, 48),
      priceUsd: t.price_usd,
      // CoinGecko's 24h change is per pool; the deepest pool's figure stands for the token.
      change24hPct: top?.tokenIsBase ? top.change24hPct : null,
      liquidityUsd: t.total_reserve_in_usd != null ? new Decimal(t.total_reserve_in_usd).toFixed(0) : null,
      volume24hUsd: t.volume_usd?.h24 != null ? new Decimal(t.volume_usd.h24).toFixed(0) : null,
      marketCapUsd: t.market_cap_usd != null ? new Decimal(t.market_cap_usd).toFixed(0) : t.fdv_usd != null ? new Decimal(t.fdv_usd).toFixed(0) : null,
      marketCapIsFdv: t.market_cap_usd == null && t.fdv_usd != null,
      verified: false,
      verifiedBy: [],
      decimals: Number.isInteger(t.decimals) ? (t.decimals as number) : null,
      holders: info?.holders?.count ?? null,
      gtScore: info?.gt_score ?? null,
      risk,
      imageUrl: safeImage(t.image_url),
      chartPool: top?.address ?? null,
      fetchedAt: fetchedAt.toISOString(),
    };
    const jupOk = (await this.jupiterVerified([address])).has(address);
    detail.tokenCreatedAt = this.jupVerified.get(address)?.created ?? null;
    detail.verifiedBy = [...(isVerified(address, t.coingecko_coin_id) ? ["coingecko"] : []), ...(jupOk ? ["jupiter"] : [])];
    detail.verified = detail.verifiedBy.length > 0;
    this.tokens.set(address, { at: this.now(), detail });
    return detail;
  }

  /** The same page for a token on Ethereum, Base or BNB Chain. Read-only: nothing here can be swapped yet. */
  async tokenOn(network: EvmChain, address: string): Promise<TokenDetail> {
    if (!EVM_KEY.test(address)) throw new Error("Not a contract address");
    const key = network + ":" + address;
    const hit = this.tokens.get(key);
    if (hit && this.now() - hit.at < TOKEN_TTL_MS) return hit.detail;
    const [t, info, extra] = await Promise.all([this.cg.token(address, CG_ID[network]), this.infoOn(network, address), contractChecks(network, address)]);
    const fetchedAt = new Date(this.now()), top = t.pools[0] ?? null;
    const whole = (v: string | null | undefined) => (v != null ? new Decimal(v).toFixed(0) : null);
    const base = tokenChecks({ address, symbol: t.symbol, name: t.name, info, totalReserveUsd: t.total_reserve_in_usd,
      priceUsd: t.price_usd, priceFetchedAt: fetchedAt, now: fetchedAt, known: knownOn(network) });
    // Freeze authority is a Solana idea: here the contract scan covers it. A flag from either source counts.
    const scan = new Map(extra.map((c) => [c.id, c]));
    const checks = base.filter((c) => c.id !== "freeze_authority" || c.level === "danger").map((c) => {
      const other = scan.get(c.id);
      if (!other) return c;
      scan.delete(c.id);
      return c.level === "danger" || other.level === "not_checked" || (c.level === "caution" && other.level === "ok") ? c : other;
    });
    // The issuers of USDC, USDT and the like keep these powers by design: a fact, not a warning.
    const wellKnown = Object.values(knownOn(network)).includes(address);
    const all = [...checks, ...scan.values()].map((c) => (wellKnown && c.level === "caution" && ["mint_authority", "blacklist", "proxy"].includes(c.id)
      ? { ...c, level: "ok" as const, reason: c.reason + ", normal for this token" } : c));
    const detail: TokenDetail = {
      network, address, symbol: cleanTokenText(t.symbol, 16), name: cleanTokenText(t.name, 48), priceUsd: t.price_usd,
      change24hPct: top?.tokenIsBase ? top.change24hPct : null, liquidityUsd: whole(t.total_reserve_in_usd), volume24hUsd: whole(t.volume_usd?.h24),
      marketCapUsd: whole(t.market_cap_usd ?? t.fdv_usd), marketCapIsFdv: t.market_cap_usd == null && t.fdv_usd != null,
      verified: !!t.coingecko_coin_id, verifiedBy: t.coingecko_coin_id ? ["coingecko"] : [], decimals: Number.isInteger(t.decimals) ? (t.decimals as number) : null,
      holders: info?.holders?.count ?? null, gtScore: info?.gt_score ?? null, risk: combine(all), imageUrl: safeImage(t.image_url),
      chartPool: top?.address ?? null, fetchedAt: fetchedAt.toISOString(),
    };
    this.tokens.set(key, { at: this.now(), detail });
    return detail;
  }

  /** CoinGecko's security facts for an EVM token, saved like Solana's so Explore can reuse them. */
  private async infoOn(network: EvmChain, address: string): Promise<CgTokenInfo | null> {
    const { rows } = await this.db.query<{ payload: CgTokenInfo }>(
      "SELECT payload FROM risk_snapshots WHERE network = $1 AND token_address = $2 AND fetched_at >= $3 ORDER BY fetched_at DESC LIMIT 1",
      [network, address, new Date(this.now() - 30 * 60_000)]);
    if (rows[0]) return rows[0].payload;
    try {
      const info = (await this.cg.tokenInfo(address, CG_ID[network])).data.attributes;
      await this.db.query("INSERT INTO risk_snapshots (network, token_address, gt_score, payload) VALUES ($1,$2,$3,$4)", [network, address, info.gt_score, JSON.stringify(info)]);
      return info;
    } catch { return null; }
  }

  async candles(address: string, pool: string, frame: Timeframe, network: Network = "solana") {
    const f = FRAMES[frame];
    const key = `${network === "solana" ? "" : network + ":"}${pool}:${address}:${frame}`;
    const hit = this.candleCache.get(key);
    if (hit && this.now() - hit.at < CANDLES_TTL_MS) return hit.candles;
    const candles = (await this.cg.poolCandles(pool, f.tf, f.agg, f.limit, address, CG_ID[network])).map(({ t, o, h, l, c }) => ({ t, o, h, l, c }));
    this.candleCache.set(key, { at: this.now(), candles });
    return candles;
  }

  /**
   * A small price line for a pinned call: closes from the call time to now, on the shortest
   * timeframe that covers it. Reuses the cached token detail and candles, so a card of five
   * calls costs at most one candle request per token every five minutes.
   */
  async spark(address: string, sinceMs: number, exact = false): Promise<number[]> {
    const tk = await this.token(address);
    if (!tk.chartPool) return [];
    const DAY = 86400_000, age = this.now() - sinceMs;
    const frame: Timeframe = age <= 3600_000 ? "1h" : age <= 4 * 3600_000 ? "4h" : age <= DAY ? "1d" : age <= 7 * DAY ? "1w" : age <= 30 * DAY ? "1m" : age <= 90 * DAY ? "3m" : "1y";
    const candles = await this.candles(address, tk.chartPool, frame);
    const after = candles.filter((c) => c.t * 1000 >= sinceMs);
    const use = exact || after.length >= 2 ? after : candles.slice(-Math.min(candles.length, 12));
    return [...use].sort((a, b) => a.t - b.t).map((c) => c.c).filter((n) => Number.isFinite(n) && n > 0);
  }

  /** For a call card in a chat: the price now, and the path since the call. Nothing from before it. */
  async sinceCall(address: string, sinceMs: number): Promise<{ price: string | null; closes: number[] }> {
    const { priceUsd } = await this.token(address);
    return { price: priceUsd, closes: await this.spark(address, sinceMs, true).catch(() => []) };
  }

  /** Closes with times (ms) for P&L history; empty when the token has no pool. */
  async history(address: string, frame: Timeframe): Promise<{ t: number; c: number }[]> {
    const evm = splitKey(address);
    const tk = evm ? await this.tokenOn(evm.network, evm.address) : await this.token(address);
    if (!tk.chartPool) return [];
    return (await this.candles(tk.address, tk.chartPool, frame, evm?.network)).map((c) => ({ t: c.t * 1000, c: c.c }));
  }

  private limit(userId: number) {
    const minuteAgo = this.now() - 60_000;
    const recent = (this.perUser.get(userId) ?? []).filter((t) => t > minuteAgo);
    if (recent.length >= SEARCHES_PER_MINUTE) throw new RateLimited("Too many searches, wait a few seconds");
    recent.push(this.now());
    this.perUser.set(userId, recent);
  }

  private async latestInfo(address: string): Promise<CgTokenInfo | null> {
    const { rows } = await this.db.query<{ payload: CgTokenInfo }>(
      "SELECT payload FROM risk_snapshots WHERE network = 'solana' AND token_address = $1 ORDER BY fetched_at DESC LIMIT 1",
      [address],
    );
    return rows[0]?.payload ?? null;
  }
}
