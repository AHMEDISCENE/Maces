import type { Db } from "../db/pool.js";
import type { CoinGecko } from "../coingecko/client.js";
import { z } from "zod";

const wallet = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const owners = z.object({ data: z.object({ attributes: z.object({
  holders: z.array(z.object({ address: wallet, rank: z.number().int().positive() })),
}) }) });
const trades = z.object({ data: z.array(z.object({ attributes: z.object({
  tx_from_address: z.string().nullish(), kind: z.string(), from_token_address: z.string(),
  to_token_address: z.string(), block_timestamp: z.string(), tx_hash: z.string(),
  volume_in_usd: z.union([z.number(), z.string()]).nullish(),
}) })) });

// Only the token being sold counts. A swap into this mint is not an exit.
export async function recentSales(cg: CoinGecko, mint: string, creator: Promise<string | null>, now: number, db?: Db) {
  const path = "/onchain/networks/solana/tokens/" + mint;
  const [recent, top, jupiter] = await Promise.all([
    cg.get("token_trades", path + "/trades").then(r => trades.parse(r).data),
    cg.get("top_holders", path + "/top_holders", { holders: 10 }).then(r => owners.parse(r).data.attributes.holders).catch(() => null),
    creator.catch(() => null),
  ]);
  let dev = jupiter, savedBy = "CoinGecko";
  if (!dev && db) {
    const result = await db.query<{ developer: string | null; source: string | null }>(
      `SELECT payload->>'developer_address' AS developer, payload->>'source' AS source FROM risk_snapshots
       WHERE network='solana' AND token_address=$1 ORDER BY fetched_at DESC, id DESC LIMIT 1`, [mint]);
    dev = wallet.safeParse(result.rows[0]?.developer).data ?? null;
    if (dev && result.rows[0]?.source === "free") savedBy = "Jupiter";
  }
  const ranks = new Map(top?.filter(h => h.rank <= 10).map(h => [h.address, h.rank]));
  const prior = new Map<string, { at: number; rank: number }[]>();
  if (db) {
    const stamp = new Date(now);
    await db.query("DELETE FROM market_ranks WHERE observed_at < $1::timestamptz - interval '48 hours'", [stamp]);
    if (ranks.size) await db.query(
      `INSERT INTO market_ranks(mint,observed_at,wallet,rank)
       SELECT $1,$2,* FROM unnest($3::text[],$4::smallint[]) ON CONFLICT DO NOTHING`,
      [mint, stamp, [...ranks.keys()], [...ranks.values()]]);
    const { rows } = await db.query<{wallet:string; rank:number; observed_at:Date}>(
      `SELECT wallet, rank, observed_at FROM market_ranks
       WHERE mint=$1 AND observed_at < $2 AND observed_at >= $2::timestamptz - interval '48 hours'
         AND wallet=ANY($3::text[]) ORDER BY observed_at DESC`,
      [mint, stamp, recent.map(t => t.attributes.tx_from_address).filter(w => w && !ranks.has(w))]);
    for (const r of rows) {
      const list = prior.get(r.wallet) ?? [];
      list.push({ rank: r.rank, at: r.observed_at.getTime() });
      prior.set(r.wallet, list);
    }
  }
  const seen = new Set<string>(), sellers = new Set<string>();
  const matches: { at: number; seller: string; usd: number | null; developer: boolean; rank: number | undefined; previousRank: boolean }[] = [];
  for (const { attributes: t } of recent) {
    const at = Date.parse(t.block_timestamp);
    if (t.kind !== "sell" || t.from_token_address !== mint || t.to_token_address === mint ||
        !Number.isFinite(at) || at > now || now - at > 86400000 || !t.tx_hash || seen.has(t.tx_hash)) continue;
    seen.add(t.tx_hash);
    const sender = wallet.safeParse(t.tx_from_address);
    if (!sender.success) continue;
    sellers.add(sender.data);
    const previous = prior.get(sender.data)?.find(r => r.at <= at && at - r.at <= 86400000);
    const rank = ranks.get(sender.data) ?? previous?.rank;
    if (sender.data !== dev && !rank) continue;
    const usd = Number(t.volume_in_usd);
    matches.push({ at, seller: sender.data, usd: Number.isFinite(usd) && usd > 0 ? usd : null, developer: sender.data === dev, rank, previousRank: !!previous });
  }
  // Count distinct matching sellers within a minute, without inferring coordination.
  const clustered = matches.reduce((max, m) => Math.max(max, new Set(matches
    .filter(other => other.at >= m.at && other.at < m.at + 60000).map(other => other.seller)).size), 0);
  return { sellersInMinute: clustered, developer: dev, developerSource: jupiter ? "Jupiter" : dev ? savedBy : null, holders: [...ranks.keys()], sampledAt: now, tradeCount: recent.length, sales: seen.size, sellers: sellers.size,
    developerKnown: !!dev, holdersKnown: ranks.size > 0, matches: matches.sort((a,b) => b.at - a.at).map(({ seller, ...match }) => match) };
}
