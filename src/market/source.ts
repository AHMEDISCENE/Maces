import { CoinGecko, CoinGeckoError } from "../coingecko/client.js";
import { BudgetError } from "../lib/usage.js";
import type { FreeMarket } from "./free.js";

const REST_MS = 10 * 60_000;
/** Failures in a row, whatever the reason, before CoinGecko is given a rest. */
const STRIKES = 5;

/**
 * The free services answer everything; CoinGecko is a spare, asked only when they fail and only while
 * its key works. Nothing depends on it: a refused key (the plan ended), a spent plan or a run of
 * failures rests it for ten minutes, and the app carries on without it.
 */
export class MarketSource extends CoinGecko {
  private state = { until: 0, strikes: 0 };

  /** `readsTrades`: swaps can be read from the wallet's own transactions (needs Helius). Without that, CoinGecko's trade list is the only record. */
  constructor(private readonly free: FreeMarket, private readonly spare: CoinGecko, private readonly readsTrades: boolean, private readonly note: (m: string) => void = () => {}, private readonly now: () => number = Date.now) {
    super({ apiKey: "" });
  }

  override background(): CoinGecko {
    const bg = new MarketSource(this.free, this.spare.background(), this.readsTrades, this.note, this.now);
    bg.state = this.state; // one plan, one verdict
    bg.priority = "background";
    return bg;
  }

  get resting() { return this.now() < this.state.until; }
  override get listsTrades() { return !this.readsTrades && !this.resting; }

  /** `lacking` says when an answer is empty enough to be worth a second opinion. */
  private async use<T>(call: (s: CoinGecko) => Promise<T>, lacking: (r: T) => boolean = () => false): Promise<T> {
    let first: { value: T } | null = null, failure: unknown;
    try {
      first = { value: await call(this.free) };
      if (!lacking(first.value)) return first.value;
    } catch (err) { failure = err; }
    if (!this.resting) {
      try {
        const r = await call(this.spare);
        this.state.strikes = 0;
        return r;
      } catch (err) { this.strike(err); }
    }
    if (first) return first.value;
    throw failure;
  }

  private strike(err: unknown) {
    const spent = err instanceof BudgetError;
    // Background work stops at the day's budget; that says nothing about the plan.
    if (spent && this.priority === "background") return;
    const status = err instanceof CoinGeckoError ? err.status : 0;
    // "No such coin" is an answer about the coin, not about the plan.
    if (status === 404 || !(spent || [401, 402, 403].includes(status) || ++this.state.strikes >= STRIKES)) return;
    Object.assign(this.state, { until: this.now() + REST_MS, strikes: 0 });
    this.note("CoinGecko, the spare source, is not answering: leaving it alone for ten minutes");
  }

  override get<T>(endpoint: string, path: string, query: Record<string, string | number | boolean | undefined> = {}): Promise<T> { return this.use((s) => s.get<T>(endpoint, path, query)); }
  override walletBalances(...a: Parameters<CoinGecko["walletBalances"]>) { return this.use((s) => s.walletBalances(...a)); }
  override walletTrades(...a: Parameters<CoinGecko["walletTrades"]>) { return this.listsTrades ? this.spare.walletTrades(...a) : this.free.walletTrades(); }
  override walletPnl(...a: Parameters<CoinGecko["walletPnl"]>) { return this.free.walletPnl(a[0]); }
  override tokenInfo(...a: Parameters<CoinGecko["tokenInfo"]>) { return this.use((s) => s.tokenInfo(...a)); }
  override poolBaseToken(...a: Parameters<CoinGecko["poolBaseToken"]>) { return this.use((s) => s.poolBaseToken(...a)); }
  override poolMinuteClose(...a: Parameters<CoinGecko["poolMinuteClose"]>) { return this.use((s) => s.poolMinuteClose(...a), (r) => !r); }
  override tokenPools(...a: Parameters<CoinGecko["tokenPools"]>) { return this.use((s) => s.tokenPools(...a)); }
  override tokenPrices(...a: Parameters<CoinGecko["tokenPrices"]>) { return this.use((s) => s.tokenPrices(...a)); }
  override searchPools(...a: Parameters<CoinGecko["searchPools"]>) { return this.use((s) => s.searchPools(...a)); }
  override newPools(...a: Parameters<CoinGecko["newPools"]>) { return this.use((s) => s.newPools(...a)); }
  /** A list missing some chains is worth asking the spare for; if it can't help, the partial list stands. */
  override megafilter(params: Record<string, string | number>, missing: string[] = []) {
    const gaps: string[] = [];
    return this.use((s) => { if (s === this.free) return s.megafilter(params, gaps); return s.megafilter(params).then((r) => { gaps.length = 0; return r; }); }, () => gaps.length > 0)
      .then((r) => { missing.push(...gaps); return r; });
  }
  override tokensMulti(...a: Parameters<CoinGecko["tokensMulti"]>) { return this.use((s) => s.tokensMulti(...a)); }
  override token(...a: Parameters<CoinGecko["token"]>) { return this.use((s) => s.token(...a)); }
  override poolCandles(...a: Parameters<CoinGecko["poolCandles"]>) { return this.use((s) => s.poolCandles(...a), (r) => !r.length); }
}
