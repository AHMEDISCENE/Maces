import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CallService } from "./calls/service.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { CardError, StripeOnramp } from "./onramp/stripe.js";
import { WalletSync } from "./trades/sync.js";

const KEY = "rk_test_" + "a".repeat(24), PAGE = "https://crypto.link.com?session_hash=abc";
const url = process.env.TEST_DATABASE_URL;

describe("the Stripe key", () => {
  const read = (k: string) => loadConfig({ DATABASE_URL: "postgres://x", SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test", STRIPE_SECRET_KEY: k }).STRIPE_SECRET_KEY;
  it("forgives spaces and quotes, and ignores anything that isn't a secret key", () => {
    expect(read(` "${KEY}" `)).toBe(KEY); expect(read("pk_live_" + "a".repeat(24))).toBe(""); expect(read("")).toBe("");
  });
});

describe.skipIf(!url)("buy with card", () => {
  let db: Db, app: Awaited<ReturnType<typeof buildApp>>, off: typeof app, answer: () => Response; const asked: { url: string; auth: string; body: URLSearchParams }[] = [], cookies: Record<string, string> = {}, uid: Record<string, number> = {}, sol: Record<string, string> = {};
  const session = (o: object = {}) => Response.json({ id: "cos_1abc", redirect_url: PAGE, status: "initialized", ...o });
  const fetchImpl = (async (u: string, i: RequestInit) => { asked.push({ url: String(u), auth: (i.headers as Record<string, string>).Authorization!, body: new URLSearchParams(String(i.body ?? "")) }); return answer(); }) as unknown as typeof fetch;
  const req = (name: string, method: "GET" | "POST", path = "", payload?: object, on = app) => on.inject({ method, url: "/api/card" + path, remoteAddress: "203.0.113.9", headers: cookies[name] ? { cookie: cookies[name]! } : {}, ...(payload ? { payload } : {}) });
  const wallet = async (name: string, net: string) => (await db.query("SELECT id::int AS id FROM wallets WHERE user_id = $1 AND network = $2", [uid[name], net])).rows[0].id as number;
  beforeAll(async () => {
    db = createPool(url!); await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await migrate(db, () => {});
    const quiet = { info() {}, warn() {}, error() {} }, cg = { background: () => cg } as any, deps = { config: loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" }), db, sync: new WalletSync(db, cg, quiet, async () => {}), calls: new CallService(db, cg, quiet), market: { mintRpc: null } as any };
    app = await buildApp({ ...deps, card: new StripeOnramp(KEY, fetchImpl) }); off = await buildApp(deps);
    for (const name of ["Ada", "Tobi"]) {
      const kp = nacl.sign.keyPair(), address = sol[name] = bs58.encode(kp.publicKey), x = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address } })).json();
      const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address, nonce: x.nonce, signature: bs58.encode(nacl.sign.detached(new TextEncoder().encode(x.message), kp.secretKey)) } });
      cookies[name] = String(v.headers["set-cookie"]).split(";")[0]!; uid[name] = v.json().userId;
    }
    await db.query("INSERT INTO wallets (user_id, address, network, signature, signed_message, linked_at) VALUES ($1,$2,'evm','x','x',now())", [uid.Ada, "0x" + "1".repeat(40)]);
  }, 60_000);
  afterAll(async () => { await app?.close(); await off?.close(); await db?.end(); });

  it("doesn't exist without the owner's key, or for someone signed out", async () => {
    expect((await req("Ada", "GET", "", undefined, off)).statusCode).toBe(503); expect((await req("", "POST", "", {})).statusCode).toBe(401);
    expect((await off.inject({ url: "/api/me", headers: { cookie: cookies.Ada! } })).json().card).toBe(false); expect((await app.inject({ url: "/api/me", headers: { cookie: cookies.Ada! } })).json().card).toBe(true);
    const h = (await app.inject({ url: "/healthz" })); expect(h.json().cardPayments).toBe("test"); expect(h.body).not.toContain(KEY);
  });
  it("sends the coin only to the person's own wallet, and locks it", async () => {
    answer = session; asked.length = 0;
    const r = await req("Ada", "POST", "", { walletId: await wallet("Ada", "solana"), usd: 25 });
    expect(r.json()).toEqual({ id: "cos_1abc", url: new URL(PAGE).href, network: "solana", symbol: "SOL", test: true }); expect(r.body).not.toContain(KEY);
    expect(asked[0]!.auth).toBe("Bearer " + KEY);
    expect(Object.fromEntries(asked[0]!.body)).toEqual({ "wallet_addresses[solana]": sol.Ada, lock_wallet_address: "true", source_currency: "usd", source_amount: "25.00", destination_currency: "sol", destination_network: "solana", "destination_currencies[]": "sol", "destination_networks[]": "solana", customer_ip_address: "203.0.113.9" });
    expect((await req("Ada", "POST", "", { walletId: await wallet("Ada", "evm"), usd: 50 })).json()).toMatchObject({ network: "ethereum", symbol: "ETH" });
    asked.length = 0;
    expect((await req("Tobi", "POST", "", { walletId: await wallet("Ada", "solana"), usd: 25 })).statusCode).toBe(404);
    expect((await req("Ada", "POST", "", { walletId: await wallet("Ada", "solana"), usd: 1 })).statusCode).toBe(400); expect(asked).toEqual([]);
  });
  it("follows a payment for its owner only", async () => {
    answer = () => session({ status: "fulfillment_complete", transaction_details: { destination_amount: "0.15" } });
    expect((await req("Ada", "GET", "/cos_1abc")).json()).toEqual({ status: "arrived", got: "0.15" });
    expect((await req("Tobi", "GET", "/cos_1abc")).statusCode).toBe(404); expect((await req("Ada", "GET", "/cos_other")).statusCode).toBe(404);
  });
  it("explains a refusal in plain words, and never opens a page that isn't Stripe's", async () => {
    const card = new StripeOnramp(KEY, fetchImpl), go = () => card.open({ network: "solana", address: sol.Ada!, usd: 25, ip: "203.0.113.9" });
    answer = () => Response.json({ error: { code: "crypto_onramp_unsupported_country", message: "x" } }, { status: 400 });
    const r = await req("Tobi", "POST", "", { walletId: await wallet("Tobi", "solana"), usd: 25 }); expect(r.statusCode).toBe(403); expect(r.json().error).toMatch(/US and the EU/);
    answer = () => session({ redirect_url: "https://crypto.link.com.evil.test/" }); await expect(go()).rejects.toThrow(CardError);
    answer = () => session({ redirect_url: null }); await expect(go()).rejects.toThrow(/payment page/);
    answer = () => Response.json({ error: { type: "invalid_request_error", message: "Invalid API Key " + KEY } }, { status: 401 }); await expect(go()).rejects.toThrow("Card payments aren't working right now");
  });
});
