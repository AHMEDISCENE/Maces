import type {
  CgBalancesResponse,
  CgPnlResponse,
  CgTokenInfoResponse,
  CgTokenPriceResponse,
  CgTradesResponse,
} from "./types.js";
import { splitId } from "../market/networks.js";

export const CG_BASE = "https://pro-api.coingecko.com/api/v3";

/** Records one call per endpoint name. Backed by the api_usage table in production. */
export type UsageRecorder = (endpoint: string) => Promise<void> | void;
export type BudgetCheck = (priority: "user" | "background", endpoint: string) => Promise<void>;

export interface CoinGeckoOptions {
  apiKey: string;
  /** Calls allowed per minute. The Analyst plan allows 500; stay under it. */
  perMinute?: number;
  recordUsage?: UsageRecorder;
  /** Throws to stop a call that would go over budget. */
  checkBudget?: BudgetCheck;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class CoinGeckoError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly endpoint: string,
  ) {
    super(message);
  }
}

/** Sliding one-minute window. Waits instead of letting CoinGecko reject the call. */
class MinuteLimiter {
  private stamps: number[] = [];
  constructor(
    private readonly limit: number,
    private readonly now: () => number,
    private readonly sleep: (ms: number) => Promise<void>,
  ) {}
  async take(): Promise<void> {
    for (;;) {
      const t = this.now();
      this.stamps = this.stamps.filter((s) => t - s < 60_000);
      if (this.stamps.length < this.limit) {
        this.stamps.push(t);
        return;
      }
      await this.sleep(60_000 - (t - this.stamps[0]!) + 5);
    }
  }
}

export class CoinGecko {
  private readonly limiter: MinuteLimiter;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  /** "background" for Maces' own checks; those pause first when the day's budget is used. */
  protected priority: "user" | "background" = "user";

  constructor(private readonly opts: CoinGeckoOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.limiter = new MinuteLimiter(opts.perMinute ?? 400, opts.now ?? Date.now, this.sleep);
  }

  /** The same client (same rate limiter and counters), with its calls marked as background work. */
  background(): CoinGecko {
    const bg = Object.create(this) as CoinGecko;
    bg.priority = "background";
    return bg;
  }

  /** Whether this source can list a wallet's trades. When it can't, swaps are read from the transactions. */
  get listsTrades(): boolean { return true; }

  /** endpoint is a short stable name used for usage counting, e.g. "wallet_balances". */
  async get<T>(endpoint: string, path: string, query: Record<string, string | number | boolean | undefined> = {}): Promise<T> {
    const url = new URL(CG_BASE + path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));

    await this.opts.checkBudget?.(this.priority, endpoint);
    let attempt = 0;
    for (;;) {
      await this.limiter.take();
      await this.opts.recordUsage?.(endpoint);
      const res = await this.fetchImpl(url, {
        headers: { accept: "application/json", "x-cg-pro-api-key": this.opts.apiKey },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) return (await res.json()) as T;

      // 429 and 5xx are worth retrying with backoff; anything else is a real error.
      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < 3) {
        const wait = Number(res.headers.get("retry-after")) * 1000 || 1000 * 2 ** attempt;
        attempt++;
        await this.sleep(wait);
        continue;
      }
      // Provider responses can include account limits and request details.
      await res.body?.cancel().catch(() => {});
      throw new CoinGeckoError("Live data is temporarily unavailable. Please try again later.", res.status, endpoint);
    }
  }

  walletBalances(address: string, network = "solana") {
    return this.get<CgBalancesResponse>("wallet_balances", `/onchain/wallets/${address}/balances`, {
      networks: network,
      per_page: 100,
    });
  }

  /** from/to are ISO strings (YYYY-MM-DDTHH:MM). CoinGecko requires both or neither. */
  walletTrades(address: string, opts: { network?: string; from?: string; to?: string; cursor?: string } = {}) {
    const network = opts.network ?? "solana";
    return this.get<CgTradesResponse>("wallet_trades", `/onchain/networks/${network}/wallets/${address}/trades`, {
      from: opts.from,
      to: opts.to,
      cursor: opts.cursor,
      per_page: 300,
    });
  }

  walletPnl(address: string, network = "solana") {
    return this.get<CgPnlResponse>("wallet_pnl", `/onchain/wallets/${address}/pnl`, {
      networks: network,
      per_page: 100,
    });
  }

  tokenInfo(tokenAddress: string, network = "solana") {
    return this.get<CgTokenInfoResponse>("token_info", `/onchain/networks/${network}/tokens/${tokenAddress}/info`);
  }

  /** A pool's base token, used when a chat link points at a pool rather than a token. */
  async poolBaseToken(poolAddress: string, network = "solana"): Promise<string | null> {
    const res = await this.get<{ data?: { relationships?: { base_token?: { data?: { id?: string } } } } }>(
      "pool",
      `/onchain/networks/${network}/pools/${poolAddress}`,
    );
    const id = res.data?.relationships?.base_token?.data?.id ?? null; // "solana_<address>"
    return id && id.startsWith(network + "_") ? id.slice(network.length + 1) : null;
  }

  /**
   * USD close of the one-minute candle at or before `beforeUnix`, priced for `token`
   * ("base", "quote" or a token address in the pool). Null when the pool had no trade near then.
   */
  async poolMinuteClose(pool: string, beforeUnix: number, token: string, network = "solana"): Promise<{ price: string; at: Date; source?: string } | null> {
    const res = await this.get<{ data?: { attributes?: { ohlcv_list?: number[][] } } }>(
      "pool_ohlcv",
      `/onchain/networks/${network}/pools/${pool}/ohlcv/minute`,
      { aggregate: 1, before_timestamp: beforeUnix, limit: 1, currency: "usd", token },
    );
    const c = res.data?.attributes?.ohlcv_list?.[0];
    if (!c || c.length < 5 || !(Number(c[4]) > 0)) return null;
    return { price: String(c[4]), at: new Date(Number(c[0]) * 1000) };
  }

  /** A token's pools, deepest first as CoinGecko lists them. */
  async tokenPools(tokenAddress: string, network = "solana") {
    const res = await this.get<{ data?: { attributes: { address: string; reserve_in_usd: string | null }; relationships: { base_token: { data: { id: string } }; quote_token: { data: { id: string } }; dex?: { data?: { id?: string } } } }[] }>(
      "token_pools",
      `/onchain/networks/${network}/tokens/${tokenAddress}/pools`,
      { page: 1 },
    );
    const strip = (id: string) => (id.startsWith(network + "_") ? id.slice(network.length + 1) : id);
    return (res.data ?? []).map((p) => ({
      address: p.attributes.address,
      reserveUsd: p.attributes.reserve_in_usd,
      dex: p.relationships.dex?.data?.id ?? null,
      base: strip(p.relationships.base_token.data.id),
      quote: strip(p.relationships.quote_token.data.id),
    }));
  }

  /** Up to 100 addresses per call; larger lists are split automatically. */
  async tokenPrices(addresses: string[], network = "solana") {
    const prices: Record<string, string | null> = {};
    const reserves: Record<string, string | null> = {};
    const unique = [...new Set(addresses)];
    for (let i = 0; i < unique.length; i += 100) {
      const chunk = unique.slice(i, i + 100);
      const res = await this.get<CgTokenPriceResponse>(
        "token_price",
        `/onchain/simple/networks/${network}/token_price/${chunk.join(",")}`,
        { include_total_reserve_in_usd: true },
      );
      // Solana addresses are case-sensitive: match exactly first. Fall back to a case-insensitive
      // match only for keys CoinGecko returned in another case (EVM addresses are lower-cased).
      const asked = new Set(chunk);
      const byLower = new Map(chunk.map((a) => [a.toLowerCase(), a]));
      const key = (k: string) => (asked.has(k) ? k : (byLower.get(k.toLowerCase()) ?? k));
      for (const [k, v] of Object.entries(res.data.attributes.token_prices ?? {})) prices[key(k)] = v;
      for (const [k, v] of Object.entries(res.data.attributes.total_reserve_in_usd ?? {})) reserves[key(k)] = v;
    }
    return { prices, reserves };
  }

  /** Pool search by name, ticker or address, with base and quote token details. */
  async searchPools(query: string, network = "solana") {
    const res = await this.get<{
      data?: { attributes: { address: string; name: string; reserve_in_usd: string | null; volume_usd?: { h24?: string } };
        relationships: { base_token: { data: { id: string } }; quote_token: { data: { id: string } } } }[];
      included?: { id: string; type: string; attributes: { address: string; name: string | null; symbol: string | null; image_url?: string | null; coingecko_coin_id?: string | null } }[];
    }>("search_pools", "/onchain/search/pools", { query, network, include: "base_token,quote_token", page: 1 });
    const strip = (id: string) => (id.startsWith(network + "_") ? id.slice(network.length + 1) : id);
    const tokens = new Map((res.included ?? []).filter((t) => t.type === "token").map((t) => [strip(t.id), t.attributes]));
    return (res.data ?? []).map((p) => ({
      pool: p.attributes.address,
      reserveUsd: p.attributes.reserve_in_usd,
      volume24hUsd: p.attributes.volume_usd?.h24 ?? null,
      base: tokens.get(strip(p.relationships.base_token.data.id)) ?? { address: strip(p.relationships.base_token.data.id), name: null, symbol: null },
      quote: tokens.get(strip(p.relationships.quote_token.data.id)) ?? { address: strip(p.relationships.quote_token.data.id), name: null, symbol: null },
    }));
  }

  /** The newest pools on a network, newest first, with their base and quote tokens. */
  async newPools(network = "solana") {
    const res = await this.get<{
      data?: { attributes: { address: string; pool_created_at?: string | null; reserve_in_usd: string | null; base_token_price_usd?: string | null;
        volume_usd?: { h1?: string | null; h24?: string | null }; price_change_percentage?: { h1?: string | null };
        transactions?: { h1?: { buys?: number; sells?: number } } };
        relationships: { base_token: { data: { id: string } }; quote_token: { data: { id: string } }; dex?: { data?: { id?: string } } } }[];
      included?: { id: string; type: string; attributes: { address: string; name: string | null; symbol: string | null; image_url?: string | null } }[];
    }>("new_pools", `/onchain/networks/${network}/new_pools`, { include: "base_token,quote_token", page: 1 });
    const strip = (id: string) => (id.startsWith(network + "_") ? id.slice(network.length + 1) : id);
    const tokens = new Map((res.included ?? []).filter((t) => t.type === "token").map((t) => [t.attributes.address, t.attributes]));
    const tok = (id: string) => tokens.get(strip(id)) ?? { address: strip(id), name: null, symbol: null, image_url: null };
    return (res.data ?? []).map((p) => ({
      pool: p.attributes.address,
      createdAt: p.attributes.pool_created_at ?? null,
      reserveUsd: p.attributes.reserve_in_usd,
      priceUsd: p.attributes.base_token_price_usd ?? null,
      volume1hUsd: p.attributes.volume_usd?.h1 ?? null,
      change1hPct: p.attributes.price_change_percentage?.h1 ?? null,
      buys1h: p.attributes.transactions?.h1?.buys ?? null,
      sells1h: p.attributes.transactions?.h1?.sells ?? null,
      dex: p.relationships.dex?.data?.id ?? null,
      base: tok(p.relationships.base_token.data.id),
      quote: tok(p.relationships.quote_token.data.id),
    }));
  }

  /**
   * Pools Megafilter (Analyst plan): pools sorted and filtered by CoinGecko, 20 per page.
   * Solana unless `networks` lists others (comma list of CoinGecko ids).
   * `params` go straight through (sort, checks, reserve_in_usd_min, ...).
   */
  async megafilter(params: Record<string, string | number>, _missing: string[] = []) {
    type W = { m5?: string | null; h1?: string | null; h6?: string | null; h24?: string | null };
    const res = await this.get<{
      data?: { attributes: { address: string; pool_created_at?: string | null; reserve_in_usd: string | null; base_token_price_usd?: string | null; fdv_usd?: string | null;
        volume_usd?: W; price_change_percentage?: W; transactions?: Record<string, { buys?: number; sells?: number }> };
        relationships: { base_token: { data: { id: string } }; quote_token: { data: { id: string } } } }[];
      included?: { id: string; type: string; attributes: { address: string; name: string | null; symbol: string | null; image_url?: string | null } }[];
    }>("pools_megafilter", "/onchain/pools/megafilter", { networks: "solana", include: "base_token,quote_token", page: 1, ...params });
    const tokens = new Map((res.included ?? []).filter((t) => t.type === "token").map((t) => [t.id, t.attributes]));
    const tok = (id: string) => ({ name: null, symbol: null, image_url: null, ...tokens.get(id), address: splitId(id).address });
    return (res.data ?? []).map((p) => ({
      network: splitId(p.relationships.base_token.data.id).network ?? undefined,
      pool: p.attributes.address,
      createdAt: p.attributes.pool_created_at ?? null,
      reserveUsd: p.attributes.reserve_in_usd,
      priceUsd: p.attributes.base_token_price_usd ?? null,
      fdvUsd: p.attributes.fdv_usd ?? null,
      volume: p.attributes.volume_usd ?? {},
      change: p.attributes.price_change_percentage ?? {},
      txns: p.attributes.transactions ?? {},
      base: tok(p.relationships.base_token.data.id),
      quote: tok(p.relationships.quote_token.data.id),
    }));
  }

  /** Up to 30 tokens in one call, each with its deepest pool (price changes and trades live on pools). */
  async tokensMulti(addresses: string[], network = "solana") {
    type W = { m5?: string | null; h1?: string | null; h6?: string | null; h24?: string | null };
    const res = await this.get<{
      data?: { attributes: { address: string; name: string | null; symbol: string | null; image_url?: string | null; price_usd: string | null; total_reserve_in_usd: string | null;
        volume_usd?: { h24?: string | null }; fdv_usd?: string | null; coingecko_coin_id?: string | null }; relationships?: { top_pools?: { data?: { id: string }[] } } }[];
      included?: { id: string; type: string; attributes: { address: string; pool_created_at?: string | null; price_change_percentage?: W; transactions?: Record<string, { buys?: number; sells?: number }> };
        relationships?: { base_token?: { data?: { id?: string } } } }[];
    }>("tokens_multi", `/onchain/networks/${network}/tokens/multi/${addresses.join(",")}`, { include: "top_pools" });
    const pools = new Map((res.included ?? []).filter((x) => x.type === "pool").map((x) => [x.id, x]));
    return (res.data ?? []).map((t) => {
      const first = t.relationships?.top_pools?.data?.[0]?.id;
      const p = first ? pools.get(first) : undefined;
      return { ...t.attributes, pool: p ? { address: p.attributes.address, createdAt: p.attributes.pool_created_at ?? null, change: p.attributes.price_change_percentage ?? {},
        txns: p.attributes.transactions ?? {}, tokenIsBase: p.relationships?.base_token?.data?.id === `${network}_${t.attributes.address}` } : null };
    });
  }

  /** One token's market data, with its top pools (for 24h change and the chart). */
  async token(address: string, network = "solana") {
    const res = await this.get<{
      data: { attributes: { address: string; name: string | null; symbol: string | null; price_usd: string | null; image_url?: string | null;
        total_reserve_in_usd: string | null; volume_usd?: { h24?: string | null }; fdv_usd?: string | null; market_cap_usd?: string | null; decimals?: number | null; coingecko_coin_id?: string | null } };
      included?: { type: string; attributes: { address: string; reserve_in_usd?: string | null; price_change_percentage?: { h24?: string };
        base_token_price_usd?: string; token_price_usd?: string }; relationships?: { base_token?: { data?: { id?: string } } } }[];
    }>("token", `/onchain/networks/${network}/tokens/${address}`, { include: "top_pools" });
    const pools = (res.included ?? []).filter((x) => x.type === "pool").map((p) => ({
      address: p.attributes.address,
      reserveUsd: p.attributes.reserve_in_usd ?? null,
      change24hPct: p.attributes.price_change_percentage?.h24 ?? null,
      tokenIsBase: p.relationships?.base_token?.data?.id?.toLowerCase() === `${network}_${address}`.toLowerCase(),
    }));
    return { ...res.data.attributes, pools };
  }

  /** Candles for a pool, priced in USD for `token` (an address in the pool). Oldest first. */
  async poolCandles(pool: string, timeframe: "minute" | "hour" | "day", aggregate: number, limit: number, token: string, network = "solana") {
    const res = await this.get<{ data?: { attributes?: { ohlcv_list?: number[][] } } }>(
      "pool_ohlcv",
      `/onchain/networks/${network}/pools/${pool}/ohlcv/${timeframe}`,
      { aggregate, limit, currency: "usd", token },
    );
    return (res.data?.attributes?.ohlcv_list ?? []).map((c) => ({ t: Number(c[0]), o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5]) })).reverse();
  }
}
