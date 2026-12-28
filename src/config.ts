import "dotenv/config";
import { z } from "zod";

// All configuration comes from environment variables. Secrets are never hard-coded.
/** Values pasted into a dashboard often bring spaces or quotes along. */
const tidy = (v: string) => v.replace(/["'\s]/g, "");
const schema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  /** Optional. Paid CoinGecko key, a spare for when a free source fails. Nothing depends on it. */
  COINGECKO_API_KEY: z.string().default(""),
  /** "free" never asks CoinGecko, even with a key set. */
  MARKET_SOURCE: z.enum(["auto", "free"]).default("auto"),
  /** Optional. A free CoinGecko Demo key: a bigger limit for Explore on Ethereum, Base and BNB Chain. */
  COINGECKO_DEMO_KEY: z.string().default(""),
  HELIUS_WEBHOOK_SECRET: z.string().default(""),
  /** Optional. Lets Maces fill in swaps made before the wallet was linked (Helius history API). */
  HELIUS_API_KEY: z.string().default(""),
  /** Optional: push signing keys. Left empty, the server makes a pair once and keeps it in the database. */
  VAPID_PUBLIC_KEY: z.string().default(""),
  VAPID_PRIVATE_KEY: z.string().default(""),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  APP_ORIGIN: z.string().url().default("http://localhost:3000"),
  PORT: z.coerce.number().int().positive().default(3000),
  COINGECKO_DAILY_BUDGET: z.coerce.number().int().positive().default(15000),
  /** All calls ever, across days. The key has 500,000 credits; this keeps a reserve for judging day. */
  COINGECKO_TOTAL_BUDGET: z.coerce.number().int().positive().default(480000),
  /** 64 hex characters. Encrypts stored WhatsApp logins. Without it, WhatsApp features are off. */
  WA_SESSION_KEY: z.string().default(""),
  /** Judge view: an access code (at least 12 characters) that opens the demo account read-only. Empty turns it off. */
  JUDGE_ACCESS_CODE: z.string().default(""),
  /** The Maces user id of the team's demo account that judges see. */
  JUDGE_USER_ID: z.coerce.number().int().nonnegative().default(0),
  /** Optional. Jupiter API key for swaps (api.jup.ag). Empty uses Jupiter's free keyless endpoint. */
  JUPITER_API_KEY: z.string().default(""),
  /** Optional. Overrides Jupiter's base URL if Jupiter moves its API. */
  JUPITER_BASE_URL: z.string().default(""),
  /** "off" turns swaps off. */
  SWAPS: z.enum(["on", "off"]).default("on"),
  /** "off" turns leveraged trading (Jupiter Perps) off. */
  PERPS: z.enum(["on", "off"]).default("on"),
  /**
   * Real orders on Hyperliquid. "off" (the default): nobody. "on": everyone Hyperliquid allows. Or wallet addresses,
   * separated by commas: only accounts with one of those linked, to try it before anyone else.
   */
  HYPERLIQUID_TRADES: z.string().default("off").transform((v): "off" | "on" | string[] => {
    const t = tidy(v); if (/^(on|off)$/i.test(t)) return t.toLowerCase() as "on" | "off";
    const list = t.split(/[\s,]+/).filter((a) => /^0x[0-9a-fA-F]{40}$/.test(a) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)).map((a) => (a.startsWith("0x") ? a.toLowerCase() : a));
    return list.length ? list : "off";
  }),
  /**
   * Leverage on Ethereum itself, through Morpho's lending markets. Same switch as HYPERLIQUID_TRADES: "off" (the default),
   * "on", or wallet addresses separated by commas. Also needs ZEROEX_API_KEY, which prices the swap inside each trade.
   */
  MORPHO_TRADES: z.string().default("off").transform((v): "off" | "on" | string[] => {
    const t = tidy(v); if (/^(on|off)$/i.test(t)) return t.toLowerCase() as "on" | "off";
    const list = t.split(/[\s,]+/).filter((a) => /^0x[0-9a-fA-F]{40}$/.test(a)).map((a) => a.toLowerCase());
    return list.length ? list : "off";
  }),
  /** Free key from dashboard.0x.org. Morpho's leverage contract swaps only through 0x. */
  ZEROEX_API_KEY: z.string().default("").transform(tidy),
  /** Biggest Morpho position in dollars, margin times leverage. */
  MORPHO_MAX_USD: z.coerce.number().positive().max(100_000).default(250),
  /** The owner's own wallet addresses, linked in Maces, separated by commas: told when the site crashes. Empty: nobody. */
  OWNER_WALLET: z.string().default("").transform((v) => tidy(v).split(/[\s,]+/).filter((a) => /^0x[0-9a-fA-F]{40}$/.test(a) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)).map((a) => (a.startsWith("0x") ? a.toLowerCase() : a))),
  /** "off" turns prediction markets off: no Polymarket, no cards, no records shown. */
  PREDICTIONS: z.enum(["on", "off"]).default("on"),
  /** NFTs work without a key, on fewer sources. OpenSea adds Ethereum and Base wallets, search and floor history. */
  NFTS: z.enum(["on", "off"]).default("on"),
  OPENSEA_API_KEY: z.string().default("").transform(tidy),
  /**
   * Optional. Polymarket's free builder key (polymarket.com, Settings, Builder). All three turn real trades
   * on for people who switch them on; without them predictions stay free and nothing can be bought.
   */
  POLYMARKET_BUILDER_KEY: z.string().default("").transform(tidy),
  POLYMARKET_BUILDER_SECRET: z.string().default("").transform(tidy),
  POLYMARKET_BUILDER_PASSPHRASE: z.string().default("").transform(tidy),
  /** Optional. The public builder code, so Polymarket counts trades made here. Adds no fee. */
  POLYMARKET_BUILDER_CODE: z.string().default("").transform((v) => (/^0x[0-9a-fA-F]{64}$/.test(tidy(v)) ? tidy(v) : "")),
  /** Optional. Overrides the Jupiter Perps API address if Jupiter moves it. */
  PERPS_API_URL: z.string().default(""),
  /** Solana RPC for sending payments. Empty: Helius when HELIUS_API_KEY is set, else the public endpoint. */
  SOLANA_RPC_URL: z.string().default(""),
  /** Optional. Your own RPC for a chain, tried before the free public ones. */
  ETHEREUM_RPC_URL: z.string().default(""),
  BASE_RPC_URL: z.string().default(""),
  BSC_RPC_URL: z.string().default(""),
  /** Optional. A free WalletConnect project id (dashboard.walletconnect.com): turns on Zerion and other phone wallets. Public by design, not a secret. */
  // Optional, so a mistyped one switches WalletConnect off instead of stopping Maces. Spaces, quotes and capitals are forgiven.
  WALLETCONNECT_PROJECT_ID: z.string().default("").transform((v) => {
    const id = v.replace(/["'\s]/g, "").toLowerCase();
    if (!id || /^[0-9a-f]{32}$/.test(id)) return id;
    console.warn(`WALLETCONNECT_PROJECT_ID is ignored: it should be 32 letters and numbers, and this has ${id.length}.`);
    return "";
  }),
  /** Optional. Stripe key for "Buy with card". Needs an approved onramp application. A mistyped one only leaves card payments off. */
  STRIPE_SECRET_KEY: z.string().default("").transform((v) => {
    const k = v.replace(/["'\s]/g, "");
    if (!k || /^(sk|rk)_(test|live)_[A-Za-z0-9]{10,250}$/.test(k)) return k;
    console.warn("STRIPE_SECRET_KEY is ignored: it should start with rk_live_, sk_live_, rk_test_ or sk_test_.");
    return "";
  }),
  /** PAYMENTS=off turns sending and requesting tokens off. */
  PAYMENTS: z.enum(["on", "off"]).default("on"),
  /** From my.telegram.org (API development tools). Both set turns Telegram linking on. */
  TELEGRAM_API_ID: z.coerce.number().int().default(0),
  TELEGRAM_API_HASH: z.string().default(""),
  /** Giphy API key for the GIF picker. Empty turns GIFs off (stickers people send still show). */
  GIPHY_API_KEY: z.string().default(""),
  NODE_ENV: z.string().default("development"),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n  ");
    throw new Error(`Invalid configuration:\n  ${problems}`);
  }
  const cfg = parsed.data;
  if (cfg.NODE_ENV === "production") {
    if (cfg.HELIUS_WEBHOOK_SECRET.length < 32) {
      throw new Error("HELIUS_WEBHOOK_SECRET must be at least 32 characters in production");
    }
    if (!/^[0-9a-fA-F]{64}$/.test(cfg.WA_SESSION_KEY)) {
      throw new Error("WA_SESSION_KEY must be 64 hex characters in production (openssl rand -hex 32)");
    }
  }
  return cfg;
}
