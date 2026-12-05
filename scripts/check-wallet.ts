/**
 * Prints a wallet's Maces portfolio from live CoinGecko data, without a database.
 * Use it to compare Maces' numbers with Solscan before trusting them in the demo.
 *
 *   npm run check:wallet -- <solana-wallet-address>
 */
import "dotenv/config";
import { CoinGecko } from "../src/coingecko/client.js";
import type { CgTokenInfo } from "../src/coingecko/types.js";
import { buildPortfolio, isLikelySpam } from "../src/portfolio/engine.js";
import { NATIVE_SOL } from "../src/risk/rules.js";

const address = process.argv[2];
if (!address) {
  console.error("Usage: npm run check:wallet -- <solana-wallet-address>");
  process.exit(1);
}
let calls = 0;
const cg = new CoinGecko({ apiKey: process.env.COINGECKO_API_KEY ?? "", recordUsage: () => void calls++ });

const fetchedAt = new Date();
const [bal, pnl] = await Promise.all([cg.walletBalances(address), cg.walletPnl(address)]);
const balances = bal.data.attributes.balances;
const info = new Map<string, CgTokenInfo>();
for (const b of balances.filter((b) => b.address !== NATIVE_SOL && !isLikelySpam(b))) {
  try {
    info.set(b.address, (await cg.tokenInfo(b.address)).data.attributes);
  } catch (e) {
    console.warn(`token info unavailable for ${b.address}: ${String(e).slice(0, 80)}`);
  }
}
const v = buildPortfolio({ walletAddress: address, balances, pnl: pnl.data.attributes.token_stats, tokenInfo: info, fetchedAt });

const pad = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s.padEnd(n));
console.log(`\nWallet ${address}\nFetched ${v.fetchedAt}  ·  Data by CoinGecko  ·  ${calls} CoinGecko calls\n`);
console.log(`Total $${v.totalValueUsd}  ·  unrealized ${v.unrealizedPnlUsd} (${v.unrealizedPnlPct ?? "n/a"}%)  ·  realized ${v.realizedPnlUsd}`);
console.log(`Portfolio risk: ${v.level.toUpperCase()} · ${v.summary}  (danger-rated ${v.dangerExposurePct}%)\n`);
console.log(pad("TOKEN", 10) + pad("CONTRACT", 14) + pad("AMOUNT", 16) + pad("VALUE", 12) + pad("ENTRY", 14) + pad("PNL %", 9) + "RISK");
for (const h of v.holdings) {
  console.log(
    pad(h.symbol, 10) + pad(h.address.slice(0, 5) + "…" + h.address.slice(-4), 14) + pad(h.amount.slice(0, 14), 16) +
      pad("$" + (h.valueUsd ?? "?"), 12) + pad(h.avgBuyUsd ? "$" + h.avgBuyUsd.slice(0, 10) : "unknown", 14) +
      pad(h.unrealizedPnlPct ?? "-", 9) + h.risk.level.toUpperCase() + (h.risk.reasons.length ? " · " + h.risk.reasons.join(", ") : ""),
  );
}
if (v.spam.length) console.log(`\nNot counted (no price or dust): ${v.spam.map((s) => s.symbol).join(", ")}`);
