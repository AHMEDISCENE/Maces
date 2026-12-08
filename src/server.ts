import { AlertService } from "./alerts/service.js";
import { buildApp } from "./app.js";
import { CallService } from "./calls/service.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool } from "./db/pool.js";
import { Sealer } from "./lib/crypto.js";
import { UsageMeter } from "./lib/usage.js";
import { MarketService } from "./market/service.js";
import { HeliusApi } from "./trades/helius-api.js";
import { type NewTradeEvent, WalletSync } from "./trades/sync.js";
import { WhatsAppManager } from "./whatsapp/manager.js";
import { TelegramManager } from "./telegram/manager.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
await migrate(db);

const warn = (m: string) => console.warn(m);
const usage = new UsageMeter(db, config.COINGECKO_DAILY_BUDGET, config.COINGECKO_TOTAL_BUDGET, warn);
const cg = new CoinGecko({
  apiKey: config.COINGECKO_API_KEY,
  recordUsage: (e) => usage.record(e),
  checkBudget: (p, e) => usage.check(p, e),
});
const logger = {
  info: (o: unknown, m?: string) => console.log(m ?? "", o),
  warn: (o: unknown, m?: string) => console.warn(m ?? "", o),
  error: (o: unknown, m?: string) => console.error(m ?? "", o),
};
const sync = new WalletSync(db, cg, logger);
const wa = config.WA_SESSION_KEY ? new WhatsAppManager(db, new Sealer(config.WA_SESSION_KEY), logger) : null;
if (!wa) console.warn("WA_SESSION_KEY not set: WhatsApp features are off");
// Telegram logins are sealed with the same key as WhatsApp's.
const tg = config.WA_SESSION_KEY && config.TELEGRAM_API_ID && config.TELEGRAM_API_HASH
  ? new TelegramManager(db, new Sealer(config.WA_SESSION_KEY), logger, { id: config.TELEGRAM_API_ID, hash: config.TELEGRAM_API_HASH }) : null;
if (!tg) console.warn("TELEGRAM_API_ID / TELEGRAM_API_HASH not set: Telegram features are off");
const calls = new CallService(db, cg.background(), logger); // calls are Maces' own work: they pause first
// Calls are detected from followed chats; follows from new trades of linked wallets.
for (const link of [wa, tg]) link?.on("message", (_conversationId: number, msg) => {
  calls.onMessage(msg).catch((e) => logger.error({ err: String(e) }, "call detection failed"));
});
sync.on("trade", (e: NewTradeEvent) => {
  calls.onTrade(e.walletId, e.trade).catch((err) => logger.error({ err: String(err) }, "call follow matching failed"));
});
const helius = config.HELIUS_API_KEY ? new HeliusApi(config.HELIUS_API_KEY) : null;
if (!helius) console.warn("HELIUS_API_KEY not set: swaps made before a wallet was linked are not filled in");
const alerts = new AlertService(db, cg.background(), sync, wa, logger, undefined, tg);
const app = await buildApp({ config, db, sync, wa, tg, calls, helius, alerts, usage, market: new MarketService(db, cg, sync) });

await app.listen({ port: config.PORT, host: "0.0.0.0" });
await wa?.restoreAll();
await tg?.restoreAll();
alerts.start(); // checks holdings of people with alerts on, every 5 minutes
// Stickers and GIFs are kept a few days; clear the old ones every hour.
if (wa) setInterval(() => void wa.purgeMedia(), 60 * 60_000).unref();

// Wallets linked before the history backfill existed (or before the key was added) are filled in once.
if (helius) {
  void (async () => {
    const { rows } = await db.query<{ id: number; address: string; network: string }>(
      "SELECT id::int AS id, address, network FROM wallets WHERE backfilled_at IS NULL ORDER BY id",
    );
    for (const w of rows) await sync.backfill(w, helius).catch((e) => logger.warn({ err: String(e), walletId: w.id }, "history backfill failed"));
  })();
}

const shutdown = async () => {
  alerts.stop();
  await wa?.shutdown();
  await tg?.shutdown();
  await app.close();
  await db.end();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
