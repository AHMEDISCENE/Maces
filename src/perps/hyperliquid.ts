/**
 * Hyperliquid's public information, free and without a key: prices, funding, open interest, charts
 * and any account's open positions. Only reads. Maces never signs, sends or stores a Hyperliquid key.
 * Limit: 1,200 points a minute for the whole server, so lists are read once and shared by everyone.
 */
export class HyperError extends Error { constructor(message: string, readonly status = 502) { super(message); } }

export interface PerpMarket { coin: string; maxLeverage: number; price: number; change24hPct: number | null; funding: number; openInterestUsd: number; volumeUsd: number }
export interface PerpPosition {
  coin: string; side: "long" | "short"; leverage: number; cross: boolean; sizeUsd: number; entry: number; price: number | null; liquidation: number | null;
  /** Dollars, and percent of the money put in. */
  pnlUsd: number; pnlPct: number; marginUsd: number;
  /** Paid since it was opened; negative means they were paid. */
  fundingUsd: number;
}
export interface PerpAccount { valueUsd: number | null; shared: boolean; positions: PerpPosition[] }
export const FRAMES = { "1h": ["1m", 60, 60_000], "24h": ["15m", 96, 900_000], "7d": ["1h", 168, 3600_000], "30d": ["4h", 180, 14_400_000] } as const;
export type Frame = keyof typeof FRAMES;

const HOUR = 3600_000, BUDGET = 900;
const num = (v: unknown) => { const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
const COIN = /^[A-Za-z0-9]{1,16}$/;

/**
 * Where a position with only its own money behind it is closed, from Hyperliquid's published formula:
 * the money kept back is half of what the highest leverage needs. Before funding and fees.
 */
export function liquidationAt(entry: number, side: "long" | "short", leverage: number | null, maxLeverage: number): number | null {
  if (leverage == null || leverage < 1 || leverage > maxLeverage || !(entry > 0)) return null;
  const s = side === "long" ? 1 : -1, keep = 1 / (2 * maxLeverage), at = entry - (s * (entry / leverage - entry * keep)) / (1 - keep * s);
  return at > 0 ? at : null; // a 1x long can't be liquidated
}
/** Percent the price moved in this side's favour. */
export const moved = (side: "long" | "short", from: number, to: number) => (to / from - 1) * (side === "long" ? 100 : -100);

export class Hyperliquid {
  private kept = new Map<string, { at: number; value: unknown }>();
  private flying = new Map<string, Promise<unknown>>();
  private spent: { at: number; weight: number }[] = [];
  private readonly url: string;
  constructor(private readonly o: { fetchImpl?: typeof fetch; now?: () => number; url?: string } = {}) { this.url = o.url ?? "https://api.hyperliquid.xyz/info"; }
  private now() { return this.o.now?.() ?? Date.now(); }

  private async ask(body: object, weight: number): Promise<any> {
    const t = this.now();
    this.spent = this.spent.filter((s) => s.at > t - 60_000);
    if (this.spent.reduce((a, s) => a + s.weight, 0) + weight > BUDGET) throw new HyperError("Hyperliquid is busy right now. Try again in a minute.", 503);
    this.spent.push({ at: t, weight });
    let res: Response;
    try { res = await (this.o.fetchImpl ?? fetch)(this.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000), redirect: "error" }); }
    catch { throw new HyperError("Hyperliquid didn't answer. Try again in a moment."); }
    if (!res.ok) throw new HyperError(res.status === 429 ? "Hyperliquid is busy right now. Try again in a minute." : "Hyperliquid didn't answer. Try again in a moment.", res.status === 429 ? 503 : 502);
    return res.json().catch(() => { throw new HyperError("Hyperliquid sent something unreadable."); });
  }
  /** One question at a time for everyone asking the same thing. `stale` keeps the last answer usable when a new one fails. */
  private async keep<T>(key: string, ttl: number, load: () => Promise<T>, stale = 0): Promise<T> {
    const hit = this.kept.get(key), age = hit ? this.now() - hit.at : Infinity;
    if (hit && age < ttl) return hit.value as T;
    let run = this.flying.get(key) as Promise<T> | undefined;
    if (!run) {
      run = load().then((value) => { if (this.kept.size > 500) this.kept.delete(this.kept.keys().next().value!); this.kept.delete(key); this.kept.set(key, { at: this.now(), value }); return value; }).finally(() => this.flying.delete(key));
      this.flying.set(key, run);
    }
    return run.catch((e) => { if (hit && age < stale) return hit.value as T; throw e; });
  }

  /** Every perp open for trading. A price older than two minutes is never passed off as the price now. */
  markets(): Promise<PerpMarket[]> {
    return this.keep("markets", 15_000, async () => {
      const [meta, ctxs] = await this.ask({ type: "metaAndAssetCtxs" }, 20) as [any, any[]];
      if (!Array.isArray(meta?.universe) || !Array.isArray(ctxs)) throw new HyperError("Hyperliquid sent something unreadable.");
      return meta.universe.flatMap((u: any, i: number): PerpMarket[] => {
        const c = ctxs[i], price = num(c?.markPx), max = num(u?.maxLeverage), day = num(c?.prevDayPx);
        if (u?.isDelisted || !COIN.test(u?.name ?? "") || !price || price <= 0 || !max) return [];
        return [{ coin: u.name, maxLeverage: max, price, change24hPct: day ? (price / day - 1) * 100 : null, funding: num(c.funding) ?? 0, openInterestUsd: (num(c.openInterest) ?? 0) * price, volumeUsd: num(c.dayNtlVlm) ?? 0 }];
      });
    }, 120_000);
  }
  async market(coin: string): Promise<PerpMarket | null> { return (await this.markets()).find((m) => m.coin === coin) ?? null; }

  chart(coin: string, frame: Frame): Promise<{ t: number; price: number }[]> {
    const [interval, count, step] = FRAMES[frame];
    return this.keep(`c|${coin}|${frame}`, Math.max(30_000, step / 5), async () => {
      const rows = await this.ask({ type: "candleSnapshot", req: { coin, interval, startTime: this.now() - count * step, endTime: this.now() } }, 24);
      return (Array.isArray(rows) ? rows : []).flatMap((r: any) => { const t = num(r?.t), price = num(r?.c); return t && price ? [{ t: Math.floor(t / 1000), price }] : []; });
    }, HOUR);
  }

  /** The hourly funding rates since a moment, added up. Null when they can't be read in full. */
  async fundingSince(coin: string, from: Date, to: Date = new Date(this.now())): Promise<{ rate: number; hours: number } | null> {
    const start = Math.floor(from.getTime() / HOUR) * HOUR;
    if (this.now() - start > 62 * 24 * HOUR) return null;
    try {
      const list = await this.keep(`f|${coin}|${start}`, 10 * 60_000, async () => {
        const all: { t: number; rate: number }[] = [];
        for (let at = start, page = 0; page < 4; page++) {
          const rows = await this.ask({ type: "fundingHistory", coin, startTime: at }, 45);
          if (!Array.isArray(rows)) throw new HyperError("Hyperliquid sent something unreadable.");
          for (const r of rows) { const t = num(r?.time), rate = num(r?.fundingRate); if (t && rate != null) all.push({ t, rate }); }
          if (rows.length < 500) break;
          at = all.at(-1)!.t + 1;
        }
        return all;
      });
      const mine = list.filter((r) => r.t > from.getTime() && r.t <= to.getTime());
      return { rate: mine.reduce((a, r) => a + r.rate, 0), hours: mine.length };
    } catch { return null; }
  }

  /** What anyone can see about an address: its open perps. */
  account(address: string, ttl = 20_000): Promise<PerpAccount> {
    return this.keep("a|" + address.toLowerCase(), ttl, async () => {
      const user = address.toLowerCase();
      const [state, mode] = await Promise.all([this.ask({ type: "clearinghouseState", user }, 2),
        this.keep("m|" + user, 6 * HOUR, () => this.ask({ type: "userAbstraction", user }, 20)).catch(() => null)]);
      if (!Array.isArray(state?.assetPositions)) throw new HyperError("Hyperliquid sent something unreadable.");
      const prices = new Map((await this.markets().catch(() => [] as PerpMarket[])).map((m) => [m.coin, m.price]));
      const positions = state.assetPositions.flatMap(({ position: p }: any): PerpPosition[] => {
        const size = num(p?.szi), entry = num(p?.entryPx), worth = num(p?.positionValue);
        if (!size || !entry || worth == null) return [];
        return [{ coin: String(p.coin).slice(0, 24), side: size > 0 ? "long" : "short", leverage: num(p.leverage?.value) ?? 1, cross: p.leverage?.type !== "isolated", sizeUsd: worth, entry,
          price: prices.get(p.coin) ?? worth / Math.abs(size), liquidation: num(p.liquidationPx), pnlUsd: num(p.unrealizedPnl) ?? 0, pnlPct: (num(p.returnOnEquity) ?? 0) * 100, marginUsd: num(p.marginUsed) ?? 0, fundingUsd: num(p.cumFunding?.sinceOpen) ?? 0 }];
      });
      // One balance shared across all of Hyperliquid: the perps side alone would show a wrong total.
      const shared = mode === "unifiedAccount" || mode === "portfolioMargin";
      return { valueUsd: shared || mode == null ? null : num(state.marginSummary?.accountValue), shared, positions: positions.sort((a: PerpPosition, b: PerpPosition) => b.sizeUsd - a.sizeUsd) };
    });
  }
}
