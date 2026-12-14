import type { Db } from "../db/pool.js";
import type { recentSales } from "./sales.js";

type Sample = Awaited<ReturnType<typeof recentSales>>;

export async function observe(db: Db, mint: string, sample: Sample, price: string | null | undefined) {
  if (!price || !Number.isFinite(Number(price)) || Number(price) <= 0) return;
  const { developer, holders, sampledAt } = sample;
  const at = new Date(sampledAt);
  await db.query(
    `INSERT INTO market_observations(mint,wallet,role,first_seen,initial_price)
      SELECT $1, w, CASE WHEN w=$2 THEN 'creator' ELSE 'holder' END, $4, $5
      FROM unnest($3::text[]) w ON CONFLICT DO NOTHING`,
    [mint, developer, developer ? [developer, ...holders] : holders, at, price]);
  await db.query(
    `UPDATE market_observations SET later_price=$3, measured_at=$2
     WHERE mint=$1 AND measured_at IS NULL AND $2::timestamptz >= first_seen + interval '30 days'
       AND $2::timestamptz < first_seen + interval '31 days'`, [mint, at, price]);
}

export async function history(db: Db, mint: string, sample: Sample) {
  const { rows } = await db.query<{ category: string; total: number; up: number }>(
    `WITH groups AS (
      SELECT 'creator' AS category, $2::text AS wallet
      UNION ALL SELECT 'linked', wallet FROM verified_market_links WHERE creator=$2
      UNION ALL SELECT 'holder', unnest($3::text[])
    ), prior AS (
      SELECT DISTINCT ON (category, o.mint) category, o.mint,
        CASE WHEN measured_at IS NOT NULL THEN later_price > initial_price ELSE b.end_price > b.start_price END AS gain
      FROM groups g JOIN market_observations o USING(wallet)
      LEFT JOIN market_backfill b ON b.mint=o.mint
      WHERE o.mint <> $1 AND (o.measured_at IS NOT NULL OR b.end_price IS NOT NULL)
        AND o.role = CASE WHEN category='holder' THEN 'holder' ELSE 'creator' END
      ORDER BY category, o.mint, (o.measured_at IS NULL), first_seen, o.wallet
    )
    SELECT category, count(*)::int AS total, count(*) FILTER (WHERE gain)::int AS up FROM prior GROUP BY category`,
    [mint, sample.developer, sample.holders.filter(w => w !== sample.developer)]);
  return ["creator", "linked", "holder"].map(category => {
    const { total, up } = rows.find(r => r.category === category) ?? { total: 0, up: 0 };
    return { category, total, up, score: total >= 3 ? Math.round(up * 100 / total) : null };
  });
}
