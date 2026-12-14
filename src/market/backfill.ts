import type { CoinGecko } from "../coingecko/client.js";
import type { Db } from "../db/pool.js";
import type { recentSales } from "./sales.js";

const day = 86400;

// Compare completed UTC daily closes. Never bridge a missing day with a nearby price.
export function pricePair(rows: unknown, now: number) {
  if (!Array.isArray(rows)) return;
  const today = Math.floor(now / 86400000) * day;
  const prices = new Map<number, number>();
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const [t, , , , close] = row;
    if (Number.isInteger(t) && t % day === 0 && t >= today - 365 * day && t < today &&
        Number.isFinite(close) && close > 0) prices.set(t, close);
  }
  const start = Math.min(...prices.keys());
  const end = prices.get(start + 30 * day);
  if (end) return { date: new Date(start * 1000).toISOString().slice(0,10), initial: prices.get(start)!, end };
}

// Use only established wallet associations. Historical price moves do not establish historical ownership.
export async function backfill(db: Db, cg: CoinGecko, mint: string, sample: Awaited<ReturnType<typeof recentSales>>) {
  const { rows } = await db.query<{mint:string}>(`
    WITH candidates AS (
      SELECT DISTINCT o.mint FROM market_observations o
      LEFT JOIN market_backfill b ON b.mint=o.mint
      WHERE o.mint <> $1 AND o.measured_at IS NULL AND b.end_price IS NULL
        AND (b.retry_at IS NULL OR b.retry_at <= now())
        AND ((o.role='creator' AND (o.wallet=$2 OR o.wallet IN
              (SELECT wallet FROM verified_market_links WHERE creator=$2)))
          OR (o.role='holder' AND o.wallet=ANY($3::text[]) AND o.wallet IS DISTINCT FROM $2))
      ORDER BY o.mint LIMIT 3
    )
    INSERT INTO market_backfill(mint,retry_at)
    SELECT mint,now()+interval '15 minutes' FROM candidates
    ON CONFLICT(mint) DO UPDATE SET retry_at=EXCLUDED.retry_at
      WHERE market_backfill.retry_at <= now() AND market_backfill.end_price IS NULL
    RETURNING mint`, [mint, sample.developer, sample.holders]);
  await Promise.all(rows.map(async ({mint: token}) => {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(token)) return;
    const response = await cg.background().get<{data?:{attributes?:{ohlcv_list?:unknown}}}>(
      "token_history", "/onchain/networks/solana/tokens/" + token + "/ohlcv/day",
      { currency: "usd", limit: 365, aggregate: 1, include_empty_intervals: false }).catch(() => null);
    if (!response) return;
    const pair = pricePair(response.data?.attributes?.ohlcv_list, sample.sampledAt);
    await db.query(`UPDATE market_backfill SET start_day=$2, start_price=$3, end_price=$4,
      retry_at=now()+interval '1 day' WHERE mint=$1 AND end_price IS NULL`,
      [token, pair?.date ?? null, pair?.initial ?? null, pair?.end ?? null]);
  }));
}
