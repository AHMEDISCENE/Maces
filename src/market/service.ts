import { Decimal } from "decimal.js";
import type { CoinGecko } from "../coingecko/client.js";
import type { CgTokenInfo } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { cleanTokenText, KNOWN_TOKENS, tokenRisk, type RiskResult } from "../risk/rules.js";
import type { WalletSync } from "../trades/sync.js";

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
}

/** Token logos come from CoinGecko's image hosts only; anything else is dropped. */
export function safeImage(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const url = new URL(u);
    return url.protocol === "https:" && (url.hostname === "coin-images.coingecko.com" || url.hostname === "assets.coingecko.com") && !url.pathname.includes("missing") ? url.href : null;
  } catch { return null; }
}

/** Verified = CoinGecko lists it as a coin, or it is one of the well-known mints (SOL, USDC, ...). */
export function isVerified(address: string, coingeckoCoinId: string | null | undefined): boolean {
  return !!coingeckoCoinId || Object.values(KNOWN_TOKENS).includes(address);
}

export type Timeframe = "1h" | "4h" | "1d" | "1w";
const FRAMES: Record<Timeframe, { tf: "minute" | "hour" | "day"; agg: number; limit: number }> = {
  "1h": { tf: "minute", agg: 1, limit: 60 },
  "4h": { tf: "minute", agg: 5, limit: 48 },
  "1d": { tf: "minute", agg: 15, limit: 96 },
  "1w": { tf: "hour", agg: 4, limit: 42 },
};

export interface TokenDetail {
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

export class RateLimited extends Error {}

export class MarketService {
  private searches = new Map<string, { at: number; results: SearchResult[] }>();
  private tokens = new Map<string, { at: number; detail: TokenDetail }>();
  private candleCache = new Map<string, { at: number; candles: { t: number; o: number; h: number; l: number; c: number }[] }>();
  private perUser = new Map<number, number[]>();

  private jupVerified = new Map<string, { at: number; ok: boolean }>();
  /** Optional second "verified" source; set by the app when swaps are on. */
  jupiter: { verified(mints: string[]): Promise<Set<string>> } | null = null;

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
        const yes = await this.jupiter.verified(ask);
        for (const m of ask) { this.jupVerified.set(m, { at: this.now(), ok: yes.has(m) }); if (yes.has(m)) out.add(m); }
      } catch { /* Jupiter unreachable: CoinGecko's listing still counts */ }
    }
    return out;
  }

  async search(userId: number, raw: string): Promise<SearchResult[]> {
    const q = raw.trim().slice(0, 64);
    if (q.length < 2) return [];
    const key = q.toLowerCase();
    const hit = this.searches.get(key);
    if (hit && this.now() - hit.at < SEARCH_TTL_MS) return hit.results;
    this.limit(userId);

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
    const sorted = [...byToken.values()].sort((a, b) => Number(b.verified) - Number(a.verified) || b.liq.cmp(a.liq));
    const seen = new Set<string>();
    const results = sorted.slice(0, 10).map((r) => {
      const ticker = (r.symbol ?? "").toUpperCase();
      const known = KNOWN_TOKENS[ticker];
      const possibleCopy = !r.verified && ((known != null && known !== r.address) || (ticker !== "" && seen.has(ticker)));
      seen.add(ticker);
      return { address: r.address, symbol: r.symbol, name: r.name, liquidityUsd: r.liq.toFixed(0), volume24hUsd: r.vol.toFixed(0), possibleCopy, verified: r.verified, verifiedBy: (r as { verifiedBy?: string[] }).verifiedBy, imageUrl: r.imageUrl };
    });
    this.searches.set(key, { at: this.now(), results });
    return results;
  }

  /** Price, liquidity, volume and the full risk check for one token. */
  async token(address: string): Promise<TokenDetail> {
    if (!SOLANA_KEY.test(address)) throw new Error("Not a Solana token address");
    const hit = this.tokens.get(address);
    if (hit && this.now() - hit.at < TOKEN_TTL_MS) return hit.detail;

    const t = await this.cg.token(address);
    await this.sync.ensureRisk([address]);
    const info = await this.latestInfo(address);
    const fetchedAt = new Date(this.now());
    const top = t.pools[0] ?? null;
    const risk = tokenRisk({
      address, symbol: t.symbol, name: t.name, info, totalReserveUsd: t.total_reserve_in_usd,
      priceUsd: t.price_usd, priceFetchedAt: fetchedAt, now: fetchedAt,
    });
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
    detail.verifiedBy = [...(isVerified(address, t.coingecko_coin_id) ? ["coingecko"] : []), ...(jupOk ? ["jupiter"] : [])];
    detail.verified = detail.verifiedBy.length > 0;
    this.tokens.set(address, { at: this.now(), detail });
    return detail;
  }

  async candles(address: string, pool: string, frame: Timeframe) {
    const f = FRAMES[frame];
    const key = `${pool}:${address}:${frame}`;
    const hit = this.candleCache.get(key);
    if (hit && this.now() - hit.at < CANDLES_TTL_MS) return hit.candles;
    const candles = (await this.cg.poolCandles(pool, f.tf, f.agg, f.limit, address)).map(({ t, o, h, l, c }) => ({ t, o, h, l, c }));
    this.candleCache.set(key, { at: this.now(), candles });
    return candles;
  }

  /**
   * A small price line for a pinned call: closes from the call time to now, on the shortest
   * timeframe that covers it. Reuses the cached token detail and candles, so a card of five
   * calls costs at most one candle request per token every five minutes.
   */
  async spark(address: string, sinceMs: number): Promise<number[]> {
    const tk = await this.token(address);
    if (!tk.chartPool) return [];
    const age = this.now() - sinceMs;
    const frame: Timeframe = age <= 3600_000 ? "1h" : age <= 4 * 3600_000 ? "4h" : age <= 86400_000 ? "1d" : "1w";
    const candles = await this.candles(address, tk.chartPool, frame);
    const after = candles.filter((c) => c.t * 1000 >= sinceMs);
    const use = after.length >= 2 ? after : candles.slice(-Math.min(candles.length, 12));
    return [...use].sort((a, b) => a.t - b.t).map((c) => c.c).filter((n) => Number.isFinite(n) && n > 0);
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
