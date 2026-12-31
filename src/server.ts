import { StripeOnramp } from "./onramp/stripe.js";
import { Polymarket } from "./predictions/polymarket.js";
import { Predictions } from "./predictions/service.js";
import { PolyTrading } from "./predictions/trading.js";
import { Nfts } from "./nfts/service.js";
import { NftSources } from "./nfts/sources.js";
import { PERPS } from "./market/networks.js";
import { PerpCalls, type PerpNews } from "./perps/calls.js";
import { Hyperliquid } from "./perps/hyperliquid.js";
import { chainOn, evmCalls, ingest, refreshEvm } from "./calls/evm.js";
import { Chains } from "./evm/chain.js";
import { Kyber } from "./evm/kyber.js";
import { EvmSwaps } from "./evm/swaps.js";
import { EvmWallets } from "./evm/wallets.js";
import { serviceLogger as logger } from "./lib/service-log.js";
import { AlertService } from "./alerts/service.js";
import { buildApp } from "./app.js";
import { CallService, type CallRow } from "./calls/service.js";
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
import { SocialService } from "./social/service.js";
import type { CopyService } from "./copy/service.js";
import { SharingService } from "./sharing/service.js";
import { owners, Watchdog } from "./lib/watchdog.js";
import { PhoenixWatch } from "./perps/phoenix-watch.js";
import { chatAudience, Push, pushTo, setPush } from "./lib/push.js";

import { Controls } from "./management.js";
const config = loadConfig();
const db = createPool(config.DATABASE_URL);
await migrate(db);
const controls=new Controls(db,config.OWNER_WALLET);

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
// Perp calls and prices from Hyperliquid: free, no key, and nothing in Maces can trade there.
const perpCalls = config.PERPS === "off" ? null : new PerpCalls(db, new Hyperliquid());
// Prediction markets: public odds from Polymarket, free and without a key. Maces keeps score.
const predictions = config.PREDICTIONS === "off" ? null : new Predictions(db, new Polymarket());
// NFTs: public floors, and what linked wallets hold. Works without OpenSea's key, with less.
const COIN: Record<string, [string, string]> = { SOL: ["So11111111111111111111111111111111111111112", "solana"], ETH: ["0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", "ethereum"], WETH: ["0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", "ethereum"] };
const nfts = config.NFTS === "off" ? null : new Nfts(db, new NftSources({ opensea: config.OPENSEA_API_KEY, helius: config.HELIUS_API_KEY,
  coinUsd: async (c) => { const at = COIN[c]; return at ? Number((await free.tokenPrices([at[0]], at[1])).prices[at[0]]) || null : null; } }));
// Real trades only exist when the owner has set Polymarket's builder key. Orders go from each person's browser, never from here.
const { POLYMARKET_BUILDER_KEY: key, POLYMARKET_BUILDER_SECRET: secret, POLYMARKET_BUILDER_PASSPHRASE: passphrase, POLYMARKET_BUILDER_CODE: code } = config;
const polyTrading = predictions && key && secret && passphrase ? new PolyTrading({ key, secret, passphrase, code }) : null;
if (predictions && !polyTrading && (key || secret || passphrase)) logger.warn("prediction trades stay off: Polymarket's builder key needs all three values");
const card = config.STRIPE_SECRET_KEY ? new StripeOnramp(config.STRIPE_SECRET_KEY) : null;
// Calls are detected from followed chats; follows from new trades of linked wallets.
for (const link of [wa, tg]) link?.on("message", (_conversationId: number, msg) => {
  void ingest(db,msg).catch(() => logger.warn("EVM call lookup failed"));
  void perpCalls?.onMessage(msg).catch((e) => logger.warn({ err: String(e) }, "perp call not read"));
  void predictions?.onMessage(msg).catch((e) => logger.warn({ err: String(e) }, "no market looked up"));
  void nfts?.onMessage(msg).catch((e) => logger.warn({ err: String(e) }, "no collection looked up"));
  calls.onMessage(msg).catch((e) => logger.error({ err: String(e) }, "call detection failed"));
  void notifyMessage(msg).catch(() => {});
});
// Unlinked from the phone's side: say so, or chats and calls just stop without anyone noticing.
for (const [link, name] of [[wa, "WhatsApp"], [tg, "Telegram"]] as const) link?.on("status", (userId: number, status: string) => {
  if (status === "logged_out") pushTo([userId], "links", { title: `${name} is no longer linked`, body: `New ${name} messages and calls won't arrive in Maces until you link it again.`, tag: "link" + name, url: "/?link=" + name.toLowerCase() });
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
let copy: CopyService | null = null;
sync.on("trade", (e: NewTradeEvent) => {
  calls.onTrade(e.walletId, e.trade).catch((err) => logger.error({ err: String(err) }, "call follow matching failed"));
  // Offers to copy go first: whoever gets one doesn't also need the plain notification.
  void (copy?.onTrade(e.walletId, e.trade) ?? Promise.resolve(undefined)).catch((err) => { logger.warn({ err: String(err) }, "copying a trade failed"); return undefined; })
    .then((told) => social.onTrade(e.walletId, e.trade, told)).catch((err) => logger.warn({ err: String(err) }, "trade notification failed"));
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
const market = new MarketService(db, cg, sync);
const social = new SocialService(db, calls, new SharingService(db, sync), market);
const callFailed = (err: unknown) => logger.warn({ err: String(err) }, "call notification failed");
perpCalls?.on("call", (c: PerpNews) => void social.onCall({ conversationId: c.chat, network: PERPS, address: c.coin, symbol: c.coin, direction: c.side, callerName: c.callerName, planned: c.planned, userId: c.userId, pn: c.pn, lid: c.lid }).catch(callFailed));
const copyCall = (ref: string) => (copy?.onCall(ref) ?? Promise.resolve(undefined)).catch((err) => { logger.warn({ err: String(err) }, "copying a call failed"); return undefined; });
calls.on("call", (c: CallRow) => void copyCall("s" + c.id).then((told) => social.onCall({ conversationId: c.conversationId, network: "solana", address: c.tokenAddress, symbol: c.symbol, direction: c.direction, callerName: c.callerName,
  planned: !!c.plan, userId: c.callerUserId, pn: c.callerPn ?? null, lid: c.callerLid ?? null }, told)).catch(callFailed));
evmCalls.on("call", (c: { id: string; conversation_id: string; network: string; address: string; symbol: string | null; caller_name: string | null; caller_pn: string | null; caller_lid: string | null; pinned_by: string | null; direction: string | null; plan: unknown }) => void (async () => {
  const symbol = c.symbol ?? (await db.query<{ symbol: string }>("SELECT symbol FROM evm_quotes WHERE network = $1 AND address = $2", [c.network, c.address])).rows[0]?.symbol ?? null;
  await social.onCall({ conversationId: Number(c.conversation_id), network: c.network, address: c.address, symbol, direction: c.direction, callerName: c.caller_name, planned: !!c.plan, userId: c.pinned_by == null ? null : Number(c.pinned_by), pn: c.caller_pn, lid: c.caller_lid }, await copyCall("e" + c.id));
})().catch(callFailed));
const app = await buildApp({ config, controls, db, sync, wa, tg, calls, helius, alerts, evm: evmWallets && { wallets: evmWallets, swaps: evmSwaps }, market, hyper: perpCalls, predictions, nfts, card, polyTrading });
copy = app.copies;
const copyTimer = setInterval(() => !controls.paused("copy") && void copy?.tick().catch(() => logger.warn("copies not updated")), 30_000);

await app.listen({ port: config.PORT, host: "0.0.0.0" });
await wa?.restoreAll();
await tg?.restoreAll();
const evmTimer=setInterval(()=> !controls.paused("evm") && void refreshEvm(db,(u,t,b)=>alerts.deliver(u,t,"price_target",b)).catch(()=>logger.warn("EVM refresh failed")),60_000);
void evmSwaps?.resume().catch(() => logger.warn("swaps in flight not resumed"));
// Remembers when each coin first shows up as trending, so "your chats were early" is only ever said from our own record.
const perpTimer = setInterval(() => !controls.paused("perps") && void perpCalls?.tick((u, t, b) => alerts.deliver(u, t, "price_target", b)).catch((e) => logger.warn({ err: String(e) }, "perp calls not updated")), 60_000);
const predictionTimer = setInterval(() => !controls.paused("predictions") && void predictions?.tick((u, t, b) => alerts.deliver(u, t, "price_target", b)).catch((e) => logger.warn({ err: String(e) }, "predictions not updated")), 60_000);
const nftTimer = setInterval(() => !controls.paused("nft") && void nfts?.tick((u, t, b) => alerts.deliver(u, t, "price_target", b)).catch((e) => logger.warn({ err: String(e) }, "floors not updated")), 60_000);
const phoenixWatch = app.phoenix && new PhoenixWatch(db, app.phoenix);
const phoenixTimer = setInterval(() => !controls.paused("phoenix") && void phoenixWatch?.tick((u, t, b) => alerts.deliver(u, t, "price_target", b)).catch(() => logger.warn({}, "Phoenix trades not checked")), 60_000);
const linkTimer = setInterval(() => void tg?.checkLinks().catch(() => logger.warn({}, "Telegram links not checked")), 10 * 60_000);
const trendTimer = setInterval(() => !controls.paused("trends") && void social.recordTrending(chainOn() ? undefined : ["solana"]).catch(() => logger.warn("trending not recorded")), 10 * 60_000);
let warming=false;
function updateJobs(){
  const enabled=!controls.paused("explore");
  if(warming!==enabled){
    warming=enabled;
    if(warming)free.warm(); else free.stopWarming();
  }
  if(controls.paused("alerts"))alerts.stop(); else alerts.start();
}
controls.onChange(updateJobs);
updateJobs();
const controlTimer=config.OWNER_WALLET.length ? setInterval(()=>void controls.refresh().catch(()=>logger.warn("Could not refresh management settings")),15000):null;
controlTimer?.unref();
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

// One failed background job must not take the site down with it. Anything worse stops the process, and Railway starts it again.
process.on("unhandledRejection", () => logger.error({}, "a background job failed"));
process.on("uncaughtException", () => { logger.error({}, "crashed, restarting"); process.exit(1); });
const watchdog = new Watchdog(db, process.env.RAILWAY_DEPLOYMENT_ID);
if (await watchdog.start().catch(() => false)) {
  logger.error({}, "started again after a crash");
  // A minute later, so WhatsApp is connected again and the message can go there too.
  setTimeout(() => void owners(db, config.OWNER_WALLET).then((ids) => { for (const id of ids) void alerts.deliver(id, "maces:crash", "price_target", "Maces alert · The site stopped by itself and started again. If this keeps happening, look at the Deploy Logs in Railway.").catch(() => {}); }).catch(() => {}), 60_000).unref();
}

const shutdown = async () => {
  clearInterval(phoenixTimer);
  clearInterval(linkTimer);
  clearInterval(predictionTimer);
  clearInterval(evmTimer);
  clearInterval(trendTimer);
  clearInterval(nftTimer);
  clearInterval(perpTimer);
  clearInterval(copyTimer);
  if(controlTimer)clearInterval(controlTimer);
  free.stopWarming();
  alerts.stop();
  await wa?.shutdown();
  await tg?.shutdown();
  await app.close();
  await watchdog.stop().catch(() => {});
  await db.end();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
