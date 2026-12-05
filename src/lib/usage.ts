import type { Db } from "../db/pool.js";

/**
 * Counts CoinGecko calls per day and endpoint, and warns once a day when the budget is passed.
 * 500,000 credits to 31 Dec is about 19,000 a day; the default warning is at 15,000.
 */
export function usageRecorder(db: Db, dailyBudget: number, warn: (msg: string) => void) {
  let warnedFor = "";
  return async (endpoint: string) => {
    const day = new Date().toISOString().slice(0, 10);
    const { rows } = await db.query<{ total: string }>(
      `WITH up AS (
         INSERT INTO api_usage (day, endpoint, calls) VALUES ($1, $2, 1)
         ON CONFLICT (day, endpoint) DO UPDATE SET calls = api_usage.calls + 1
       )
       SELECT COALESCE(SUM(calls), 0) + 1 AS total FROM api_usage WHERE day = $1`,
      [day, endpoint],
    );
    const total = Number(rows[0]?.total ?? 0);
    if (total > dailyBudget && warnedFor !== day) {
      warnedFor = day;
      warn(`Alert: Money: CoinGecko calls today passed ${dailyBudget} (now ${total}). Check what is calling it.`);
    }
  };
}
