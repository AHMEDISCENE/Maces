import { buildApp } from "./app.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool } from "./db/pool.js";
import { usageRecorder } from "./lib/usage.js";
import { WalletSync } from "./trades/sync.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
await migrate(db);

const warn = (m: string) => console.warn(m);
const cg = new CoinGecko({
  apiKey: config.COINGECKO_API_KEY,
  recordUsage: usageRecorder(db, config.COINGECKO_DAILY_BUDGET, warn),
});
const logger = {
  info: (o: unknown, m?: string) => console.log(m ?? "", o),
  warn: (o: unknown, m?: string) => console.warn(m ?? "", o),
  error: (o: unknown, m?: string) => console.error(m ?? "", o),
};
const sync = new WalletSync(db, cg, logger);
const app = await buildApp({ config, db, sync });

await app.listen({ port: config.PORT, host: "0.0.0.0" });

const shutdown = async () => {
  await app.close();
  await db.end();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
