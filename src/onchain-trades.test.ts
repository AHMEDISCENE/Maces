import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { HeliusApi } from "./trades/helius-api.js";
import { WalletSync, type WalletRef } from "./trades/sync.js";

// Swaps CoinGecko does not list, read from the transaction itself. Real Postgres, fake CoinGecko
// and Helius. All prices and amounts are test values.
const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;

const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WSOL = "So11111111111111111111111111111111111111112";
const ORCA = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const SECRET = "h".repeat(40);
const T0 = 1796400000; // swap time (unix seconds)

run("swaps read from transactions", () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let sync: WalletSync;
  let wallet: WalletRef;
  let cookie = "";
  let cgTrades: object[] = [];
  const cgPaths: string[] = [];

  const swapTx = (sig: string, ts: number, solLamports: number, usdcRaw: string) => ({
    signature: sig, timestamp: ts, slot: 5, fee: 5000, feePayer: wallet.address, source: "OKX_DEX_ROUTER", type: "SWAP",
    accountData: [
      { account: wallet.address, nativeBalanceChange: -(solLamports + 5000), tokenBalanceChanges: [] },
      { account: "UsdcAta1111111111111111111111111111111111111", nativeBalanceChange: 0,
        tokenBalanceChanges: [{ userAccount: wallet.address, tokenAccount: "UsdcAta1111111111111111111111111111111111111", mint: USDC, rawTokenAmount: { tokenAmount: usdcRaw, decimals: 6 } }] },
    ],
  });

  const fakeCg = (async (input: URL | string) => {
    const u = new URL(String(input));
    cgPaths.push(u.pathname + "?" + u.searchParams.get("token"));
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (u.pathname.endsWith("/trades")) return json({ data: cgTrades, meta: { next_cursor: null } });
    if (u.pathname.endsWith("/pnl")) return json({ data: { attributes: { token_stats: [] } } });
    if (u.pathname.endsWith("/balances")) {
      return json({ data: { attributes: { balances: [
        { network: "solana", address: "11111111111111111111111111111111", token_type: "native", name: "Solana", symbol: "SOL", decimals: 9, balance: "0.95", price_usd: "100", value_usd: "95", h24_price_change_percentage: "0", total_reserve_in_usd: "1000000000" },
        { network: "solana", address: USDC, token_type: "spl", name: "USD Coin", symbol: "USDC", decimals: 6, balance: "4.5", price_usd: "1", value_usd: "4.5", h24_price_change_percentage: "0", total_reserve_in_usd: "300000000" },
      ] } } });
    }
    if (u.pathname.includes(`/pools/${ORCA}/ohlcv/minute`)) {
      const before = Number(u.searchParams.get("before_timestamp"));
      const start = Math.floor(before / 60) * 60;
      const price = u.searchParams.get("token") === "base" ? 90 : 1;
      return json({ data: { attributes: { ohlcv_list: [[start, price, price, price, price, 1000]] } } });
    }
    if (u.pathname.endsWith(`/tokens/${USDC}/info`)) {
      return json({ data: { attributes: { address: USDC, name: "USD Coin", symbol: "USDC", gt_score: 90, holders: null, mint_authority: "yes", freeze_authority: "yes", is_honeypot: "no" } } });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
    const config = loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test", HELIUS_WEBHOOK_SECRET: SECRET });
    const cg = new CoinGecko({ apiKey: "test", fetchImpl: fakeCg, sleep: async () => {} });
    sync = new WalletSync(db, cg, quiet, async () => {});
    app = await buildApp({ config, db, sync });

    const kp = nacl.sign.keyPair();
    const address = bs58.encode(kp.publicKey);
    const n = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address } })).json();
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(n.message), kp.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address, nonce: n.nonce, signature } });
    cookie = String(v.headers["set-cookie"]).split(";")[0]!;
    wallet = (await db.query("SELECT id::int AS id, address, network FROM wallets WHERE address = $1", [address])).rows[0];
  });
  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  it("a webhook swap CoinGecko never lists is read, priced at its minute, and gives an entry price", async () => {
    const res = await app.inject({
      method: "POST", url: "/webhooks/helius", headers: { authorization: SECRET },
      payload: [swapTx("rfqSig1", T0, 50_000_000, "4500000")], // 0.05 SOL for 4.5 USDC
    });
    expect(res.statusCode).toBe(200);
    for (let i = 0; i < 50; i++) {
      if ((await db.query("SELECT 1 FROM trades WHERE tx_hash = 'rfqSig1'")).rows.length) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const trades = (await app.inject({ method: "GET", url: `/api/wallets/${wallet.id}/trades`, headers: { cookie } })).json().trades;
    expect(trades).toHaveLength(1);
    expect(trades[0]).toMatchObject({ tx_hash: "rfqSig1", source: "maces", kind: "buy", from_token: WSOL, to_token: USDC, pool_address: null });
    expect(Number(trades[0].price_from_usd)).toBe(90);
    expect(Number(trades[0].price_to_usd)).toBe(1); // 0.05 x $90 = $4.50 for 4.5 USDC
    expect(trades[0].price_note).toContain("SOL/USDC Orca pool");
    // The candle asked for is the swap's own minute.
    expect(cgPaths).toContain(`/api/v3/onchain/networks/solana/pools/${ORCA}/ohlcv/minute?base`);

    await new Promise((r) => setTimeout(r, 50)); // snapshots refresh after the trade is stored
    const pf = (await app.inject({ method: "GET", url: `/api/wallets/${wallet.id}/portfolio`, headers: { cookie } })).json();
    const usdc = pf.holdings.find((h: any) => h.symbol === "USDC");
    expect(usdc).toMatchObject({ avgBuyUsd: "1", entrySource: "maces", unrealizedPnlUsd: "0.00" });
    const sol = pf.holdings.find((h: any) => h.symbol === "SOL");
    expect(sol.avgBuyUsd).toBeNull(); // SOL arrived by transfer: still unknown, never guessed
  });

  it("when CoinGecko later lists the same swap, CoinGecko's record replaces Maces'", async () => {
    cgTrades = [{ id: "cg-1", type: "trade", attributes: { block_number: 5, block_timestamp: new Date(T0 * 1000).toISOString(), tx_hash: "rfqSig1",
      pool_address: ORCA, pool_dex: "orca", kind: "buy", from_token_address: WSOL, to_token_address: USDC, from_token_amount: "0.05",
      to_token_amount: "4.5", price_from_in_usd: "90", price_to_in_usd: "1", volume_in_usd: "4.5", is_anomalous: false } }];
    await sync.syncTrades(wallet);
    const rows = (await db.query("SELECT id, source FROM trades WHERE tx_hash = 'rfqSig1'")).rows;
    expect(rows).toEqual([{ id: "cg-1", source: "coingecko" }]);
    cgTrades = [];
  });

  it("history backfill adds past swaps once, skips non-swaps and already-stored ones", async () => {
    const pages: object[][] = [[
      swapTx("rfqSig1", T0, 50_000_000, "4500000"), // already stored (CoinGecko's copy)
      swapTx("oldSig2", T0 - 86_400, 100_000_000, "9000000"),
      { signature: "transfer3", timestamp: T0 - 90_000, feePayer: "someone", fee: 5000, accountData: [{ account: wallet.address, nativeBalanceChange: 10_000_000, tokenBalanceChanges: [] }] },
    ]];
    const asked: string[] = [];
    const helius = new HeliusApi("test-key", (async (input: URL | string) => {
      asked.push(new URL(String(input)).pathname);
      return new Response(JSON.stringify(pages.shift() ?? []), { status: 200 });
    }) as typeof fetch, async () => {});
    expect(await sync.backfill(wallet, helius)).toBe(1);
    expect(asked).toEqual([`/v0/addresses/${wallet.address}/transactions`]);
    expect((await db.query("SELECT source FROM trades WHERE tx_hash = 'oldSig2'")).rows).toEqual([{ source: "maces" }]);
    expect((await db.query("SELECT backfilled_at FROM wallets WHERE id = $1", [wallet.id])).rows[0].backfilled_at).not.toBeNull();
  });

  it("a swap with no price for its minute is kept without a price, never guessed", async () => {
    const w2 = await sync.recordOnchainSwap(wallet, {
      ...swapTx("noPrice4", T0, 0, "0"),
      accountData: [
        { account: wallet.address, nativeBalanceChange: -5000, tokenBalanceChanges: [
          { userAccount: wallet.address, tokenAccount: "a1", mint: "TokA111111111111111111111111111111111111111", rawTokenAmount: { tokenAmount: "-100", decimals: 0 } },
          { userAccount: wallet.address, tokenAccount: "a2", mint: "TokB111111111111111111111111111111111111111", rawTokenAmount: { tokenAmount: "50", decimals: 0 } },
        ] },
      ],
    });
    expect(w2?.attributes.price_to_in_usd).toBeNull();
    const row = (await db.query("SELECT price_to_usd, price_note FROM trades WHERE tx_hash = 'noPrice4'")).rows[0];
    expect(row.price_to_usd).toBeNull();
    expect(row.price_note).toContain("no reliable price");
  });
});
