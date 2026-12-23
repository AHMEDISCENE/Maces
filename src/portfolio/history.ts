import type { CgPnlTokenStat } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { KNOWN_TOKENS, NATIVE_SOL } from "../risk/rules.js";
import type { PortfolioView } from "./engine.js";
import { coinKey, isStable, splitKey, wrappedOf } from "../evm/chain.js";

/**
 * P&L over time, rebuilt from the wallet's own swaps.
 *
 * Start from today's balances and walk back through each swap: before a buy the wallet held less
 * of that token, before a sell it held more. Each moment is priced from CoinGecko candles. Swaps
 * only move value between tokens, so the line moves with prices, not with deposits. Transfers in
 * or out are not swaps and are not replayed (a token received by transfer counts as always held).
 */

export type PnlRange = "24h" | "7d" | "30d" | "90d" | "all";
export type HistoryFrame = "1d" | "1w" | "1m" | "3m" | "1y";
export const RANGES: Record<PnlRange, { ms: number; frame: HistoryFrame }> = {
  "24h": { ms: 86400_000, frame: "1d" },
  "7d": { ms: 7 * 86400_000, frame: "1w" },
  "30d": { ms: 30 * 86400_000, frame: "1m" },
  "90d": { ms: 90 * 86400_000, frame: "3m" },
  all: { ms: 365 * 86400_000, frame: "1y" },
};

const SOL = KNOWN_TOKENS.SOL!;
const SOLANA_STABLE = new Set([KNOWN_TOKENS.USDC!, KNOWN_TOKENS.USDT!]);
const STABLE = { has: (key: string) => { const c = splitKey(key); return c ? isStable(c.network, c.address) : SOLANA_STABLE.has(key); } };
/** Native SOL and wrapped SOL are the same money: one line, priced as SOL. */
/** A custom span: from a start day to an end day, at most a year back (candles reach a year). */
export interface Span { from: number; to: number }
export function frameFor(spanMs: number): HistoryFrame {
  return spanMs <= 86400_000 ? "1d" : spanMs <= 7 * 86400_000 ? "1w" : spanMs <= 30 * 86400_000 ? "1m" : spanMs <= 90 * 86400_000 ? "3m" : "1y";
}
export const mintOf = (a: string) => { const c = splitKey(a); return c ? coinKey(c.network, wrappedOf(c.network, c.address)) : a === NATIVE_SOL ? SOL : a; };

export interface Candle { t: number; c: number }
export interface SwapRow { at: number; from: string; to: string; fromAmt: number; toAmt: number }
export interface Point { t: number; v: number }

/** Last close at or before t; before the first candle, the first close. */
function priceAt(series: Candle[], t: number): number | null {
  if (!series.length) return null;
  let lo = 0, hi = series.length - 1, best = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (series[m]!.t <= t) { best = m; lo = m + 1; } else hi = m - 1; }
  return series[best < 0 ? 0 : best]!.c;
}

/** The value line: one point per candle time of the busiest series, plus now. */
export function buildHistory(input: { now: number; startMs: number; holdings: Map<string, number>; swaps: SwapRow[]; prices: Map<string, Candle[]> }): Point[] {
  const { now, startMs, holdings, swaps, prices } = input;
  const tokens = [...new Set([...holdings.keys(), ...swaps.flatMap((s) => [s.from, s.to])])].filter((a) => STABLE.has(a) || (prices.get(a)?.length ?? 0) > 0);
  let grid: number[] = [];
  for (const s of prices.values()) { const g = s.map((c) => c.t).filter((t) => t >= startMs && t <= now); if (g.length > grid.length) grid = g; }
  if (!grid.length) return [];
  grid = [...new Set([...grid, now])].sort((a, b) => a - b);
  const later = [...swaps].filter((s) => s.at > startMs).sort((a, b) => b.at - a.at); // newest first
  const amt = new Map(tokens.map((a) => [a, holdings.get(a) ?? 0]));
  const out: Point[] = [];
  let k = 0;
  for (let i = grid.length - 1; i >= 0; i--) {
    const t = grid[i]!;
    // Undo every swap after t: give back what was bought, take back what was sold.
    while (k < later.length && later[k]!.at > t) {
      const s = later[k++]!;
      if (amt.has(s.to)) amt.set(s.to, amt.get(s.to)! - s.toAmt);
      if (amt.has(s.from)) amt.set(s.from, amt.get(s.from)! + s.fromAmt);
    }
    let v = 0;
    for (const [a, n] of amt) {
      if (n <= 0) continue;
      const p = STABLE.has(a) ? 1 : priceAt(prices.get(a) ?? [], t);
      if (p != null && Number.isFinite(p)) v += n * p;
    }
    out.push({ t, v });
  }
  return out.reverse();
}

/** Green days: a day that closed above the day before. Current run (ending today) and best run. */
export function dayStreaks(points: Point[]): { current: number; best: number; green: number; days: number } {
  const close = new Map<number, number>();
  for (const p of points) close.set(Math.floor(p.t / 86400_000), p.v);
  const days = [...close.entries()].sort((a, b) => a[0] - b[0]).map((d) => d[1]);
  let run = 0, best = 0, green = 0;
  const up: boolean[] = [];
  for (let i = 1; i < days.length; i++) { const g = days[i]! > days[i - 1]! * 1.0001; up.push(g); if (g) { green++; run++; best = Math.max(best, run); } else run = 0; }
  let current = 0;
  for (let i = up.length - 1; i >= 0 && up[i]; i--) current++;
  return { current, best, green, days: up.length };
}

export interface CoinStat { symbol: string; multiple: string; pnlUsd: string | null }
/** Best and worst coin by multiple (now over average buy, or average sell over buy once sold), win rate on sold coins, biggest win. */
export function coinStats(stats: CgPnlTokenStat[], portfolio: PortfolioView) {
  const held = new Map(portfolio.holdings.filter((h) => !h.likelySpam).map((h) => [mintOf(h.key), h]));
  const coins: { symbol: string; multiple: number; pnl: number | null }[] = [];
  let wins = 0, closed = 0;
  for (const s of stats) {
    const a = mintOf(s.address);
    if (STABLE.has(a)) continue;
    const buy = Number(s.average_buy_price_usd);
    const h = held.get(a);
    const nowPrice = h?.priceUsd != null && Number(h.amount) > 0 ? Number(h.priceUsd) : Number(s.average_sell_price_usd);
    const realized = s.realized_pnl_usd != null ? Number(s.realized_pnl_usd) : null;
    const unreal = h?.unrealizedPnlUsd != null ? Number(h.unrealizedPnlUsd) : null;
    const pnl = realized == null && unreal == null ? null : (realized ?? 0) + (unreal ?? 0);
    if (buy > 0 && Number.isFinite(nowPrice) && nowPrice > 0) coins.push({ symbol: h?.symbol || s.symbol || "?", multiple: nowPrice / buy, pnl });
    if (s.total_sell_count > 0 && realized != null) { closed++; if (realized > 0) wins++; }
  }
  const byMult = [...coins].sort((x, y) => y.multiple - x.multiple);
  const view = (c: (typeof coins)[number] | undefined): CoinStat | null => (c ? { symbol: c.symbol, multiple: c.multiple.toFixed(2), pnlUsd: c.pnl == null ? null : c.pnl.toFixed(2) } : null);
  const winner = [...coins].filter((c) => c.pnl != null && c.pnl > 0).sort((x, y) => y.pnl! - x.pnl!)[0];
  return {
    best: view(byMult[0]),
    worst: byMult.length > 1 ? view(byMult[byMult.length - 1]) : null,
    winRate: closed ? { wins, closed, pct: Math.round((wins / closed) * 100) } : null,
    biggestWin: view(winner),
  };
}

export interface PriceSource { history(address: string, frame: HistoryFrame): Promise<Candle[]> }

export class PnlHistory {
  private cache = new Map<string, { at: number; value: unknown }>();
  constructor(private readonly db: Db, private readonly prices: PriceSource, private readonly now: () => number = Date.now) {}

  private async series(walletIds: number[], range: PnlRange | Span, portfolio: PortfolioView, exclude: Set<string>): Promise<Point[]> {
    const custom = typeof range === "object";
    const start = custom ? range.from : this.now() - RANGES[range].ms;
    // Candles always run up to now, so the frame follows the distance from the start to now.
    const frame = custom ? frameFor(this.now() - start) : RANGES[range].frame;
    const holdings = new Map<string, number>();
    for (const h of portfolio.holdings) if (!h.likelySpam) holdings.set(mintOf(h.key), (holdings.get(mintOf(h.key)) ?? 0) + Number(h.amount));
    const { rows } = await this.db.query<{ at: Date; from_token: string; to_token: string; from_amount: string; to_amount: string }>(
      `SELECT block_time AS at, from_token, to_token, from_amount::text, to_amount::text FROM trades
       WHERE wallet_id = ANY($1) AND block_time > $2 AND NOT is_anomalous ORDER BY block_time`, [walletIds, new Date(start)]);
    const swaps = rows.map((r) => ({ at: r.at.getTime(), from: mintOf(r.from_token), to: mintOf(r.to_token), fromAmt: Number(r.from_amount), toAmt: Number(r.to_amount) }))
      .filter((s) => !exclude.has(s.from) && !exclude.has(s.to) && Number.isFinite(s.fromAmt) && Number.isFinite(s.toAmt));
    // Price the biggest holdings and the tokens swapped in the range: at most 10 lookups.
    const byValue = portfolio.holdings.filter((h) => !h.likelySpam).sort((x, y) => Number(y.valueUsd ?? 0) - Number(x.valueUsd ?? 0)).map((h) => mintOf(h.key));
    const want = [...new Set([...byValue, ...swaps.flatMap((s) => [s.to, s.from])])].filter((a) => !STABLE.has(a)).slice(0, 10);
    const prices = new Map<string, Candle[]>();
    await Promise.all(want.map(async (a) => {
      const c = await this.prices.history(a, frame).catch(() => []);
      prices.set(a, c.filter((x) => Number.isFinite(x.c) && x.c > 0).sort((x, y) => x.t - y.t));
    }));
    const pts = buildHistory({ now: this.now(), startMs: start, holdings, swaps, prices });
    return custom ? pts.filter((p) => p.t <= range.to) : pts;
  }

  // Home widgets only need a 24h estimate. Skip the month of candles used for streaks.
  async widgetDay(walletIds: number[], portfolio: PortfolioView, exclude = new Set<string>()) {
    const points = await this.series(walletIds, "24h", portfolio, exclude);
    if (points.length < 2) return null;
    const first = points[0]!.v, last = points.at(-1)!.v;
    return {
      trend: first > 0 ? points.map(p => Number((100*(p.v/first-1)).toFixed(2))) : [],
      changeUsd: (last - first).toFixed(2),
      changePct: first > 0 ? (((last - first) / first) * 100).toFixed(2) : null,
    };
  }

  /** The graph for a range, the day streaks over the last 30 days, and coin stats. Cached 5 minutes. */
  async forWallet(walletIds: number[], range: PnlRange | Span, portfolio: PortfolioView, stats: CgPnlTokenStat[], exclude: Set<string>) {
    const key = `${walletIds.join("+")}:${typeof range === "object" ? `${range.from}-${range.to}` : range}:${[...exclude].sort().join(",")}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < 5 * 60_000) return hit.value as Awaited<ReturnType<PnlHistory["build"]>>;
    const value = await this.build(walletIds, range, portfolio, stats, exclude);
    this.cache.set(key, { at: this.now(), value });
    if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value!);
    return value;
  }

  private async build(walletIds: number[], range: PnlRange | Span, portfolio: PortfolioView, stats: CgPnlTokenStat[], exclude: Set<string>) {
    const points = await this.series(walletIds, range, portfolio, exclude);
    const month = range === "30d" ? points : await this.series(walletIds, "30d", portfolio, exclude);
    const first = points[0]?.v ?? 0, last = points.at(-1)?.v ?? 0;
    return {
      range: typeof range === "object" ? "custom" : range,
      from: typeof range === "object" ? new Date(range.from).toISOString() : null,
      to: typeof range === "object" ? new Date(range.to).toISOString() : null,
      points: points.map((p) => ({ t: new Date(p.t).toISOString(), v: p.v.toFixed(2) })),
      startValueUsd: first.toFixed(2),
      endValueUsd: last.toFixed(2),
      changeUsd: (last - first).toFixed(2),
      changePct: first > 0 ? (((last - first) / first) * 100).toFixed(2) : null,
      multiple: first > 0 ? (last / first).toFixed(2) : null,
      streak: dayStreaks(month),
      ...coinStats(stats, portfolio),
      realizedPnlUsd: portfolio.realizedPnlUsd,
      unrealizedPnlUsd: portfolio.unrealizedPnlUsd,
    };
  }
}
