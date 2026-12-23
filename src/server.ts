import { chainOn, ingest, refreshEvm } from "./calls/evm.js";
import { Chains } from "./evm/chain.js";
import { Kyber } from "./evm/kyber.js";
import { EvmSwaps } from "./evm/swaps.js";
import { EvmWallets } from "./evm/wallets.js";
import { serviceLogger as logger } from "./lib/service-log.js";
import { AlertService } from "./alerts/service.js";
import { buildApp } from "./app.js";
import { CallService } from "./calls/service.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool } from "./db/pool.js";
import { Sealer } from "./lib/crypto.js";
import { UsageMeter } from "./lib/usage.js";
import { FreeMarket } from "./market/free.js";
import { MarketService } from "./market/service.js";
import { MarketSource } from "./market/source.js";
import { HeliusApi } from "./trades/helius-api.js";
import { type NewTradeEvent, WalletSync } from "./trades/sync.js";
import { WhatsAppManager } from "./whatsapp/manager.js";
import { TelegramManager } from "./telegram/manager.js";
import { chatAudience, Push, pushTo, setPush } from "./lib/push.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
await migrate(db);

const warn = (m: string) => console.warn(m);
const usage = new UsageMeter(db, config.COINGECKO_DAILY_BUDGET, config.COINGECKO_TOTAL_BUDGET, warn);
// Optional: only asked when a free source fails.
const spare = new CoinGecko({
  apiKey: config.COINGECKO_API_KEY,
  recordUsage: (e) => usage.record(e),
  checkBudget: (p, e) => usage.check(p, e),
});
const free = new FreeMarket({ db, jupiterKey: config.JUPITER_API_KEY, demoKey: config.COINGECKO_DEMO_KEY,
  rpc: config.SOLANA_RPC_URL || (config.HELIUS_API_KEY ? `https://mainnet.helius-rpc.com/?api-key=${config.HELIUS_API_KEY}` : "https://api.mainnet-beta.solana.com") });
const source = config.COINGECKO_API_KEY && config.MARKET_SOURCE === "auto" ? new MarketSource(free, spare, !!config.HELIUS_API_KEY, warn) : null;
const cg: CoinGecko = source ?? free;
const sync = new WalletSync(db, cg, logger);
const push = await new Push(db, logger).init(config).catch((e) => { logger.warn({ err: String(e) }, "push notifications are off"); return null; });
setPush(push);
const wa = config.WA_SESSION_KEY ? new WhatsAppManager(db, new Sealer(config.WA_SESSION_KEY), logger) : null;
if (!wa) console.warn("WhatsApp features are off");
// Telegram logins are sealed with the same key as WhatsApp's.
const tg = config.WA_SESSION_KEY && config.TELEGRAM_API_ID && config.TELEGRAM_API_HASH
  ? new TelegramManager(db, new Sealer(config.WA_SESSION_KEY), logger, { id: config.TELEGRAM_API_ID, hash: config.TELEGRAM_API_HASH }) : null;
if (!tg) console.warn("Telegram features are off");
const calls = new CallService(db, cg.background(), logger); // calls are Maces' own work: they pause first
// Calls are detected from followed chats; follows from new trades of linked wallets.
for (const link of [wa, tg]) link?.on("message", (_conversationId: number, msg) => {
  void ingest(db,msg).catch(() => logger.warn("EVM call lookup failed"));
  calls.onMessage(msg).catch((e) => logger.error({ err: String(e) }, "call detection failed"));
  void notifyMessage(msg).catch(() => {});
});
// A new message, like WhatsApp: "Name in Group" and the text (or just "New message" with previews off).
const MEDIA: Record<string, string> = { image: "Photo", video: "Video", audio: "Voice message", sticker: "Sticker", document: "Document", gif: "GIF" };
async function notifyMessage(msg: { conversationId: number; sender?: { pn?: string | null; lid?: string | null }; senderName?: string | null; body?: string | null; kind?: string; fromBot?: boolean }) {
  const who = await chatAudience(db, msg.conversationId, { pn: msg.sender?.pn, lid: msg.sender?.lid });
  if (!who.length) return;
  const c = (await db.query<{ title: string | null; kind: string }>("SELECT title, kind FROM conversations WHERE id = $1", [msg.conversationId])).rows[0];
  const chat = c?.title || "Chat", name = msg.senderName || "Someone";
  const text = (msg.body || "").trim() || MEDIA[msg.kind ?? ""] || "Message";
  pushTo(who, "messages", (preview) => ({
    title: c?.kind === "group" ? `${name} in ${chat}` : (msg.senderName || chat),
    body: preview ? (text.length > 140 ? text.slice(0, 139) + "…" : text) : "New message",
    tag: `c${msg.conversationId}`, url: `/?chat=${msg.conversationId}`,
    actions: [{ action: "reply", title: "Reply", url: `/?chat=${msg.conversationId}&reply=1` }],
  }));
}
calls.on("call", (call: { conversationId: number; tokenAddress: string; symbol: string | null; direction: string | null; callerName: string | null; callerPn?: string | null; pinnedBy?: number | null }) => {
  void (async () => {
    const who = await chatAudience(db, call.conversationId, { userId: call.pinnedBy, pn: call.callerPn });
    const t = (await db.query<{ title: string | null }>("SELECT title FROM conversations WHERE id = $1", [call.conversationId])).rows[0]?.title || "a chat";
    const dir = ({ buy: "Buy", sell: "Sell", long: "Long", short: "Short" } as Record<string, string>)[call.direction ?? ""] ?? "New";
    pushTo(who, "calls", { title: `${dir} call: ${call.symbol || "a coin"}`, body: `${call.callerName || "Someone"} in ${t}`, tag: `call${call.conversationId}`, url: `/?chat=${call.conversationId}`,
      actions: [{ action: "buy", title: "Buy", url: `/?chat=${call.conversationId}&buy=${call.tokenAddress}` }] });
  })().catch(() => {});
});
sync.on("trade", (e: NewTradeEvent) => {
  calls.onTrade(e.walletId, e.trade).catch((err) => logger.error({ err: String(err) }, "call follow matching failed"));
});
const helius = config.HELIUS_API_KEY ? new HeliusApi(config.HELIUS_API_KEY) : null;
sync.history = helius;
if (!helius) console.warn("Wallet history backfill is off");
const alerts = new AlertService(db, cg.background(), sync, wa, logger, undefined, tg);
// Wallets on Ethereum, Base and BNB Chain: read straight from the chains, swapped through KyberSwap.
const evmWallets = chainOn() ? new EvmWallets(db, new Chains({ ethereum: config.ETHEREUM_RPC_URL, base: config.BASE_RPC_URL, bsc: config.BSC_RPC_URL }), free) : null;
const evmSwaps = evmWallets && config.SWAPS !== "off" ? new EvmSwaps(db, evmWallets, new Kyber(), sync,
  async (network, unix, token) => (await cg.poolMinuteClose("", unix, token, network))?.price ?? null, logger) : null;
sync.evm = evmWallets;
const app = await buildApp({ config, db, sync, wa, tg, calls, helius, alerts, evm: evmWallets && { wallets: evmWallets, swaps: evmSwaps }, market: new MarketService(db, cg, sync) });

await app.listen({ port: config.PORT, host: "0.0.0.0" });
await wa?.restoreAll();
await tg?.restoreAll();
const evmTimer=setInterval(()=>void refreshEvm(db,(u,t,b)=>alerts.deliver(u,t,"price_target",b)).catch(()=>logger.warn("EVM refresh failed")),60_000);
void evmSwaps?.resume().catch(() => logger.warn("swaps in flight not resumed"));
free.warm(); // Explore lists for Ethereum, Base and BNB Chain
alerts.start(); // checks holdings of people with alerts on, every 5 minutes
// Stickers and GIFs are kept a few days; clear the old ones every hour.
if (wa) setInterval(() => void wa.purgeMedia(), 60 * 60_000).unref();

// Wallets linked before the history backfill existed (or before the key was added) are filled in once.
if (helius) {
  void (async () => {
    const { rows } = await db.query<{ id: number; address: string; network: string }>(
      "SELECT id::int AS id, address, network FROM wallets WHERE backfilled_at IS NULL AND network = 'solana' ORDER BY id",
    );
    for (const w of rows) await sync.backfill(w, helius).catch((e) => logger.warn({ err: String(e), walletId: w.id }, "history backfill failed"));
  })();
}

const shutdown = async () => {
  clearInterval(evmTimer);
  free.stopWarming();
  alerts.stop();
  await wa?.shutdown();
  await tg?.shutdown();
  await app.close();
  await db.end();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
