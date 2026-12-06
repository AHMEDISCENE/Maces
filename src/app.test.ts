import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { WalletSync } from "./trades/sync.js";

// End-to-end through the HTTP API with a real Postgres and a fake CoinGecko.
// Runs only when TEST_DATABASE_URL points at a throwaway database.
const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;

const HELIUS_SECRET = "h".repeat(40);
const kp = nacl.sign.keyPair();
const ADDRESS = bs58.encode(kp.publicKey);
const TOKEN = "RugToken111111111111111111111111111111111111";
const TX = "5igTestSignature";

function fakeFetch(calls: string[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    const u = new URL(String(input));
    calls.push(u.pathname.replace("/api/v3", ""));
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (u.pathname.endsWith("/trades")) {
      return json({
        data: [{
          id: "solana_1_" + TX, type: "trade",
          attributes: {
            pool_address: "Pool1", pool_dex: "raydium", block_number: 1, block_timestamp: "2026-12-05T11:23:50Z",
            tx_hash: TX, tx_from_address: ADDRESS, kind: "buy",
            from_token_address: "So11111111111111111111111111111111111111112", to_token_address: TOKEN,
            from_token_amount: "1", to_token_amount: "1000000", price_from_in_usd: "80", price_to_in_usd: "0.00008",
            volume_in_usd: "80", is_anomalous: false,
          },
        }],
        meta: { next_cursor: null },
      });
    }
    if (u.pathname.endsWith("/balances")) {
      return json({ data: { id: ADDRESS, type: "wallet_balance", attributes: {
        wallet_address: ADDRESS, total_value_usd: "880", total_holdings: 2, networks: [],
        balances: [
          { network: "solana", address: "11111111111111111111111111111111", token_type: "native", name: "Solana", symbol: null, decimals: 9, coingecko_coin_id: "solana", balance_raw: "0", balance: "10", price_usd: "80", value_usd: "800", h24_price_change_percentage: "1", total_reserve_in_usd: null },
          { network: "solana", address: TOKEN, token_type: "spl", name: "Rug", symbol: "RUG", decimals: 6, coingecko_coin_id: null, balance_raw: "0", balance: "1000000", price_usd: "0.00008", value_usd: "80", h24_price_change_percentage: "0", total_reserve_in_usd: "1598" },
        ],
      } } });
    }
    if (u.pathname.endsWith("/pnl")) {
      return json({ data: { id: ADDRESS, type: "wallet_pnl", attributes: { wallet_address: ADDRESS, total_realized_pnl_usd: "0", total_unrealized_pnl_usd: "0", token_stats: [
        { network: "solana", address: TOKEN, name: "Rug", symbol: "RUG", decimals: 6, realized_pnl_usd: "0", unrealized_pnl_usd: null, average_buy_price_usd: "0.00008", average_sell_price_usd: null, total_buy_count: 1, total_sell_count: 0, total_buy_token_amount: "1000000", total_sell_token_amount: null, total_buy_usd: "80", total_sell_usd: null },
      ] } } });
    }
    if (u.pathname.endsWith("/info")) {
      return json({ data: { id: "x", type: "token", attributes: { address: TOKEN, name: "Rug", symbol: "RUG", gt_score: 10, holders: { count: 50, distribution_percentage: { top_10: "81" } }, mint_authority: "no", freeze_authority: "yes", is_honeypot: "unknown" } } });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

run("API end to end", () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const calls: string[] = [];

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
    const config = loadConfig({
      DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), HELIUS_WEBHOOK_SECRET: HELIUS_SECRET,
      APP_ORIGIN: "https://maces.test", NODE_ENV: "test",
      JUDGE_ACCESS_CODE: "LONGTAIL-test-code", JUDGE_USER_ID: "1",
    });
    const cg = new CoinGecko({ apiKey: "test", fetchImpl: fakeFetch(calls) });
    const quiet = { info: () => {}, warn: () => {}, error: () => {} };
    const sync = new WalletSync(db, cg, quiet, async () => {});
    app = await buildApp({ config, db, sync });
  });
  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  let cookie = "";
  let walletId = 0;

  it("signs in with a wallet signature", async () => {
    const n = await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address: ADDRESS } });
    expect(n.statusCode).toBe(200);
    const { nonce, message } = n.json();
    expect(message).toContain("maces.test wants you to sign in");
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address: ADDRESS, nonce, signature } });
    expect(v.statusCode).toBe(200);
    cookie = String(v.headers["set-cookie"]).split(";")[0]!;
    // the nonce is single use
    const again = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address: ADDRESS, nonce, signature } });
    expect(again.statusCode).toBe(400);
    const me = await app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
    expect(me.json().wallets[0].address).toBe(ADDRESS);
    walletId = me.json().wallets[0].id;
  });

  it("adds a second wallet to the signed-in account, and keeps one wallet in the portfolio", async () => {
    const kp2 = nacl.sign.keyPair(); const addr2 = bs58.encode(kp2.publicKey);
    const n = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address: addr2 } })).json();
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(n.message), kp2.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", headers: { cookie }, payload: { address: addr2, nonce: n.nonce, signature } });
    expect(v.json()).toMatchObject({ added: true });
    const ws = (await app.inject({ method: "GET", url: "/api/me", headers: { cookie } })).json().wallets;
    expect(ws.map((w: { address: string }) => w.address)).toEqual([ADDRESS, addr2]);
    const second = ws[1].id;
    const put = (id: number, payload: object) => app.inject({ method: "PUT", url: `/api/wallets/${id}`, headers: { cookie }, payload });
    expect((await put(second, { enabled: false, label: "Degen" })).statusCode).toBe(200);
    expect((await put(walletId, { enabled: false })).statusCode).toBe(409);
    expect((await app.inject({ method: "DELETE", url: `/api/wallets/${second}`, headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `/api/wallets/${walletId}`, headers: { cookie } })).statusCode).toBe(409);
  });

  it("rejects a bad signature", async () => {
    const n = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address: ADDRESS } })).json();
    const other = nacl.sign.keyPair();
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(n.message), other.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address: ADDRESS, nonce: n.nonce, signature } });
    expect(v.statusCode).toBe(401);
  });

  it("refuses webhooks without the secret", async () => {
    const r = await app.inject({ method: "POST", url: "/webhooks/helius", payload: [] });
    expect(r.statusCode).toBe(401);
    const w = await app.inject({ method: "POST", url: "/webhooks/helius", headers: { authorization: "wrong" }, payload: [] });
    expect(w.statusCode).toBe(401);
  });

  it("turns a Helius signal into a stored trade and a graded portfolio", async () => {
    const r = await app.inject({
      method: "POST", url: "/webhooks/helius", headers: { authorization: HELIUS_SECRET },
      payload: [{ signature: TX, feePayer: ADDRESS, accountData: [{ account: ADDRESS }] }],
    });
    expect(r.statusCode).toBe(200);
    // wait for the background sync
    for (let i = 0; i < 50; i++) {
      const { rows } = await db.query("SELECT 1 FROM wallets WHERE last_synced_at IS NOT NULL");
      if (rows.length) break;
      await new Promise((res) => setTimeout(res, 20));
    }
    const trades = await app.inject({ method: "GET", url: `/api/wallets/${walletId}/trades`, headers: { cookie } });
    expect(trades.json().trades[0].tx_hash).toBe(TX);

    const p = (await app.inject({ method: "GET", url: `/api/wallets/${walletId}/portfolio`, headers: { cookie } })).json();
    expect(p.attribution).toBe("Data by CoinGecko");
    expect(p.totalValueUsd).toBe("880.00");
    const rug = p.holdings.find((h: any) => h.symbol === "RUG");
    expect(rug.risk.level).toBe("danger");
    expect(rug.risk.reasons).toEqual(expect.arrayContaining(["Creator can freeze tokens", "Top 10 wallets hold 81%", "Pool only $1,598"]));
    // token info is fetched for the real token only, never for native SOL
    expect(calls.filter((c) => c.endsWith("/info"))).toEqual([`/onchain/networks/solana/tokens/${TOKEN}/info`]);
  });

  it("keeps other people out of your wallet", async () => {
    const r = await app.inject({ method: "GET", url: `/api/wallets/${walletId}/portfolio` });
    expect(r.statusCode).toBe(401);
  });

  it("lets a judge look at the demo account but change nothing", async () => {
    expect((await app.inject({ method: "POST", url: "/api/auth/judge", payload: { code: "LONGTAIL-wrong" } })).statusCode).toBe(401);
    const ok = await app.inject({ method: "POST", url: "/api/auth/judge", payload: { code: "LONGTAIL-test-code" } });
    expect(ok.statusCode).toBe(200);
    const judge = String(ok.headers["set-cookie"]).match(/maces_judge=[^;]+/)![0];
    const me = await app.inject({ method: "GET", url: "/api/me", headers: { cookie: judge } });
    expect(me.json()).toMatchObject({ userId: 1, judge: true });
    expect((await app.inject({ method: "POST", url: `/api/wallets/${walletId}/sync`, headers: { cookie: judge } })).statusCode).toBe(403);
    expect((await app.inject({ method: "PATCH", url: "/api/sharing/settings", headers: { cookie: judge }, payload: { paused: true } })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/whatsapp/chats", headers: { cookie: judge } })).statusCode).toBe(403);
    // A forged judge cookie signed with the normal key does not work.
    const owner = await app.inject({ method: "GET", url: "/api/me", headers: { cookie: cookie.replace(/^[^=]+=/, "maces_judge=") } });
    expect(owner.statusCode).toBe(401);
  });

  it("saves your defaults, and deletes your account only when you type DELETE", async () => {
    const k = nacl.sign.keyPair(); const addr = bs58.encode(k.publicKey);
    const n = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address: addr } })).json();
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(n.message), k.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address: addr, nonce: n.nonce, signature } });
    const c = String(v.headers["set-cookie"]).split(";")[0]!;
    const call = (method: "GET" | "PATCH" | "DELETE", url: string, payload?: object) => app.inject({ method, url, headers: { cookie: c }, ...(payload ? { payload } : {}) });
    expect((await call("GET", "/api/me/prefs")).json()).toEqual({ alertMovePct: 10, perpSlippageBps: 100 });
    expect((await call("PATCH", "/api/me/prefs", { alertMovePct: 25, perpSlippageBps: 200 })).statusCode).toBe(200);
    expect((await call("GET", "/api/me/prefs")).json()).toEqual({ alertMovePct: 25, perpSlippageBps: 200 });
    expect((await call("PATCH", "/api/me/prefs", { perpSlippageBps: 5000 })).statusCode).toBe(400);
    const uid = (await call("GET", "/api/me")).json().userId;
    expect((await call("DELETE", "/api/me", { confirm: "yes" })).statusCode).toBe(400);
    expect((await call("DELETE", "/api/me", { confirm: "DELETE" })).statusCode).toBe(200);
    expect((await db.query("SELECT 1 FROM users WHERE id = $1", [uid])).rows).toHaveLength(0);
    expect((await db.query("SELECT 1 FROM wallets WHERE address = $1", [addr])).rows).toHaveLength(0);
    expect((await call("GET", "/api/me/prefs")).statusCode).toBe(401); // the old login stops working everywhere
  });
});
