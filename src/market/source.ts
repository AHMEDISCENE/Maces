import { CoinGecko, CoinGeckoError } from "../coingecko/client.js";
import { FREE_CREDIT, PAID_CREDIT } from "./credit.js";
import { BudgetError } from "../lib/usage.js";
import type { FreeMarket } from "./free.js";

const REST_MS = 10 * 60_000;
/** Failures in a row, whatever the reason, before the paid source is given a rest. */
const STRIKES = 5;

/**
 * Uses CoinGecko while its plan works and the free services when it doesn't, per call. A refused key
 * (the plan ended) or a run of failures rests CoinGecko for ten minutes, so nobody waits on a dead
 * service, then it gets another try. No one has to do anything on the day the plan stops.
 */
export class MarketSource extends CoinGecko {
  private state = { until: 0, strikes: 0 };

  constructor(private readonly paid: CoinGecko, private readonly free: FreeMarket, private readonly note: (m: string) => void = () => {}, private readonly now: () => number = Date.now) {
    super({ apiKey: "" });
  }

  override background(): CoinGecko {
    const bg = new MarketSource(this.paid.background(), this.free, this.note, this.now);
    bg.state = this.state; // one plan, one verdict
    bg.priority = "background";
    return bg;
  }

  get resting() { return this.now() < this.state.until; }
  credit = () => (this.resting ? FREE_CREDIT : PAID_CREDIT);
  override get listsTrades() { return !this.resting; }

  private async use<T>(call: (s: CoinGecko) => Promise<T>): Promise<T> {
    if (this.resting) return call(this.free);
    try {
      const r = await call(this.paid);
      this.state.strikes = 0;
      return r;
    } catch (err) {
      // Background work stops at the day's budget while people can still use the plan. Past the total, nobody can.
      if (err instanceof BudgetError && this.priority === "background") return call(this.free).catch(() => { throw err; });
      const status = err instanceof CoinGeckoError ? err.status : 0;
      // "No such coin" is an answer about the coin, not about the plan.
      if (status !== 404 && (err instanceof BudgetError || [401, 402, 403].includes(status) || ++this.state.strikes >= STRIKES)) {
        this.state.until = this.now() + REST_MS;
        this.state.strikes = 0;
        this.note("CoinGecko is not answering: using the free sources for ten minutes");
      }
      // The free source's failure says less than the original one.
      return call(this.free).catch(() => { throw err; });
    }
  }

  override get<T>(endpoint: string, path: string, query: Record<string, string | number | boolean | undefined> = {}): Promise<T> { return this.use((s) => s.get<T>(endpoint, path, query)); }
  override walletBalances(...a: Parameters<CoinGecko["walletBalances"]>) { return this.use((s) => s.walletBalances(...a)); }
  override walletTrades(...a: Parameters<CoinGecko["walletTrades"]>) { return this.use((s) => s.walletTrades(...a)); }
  override walletPnl(...a: Parameters<CoinGecko["walletPnl"]>) { return this.use((s) => s.walletPnl(...a)); }
  override tokenInfo(...a: Parameters<CoinGecko["tokenInfo"]>) { return this.use((s) => s.tokenInfo(...a)); }
  override poolBaseToken(...a: Parameters<CoinGecko["poolBaseToken"]>) { return this.use((s) => s.poolBaseToken(...a)); }
  override poolMinuteClose(...a: Parameters<CoinGecko["poolMinuteClose"]>) { return this.use((s) => s.poolMinuteClose(...a)); }
  override tokenPools(...a: Parameters<CoinGecko["tokenPools"]>) { return this.use((s) => s.tokenPools(...a)); }
  override tokenPrices(...a: Parameters<CoinGecko["tokenPrices"]>) { return this.use((s) => s.tokenPrices(...a)); }
  override searchPools(...a: Parameters<CoinGecko["searchPools"]>) { return this.use((s) => s.searchPools(...a)); }
  override newPools(...a: Parameters<CoinGecko["newPools"]>) { return this.use((s) => s.newPools(...a)); }
  override megafilter(...a: Parameters<CoinGecko["megafilter"]>) { return this.use((s) => s.megafilter(...a)); }
  override tokensMulti(...a: Parameters<CoinGecko["tokensMulti"]>) { return this.use((s) => s.tokensMulti(...a)); }
  override token(...a: Parameters<CoinGecko["token"]>) { return this.use((s) => s.token(...a)); }
  override poolCandles(...a: Parameters<CoinGecko["poolCandles"]>) { return this.use((s) => s.poolCandles(...a)); }
}
