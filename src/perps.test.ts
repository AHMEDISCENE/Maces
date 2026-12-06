import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { JupiterPerps, txMessage } from "./perps/jupiter-perps.js";
import { WalletSync } from "./trades/sync.js";

// Perps routes end to end with a fake Jupiter Perps API. Every number and key here is test data.
const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
const quiet = { info: () => {}, warn: () => {}, error: () => {} };

/** A Solana-shaped transaction: one signature slot, then the message. */
const tx = (msg: string, sig = 0) => Buffer.concat([Buffer.from([1]), Buffer.alloc(64, sig), Buffer.from(msg)]).toString("base64");

run("perps", () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const cookies: Record<string, string> = {};
  const addr: Record<string, string> = {};
  const seen: { method: string; path: string; body?: any; version: string | null }[] = [];
  const POS = "PoS1111111111111111111111111111111111111111";

  const fake = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    seen.push({ method: init?.method ?? "GET", path: u.pathname, body, version: new Headers(init?.headers).get("x-perps-api-version") });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
    if (u.pathname === "/v1/positions") {
      const mine = u.searchParams.get("walletAddress") === addr.Ada;
      return json({ count: mine ? 1 : 0, dataList: mine ? [{ asset: "SOL", side: "long", leverage: "4.5", positionPubkey: POS, sizeUsd: "450000000", pnlAfterFeesPct: "12.5", pnlAfterFeesUsd: "56000000",
        tpslRequests: [{ positionRequestPubkey: "Req1111111111111111111111111111111111111111", requestType: "tp", triggerPriceUsd: "300000000", entirePosition: true, sizeUsd: "0" }] }] : [] });
    }
    if (u.pathname === "/v1/positions/increase") return json({ serializedTxBase64: tx("open-" + body.side), positionPubkey: POS, quote: { leverage: body.leverage, positionSizeUsd: "450000000", liquidationPriceUsd: "120000000" } });
    if (u.pathname === "/v1/positions/decrease") return json({ serializedTxBase64: tx("close"), quote: { pnlAfterFeesUsd: "1000000" } });
    if (u.pathname === "/v1/tpsl") return json({ serializedTxBase64: tx("tpsl-" + (init?.method ?? "")) });
    if (u.pathname === "/v1/transaction/execute") return json({ action: body.action, txid: "testtxid" });
    if (u.pathname === "/v1/market-stats") return json({ price: "150", priceChange24H: "2.1", priceHigh24H: "155", priceLow24H: "140", volume: "1000" });
    if (u.pathname === "/v1/pool-info") return json({ openFeePercent: "0.06" });
    return json({ message: "not found" }, 404);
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
  const req = (who: string, method: "GET" | "POST" | "PATCH" | "DELETE", u: string, payload?: object) => app.inject({ method, url: u, headers: { cookie: cookies[who]! }, payload });

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
    const config = loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" });
    const cg = new CoinGecko({ apiKey: "test", fetchImpl: (async () => new Response("{}", { status: 404 })) as typeof fetch, sleep: async () => {} });
    const sync = new WalletSync(db, cg, quiet, async () => {});
    app = await buildApp({ config, db, sync, perps: new JupiterPerps({ baseUrl: "https://perps.test/v1", fetchImpl: fake }) });
    await signIn("Ada");
    await signIn("Tobi");
  });
  afterAll(async () => { await app?.close(); await db?.end(); });

  it("reads the message part of a transaction", () => {
    expect(txMessage(tx("abc"))?.toString()).toBe("abc");
    expect(txMessage(tx("abc", 7))?.equals(txMessage(tx("abc"))!)).toBe(true);
    expect(txMessage("AQ==")).toBeNull();
  });

  it("opens a position for the signed-in wallet and sends the signed copy once", async () => {
    const r = await req("Ada", "POST", "/api/perps/open", { asset: "SOL", side: "long", inputToken: "USDC", amount: "100000000", leverage: 4.5, tp: 300 });
    expect(r.statusCode).toBe(200);
    const sent = seen.find((s) => s.path === "/v1/positions/increase")!;
    expect(sent.version).toBe("v2");
    expect(sent.body).toMatchObject({ walletAddress: addr.Ada, leverage: "4.5", inputTokenAmount: "100000000", tpsl: [{ requestType: "tp", triggerPrice: "300000000" }] });
    const { id } = r.json();
    // Someone else cannot use it, a different transaction is refused, and it works once.
    expect((await req("Tobi", "POST", "/api/perps/execute", { id, signedTransaction: tx("open-long", 9) })).statusCode).toBe(409);
    const ok = await req("Ada", "POST", "/api/perps/execute", { id, signedTransaction: tx("open-long", 9) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ action: "increase-position", txid: "testtxid" });
    expect((await req("Ada", "POST", "/api/perps/execute", { id, signedTransaction: tx("open-long", 9) })).statusCode).toBe(409);
    const r2 = (await req("Ada", "POST", "/api/perps/open", { asset: "SOL", side: "short", inputToken: "USDC", amount: "100000000", leverage: 2 })).json();
    expect((await req("Ada", "POST", "/api/perps/execute", { id: r2.id, signedTransaction: tx("something-else", 9) })).statusCode).toBe(400);
  });

  it("only touches positions and orders the person owns", async () => {
    expect((await req("Tobi", "POST", "/api/perps/close", { positionPubkey: POS })).statusCode).toBe(404);
    const c = await req("Ada", "POST", "/api/perps/close", { positionPubkey: POS });
    expect(c.statusCode).toBe(200);
    expect(seen.filter((s) => s.path === "/v1/positions/decrease").at(-1)!.body).toMatchObject({ positionPubkey: POS, entirePosition: true });
    expect((await req("Ada", "POST", "/api/perps/collateral", { positionPubkey: POS, mode: "remove", usd: 10 })).statusCode).toBe(200);
    expect(seen.filter((s) => s.path === "/v1/positions/decrease").at(-1)!.body).toMatchObject({ collateralUsdDelta: "10000000", sizeUsdDelta: "0" });
    expect((await req("Ada", "POST", "/api/perps/tpsl", { positionPubkey: POS, kind: "sl", price: 120 })).statusCode).toBe(200);
    expect((await req("Tobi", "PATCH", "/api/perps/tpsl", { requestPubkey: "Req1111111111111111111111111111111111111111", price: 310 })).statusCode).toBe(404);
    expect((await req("Ada", "DELETE", "/api/perps/tpsl", { requestPubkey: "Req1111111111111111111111111111111111111111" })).statusCode).toBe(200);
    const list = (await req("Ada", "GET", "/api/perps/positions")).json();
    expect(list.positions[0]).toMatchObject({ positionPubkey: POS, walletAddress: addr.Ada });
    expect((await req("Ada", "GET", "/api/perps/markets")).json().markets.map((m: any) => m.asset)).toEqual(["SOL", "ETH", "BTC"]);
  });

  it("checks the trade before asking Jupiter", async () => {
    expect((await req("Ada", "POST", "/api/perps/open", { asset: "DOGE", side: "long", inputToken: "USDC", amount: "1", leverage: 2 })).statusCode).toBe(400);
    expect((await req("Ada", "POST", "/api/perps/open", { asset: "SOL", side: "long", inputToken: "USDC", amount: "0", leverage: 2 })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/perps/open", payload: {} })).statusCode).toBe(401);
  });
});
