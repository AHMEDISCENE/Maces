import { registerSynthetix } from "./routes/synthetix.js";
import { synthetixBooks } from "./perps/synthetix.js";
import { credit } from "./market/credit.js";
import { registerWidgets } from "./routes/widgets.js";
import { httpLogging } from "./lib/service-log.js";
import { pushKey, pushNow } from "./lib/push.js";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { buildSync } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import cookie from "@fastify/cookie";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { installDevices } from "./auth/devices.js";
import { safeEqual } from "./auth/session.js";
import { buildMessage, isSolanaAddress, newNonce, NONCE_TTL_MS, verifySignature } from "./auth/siws.js";
import { connectUrl, type Handshake, HANDSHAKE_TTL_MS, Handshakes, isMobileWallet, MOBILE_WALLETS, openReply, readConnect, signMessageUrl, walletError } from "./auth/mobile-wallet.js";
import type { AlertService } from "./alerts/service.js";
import type { CallService } from "./calls/service.js";
import type { Config } from "./config.js";
import type { Db } from "./db/pool.js";
import { registerChatRoutes } from "./routes/chats.js";
import { registerSwapRoutes } from "./routes/swap.js";
import type { PerpCalls } from "./perps/calls.js";
import { registerHyperliquidRoutes } from "./routes/hyperliquid.js";
import { registerMorphoRoutes } from "./routes/morpho.js";
import { MorphoMarkets } from "./perps/morpho.js";
import { registerPredictionRoutes } from "./routes/predictions.js";
import type { Predictions } from "./predictions/service.js";
import { NftSends } from "./nfts/send.js";
import type { Nfts } from "./nfts/service.js";
import { registerNftRoutes } from "./routes/nfts.js";
import type { PolyTrading } from "./predictions/trading.js";
import { registerTradingRoutes } from "./routes/trading.js";
import { registerCardRoutes } from "./routes/card.js";
import type { StripeOnramp } from "./onramp/stripe.js";
import { registerPerpsRoutes } from "./routes/perps.js";
import { registerPhoenixRoutes } from "./routes/phoenix.js";
import { Phoenix } from "./perps/phoenix.js";
import { registerPayRoutes } from "./routes/pay.js";
import { Transfers } from "./pay/transfer.js";
import { Giphy } from "./gifs/giphy.js";
import { JupiterPerps } from "./perps/jupiter-perps.js";
import { registerWorkspaceRoutes } from "./routes/workspace.js";
import { registerSocialRoutes } from "./routes/social.js";
import { SocialService } from "./social/service.js";
import { CopyService } from "./copy/service.js";
import { registerCopyRoutes } from "./routes/copy.js";
import { Orders } from "./swap/orders.js";
import { Jupiter } from "./swap/jupiter.js";
import type { MarketService } from "./market/service.js";
import { SharingService } from "./sharing/service.js";
import { parseHeliusPayload } from "./trades/helius.js";
import type { HeliusApi } from "./trades/helius-api.js";
import type { WalletRef, WalletSync } from "./trades/sync.js";
import type { WhatsAppManager } from "./whatsapp/manager.js";
import type { TelegramManager } from "./telegram/manager.js";
import { Trigger } from "./plans/trigger.js";
import type { EvmSwaps } from "./evm/swaps.js";
import type { EvmWallets } from "./evm/wallets.js";
import { registerEvmRoutes } from "./routes/evm.js";
import { installEvmSignIn } from "./auth/evm-wallet.js";
import { registerPlanRoutes } from "./routes/plans.js";
import { BudgetError } from "./lib/usage.js";
import { AVATAR_IDS, AVATAR_PACKS, avatarDir, NFT_PICTURE, picFor } from "./lib/pics.js";

import { Controls } from "./management.js";
export interface AppDeps {
  controls?:Controls;
  config: Config;
  db: Db;
  sync: WalletSync;
  wa?: WhatsAppManager | null;
  tg?: TelegramManager | null;
  calls?: CallService | null;
  helius?: HeliusApi | null;
  alerts?: AlertService | null;
  market?: MarketService | null;
  /** Swaps through Jupiter. Omitted: built from config (SWAPS=off turns them off). */
  jupiter?: Jupiter | null;
  /** Leveraged trading through Jupiter Perps. Omitted: built from config (PERPS=off turns it off). */
  perps?: JupiterPerps | null;
  /** Perp calls and prices from Hyperliquid. Read only. */
  hyper?: PerpCalls | null;
  /** Prediction markets. Null: off on this server. */
  predictions?: Predictions | null;
  nfts?: Nfts | null;
  polyTrading?: PolyTrading | null;
  /** Buy with card, when the owner has a Stripe key. */
  card?: StripeOnramp | null;
  /** Leveraged trading on Phoenix (115 markets). Omitted: built from config (PERPS=off turns it off). */
  phoenix?: Phoenix | null;
  /** GIF search; tests pass a fake. Default: Giphy when GIPHY_API_KEY is set. */
  giphy?: Giphy | null;
  /** Sending and requesting tokens. Omitted: built from config (PAYMENTS=off turns it off). */
  transfers?: Transfers | null;
  /** Trade plans through Jupiter trigger orders. Omitted: built when JUPITER_API_KEY is set. */
  trigger?: Trigger | null;
  /** Wallets and swaps on Ethereum, Base and BNB Chain. */
  evm?: { wallets: EvmWallets; swaps: EvmSwaps | null } | null;
}

export async function buildApp({ config, db, controls=new Controls(db,config.OWNER_WALLET), sync, wa = null, tg = null, calls = null, helius = null, alerts = null, market = null, jupiter, perps, phoenix, giphy, transfers, trigger, evm = null, hyper = null, polyTrading = null, card = null, nfts = null, predictions = null }: AppDeps) {
  const app = Fastify({
    ...httpLogging(config.NODE_ENV === "test"),
    trustProxy: true,
    bodyLimit: 2 * 1024 * 1024,
  });

  // Out of CoinGecko credits: a plain message instead of a server error.
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof BudgetError) {
      return reply.code(503).send({ error: "Live data is temporarily unavailable. Please try again later." });
    }
    req.log.error({ macesEvent: "request failed" });
    const status = err.statusCode;
    return reply.code(status && status >= 400 && status < 500 ? status : 500).send({ error: status && status < 500 ? err.message : "Something went wrong" });
  });

  await app.register(cookie);

  const origin = new URL(config.APP_ORIGIN);
  const secureCookie = origin.protocol === "https:";

  // Judges get their own cookie, signed with a separate key, that opens the demo account read-only.
  const judgeOn = config.JUDGE_ACCESS_CODE.length >= 12 && config.JUDGE_USER_ID > 0;
  const devices = installDevices(app, db, config.SESSION_SECRET, secureCookie, config.JUDGE_USER_ID, config.JUDGE_ACCESS_CODE);
  const { userId, judgeId } = devices;
  if(config.OWNER_WALLET.length) await controls.refresh();
  controls.routes(app,devices,config.JUDGE_USER_ID,origin.origin);
  const verifyAgain = "Verify a linked wallet again before changing this setting.";
  app.addHook("preHandler", async (req, reply) => {
    if (userId(req) != null && !devices.recent(req) && req.method === "PUT" && req.routeOptions.url === "/api/pay/receiving")
      return reply.code(403).send({ error: verifyAgain, verifyWallet: true });
  });
  // Read only: a judge can look, never change, send or link anything, and never see the demo phone's chat list.
  app.addHook("preHandler", async (req, reply) => {
    if (judgeId(req) == null) return;
    const path = req.routeOptions.url || req.url.split("?")[0]!;
    const write = req.method !== "GET" && req.method !== "HEAD" && path !== "/api/auth/logout";
    if (write || path.startsWith("/api/auth/mobile/") || path === "/api/telegram/chats" || path === "/api/whatsapp/chats" || path.startsWith("/api/invites")) {
      return reply.code(403).send({ error: "Read only. Judges can look but not change anything." });
    }
  });
  // HTTPS only: once a browser has seen the site over HTTPS it never tries plain HTTP again.
  if (secureCookie) app.addHook("onSend", async (_req, reply, payload) => { reply.header("strict-transport-security", "max-age=31536000; includeSubDomains"); return payload; });
  // Spam and abuse guard: at most 120 changes a minute from one address, across the whole API.
  const writes = new Map<string, number[]>();
  const WRITES_PER_MINUTE = 120;
  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS" || !req.url.startsWith("/api/")) return;
    const t = Date.now(), recent = (writes.get(req.ip) ?? []).filter((x) => x > t - 60_000);
    if (recent.length >= WRITES_PER_MINUTE) return reply.code(429).header("retry-after", "60").send({ error: "Too many requests. Wait a minute and try again." });
    recent.push(t); writes.set(req.ip, recent);
    if (writes.size > 5000) for (const [k, v] of writes) if (!v.some((x) => x > t - 60_000)) writes.delete(k);
  });
  // App data is always fresh: no browser or proxy may reuse an old copy of an /api answer.
  app.addHook("onSend", async (req, reply, payload) => {
    if (req.url.startsWith("/api/") && !reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
    return payload;
  });
  function requireUser(req: FastifyRequest, reply: FastifyReply): number | null {
    const id = userId(req);
    if (id == null) void reply.code(401).send({ error: "Sign in first" });
    return id;
  }
  async function ownWallet(uid: number, walletId: number): Promise<WalletRef | null> {
    const { rows } = await db.query<WalletRef>(
      "SELECT id::int AS id, address, network FROM wallets WHERE id = $1 AND user_id = $2",
      [walletId, uid],
    );
    return rows[0] ?? null;
  }

  // Web pages, served from src/web so they ship as-is: the workspace at "/", and "/setup" sends old links to the workspace.
  const webDir = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "web");
  // Each deploy stamps app.js and app.css with a hash of their content: a phone keeps them for a year
  // and downloads them again only when they change. The installed app's service worker uses the same stamp.
  const stamp = (f: string) => createHash("sha256").update(readFileSync(join(webDir, f))).digest("hex").slice(0, 12);
  const signingBundle = buildSync({
    entryPoints: [join(webDir, "mobile-signing.js")], bundle: true, format: "esm",
    platform: "browser", target: "chrome110", minify: true, write: false,
  }).outputFiles[0]!.text;
  // WalletConnect is large, so it is its own file, and only built when it is switched on.
  const wcBundle = config.WALLETCONNECT_PROJECT_ID ? buildSync({
    entryPoints: [join(webDir, "walletconnect.js")], bundle: true, format: "esm", platform: "browser", target: "chrome110", minify: true, write: false,
    define: { "process.env.NODE_ENV": '"production"', global: "globalThis" },
  }).outputFiles[0]!.text : null;
  const wcv = wcBundle ? createHash("sha256").update(wcBundle).digest("hex").slice(0, 12) : "";
  // Polymarket's own library, for people who trade predictions. Large, so it is separate, only built when trading is on, and sent compressed.
  const pmBundle = polyTrading ? buildSync({
    entryPoints: [join(webDir, "polymarket.js")], bundle: true, format: "esm", platform: "browser", target: "chrome110", minify: true, write: false,
    define: { "process.env.NODE_ENV": '"production"' },
  }).outputFiles[0]!.text : null;
  const pmv = pmBundle ? createHash("sha256").update(pmBundle).digest("hex").slice(0, 12) : "", pmZip = pmBundle ? gzipSync(pmBundle) : null;
  // Orders on Hyperliquid, for people who may trade there. Same idea: its own file, only when switched on.
  const hlTrades = hyper && evm ? config.HYPERLIQUID_TRADES : "off";
  const hlBundle = hlTrades !== "off" ? buildSync({ entryPoints: [join(webDir, "hyperliquid.js")], bundle: true, format: "esm", platform: "browser", target: "chrome110", minify: true, write: false }).outputFiles[0]!.text : null;
  const hlv = hlBundle ? createHash("sha256").update(hlBundle).digest("hex").slice(0, 12) : "", hlZip = hlBundle ? gzipSync(hlBundle) : null;
  /** Trading is on for everyone, or for the accounts being tried out, by the wallets they proved are theirs. */
  const mayTradeHl = async (uid: number) => hlTrades === "on" || (Array.isArray(hlTrades) && (await db.query("SELECT 1 FROM wallets WHERE user_id = $1 AND (CASE WHEN network = 'evm' THEN lower(address) ELSE address END) = ANY($2) LIMIT 1", [uid, hlTrades])).rows.length > 0);
  // Leverage on Ethereum through Morpho: off unless switched on, and only with a 0x key for the swap inside each trade.
  const morTrades = evm && config.ZEROEX_API_KEY ? config.MORPHO_TRADES : "off";
  const mayTradeMorpho = async (uid: number) => morTrades === "on" || (Array.isArray(morTrades) && (await db.query("SELECT 1 FROM wallets WHERE user_id = $1 AND network = 'evm' AND lower(address) = ANY($2) LIMIT 1", [uid, morTrades])).rows.length > 0);
  const cow = evm ? buildSync({ entryPoints: [join(webDir, "cow.js")], bundle: true, format: "esm", platform: "browser", target: "chrome110", minify: true, write: false }).outputFiles[0]!.text : "";
  const cowV = createHash("sha256").update(cow).digest("hex").slice(0, 12);
  const cowZip = gzipSync(cow);
  app.get("/assets/cow.js", (req, reply) => {
    if (!cow) return reply.code(404).send();
    reply.header("cache-control", (req.query as {v?:string}).v === cowV ? "public, max-age=31536000, immutable" : "no-cache").header("vary","accept-encoding").type("text/javascript; charset=utf-8");
    return /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? "")) ? reply.header("content-encoding","gzip").send(cowZip) : reply.send(cow);
  });
  const connect = (cow ? " https://api.cow.fi" : "") + (wcBundle ? " wss://relay.walletconnect.org wss://relay.walletconnect.com https://verify.walletconnect.org" : "")
    + (pmBundle ? " https://polymarket.com https://clob.polymarket.com https://relayer-v2.polymarket.com https://data-api.polymarket.com https://gamma-api.polymarket.com https://polygon.drpc.org" : "")
    // Polymarket's public location answer is the only thing asked of it here. Circle moves the USDC.
    + (hlBundle ? `${pmBundle ? "" : " https://polymarket.com"} https://api.hyperliquid.xyz https://rpc.hyperliquid.xyz https://iris-api.circle.com` : "")
    // Morpho trades ask Polymarket's public location answer too, from the browser, before every opening trade.
    + (morTrades !== "off" && !pmBundle && !hlBundle ? " https://polymarket.com" : "");
  const mwa = createHash("sha256").update(signingBundle).digest("hex").slice(0, 12);
  const build = { js: createHash("sha256").update(stamp("app.js") + mwa + wcv + pmv + hlv + cowV).digest("hex").slice(0, 12), css: stamp("app.css") };
  const page = (file: string, type: string, csp: string) => {
    const body = readFileSync(join(webDir, file), "utf8").replaceAll("%ORIGIN%", origin.origin).replaceAll("%MWA%", mwa).replaceAll("%WCV%", wcv).replaceAll("%PMV%", pmv).replaceAll("%HLV%", hlv).replaceAll("%COW%", cowV)
      .replace('href="/assets/app.css"', `href="/assets/app.css?v=${build.css}"`).replace('src="/assets/app.js"', `src="/assets/app.js?v=${build.js}"`);
    return (req: FastifyRequest, reply: FastifyReply) =>
      reply
        .header("content-type", type)
        .header("x-frame-options", "DENY")
        .header("referrer-policy", "no-referrer")
        .header("x-content-type-options", "nosniff")
        .header("cache-control", (req.query as { v?: string } | undefined)?.v ? "public, max-age=31536000, immutable" : "no-cache")
        .header("content-security-policy", csp.replace("%WC%", connect))
        .send(file.endsWith(".html") ? body.replaceAll("%CREDIT%", credit()) : body);
  };
  const html = "text/html; charset=utf-8";
  // The workspace has no inline script at all.
  app.get("/", page("app.html", html, "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://phoenixcdn.trade https://coin-images.coingecko.com https://assets.coingecko.com https://static.datapi.jup.ag https://cdn.dexscreener.com https://app.hyperliquid.xyz https://media.giphy.com https://media0.giphy.com https://media1.giphy.com https://media2.giphy.com https://media3.giphy.com https://media4.giphy.com; connect-src 'self' ws://localhost:*%WC%; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"));
  app.get("/manage", page("app.html", html, "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://phoenixcdn.trade https://coin-images.coingecko.com https://assets.coingecko.com https://static.datapi.jup.ag https://cdn.dexscreener.com https://app.hyperliquid.xyz https://media.giphy.com https://media0.giphy.com https://media1.giphy.com https://media2.giphy.com https://media3.giphy.com https://media4.giphy.com; connect-src 'self' ws://localhost:*%WC%; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"));
  app.get("/judge", page("app.html", html, "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://phoenixcdn.trade https://coin-images.coingecko.com https://assets.coingecko.com https://static.datapi.jup.ag https://cdn.dexscreener.com https://app.hyperliquid.xyz https://media.giphy.com https://media0.giphy.com https://media1.giphy.com https://media2.giphy.com https://media3.giphy.com https://media4.giphy.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"));
  app.get("/assets/app.js", page("app.js", "text/javascript; charset=utf-8", "default-src 'none'"));
  app.get("/assets/app.css", page("app.css", "text/css; charset=utf-8", "default-src 'none'"));
  app.get("/assets/mobile-signing.js", (req, reply) => reply
    .header("cache-control", (req.query as { v?: string }).v === mwa ? "public, max-age=31536000, immutable" : "no-cache")
    .header("x-content-type-options", "nosniff")
    .type("text/javascript; charset=utf-8")
    .send(signingBundle));
  // A one-time wallet link, as a plain path: some wallet apps drop everything after a question mark.
  app.get<{ Params: { token: string } }>("/add/:token", (req, reply) => reply.redirect("/?add=" + encodeURIComponent(req.params.token)));
  app.get("/assets/walletconnect.js", (req, reply) => wcBundle ? reply
    .header("cache-control", (req.query as { v?: string }).v === wcv ? "public, max-age=31536000, immutable" : "no-cache")
    .header("x-content-type-options", "nosniff").type("text/javascript; charset=utf-8").send(wcBundle) : reply.code(404).send());
  app.get("/assets/polymarket.js", (req, reply) => {
    if (!pmBundle) return reply.code(404).send();
    reply.header("cache-control", (req.query as { v?: string }).v === pmv ? "public, max-age=31536000, immutable" : "no-cache").header("vary", "accept-encoding").header("x-content-type-options", "nosniff").type("text/javascript; charset=utf-8");
    return /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? "")) ? reply.header("content-encoding", "gzip").send(pmZip) : reply.send(pmBundle);
  });
  app.get("/assets/hyperliquid.js", (req, reply) => {
    if (!hlBundle) return reply.code(404).send();
    reply.header("cache-control", (req.query as { v?: string }).v === hlv ? "public, max-age=31536000, immutable" : "no-cache").header("vary", "accept-encoding").header("x-content-type-options", "nosniff").type("text/javascript; charset=utf-8");
    return /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? "")) ? reply.header("content-encoding", "gzip").send(hlZip) : reply.send(hlBundle);
  });
  // Emoji list for the picker (from the MIT-licensed emojibase data), fetched only when the picker opens.
  app.get("/assets/emoji.json", page("emoji.json", "application/json; charset=utf-8", "default-src 'none'"));
  // Design assets: the illustrated avatars and icons from the Figma file, and the Inter font.
  const assets = new Map<string, { body: Buffer; type: string }>();
  for (const f of readdirSync(join(webDir, "img"))) {
    const type = f.endsWith(".svg") ? "image/svg+xml" : f.endsWith(".jpg") ? "image/jpeg" : f.endsWith(".png") ? "image/png" : null;
    if (type) assets.set("img/" + f, { body: readFileSync(join(webDir, "img", f)), type });
  }
  for (const f of readdirSync(avatarDir)) if (f.endsWith(".webp")) assets.set("av/" + f, { body: readFileSync(join(avatarDir, f)), type: "image/webp" });
  assets.set("fonts/inter.woff2", { body: readFileSync(join(webDir, "fonts", "inter.woff2")), type: "font/woff2" });
  app.get<{ Params: { dir: string; file: string } }>("/assets/:dir/:file", async (req, reply) => {
    const face = req.params.dir === "av" && req.params.file.endsWith(".jpg") ? req.params.file.slice(0, -4) : "";
    const a = NFT_PICTURE.test(face) ? (await db.query<{ image: Buffer }>("SELECT image FROM nft_pictures WHERE id = $1", [face])).rows.map((r) => ({ body: r.image, type: "image/jpeg" }))[0] : assets.get(`${req.params.dir}/${req.params.file}`);
    if (!a) return reply.code(404).send({ error: "Not found" });
    return reply.header("content-type", a.type).header("x-content-type-options", "nosniff").header("cache-control", "public, max-age=86400")
      .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'").send(a.body);
  });
  // Installable app: the manifest and a small service worker, so Chrome, Edge and phones offer "Install".
  app.get("/manifest.webmanifest", page("manifest.webmanifest", "application/manifest+json; charset=utf-8", "default-src 'none'"));
  app.get("/sw.js", async (_req, reply) =>
    reply.header("content-type", "text/javascript; charset=utf-8").header("cache-control", "no-cache").header("service-worker-allowed", "/")
      .header("x-content-type-options", "nosniff").send(readFileSync(join(webDir, "sw.js"), "utf8").replaceAll("%JS%", build.js).replaceAll("%CSS%", build.css)));
  app.get("/favicon.ico", async (_req, reply) => reply.redirect("/assets/img/favicon-32.png"));
  // The old plain setup page: its tools now live in Settings, Help & advanced.
  app.get("/setup", async (_req, reply) => reply.redirect("/"));

  // Plain pages: privacy, terms and the "not found" page. Search engines get the home page and those two.
  const PAGE_CSP = "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  app.get("/pages/style.css", page("pages/_style.css", "text/css; charset=utf-8", "default-src 'none'"));
  app.get("/privacy", page("pages/privacy.html", html, PAGE_CSP));
  app.get("/terms", page("pages/terms.html", html, PAGE_CSP));
  const site = origin.origin;
  app.get("/robots.txt", async (_req, reply) => reply.header("content-type", "text/plain; charset=utf-8")
    .send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /judge\nDisallow: /webhooks/\n\nSitemap: ${site}/sitemap.xml\n`));
  app.get("/sitemap.xml", async (_req, reply) => reply.header("content-type", "application/xml; charset=utf-8")
    .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${["/", "/privacy", "/terms"].map((u) => `  <url><loc>${site}${u}</loc></url>`).join("\n")}\n</urlset>\n`));
  const notFoundPage = readFileSync(join(webDir, "pages", "404.html"));
  app.setNotFoundHandler((req, reply) => {
    const wantsPage = req.method === "GET" && !req.url.startsWith("/api/") && !req.url.startsWith("/assets/") && /text\/html/.test(req.headers.accept ?? "");
    if (!wantsPage) return reply.code(404).send({ error: `Route ${req.method}:${req.url.split("?")[0]} not found` });
    return reply.code(404).header("content-type", html).header("content-security-policy", PAGE_CSP).header("x-content-type-options", "nosniff").send(notFoundPage);
  });

  app.get("/healthz", async () => {
    await db.query("SELECT 1");
    // Whether the optional ID arrived, never its value: "missing" also covers a misspelt name or one that wasn't deployed.
    return { ok: true, management: config.OWNER_WALLET.length ? "configured" : "off", walletConnect: config.WALLETCONNECT_PROJECT_ID ? "on" : process.env.WALLETCONNECT_PROJECT_ID?.trim() ? "wrong format" : "missing",
      predictionTrades: polyTrading ? polyTrading.keyState() : (["KEY", "SECRET", "PASSPHRASE"] as const).some((k) => config[`POLYMARKET_BUILDER_${k}`]) ? "missing a value" : "off",
      morphoTrades: Array.isArray(morTrades) ? "testers" : morTrades === "on" ? "on" : config.MORPHO_TRADES !== "off" && !config.ZEROEX_API_KEY ? "missing ZEROEX_API_KEY" : /^(off)?$/i.test(process.env.MORPHO_TRADES?.trim() ?? "") ? "off" : "wrong format",
      hyperliquidTrades: Array.isArray(hlTrades) ? "testers" : hlTrades === "on" ? "on" : /^(off)?$/i.test(process.env.HYPERLIQUID_TRADES?.trim() ?? "") ? "off" : "wrong format",
      nfts: nfts ? { opensea: nfts.src.keyState, helius: config.HELIUS_API_KEY ? "on" : "missing" } : "off",
      cardPayments: card ? (card.test ? "test" : "on") : process.env.STRIPE_SECRET_KEY?.trim() ? "wrong format" : "off" };
  });

  // ---- Wallet sign-in ----
  app.post("/api/auth/nonce", async (req, reply) => {
    const body = z.object({ address: z.string(), link: z.string().max(64).optional() }).safeParse(req.body);
    if (!body.success || !isSolanaAddress(body.data.address)) return reply.code(400).send({ error: "Not a Solana address" });
    if (!body.data.link) return issueNonce(body.data.address);
    // A one-time link, opened in a wallet app's own browser: the message names the account it joins.
    const uid = addLinks.uidOf(body.data.link);
    if (uid == null) return reply.code(404).send({ error: "This link has expired. Go back to Maces and tap the wallet again." });
    for (const [k, t] of linkNonces) if (addLinks.uidOf(t) == null) linkNonces.delete(k);
    const n = await issueNonce(body.data.address, await addLinks.statementFor(uid));
    linkNonces.set(n.nonce, body.data.link);
    return n;
  });
  const linkNonces = new Map<string, string>();

  async function issueNonce(address: string, statement?: string): Promise<{ nonce: string; message: string }> {
    const nonce = newNonce();
    const message = buildMessage({ domain: origin.host, origin: origin.origin, address, nonce, issuedAt: new Date(), statement });
    await db.query("DELETE FROM auth_nonces WHERE expires_at < now()");
    await db.query("INSERT INTO auth_nonces (nonce, address, message, expires_at) VALUES ($1,$2,$3,$4)", [
      nonce,
      address,
      message,
      new Date(Date.now() + NONCE_TTL_MS),
    ]);
    return { nonce, message };
  }

  app.post("/api/auth/verify", async (req, reply) => {
    const body = z.object({ address: z.string(), nonce: z.string(), signature: z.string() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Missing address, nonce or signature" });
    const token = linkNonces.get(body.data.nonce), joins = token ? addLinks.uidOf(token) : undefined;
    linkNonces.delete(body.data.nonce);
    if (joins === null) return reply.code(400).send({ error: "That request expired. Try again." });
    const r = await finishSignIn(req, reply, body.data, { joins });
    // The link only adds a wallet, once: it never signs that browser in.
    if (token && r.error === undefined) { addLinks.used(token); return { userId: null, added: r.body.added }; }
    return r.error ? reply.code(r.status).send({ error: r.error }) : r.body;
  });

  // Checks the signed message and signs the browser in (or adds the wallet to the signed-in account).
  async function finishSignIn(req: FastifyRequest, reply: FastifyReply, p: { address: string; nonce: string; signature: string }, how: { joins?: number; confirmed?: boolean } = {}):
    Promise<{ error: string; status: number; body?: undefined } | { error?: undefined; status: 200; body: { userId: number; added: boolean } }> {
    const { address, nonce, signature } = p;
    // Single use: the nonce is deleted whether or not the signature is valid.
    const { rows } = await db.query<{ message: string; address: string; expires_at: Date }>(
      "DELETE FROM auth_nonces WHERE nonce = $1 RETURNING message, address, expires_at",
      [nonce],
    );
    const row = rows[0];
    if (!row || row.address !== address || row.expires_at < new Date()) {
      return { status: 400, error: "Sign-in request expired. Try again." };
    }
    if (!verifySignature(row.message, signature, address)) {
      return { status: 401, error: "Signature does not match this wallet" };
    }

    const existing = await db.query<{ user_id: number }>(
      "SELECT user_id::int AS user_id FROM wallets WHERE network = 'solana' AND address = $1",
      [address],
    );
    let uid = existing.rows[0]?.user_id ?? null;
    if(controls.paused("site") && (how.joins!=null || !await controls.owner(uid)))return {status:503,error:"Maces is temporarily paused."};
    const signedIn = how.joins ?? userId(req);
    if (uid == null && signedIn != null && how.joins == null && !how.confirmed && !devices.recent(req)) return { status: 403, error: verifyAgain };
    if (uid == null) {
      // A new wallet joins the signed-in user, or creates a new user.
      uid = signedIn ?? (await db.query<{ id: number }>("INSERT INTO users DEFAULT VALUES RETURNING id::int AS id")).rows[0]!.id;
      const { rows: nw } = await db.query<WalletRef>(
        "INSERT INTO wallets (user_id, network, address, signed_message, signature) VALUES ($1, 'solana', $2, $3, $4) RETURNING id::int AS id, address, network",
        [uid, address, row.message, signature],
      );
      // Fill in swaps made before this wallet was linked, in the background.
      if (helius && nw[0]) void sync.backfill(nw[0], helius).catch((err) => req.log.warn({ macesEvent: "history backfill failed" }));
    } else if (signedIn != null && signedIn !== uid) {
      return { status: 409, error: "This wallet is already linked to another Maces account" };
    }

    if (how.joins == null && (signedIn == null || existing.rows.length)) await devices.issue(req, reply, uid, false, address);
    return { status: 200, body: { userId: uid, added: existing.rows.length === 0 && signedIn != null } };
  }

  const addLinks = installEvmSignIn(app, { maintenance:()=>controls.paused("site"), owner:uid=>controls.owner(uid), db, devices, origin, verifyAgain, on: !!evm, linked: (w) => { void sync.refreshSnapshots(w, true).catch(() => app.log.warn({ macesEvent: "first wallet read failed" })); } });

  // ---- Sign in from a phone browser with the Phantom or Solflare app, then come back ----
  // 1. The page asks for the two connect links. 2. The wallet returns to /connected with the account;
  // the page then shows one "Sign" button. 3. The wallet returns to /signed with the signature.
  const handshakes = new Handshakes();
  const back = (reply: FastifyReply, q: Record<string, string>) => reply.redirect((controls.paused("site")?"/manage?":"/?") + new URLSearchParams(q).toString());
  // Signed in already, it confirms a linked wallet or adds a new one. Then only the browser that started
  // may finish: a link sent to someone else must never put a stranger's wallet in their account.
  const otherBrowser = "That came back in a different browser, so nothing was changed. Open Maces where you started and try again.";
  const sameBrowser = (h: Handshake, req: FastifyRequest) => h.session === devices.sessionId(req);
  app.post("/api/auth/mobile/start", async (req) => {
    const h = handshakes.create();
    h.session = devices.sessionId(req); h.confirmed = devices.recent(req);
    return { phantom: connectUrl(h, "phantom", origin.origin), solflare: connectUrl(h, "solflare", origin.origin), validForMs: HANDSHAKE_TTL_MS };
  });
  app.get("/api/auth/mobile/connected", async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const h = handshakes.get(q.h);
    if (!h || !isMobileWallet(q.w)) return back(reply, { mw_err: "That sign-in took too long. Try again." });
    if (!sameBrowser(h, req)) { handshakes.drop(h.id); return back(reply, { mw_err: otherBrowser }); }
    if (q.errorCode != null) { handshakes.drop(h.id); return back(reply, { mw_err: walletError(q.errorCode) }); }
    const c = readConnect(h, q.w, q);
    if (!c || !isSolanaAddress(c.address)) { handshakes.drop(h.id); return back(reply, { mw_err: "The wallet's reply didn't check out. Try again." }); }
    const { nonce, message } = await issueNonce(c.address);
    Object.assign(h, {
      wallet: q.w, shared: c.shared, address: c.address, authNonce: nonce,
      signExpiresAt: Math.min(h.created + HANDSHAKE_TTL_MS, Date.now() + NONCE_TTL_MS),
    });
    h.signUrl = signMessageUrl(h, q.w, origin.origin, c.session, message);
    return back(reply, { mw: h.id });
  });
  app.get("/api/auth/mobile/:id", async (req, reply) => {
    const h = handshakes.get((req.params as { id: string }).id);
    const validForMs = (h?.signExpiresAt ?? 0) - Date.now();
    if (!h?.signUrl || !h.wallet || validForMs <= 0) {
      return reply.code(410).send({ code: "wallet_login_expired", error: "That wallet connection expired. Pick your wallet to try again." });
    }
    return { wallet: MOBILE_WALLETS[h.wallet].name, address: h.address, signUrl: h.signUrl, validForMs };
  });
  app.get("/api/auth/mobile/signed", async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const h = handshakes.get(q.h);
    if (!h?.shared || !h.address || !h.authNonce) return back(reply, { mw_err: "That sign-in took too long. Try again." });
    handshakes.drop(h.id);
    if (!sameBrowser(h, req)) return back(reply, { mw_err: otherBrowser });
    if (q.errorCode != null) return back(reply, { mw_err: walletError(q.errorCode) });
    const v = openReply(h.shared, q.nonce, q.data);
    if (!v || typeof v.signature !== "string") return back(reply, { mw_err: "The wallet's reply didn't check out. Try again." });
    const r = await finishSignIn(req, reply, { address: h.address, nonce: h.authNonce, signature: v.signature }, { confirmed: h.confirmed });
    if (r.error !== undefined) return back(reply, { mw_err: r.status === 403 ? "That wallet isn't linked to this account yet. Confirm with one that is." : r.error });
    return h.session ? back(reply, { mw_ok: r.body.added ? "added" : "confirmed" }) : reply.redirect(controls.paused("site") ? "/manage" : "/");
  });

  // Judge sign-in with the access code from the submission README. Few tries, to stop guessing.
  const judgeTries = new Map<string, number[]>();
  app.post("/api/auth/judge", async (req, reply) => {
    if (!judgeOn) return reply.code(404).send({ error: "Judge access is not set up" });
    const now = Date.now();
    const tries = (judgeTries.get(req.ip) ?? []).filter((t) => t > now - 10 * 60_000);
    if (tries.length >= 10) return reply.code(429).send({ error: "Too many tries. Wait 10 minutes." });
    tries.push(now); judgeTries.set(req.ip, tries);
    const body = z.object({ code: z.string().max(200) }).safeParse(req.body);
    if (!body.success || !safeEqual(body.data.code.trim(), config.JUDGE_ACCESS_CODE)) {
      return reply.code(401).send({ error: "That code is not right. It is in the submission README." });
    }
    await devices.issue(req, reply, config.JUDGE_USER_ID, true);
    return { ok: true };
  });

  app.get("/api/me", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const wallets = await db.query(
      "SELECT w.id::int AS id, w.network, w.address, w.label, w.enabled, w.can_receive AS \"canReceive\", (u.receive_wallet_id = w.id) IS TRUE AS \"isDefault\", w.linked_at, w.last_synced_at FROM wallets w JOIN users u ON u.id = w.user_id WHERE w.user_id = $1 ORDER BY w.id",
      [uid],
    );
    const u = await db.query<{ display_name: string | null; avatar: string | null; wa_name: string | null; pn_jid: string | null; lid_jid: string | null; platform: string | null }>(
      `SELECT u.display_name, u.avatar, ci.display_name AS wa_name, ci.pn_jid, ci.lid_jid, ci.platform FROM users u
       LEFT JOIN LATERAL (SELECT pn_jid, lid_jid, platform, display_name FROM chat_identities WHERE user_id = u.id ORDER BY platform = 'whatsapp' DESC LIMIT 1) ci ON true WHERE u.id = $1 LIMIT 1`, [uid]);
    const r = u.rows[0];
    return {
      userId: uid, ...(judgeId(req)==null && await controls.owner(uid)?{management:true}:{}), displayName: r?.display_name ?? null, wallets: wallets.rows, judge: judgeId(req) != null,
      waNickname: r?.platform === "whatsapp" ? r.wa_name : null,
      avatar: r?.avatar ?? null, pic: picFor(r?.avatar, r?.pn_jid ?? r?.lid_jid), waPic: r?.platform === "whatsapp" ? picFor(null, r.pn_jid ?? r.lid_jid) : null,
      gifs: !!config.GIPHY_API_KEY || !!giphy,
      nfts: !!nfts, predictions: !!predictions, predictionTrades: !!(predictions && polyTrading) && judgeId(req) == null, hlTrades: judgeId(req) == null && (await mayTradeHl(uid)), morphoTrades: judgeId(req) == null && (await mayTradeMorpho(uid)), card: !!card && judgeId(req) == null, evm: !!evm, evmSwaps: !!evm?.swaps, walletConnect: (evm && config.WALLETCONNECT_PROJECT_ID) || null,
    };
  });

  // ---- Your defaults from Settings ----
  app.get("/api/me/prefs", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const { rows } = await db.query<{ m: string; s: number; ring_view:string; cap: number | null; chat: boolean }>("SELECT ring_view, alert_move_pct::text AS m, perp_slippage_bps AS s, hl_cap_usd AS cap, alert_to_chat AS chat FROM users WHERE id = $1", [uid]);
    return { ringMode: rows[0]?.ring_view ?? "smart", alertMovePct: Number(rows[0]?.m ?? 10), perpSlippageBps: rows[0]?.s ?? 100, hlCapUsd: rows[0]?.cap ?? null, alertToChat: rows[0]?.chat ?? true };
  });
  app.patch("/api/me/prefs", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (judgeId(req) != null) return reply.code(403).send({ error: "The judge account can't change settings" });
    const b = z.object({ ringMode:z.enum(["calls","portfolio","smart"]).optional(), alertMovePct: z.number().min(1).max(500).optional(), perpSlippageBps: z.number().int().min(10).max(1000).optional(), hlCapUsd: z.number().int().min(10).max(100_000).optional(), alertToChat: z.boolean().optional() }).strict().safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Alerts can be 1% to 500%, slippage 0.1% to 10%, the biggest position $10 to $100,000" });
    await db.query("UPDATE users SET ring_view=COALESCE($4,ring_view), alert_move_pct = COALESCE($2, alert_move_pct), perp_slippage_bps = COALESCE($3, perp_slippage_bps), hl_cap_usd = COALESCE($5, hl_cap_usd), alert_to_chat = COALESCE($6, alert_to_chat) WHERE id = $1",
      [uid, b.data.alertMovePct ?? null, b.data.perpSlippageBps ?? null,b.data.ringMode ?? null, b.data.hlCapUsd ?? null, b.data.alertToChat ?? null]);
    return { ok: true };
  });

  app.patch("/api/me/chat-ring", async (req,reply)=>{
    const uid=requireUser(req,reply);
    if(uid==null)return;
    if(judgeId(req)!=null)return reply.code(403).send();
    const parsed=z.object({chat:z.number().int().positive().safe(),mode:z.enum(["calls","portfolio"]).nullable()}).strict().safeParse(req.body);
    if(!parsed.success)return reply.code(400).send();
    const {chat,mode}=parsed.data;
    const result=await db.query("UPDATE follows SET ring_view=$3 WHERE user_id=$1 AND conversation_id=$2",[uid,chat,mode]);
    if(!result.rowCount)return reply.code(404).send();
    return {ok:true};
  });

  // ---- Delete my account: unlinks WhatsApp, then removes the user and everything that belongs to them ----
  app.delete("/api/me", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (judgeId(req) != null) return reply.code(403).send({ error: "The judge account can't be deleted" });
    const b = z.object({ confirm: z.literal("DELETE") }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Type DELETE to confirm" });
    if (!devices.recent(req)) return reply.code(403).send({ error: verifyAgain, verifyWallet: true });
    if (wa) await wa.disconnect(uid).catch((e) => app.log.warn({ macesEvent: "unlink before delete failed" }));
    if (tg) await tg.disconnect(uid).catch((e) => app.log.warn({ macesEvent: "telegram unlink before delete failed" }));
    await db.query("DELETE FROM users WHERE id = $1", [uid]);
    devices.clear(reply);
    return { ok: true };
  });

  // ---- Your wallets: name one, switch one out of your portfolio, or unlink it ----
  app.put<{ Params: { id: string } }>("/api/wallets/:id", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const b = z.object({ enabled: z.boolean().optional(), label: z.string().trim().max(24).nullable().optional() }).strict().safeParse(req.body);
    if (!id.success || !b.success) return reply.code(400).send({ error: "Names can be up to 24 characters" });
    if (!(await ownWallet(uid, id.data))) return reply.code(404).send({ error: "Wallet not found" });
    if (b.data.enabled === false) {
      const on = await db.query("SELECT 1 FROM wallets WHERE user_id = $1 AND enabled AND id <> $2", [uid, id.data]);
      if (!on.rows.length) return reply.code(409).send({ error: "Keep at least one wallet in your portfolio" });
    }
    await db.query("UPDATE wallets SET enabled = COALESCE($3, enabled), label = CASE WHEN $4 THEN $5 ELSE label END WHERE id = $1 AND user_id = $2",
      [id.data, uid, b.data.enabled ?? null, b.data.label !== undefined, b.data.label || null]);
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>("/api/wallets/:id", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return reply.code(400).send({ error: "Bad id" });
    if (!(await ownWallet(uid, id.data))) return reply.code(404).send({ error: "Wallet not found" });
    if (!devices.recent(req)) return reply.code(403).send({ error: verifyAgain, verifyWallet: true });
    // Your wallet is how you sign in, so the last one stays.
    const others = await db.query<{ enabled: boolean; network: string }>("SELECT enabled, network FROM wallets WHERE user_id = $1 AND id <> $2", [uid, id.data]);
    if (!others.rows.length) return reply.code(409).send({ error: "This is your only wallet. Link another one before removing it." });
    if (!others.rows.some((r) => r.network === "solana")) return reply.code(409).send({ error: "This is your only Solana wallet, which plans, payments and leverage need. Link another Solana wallet before removing it." });
    await db.query("DELETE FROM wallets WHERE id = $1 AND user_id = $2", [id.data, uid]);
    if (!others.rows.some((r) => r.enabled)) await db.query("UPDATE wallets SET enabled = true WHERE id = (SELECT min(id) FROM wallets WHERE user_id = $1)", [uid]);
    return { ok: true };
  });

  // Your own Maces avatar. Only you can change it; null goes back to your WhatsApp picture.
  app.get("/api/avatars", async () => ({
    packs: AVATAR_PACKS.map((p) => ({ ...p, avatars: [...AVATAR_IDS].filter((id) => id.startsWith(p.id + "-")).sort() })),
  }));
  app.put("/api/me/avatar", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const b = z.object({ avatar: z.string().nullable() }).safeParse(req.body);
    if (!b.success || (b.data.avatar !== null && !AVATAR_IDS.has(b.data.avatar))) return reply.code(400).send({ error: "Pick one of the Maces avatars" });
    await db.query("WITH gone AS (DELETE FROM nft_pictures WHERE user_id = $1) UPDATE users SET avatar = $2 WHERE id = $1", [uid, b.data.avatar]);
    return { ok: true, avatar: b.data.avatar };
  });

  // ---- Own wallets (sharing with others comes with the chat features) ----
  const lastManualSync = new Map<number, number>();
  app.post<{ Params: { id: string } }>("/api/wallets/:id/sync", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const w = await ownWallet(uid, Number(req.params.id));
    if (!w) return reply.code(404).send({ error: "Wallet not found" });
    const last = lastManualSync.get(w.id) ?? 0;
    if (Date.now() - last < 30_000) return reply.code(429).send({ error: "Synced less than 30 seconds ago" });
    lastManualSync.set(w.id, Date.now());
    const fresh = await sync.syncNow(w);
    return { newTrades: fresh.length };
  });

  // Re-read past swaps from Helius history (at most once an hour per wallet).
  app.post<{ Params: { id: string } }>("/api/wallets/:id/backfill", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!helius) return reply.code(503).send({ error: "History backfill needs HELIUS_API_KEY on the server" });
    const w = await ownWallet(uid, Number(req.params.id));
    if (!w) return reply.code(404).send({ error: "Wallet not found" });
    if (w.network !== "solana") return { added: 0 };
    const { rows } = await db.query<{ backfilled_at: Date | null }>("SELECT backfilled_at FROM wallets WHERE id = $1", [w.id]);
    const last = rows[0]?.backfilled_at;
    if (last && Date.now() - last.getTime() < 60 * 60_000) return reply.code(429).send({ error: "History was read less than an hour ago" });
    const added = await sync.backfill(w, helius);
    return { added };
  });

  app.get<{ Params: { id: string } }>("/api/wallets/:id/portfolio", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const w = await ownWallet(uid, Number(req.params.id));
    if (!w) return reply.code(404).send({ error: "Wallet not found" });
    const view = await sync.portfolio(w);
    if (!view) return reply.code(404).send({ error: "Not synced yet" });
    return { ...view, attribution: credit() };
  });

  app.get<{ Params: { id: string } }>("/api/wallets/:id/trades", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const w = await ownWallet(uid, Number(req.params.id));
    if (!w) return reply.code(404).send({ error: "Wallet not found" });
    const { rows } = await db.query(
      `SELECT id, tx_hash, block_time, kind, pool_address, pool_dex, from_token, to_token, from_amount, to_amount,
              price_from_usd, price_to_usd, volume_usd, source, price_note FROM trades WHERE wallet_id = $1 ORDER BY block_time DESC LIMIT 100`,
      [w.id],
    );
    return { trades: rows, attribution: credit() };
  });

  // ---- Phone and desktop notifications (Web Push), off until turned on in Settings ----
  const PushPrefs = z.object({ messages: z.boolean(), calls: z.boolean(), callers: z.boolean(), copies: z.boolean(), alerts: z.boolean(), payments: z.boolean(), links: z.boolean(), preview: z.boolean() }).partial().strict();
  app.get("/api/push", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const { rows } = await db.query<{ p: Record<string, boolean>; n: number }>(
      "SELECT push_prefs AS p, (SELECT count(*)::int FROM push_subs WHERE user_id = $1 AND session_id IN (SELECT id FROM device_sessions WHERE expires_at>now())) AS n FROM users WHERE id = $1", [uid]);
    const ep = typeof (req.query as { endpoint?: string }).endpoint === "string" ? (req.query as { endpoint: string }).endpoint : null;
    const me = ep ? (await db.query<{ ok: Date | null; err: number | null }>("SELECT last_ok_at AS ok, last_error AS err FROM push_subs WHERE user_id = $1 AND endpoint = $2 AND session_id=$3", [uid, ep, devices.sessionId(req)])).rows[0] : undefined;
    return { publicKey: pushKey(), prefs: rows[0]?.p ?? {}, devices: rows[0]?.n ?? 0, thisDevice: me ? { lastOkAt: me.ok, lastError: me.err } : null };
  });
  app.post("/api/push/subscribe", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const b = z.object({ endpoint: z.string().url().max(1000).refine((u) => u.startsWith("https://")), keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "This browser's notification details look wrong" });
    await db.query(`INSERT INTO push_subs (user_id, endpoint, p256dh, auth, session_id) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, session_id = EXCLUDED.session_id`, [uid, b.data.endpoint, b.data.keys.p256dh, b.data.keys.auth, devices.sessionId(req)]);
    return { ok: true };
  });
  app.post("/api/push/unsubscribe", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const b = z.object({ endpoint: z.string().max(1000) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Missing endpoint" });
    await db.query("DELETE FROM push_subs WHERE user_id = $1 AND endpoint = $2", [uid, b.data.endpoint]);
    return { ok: true };
  });
  app.post("/api/push/test", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    // ?later=1: wait 15 seconds, so you can close Maces and check notifications arrive while it's closed.
    if ((req.query as { later?: string }).later) {
      const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM push_subs WHERE user_id = $1 AND session_id IN (SELECT id FROM device_sessions WHERE expires_at>now())", [uid]);
      setTimeout(() => void pushNow([uid], "test", { title: "Maces", body: "Works with Maces closed too.", tag: "test", url: "/" }).catch(() => {}), 15_000).unref();
      return { devices: rows[0]?.n ?? 0, sent: rows[0]?.n ?? 0, failed: [], later: true };
    }
    const r = await pushNow([uid], "test", { title: "Maces", body: "Notifications work on this device.", tag: "test", url: "/" });
    return { devices: r.length, sent: r.filter((x) => x.ok).length, failed: r.filter((x) => !x.ok).map((x) => x.code ?? 0) };
  });
  app.put("/api/push/prefs", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const b = PushPrefs.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Check the settings" });
    const { rows } = await db.query<{ p: Record<string, boolean> }>("UPDATE users SET push_prefs = push_prefs || $2::jsonb WHERE id = $1 RETURNING push_prefs AS p", [uid, JSON.stringify(b.data)]);
    return { prefs: rows[0]?.p ?? {} };
  });

  // ---- Personal alerts (WhatsApp to yourself) ----
  app.get("/api/alerts", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!alerts) return reply.code(503).send({ error: "Alerts are not running on this server" });
    return { settings: await alerts.settings(uid), recent: await alerts.recent(uid), attribution: credit() };
  });

  app.patch("/api/alerts/settings", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!alerts) return reply.code(503).send({ error: "Alerts are not running on this server" });
    const body = z.object({ enabled: z.boolean().optional(), movePct: z.number().min(5).max(90).optional() }).strict().safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "enabled must be true or false; movePct between 5 and 90" });
    return { settings: await alerts.updateSettings(uid, body.data) };
  });

  // ---- Helius webhook: "one of your wallets just did something on-chain" ----
  app.post("/webhooks/helius", async (req, reply) => {
    const given = req.headers.authorization ?? "";
    if (!config.HELIUS_WEBHOOK_SECRET || !safeEqual(given, config.HELIUS_WEBHOOK_SECRET)) {
      return reply.code(401).send({ error: "unauthorized" });
    }
    const signals = parseHeliusPayload(req.body);
    const all = [...new Set(signals.flatMap((s) => [...s.accounts]))];
    if (all.length) {
      const { rows } = await db.query<WalletRef>(
        "SELECT id::int AS id, address, network FROM wallets WHERE network = 'solana' AND address = ANY($1)",
        [all],
      );
      for (const w of rows) {
        const signal = signals.find((s) => s.accounts.has(w.address));
        void sync.onChainActivity(w, signal?.signature ?? null, signal?.tx ?? null); // answer Helius now; the sync runs in the background
      }
      req.log.info({ macesEvent: "helius signal" });
    }
    return { ok: true };
  });

  const sharing = new SharingService(db, sync);
  const gifs = giphy !== undefined ? giphy : config.GIPHY_API_KEY ? new Giphy({ apiKey: config.GIPHY_API_KEY }) : null;
  const perpsApi = perps !== undefined ? perps : config.PERPS === "off" || config.NODE_ENV === "test" ? null : new JupiterPerps({ baseUrl: config.PERPS_API_URL });
  const social = calls ? new SocialService(db, calls, sharing, market ?? null) : null;
  if (social) await registerSocialRoutes(app, { db, social, requireUser });
  await registerChatRoutes(app, { db, sharing, wa, tg, calls, social, perps: perpsApi, hyper, appOrigin: origin.origin, requireUser, stillActive: async req=>await devices.stillActive(req) && (!controls.paused("site") || (judgeId(req)==null && await controls.owner(userId(req)))) });
  // Only the signed companion, never the build directory or signing material.
  app.get("/api/widgets/android", (req, reply) => {
    if (requireUser(req, reply) == null) return;
    if (judgeId(req) != null) return reply.code(403).send();
    return reply.type("application/vnd.android.package-archive")
      .header("Content-Disposition", 'attachment; filename="Maces-Widgets-1.4.apk"')
      .header("X-Content-Type-Options", "nosniff")
      .send(readFileSync(join(webDir, "../../mobile/android/Maces-Widgets-1.4.apk")));
  });
  registerWidgets(app, { db, alerts, sharing, market, calls, sessionId: devices.sessionId, userId });
  await registerWorkspaceRoutes(app, { db, sharing, wa, tg, calls, alerts, market, gifs, requireUser });
  const jup = jupiter !== undefined ? jupiter : config.SWAPS === "off" || config.NODE_ENV === "test" ? null : new Jupiter({ apiKey: config.JUPITER_API_KEY, baseUrl: config.JUPITER_BASE_URL });
  const rpc = config.SOLANA_RPC_URL || (config.HELIUS_API_KEY ? `https://mainnet.helius-rpc.com/?api-key=${config.HELIUS_API_KEY}` : "https://api.mainnet-beta.solana.com");
  const orders = new Orders(db, sync);
  await registerSwapRoutes(app, { db, orders, jupiter: jup, requireUser, rpc });
  const copy = social && calls ? new CopyService({ db, social, calls, market: market ?? null, sync, orders, jupiter: jup, evm: evm ?? null }) : null;
  app.decorate("copies", copy);
  if (copy && social) await registerCopyRoutes(app, { db, copy, social, requireUser });
  await registerPerpsRoutes(app, { db, perps: perpsApi, requireUser });
  app.decorate("perpCalls", hyper);
  await registerHyperliquidRoutes(app, { db, perps: hyper, requireUser, chains: evm?.wallets.chains ?? null, mayTrade: async (req, uid) => judgeId(req) == null && (await mayTradeHl(uid)) });
  if (evm) registerSynthetix(app, db, (req, reply) => {
    if (judgeId(req) == null) return requireUser(req, reply);
    void reply.code(403).send({error:"View only"}); return null;
  });
  if (evm) app.get("/api/synthetix/books", async (req, reply) => {
    if (requireUser(req, reply) == null) return;
    return { books: await synthetixBooks() };
  });
  const morpho = morTrades !== "off" && evm ? new MorphoMarkets(evm.wallets.chains) : null;
  await registerMorphoRoutes(app, { db, markets: morpho, chains: evm?.wallets.chains ?? null, zeroExKey: config.ZEROEX_API_KEY, requireUser, mayTrade: async (req, uid) => judgeId(req) == null && (await mayTradeMorpho(uid)) });
  app.decorate("predictions", predictions);
  await registerPredictionRoutes(app, { db, predictions, social, requireUser });
  const trig = trigger !== undefined ? trigger : config.JUPITER_API_KEY && config.NODE_ENV !== "test" ? new Trigger({ apiKey: config.JUPITER_API_KEY }) : null;
  await registerPlanRoutes(app, { db, trigger: trig, market: market ?? null, requireUser });
  const phx = phoenix !== undefined ? phoenix : config.PERPS === "off" || config.NODE_ENV === "test" ? null : new Phoenix({ rpcUrl: rpc });
  app.decorate("phoenix", phx);
  await registerPhoenixRoutes(app, { db, phoenix: phx, requireUser });
  const payApi = transfers !== undefined ? transfers : config.PAYMENTS === "off" || config.NODE_ENV === "test" ? null : new Transfers(rpc);
  await registerPayRoutes(app, { db, transfers: payApi, requireUser });
  app.decorate("nfts", nfts);
  await registerNftRoutes(app, { db, nfts, sends: nfts && new NftSends(db, nfts.src, payApi, evm?.wallets.chains ?? null), secret: config.SESSION_SECRET, requireUser, judge: (req) => judgeId(req) != null });
  await registerCardRoutes(app, { db, card, requireUser, judge: (req) => judgeId(req) != null });
  await registerTradingRoutes(app, { db, predictions, trading: polyTrading, transfers: payApi, requireUser, judge: (req) => judgeId(req) != null });
  await registerEvmRoutes(app, { db, sync, wallets: evm?.wallets ?? null, swaps: evm?.swaps ?? null, requireUser });
  if (market && config.NODE_ENV !== "test") market.mintRpc = rpc;
  if (market && jup) market.jupiter = jup;
  if (alerts && jup) alerts.developer = mint => jup.developer(mint);

  return app;
}
