import type { Db } from "../db/pool.js";
import type { recentSales } from "./sales.js";

export type Sample = Pick<Awaited<ReturnType<typeof recentSales>>, "developer" | "holders" | "sampledAt">;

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

// Discover other mints from saved token info even when nobody opened their sales panel.
// Only use explicit developer addresses. Never infer links from trades or shared holders.
export const priorTokens = `WITH groups AS (
  SELECT 'creator' AS category, $2::text AS wallet WHERE $2::text IS NOT NULL
  UNION SELECT 'linked', wallet FROM verified_market_links WHERE creator=$2
  UNION SELECT 'holder', w FROM unnest($3::text[]) w WHERE w IS DISTINCT FROM $2
), associations AS (
  SELECT g.category, o.mint, o.first_seen, o.wallet,
    CASE WHEN o.measured_at IS NOT NULL THEN o.later_price / o.initial_price END AS ratio
  FROM groups g JOIN market_observations o USING(wallet)
  WHERE o.mint <> $1 AND o.role = CASE WHEN category='holder' THEN 'holder' ELSE 'creator' END
  UNION ALL
  SELECT g.category, s.token_address, s.fetched_at, g.wallet, NULL
  FROM groups g JOIN risk_snapshots s ON s.payload->>'developer_address'=g.wallet
  WHERE g.category <> 'holder' AND s.network='solana' AND s.token_address <> $1
    AND s.id=(SELECT id FROM risk_snapshots r WHERE r.network=s.network AND r.token_address=s.token_address
              ORDER BY fetched_at DESC, id DESC LIMIT 1)
    AND NOT EXISTS (SELECT 1 FROM market_observations o WHERE o.mint=s.token_address AND o.role='creator')
), prior AS (
  SELECT DISTINCT ON (category,a.mint) category, a.mint, b.retry_at,
    ((COALESCE(a.ratio,b.end_price / b.start_price)-1)*100)::float8 AS gain
  FROM associations a LEFT JOIN market_backfill b ON b.mint=a.mint
  ORDER BY category,a.mint,(a.ratio IS NULL),a.first_seen,a.wallet
)`;

export async function history(db: Db, mint: string, sample: Sample) {
  const { rows } = await db.query<{ category: string; mint: string | null; gain: number | null }>(
    `${priorTokens}
     SELECT category, mint, gain FROM (SELECT DISTINCT category FROM groups) g
     LEFT JOIN prior USING(category) ORDER BY category,gain IS NULL,mint`,
    [mint, sample.developer, sample.holders]);
  return ["creator", "linked", "holder"].map(category => {
    const group = rows.filter(r => r.category === category);
    const tokens = group.flatMap(r => r.mint ? [{ mint: r.mint, gain: r.gain }] : []);
    const gains = tokens.flatMap(t => t.gain == null ? [] : [t.gain]).sort((a,b) => a-b);
    const total = gains.length;
    const up = gains.filter(n => n > 0).length;
    const mid = Math.floor(total / 2);
    const median = total >= 3 ? (gains[mid]! + gains[Math.floor((total-1)/2)]!) / 2 : null;
    return { category, available: group.length > 0, found: tokens.length, tokens: tokens.slice(0, 6),
      total, up, median, score: total >= 3 ? Math.round(up * 100 / total) : null };
  });
}
