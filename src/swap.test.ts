import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { Jupiter } from "./swap/jupiter.js";
import { WalletSync } from "./trades/sync.js";

// Swap routes end to end with a fake Jupiter. All amounts and ids are test values.
const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

run("swaps", () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const cookies: Record<string, string> = {};
  const addr: Record<string, string> = {};
  const seen: { path: string; taker: string | null; key: string | null; body?: any }[] = [];
  let n = 0;

  const fakeJup = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input));
    const key = new Headers(init?.headers).get("x-api-key");
    if (u.pathname === "/ultra/v1/order") {
      seen.push({ path: u.pathname, taker: u.searchParams.get("taker"), key });
      n++;
      return new Response(JSON.stringify({ requestId: "req-" + n, transaction: u.searchParams.get("taker") ? "AQID" + "A".repeat(60) : null,
        inputMint: u.searchParams.get("inputMint"), outputMint: u.searchParams.get("outputMint"), inAmount: u.searchParams.get("amount"),
        // Routers in order of best price; each excluded one steps aside for the next.
        ...(() => { const ex = (u.searchParams.get("excludeRouters") || "").split(",").filter(Boolean); const rs = ["r1", "r2", "r3", "r4"].filter((r) => !ex.includes(r));
          return { outAmount: String(1234567 - ex.length * 1000), router: ex.length ? rs[0] : "test-router",
            routePlan: [{ percent: 70, swapInfo: { label: "Raydium CLMM" } }, { percent: 30, swapInfo: { label: "Whirlpool" } }] }; })(),
        priceImpactPct: "0.01", slippageBps: 50, feeBps: 10 }), { status: 200 });
    }
    if (u.pathname === "/tokens/v2/search") {
      const asked = (u.searchParams.get("query") || "").split(",");
      return new Response(JSON.stringify(asked.map((id) => ({ id, isVerified: id === USDC, tags: id === SOL ? ["verified"] : [] }))), { status: 200 });
    }
    if (u.pathname === "/ultra/v1/execute") {
      const body = JSON.parse(String(init?.body));
      seen.push({ path: u.pathname, taker: null, key, body });
      return new Response(JSON.stringify({ status: "Success", signature: "testsig", outputAmountResult: "1230000" }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  async function signIn(name: string) {
    const kp = nacl.sign.keyPair();
    const address = bs58.encode(kp.publicKey);
    const r = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address } })).json();
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(r.message), kp.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address, nonce: r.nonce, signature } });
    cookies[name] = String(v.headers["set-cookie"]).split(";")[0]!;
    addr[name] = address;
  }
  const req = (who: string, method: "GET" | "POST", u: string, payload?: object) => app.inject({ method, url: u, headers: { cookie: cookies[who]! }, payload });

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
    const config = loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" });
    const cg = new CoinGecko({ apiKey: "test", fetchImpl: (async () => new Response("{}", { status: 404 })) as typeof fetch, sleep: async () => {} });
    const sync = new WalletSync(db, cg, quiet, async () => {});
    app = await buildApp({ config, db, sync, jupiter: new Jupiter({ apiKey: "test-key", fetchImpl: fakeJup }) });
    await signIn("Ada");
    await signIn("Tobi");
  });
  afterAll(async () => { await app?.close(); await db?.end(); });

  it("isolates sell simulations by wallet and rejects supplied transaction data", async () => {
    const url = "/api/swap/simulate-sale";
    const { rows } = await db.query("SELECT id::int AS id FROM wallets WHERE address=$1", [addr.Tobi]);
    const payload = { walletId: rows[0].id, mint: USDC, cap: "10000" };
    expect((await app.inject({method:"POST",url,payload})).statusCode).toBe(401);
    expect((await req("Ada","POST",url,payload)).statusCode).toBe(404);
    expect((await req("Tobi","POST",url,{...payload, transaction:"sample"})).statusCode).toBe(400);
    expect((await req("Tobi","POST",url,{...payload, cap:"18446744073709551616"})).statusCode).toBe(400);
  });

  it("checks a route without sending a wallet or returning a transaction", async () => {
    const r = await req("Ada", "GET", `/api/swap/quote?preview=1&inputMint=${SOL}&outputMint=${USDC}&amount=10000000`);
    expect(r.json()).toEqual({ routeQuoted: true });
    expect(seen.at(-1)?.taker).toBeNull();
  });

  it("quotes for the signed-in wallet only, and checks the input", async () => {
    const r = await req("Ada", "GET", `/api/swap/quote?inputMint=${SOL}&outputMint=${USDC}&amount=10000000`);
    expect(r.statusCode).toBe(200);
    expect(r.json().quote.taker).toBe(addr.Ada);
    expect(r.json().quote.outAmount).toBe("1234567");
    expect(seen.at(-1)).toMatchObject({ taker: addr.Ada, key: "test-key" });
    expect((await req("Ada", "GET", `/api/swap/quote?inputMint=${SOL}&outputMint=${SOL}&amount=1`)).statusCode).toBe(400);
    expect((await req("Ada", "GET", `/api/swap/quote?inputMint=${SOL}&outputMint=${USDC}&amount=0`)).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: `/api/swap/quote?inputMint=${SOL}&outputMint=${USDC}&amount=5` })).statusCode).toBe(401);
  });

  it("compares up to three routes, each a real order the same person can send", async () => {
    const r = await req("Ada", "GET", `/api/swap/routes?inputMint=${SOL}&outputMint=${USDC}&amount=1000000`);
    expect(r.statusCode).toBe(200);
    const { options } = r.json();
    expect(options).toHaveLength(3);
    expect(options[0]).toMatchObject({ router: "test-router", route: ["Raydium CLMM 70%", "Whirlpool 30%"] });
    expect(options.map((o: { router: string }) => o.router)).toEqual(["test-router", "r1", "r2"]);
    expect((await req("Tobi", "POST", "/api/swap/execute", { requestId: options[1].requestId, signedTransaction: "AQID" + "A".repeat(60) })).statusCode).not.toBe(200);
  });
  it("only the person who got the order can send it, once, and the swap is recorded", async () => {
    const q = (await req("Ada", "GET", `/api/swap/quote?inputMint=${SOL}&outputMint=${USDC}&amount=20000000`)).json().quote;
    const signed = "AQID" + "B".repeat(60);
    expect((await req("Tobi", "POST", "/api/swap/execute", { requestId: q.requestId, signedTransaction: signed })).statusCode).toBe(409);
    const ok = await req("Ada", "POST", "/api/swap/execute", { requestId: q.requestId, signedTransaction: signed });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().result).toMatchObject({ status: "Success", signature: "testsig" });
    expect(seen.at(-1)!.body).toEqual({ signedTransaction: signed, requestId: q.requestId });
    expect((await req("Ada", "POST", "/api/swap/execute", { requestId: q.requestId, signedTransaction: signed })).statusCode).toBe(409);
    const { rows } = await db.query("SELECT status, signature, in_amount, out_amount, wallet_address FROM swaps");
    expect(rows).toEqual([{ status: "success", signature: "testsig", in_amount: "20000000", out_amount: "1230000", wallet_address: addr.Ada }]);
  });
  it("keeps coin creation separate from pool launch and ignores missing, future and conflicting dates", async () => {
    const createdAt = "2024-01-01T00:00:00.000Z";
    const j = new Jupiter({ fetchImpl: async () => Response.json([
      { id: SOL, createdAt, firstPool: { createdAt: "2024-02-01T00:00:00Z" } },
      { id: USDC, firstPool: { createdAt } },
      { id: "future", createdAt: "2999-01-01T00:00:00Z" },
      { id: "bad", createdAt: "invalid" },
      { id: "conflict", createdAt, firstPool: { createdAt: "2023-12-03T00:00:00Z" } },
      { id: "unrequested", createdAt },
    ]) });
    const dates = new Map<string, string>();
    await j.verified([SOL, USDC, "future", "bad", "conflict"], dates);
    expect([...dates]).toEqual([[SOL, createdAt]]);
  });

  it("reads Jupiter's verified flag or tag for a batch of mints", async () => {
    const j = new Jupiter({ fetchImpl: fakeJup });
    const yes = await j.verified([SOL, USDC, "Other11111111111111111111111111111111111111"]);
    expect([...yes].sort()).toEqual([USDC, SOL].sort());
  });
});
