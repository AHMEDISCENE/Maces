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
export async function recentSales(cg: CoinGecko, mint: string, creator: Promise<string | null>, now: number) {
  const path = "/onchain/networks/solana/tokens/" + mint;
  const [recent, top, dev] = await Promise.all([
    cg.get("token_trades", path + "/trades").then(r => trades.parse(r).data),
    cg.get("top_holders", path + "/top_holders", { holders: 10 }).then(r => owners.parse(r).data.attributes.holders).catch(() => null),
    creator.catch(() => null),
  ]);
  const ranks = new Map(top?.filter(h => h.rank <= 10).map(h => [h.address, h.rank]));
  const seen = new Set<string>(), sellers = new Set<string>();
  const matches = [];
  for (const { attributes: t } of recent) {
    const at = Date.parse(t.block_timestamp);
    if (t.kind !== "sell" || t.from_token_address !== mint || t.to_token_address === mint ||
        !Number.isFinite(at) || at > now || now - at > 86400000 || !t.tx_hash || seen.has(t.tx_hash)) continue;
    seen.add(t.tx_hash);
    const sender = wallet.safeParse(t.tx_from_address);
    if (!sender.success) continue;
    sellers.add(sender.data);
    const rank = ranks.get(sender.data);
    if (sender.data !== dev && !rank) continue;
    const usd = Number(t.volume_in_usd);
    matches.push({ at, usd: Number.isFinite(usd) && usd > 0 ? usd : null, developer: sender.data === dev, rank });
  }
  return { developer: dev, holders: [...ranks.keys()], sampledAt: now, tradeCount: recent.length, sales: seen.size, sellers: sellers.size,
    developerKnown: !!dev, holdersKnown: ranks.size > 0, matches: matches.sort((a,b) => b.at - a.at) };
}
