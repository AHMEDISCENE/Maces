import type { Db } from "../db/pool.js";

/**
 * CoinGecko budget. The hackathon key has 500,000 credits to 31 Dec (about 19,000 a day).
 *
 * Two kinds of calls:
 *  - "user": something a person is waiting for (sign-in, Sync now, their own new trade).
 *  - "background": Maces' own checks (alerts, call lookups, history backfill, live prices for calls).
 *
 * Background calls pause for the rest of the day once the daily budget is used, so a busy chat or
 * the alert timer can never eat tomorrow's credits. Everything stops at the total cap, which keeps
 * a reserve below the real allowance so the demo still works on judging day.
 */
export type Priority = "user" | "background";

export class BudgetError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export interface UsageSnapshot {
  day: string;
  today: number;
  total: number;
  dailyBudget: number;
  totalBudget: number;
  backgroundPaused: boolean;
  byEndpointToday: Record<string, number>;
}

export class UsageMeter {
  private day = "";
  private today = 0;
  private total = 0;
  private loadedAt = 0;
  private warnedFor = "";

  constructor(
    private readonly db: Db,
    readonly dailyBudget: number,
    readonly totalBudget: number,
    private readonly warn: (msg: string) => void,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Throws BudgetError when this call should not be made. */
  async check(priority: Priority, endpoint: string): Promise<void> {
    await this.load();
    if (this.total >= this.totalBudget) {
      throw new BudgetError(`CoinGecko credit reserve reached (${this.total} of ${this.totalBudget} used); ${endpoint} skipped`);
    }
    if (priority === "background" && this.today >= this.dailyBudget) {
      throw new BudgetError(`Daily CoinGecko budget used (${this.today} of ${this.dailyBudget}); background ${endpoint} paused until tomorrow`);
    }
  }

  async record(endpoint: string): Promise<void> {
    const day = this.dayKey();
    await this.db.query(
      `INSERT INTO api_usage (day, endpoint, calls) VALUES ($1, $2, 1)
       ON CONFLICT (day, endpoint) DO UPDATE SET calls = api_usage.calls + 1`,
      [day, endpoint],
    );
    await this.load();
    this.today++;
    this.total++;
    if (this.today > this.dailyBudget && this.warnedFor !== day) {
      this.warnedFor = day;
      this.warn(`Alert: Money: CoinGecko calls today passed ${this.dailyBudget} (now ${this.today}). Background checks are paused until tomorrow.`);
    }
  }

  async snapshot(): Promise<UsageSnapshot> {
    await this.load(true);
    const { rows } = await this.db.query<{ endpoint: string; calls: number }>(
      "SELECT endpoint, calls FROM api_usage WHERE day = $1 ORDER BY calls DESC",
      [this.day],
    );
    return {
      day: this.day,
      today: this.today,
      total: this.total,
      dailyBudget: this.dailyBudget,
      totalBudget: this.totalBudget,
      backgroundPaused: this.today >= this.dailyBudget || this.total >= this.totalBudget,
      byEndpointToday: Object.fromEntries(rows.map((r) => [r.endpoint, r.calls])),
    };
  }

  private dayKey(): string {
    return this.now().toISOString().slice(0, 10);
  }

  /** Counts are read from the database once a minute (and at a new day), then kept in memory. */
  private async load(force = false): Promise<void> {
    const day = this.dayKey();
    if (!force && day === this.day && Date.now() - this.loadedAt < 60_000) return;
    const { rows } = await this.db.query<{ today: string; total: string }>(
      "SELECT COALESCE(SUM(calls) FILTER (WHERE day = $1), 0) AS today, COALESCE(SUM(calls), 0) AS total FROM api_usage",
      [day],
    );
    this.day = day;
    this.today = Number(rows[0]?.today ?? 0);
    this.total = Number(rows[0]?.total ?? 0);
    this.loadedAt = Date.now();
  }
}
