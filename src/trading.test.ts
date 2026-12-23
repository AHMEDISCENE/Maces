import { secp256k1 } from "@noble/curves/secp256k1";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { CallService } from "./calls/service.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { keccakHex } from "./evm/chain.js";
import { Polymarket } from "./predictions/polymarket.js";
import { Predictions } from "./predictions/service.js";
import { ALSO_CLOSED, maySign, PolyTrading, polyWallets, PUSD, quoteBuy, quoteSell, sign } from "./predictions/trading.js";
import { WalletSync } from "./trades/sync.js";

const KEY = new Uint8Array(32).fill(7), PUB = secp256k1.getPublicKey(KEY, false), ME = "0x" + keccakHex(PUB.slice(1)).slice(-40), [WALLET] = polyWallets(ME);
const BUILDER = { key: "sample-key", secret: Buffer.from("sample secret, not real").toString("base64"), passphrase: "sample-pass", code: "" };
const submit = (o: object = {}, call: object = {}) => ({ method: "POST", path: "/submit", body: JSON.stringify({ from: ME, to: "0x00000000000Fb5C9ADea0298D729A0CB3823Cc07", type: "WALLET", nonce: "1", signature: "0x00", depositWalletParams: { depositWallet: WALLET, deadline: "1", calls: [{ target: PUSD, value: "0", data: "0x", ...call }] }, ...o }) });

describe("what the builder key signs", () => {
  it("knows each person's Polymarket wallet, the same as Polymarket's own library", () => {
    expect(polyWallets("0x8f3c0000000000000000000000000000000a0063")).toEqual(["0xef6c4b87f88a01b714d8bc64ba486dc94c8ca212", "0x88d4a0b094440321d8635bb174b9bef68f16a737"]);
    expect(polyWallets("0x52908400098527886E0F7030069857D2E4169EE7")).toEqual(["0x61da11adf5e467509c890a789cdccaeb93b67237", "0x7682bdea16b69a3f701f5baee06544ef22e54850"]);
  });
  it("signs a person's own wallet steps and the relayer's own questions", () => {
    for (const path of ["/deployed", "/v1/account/transactions/params", "/v1/account/transactions/0190-abc-def0"]) expect(maySign({ method: "GET", path }, [])).toBe("read");
    expect(maySign(submit(), [ME])).toBe("send");
    expect(maySign(submit({ type: "WALLET-CREATE", depositWalletParams: undefined }), [ME])).toBe("send");
  });
  it("refuses everything else, above all the key's own settings", () => {
    for (const [method, path] of [["GET", "/auth/builder-api-key"], ["DELETE", "/auth/builder-api-key"], ["POST", "/auth/api-key"], ["GET", "/v1/account/transactions/../../auth/builder-api-key"], ["GET", "/deployed?x=1"], ["POST", "/order"], ["POST", "/v1/session-signers/authorize"], ["GET", "/submit"]]) expect(maySign({ method: method!, path: path! }, [ME]), path).toBeNull();
    const other = "0x" + "9".repeat(40);
    expect(maySign(submit(), [])).toBeNull();
    expect(maySign(submit({ from: other }), [ME])).toBeNull();
    expect(maySign(submit({ to: other }), [ME])).toBeNull();
    expect(maySign(submit({ type: "SAFE" }), [ME])).toBeNull();
    expect(maySign(submit({ depositWalletParams: { depositWallet: other, calls: [{ target: PUSD, value: "0" }] } }), [ME])).toBeNull();
    expect(maySign(submit({}, { target: other }), [ME])).toBeNull();
    expect(maySign(submit({}, { value: "5" }), [ME])).toBeNull();
    expect(maySign({ method: "POST", path: "/submit", body: "{" }, [ME])).toBeNull();
  });
  it("signs the same way as Polymarket's own library", async () => {
    vi.useFakeTimers({ now: 1_798_000_000_000 });
    const { builderApiKey } = await import("@polymarket/client/node"), r = { method: "POST" as const, path: "/submit", body: '{"a":"é"}' };
    expect(sign(BUILDER, r, 1_798_000_000)).toEqual(await builderApiKey(BUILDER).authorize(r as never));
    vi.useRealTimers();
  });
});

describe("prices", () => {
  const asks = [{ price: .65, size: 100 }, { price: .64, size: 10 }], none = { r: 0, e: 0 };
  it("walks the real offers, cheapest first", () => {
    const q = quoteBuy(asks, 25, .01, none)!;
    expect(q.shares).toBeCloseTo(10 + (25 - 6.4) / .65, 1); expect(q.limit).toBe(.66); expect(q.fee).toBeCloseTo(0);
  });
  it("counts Polymarket's fee inside the amount", () => {
    const q = quoteBuy([{ price: .5, size: 1000 }], 10, .01, { r: .05, e: 1 })!;
    expect(q.total).toBe(10); expect(q.shares * .5 + q.shares * .05 * .25).toBeCloseTo(10, 1); expect(q.fee).toBeCloseTo(.24, 2);
  });
  it("says so when there isn't enough on offer, and never allows a price of 0 or $1", () => {
    expect(quoteBuy(asks, 100, .01, none)).toBeNull(); expect(quoteSell([{ price: .5, size: 5 }], 6, .01, none)).toBeNull();
    expect(quoteBuy([{ price: .99, size: 100 }], 5, .01, none)!.limit).toBe(.99); expect(quoteSell([{ price: .01, size: 100 }], 5, .01, none)!.limit).toBe(.01);
  });
  it("sells to the best buyers first", () => { const q = quoteSell([{ price: .5, size: 10 }, { price: .6, size: 10 }], 15, .01, none)!; expect(q.total).toBeCloseTo(8.5); expect(q.limit).toBe(.49); });
});

/** The browser half, with a stand-in for Polymarket: a real signature, the real library, no network. */
describe("trading from the browser", () => {
  afterEach(() => vi.unstubAllGlobals());
  const W = (n: number) => n.toString(16).padStart(64, "0"), TOKEN = "777", COND = "0x" + "c".repeat(64), HASH = "0x" + "a".repeat(64);
  async function setup({ order }: { order?: object } = {}) {
    const log: { url: URL; method: string; body: any }[] = []; let deployed = false;
    const json = (b: unknown) => new Response(JSON.stringify(b), { headers: { "content-type": "application/json" } });
    vi.stubGlobal("fetch", async (input: RequestInfo, init?: RequestInit) => {
      const q = new Request(input, init), url = new URL(q.url), raw = await q.text(), body = raw ? JSON.parse(raw) : null; log.push({ url, method: q.method, body });
      const at = url.host + url.pathname;
      if (url.host === "polygon.drpc.org") { const one = (r: any) => ({ jsonrpc: "2.0", id: r.id, result: "0x" + (r.params?.[0]?.data?.startsWith("0x49493a4d") ? W(0) .slice(24).padStart(64, "0").replace(/0{40}$/, "7a18edfe055488a3128f01f563e5b479d92ffc3a") : W(0)) }); return json(Array.isArray(body) ? body.map(one) : one(body)); }
      if (at === "clob.polymarket.com/auth/api-key") return json({ apiKey: "11111111-1111-4111-8111-111111111111", secret: BUILDER.secret, passphrase: "p" });
      if (at === "relayer-v2.polymarket.com/deployed") return json({ deployed });
      if (at === "relayer-v2.polymarket.com/submit") { deployed = true; return json({ state: "STATE_NEW", transactionHash: HASH, transactionID: "0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee" }); }
      if (at.endsWith("/transactions/params")) return json({ address: ME, nonce: "0" });
      if (at.includes("/v1/account/transactions/")) return json({ transaction_id: "0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee", transaction_hash: HASH, state: "STATE_CONFIRMED", error_msg: null });
      if (at === "clob.polymarket.com/markets-by-token/" + TOKEN) return json({ condition_id: COND, primary_token_id: TOKEN, secondary_token_id: "778" });
      if (at === "clob.polymarket.com/clob-markets/" + COND) return json({ t: [{ t: TOKEN, o: "Yes" }, { t: "778", o: "No" }], c: COND, mos: 5, mts: .01, mbf: 0, tbf: 0, nr: false, fd: { r: .05, e: 1, to: true } });
      if (at === "clob.polymarket.com/order") return json(order ?? { success: true, errorMsg: "", orderID: HASH, status: "matched", makingAmount: "10", takingAmount: "19.5", transactionsHashes: [], tradeIDs: [] });
      return new Response("{}", { status: 404 });
    });
    const asked: string[] = [], signed: any[] = [];
    const ask = async (method: string, [, data]: string[]) => { asked.push(method); signed.push(JSON.parse(data!)); const s = secp256k1.sign(new Uint8Array(32).fill(1), KEY); return "0x" + s.toCompactHex() + (27 + s.recovery).toString(16); };
    const approved: string[] = [];
    // Exactly what Maces' server does with each request.
    const approve = async (r: { method: string; path: string; body?: string }) => { if (!maySign(r, [ME])) throw new Error("refused " + r.path); approved.push(r.path); return sign(BUILDER, r, 1); };
    const pm = await import("./web/polymarket.js" as string);
    return { log, asked, signed, approved, client: await pm.open({ address: ME, ask, approve }), pm };
  }
  it("signs in, gets the wallet Maces expects, and buys without going over the amount or the price", async () => {
    const t = await setup();
    expect(t.client.wallet).toBe(WALLET);
    const r = await t.client.buy({ token: TOKEN, usd: 10, limit: .52 });
    expect(r).toMatchObject({ gave: 10, got: 19.5 });
    const sent = t.log.find((x) => x.url.pathname === "/order")!;
    expect(sent.body.orderType).toBe("FOK"); expect(sent.body.order).toMatchObject({ side: "BUY", tokenId: TOKEN });
    const pays = Number(sent.body.order.makerAmount) / 1e6, gets = Number(sent.body.order.takerAmount) / 1e6;
    expect(pays + gets * .05 * .52 * .48).toBeLessThanOrEqual(10.001); expect(pays / gets).toBeLessThan(.521);
    expect(t.approved.some((p) => p.startsWith("/auth"))).toBe(false);
    expect(new Set(t.asked)).toEqual(new Set(["eth_signTypedData_v4"]));
    expect(t.signed.every((s) => s.types.EIP712Domain && Number(s.domain.chainId) === 137)).toBe(true);
  }, 20_000);
  it("sells, takes money out, and passes on Polymarket's reason when an order is refused", async () => {
    const t = await setup();
    await t.client.sell({ token: TOKEN, shares: 19.5, limit: .4 });
    expect(t.log.filter((x) => x.url.pathname === "/order").at(-1)!.body.order.side).toBe("SELL");
    await t.client.send("0x" + "4".repeat(40), "5000000");
    expect(JSON.stringify(t.log.filter((x) => x.url.pathname === "/submit").at(-1)!.body)).toContain("4".repeat(40));
    vi.unstubAllGlobals();
    const u = await setup({ order: { success: false, errorMsg: "order couldn't be fully filled. FOK orders are fully filled or killed.", orderID: "", status: "", makingAmount: "", takingAmount: "", transactionsHashes: [], tradeIDs: [] } });
    await expect(u.client.buy({ token: TOKEN, usd: 10, limit: .52 })).rejects.toThrow(/fully filled/);
  }, 20_000);
  it("never guesses a location", async () => {
    const { pm } = await setup();
    await expect(pm.where()).rejects.toThrow(/location/);
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ blocked: true, country: "GB", ip: "x", region: "" })));
    expect(await pm.where()).toEqual({ blocked: true, country: "GB" });
  });
});

const url = process.env.TEST_DATABASE_URL;
(url ? describe : describe.skip)("the trading switch", () => {
  let db: Db, app: Awaited<ReturnType<typeof buildApp>>, clock = Date.now(), balance = 40, book: object, evs: any, bridgeSvm = bs58.encode(new Uint8Array(32).fill(9));
  const cookies: Record<string, string> = {}, uid: Record<string, number> = {}, sol: Record<string, string> = {}, built: any[] = [], hosts: string[] = [];
  const TOK = "77", COND = "0x" + "c".repeat(64), EVM_IN = "0x" + "5".repeat(40);
  const fetchImpl = (async (u: string, init: RequestInit) => {
    hosts.push(new URL(u).host + " " + (init.body ?? "")); const x = new URL(u), b = init.body ? JSON.parse(String(init.body)) : null;
    if (x.host === "polygon.drpc.org") return Response.json({ result: "0x" + BigInt(Math.round(balance * 1e6)).toString(16).padStart(64, "0") });
    if (x.pathname === "/book") return Response.json(book);
    if (x.pathname.startsWith("/clob-markets/")) return Response.json({ mts: .01, ao: true, t: [{ t: TOK }, { t: "78" }], fd: { r: 0, e: 1 } });
    if (x.pathname === "/v2/positions") return Response.json({ data: [{ proxy_wallet: WALLET, token_id: TOK, condition_id: COND, current_size: 10, avg_price: .5, current_price: .6, current_value: 6, redeemable: false, title: "Sample\u202e market", outcome: "Yes", event_id: "5", end_date: "2027-01-01" }, { proxy_wallet: "0x" + "8".repeat(40), token_id: TOK, condition_id: COND, current_size: 5 }] });
    if (x.pathname === "/deposit") return Response.json({ address: { svm: bridgeSvm, evm: EVM_IN } });
    if (x.pathname === "/withdraw") return Response.json({ address: { evm: "0x" + "6".repeat(40) }, got: b });
    if (x.pathname === "/quote") return Response.json({ estInputUsd: b.fromTokenAddress === "SOLNATIVE" ? Number(b.fromAmountBaseUnit) / 1e9 * 200 : Number(b.fromAmountBaseUnit) / 1e6, estOutputUsd: 9.9, estCheckoutTimeMs: 25000 });
    if (x.pathname === "/supported-assets") return Response.json({ supportedAssets: [["1151111081099710", "SOL", 9, "SOLNATIVE"], ["1151111081099710", "USDC", 6, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"], ["8453", "USDC", 6, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"], ["1", "USDC", 6, "0x" + "f".repeat(40)]].map(([chainId, symbol, decimals, address]) => ({ chainId, minCheckoutUsd: 2, token: { symbol, decimals, address } })) });
    if (x.pathname.startsWith("/status/")) return Response.json({ transactions: x.pathname.endsWith(bridgeSvm) ? [{ status: "PROCESSING", createdTimeMs: 5 }] : [] });
    if (x.pathname === "/events/5") return Response.json(evs);
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
  const transfers = { balance: async () => 5_000_000_000n, build: async (o: any) => { built.push(o); return { tx: "dHg=", moves: ["m"], lastValidBlockHeight: 1, minContextSlot: 1 }; }, checkSigned: async (_b: string, _f: string, m: string[]) => ({ ok: m[0] === "m" && _b.startsWith("good"), why: "changed" }), send: async () => "sig" } as any;
  const req = (name: string, method: "GET" | "PUT" | "POST", path: string, payload?: object) => app.inject({ method, url: "/api/predictions/trade" + path, headers: cookies[name] ? { cookie: cookies[name]! } : {}, ...(payload ? { payload } : {}) });
  const on = (name = "Ada", o: object = {}) => req(name, "PUT", "", { on: true, country: "NG", blocked: false, notice: 1, ...o });
  const walletId = async (name: string, network: string) => (await db.query("SELECT id::int AS id FROM wallets WHERE user_id = $1 AND network = $2", [uid[name], network])).rows[0].id as number;
  const config = () => loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" });
  const deps = () => { const quiet = { info() {}, warn() {}, error() {} }, cg = { background: () => cg } as any; return { config: config(), db, sync: new WalletSync(db, cg, quiet, async () => {}), wa: null, calls: new CallService(db, cg, quiet), market: { mintRpc: null } as any, transfers, predictions: new Predictions(db, new Polymarket({ fetchImpl, now: () => clock }), () => clock) }; };

  beforeAll(async () => {
    db = createPool(url!); await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await migrate(db, () => {});
    app = await buildApp({ ...deps(), polyTrading: new PolyTrading(BUILDER, { fetchImpl, now: () => clock }) });
    for (const name of ["Ada", "Tobi"]) {
      const kp = nacl.sign.keyPair(), address = sol[name] = bs58.encode(kp.publicKey), x = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address } })).json();
      const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address, nonce: x.nonce, signature: bs58.encode(nacl.sign.detached(new TextEncoder().encode(x.message), kp.secretKey)) } });
      cookies[name] = String(v.headers["set-cookie"]).split(";")[0]!; uid[name] = v.json().userId;
    }
    await db.query("INSERT INTO wallets (user_id, address, network, signature, signed_message, linked_at) VALUES ($1,$2,'evm','x','x',now())", [uid.Ada, ME]);
    const m = { id: "9", question: "Will it rain?", outcomes: '["Yes","No"]', outcomePrices: '["0.6","0.4"]', clobTokenIds: `["${TOK}","78"]`, conditionId: COND, endDate: "2030-01-01T00:00:00Z", active: true, closed: false, volumeNum: 1e6 };
    evs = { id: "5", slug: "rain", title: "Will it rain?", volume: 1e6, tags: [], markets: [m] };
  }, 60_000);
  beforeEach(async () => { clock += 90_000; balance = 40; built.length = hosts.length = 0; book = { asset_id: TOK, asks: [{ price: ".6", size: "100" }], bids: [{ price: ".58", size: "100" }] }; await db.query("DELETE FROM prediction_prefs"); });
  afterAll(async () => { await app?.close(); await db?.end(); });

  it("is off for everyone, and doesn't exist without the owner's key", async () => {
    expect((await req("Ada", "GET", "")).json().trade).toMatchObject({ on: false, agreed: false, wallet: null });
    expect((await req("", "GET", "")).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/me", headers: { cookie: cookies.Ada! } })).json().predictionTrades).toBe(true);
    const bare = await buildApp(deps());
    const r = await bare.inject({ url: "/api/predictions/trade", headers: { cookie: cookies.Ada! } });
    expect(r.statusCode).toBe(503); expect((await bare.inject({ url: "/api/me", headers: { cookie: cookies.Ada! } })).json().predictionTrades).toBe(false);
    expect((await bare.inject({ url: "/assets/polymarket.js" })).statusCode).toBe(404); expect((await bare.inject({ url: "/" })).headers["content-security-policy"]).not.toContain("polymarket");
    await bare.close();
  }, 30_000);
  it("needs the risks accepted and an open country", async () => {
    expect((await on("Ada", { notice: undefined })).statusCode).toBe(400);
    expect((await on("Ada", { country: undefined })).statusCode).toBe(400);
    for (const o of [{ country: "GB", blocked: true }, ...[...ALSO_CLOSED].map((country) => ({ country, blocked: false }))]) { const r = await on("Ada", o); expect(r.statusCode).toBe(403); expect(r.json()).toMatchObject({ closed: true }); }
    expect((await req("Ada", "GET", "")).json().trade.on).toBe(false);
    expect((await on()).json().trade).toMatchObject({ on: true, country: "NG" });
  });
  it("switches off in a closed country, and still lets people sell and take money out", async () => {
    await on(); expect((await req("Ada", "PUT", "/wallet", { signer: ME, wallet: WALLET })).statusCode).toBe(200);
    expect((await on("Ada", { country: "FR", blocked: true })).statusCode).toBe(403);
    expect((await req("Ada", "GET", "")).json().trade).toMatchObject({ on: false, agreed: true, wallet: WALLET });
    expect((await req("Ada", "GET", "/quote-sell?token=" + TOK)).json().quote).toMatchObject({ limit: .57, total: 5.8 });
    expect((await req("Ada", "POST", "/sign", submit())).statusCode).toBe(200);
    expect((await req("Ada", "POST", "/withdraw", { walletId: await walletId("Ada", "solana"), asset: "solana:USDC", usd: 10 })).statusCode).toBe(200);
    expect((await req("Ada", "POST", "/deposit", { walletId: await walletId("Ada", "solana"), asset: "solana:USDC", amount: "10" })).statusCode).toBe(409);
  });
  it("saves only the Polymarket wallet that belongs to a wallet they linked", async () => {
    expect((await req("Ada", "PUT", "/wallet", { signer: ME, wallet: WALLET })).statusCode).toBe(409); // not switched on
    await on(); await on("Tobi");
    expect((await req("Tobi", "PUT", "/wallet", { signer: ME, wallet: WALLET })).statusCode).toBe(403);
    expect((await req("Ada", "PUT", "/wallet", { signer: ME, wallet: "0x" + "8".repeat(40) })).statusCode).toBe(400);
  });
  it("signs for people who agreed, only their own, and only so often; the secret never leaves", async () => {
    expect((await req("Ada", "POST", "/sign", submit())).statusCode).toBe(403);
    await on(); await on("Tobi");
    expect((await req("Tobi", "POST", "/sign", submit())).statusCode).toBe(403);
    expect((await req("Ada", "POST", "/sign", { method: "GET", path: "/auth/builder-api-key" })).statusCode).toBe(403);
    const codes: number[] = [], all: string[] = []; for (let i = 0; i < 7; i++) { const r = await req("Ada", "POST", "/sign", submit()); codes.push(r.statusCode); all.push(r.body); }
    expect(codes).toEqual([200, 200, 200, 200, 200, 200, 429]); expect(all.join()).not.toContain(BUILDER.secret);
  });
  it("shows their own balance and trades", async () => {
    await on(); await req("Ada", "PUT", "/wallet", { signer: ME, wallet: WALLET });
    const r = (await req("Ada", "GET", "/account")).json();
    expect(r.balance).toBe(40); expect(r.trades).toHaveLength(1); expect(r.trades[0]).toMatchObject({ title: "Sample market", said: "Yes", shares: 10, value: 6, pnl: 1, collect: false });
    expect((await req("Tobi", "GET", "/account")).json()).toEqual({ balance: null, trades: [] });
  });
  it("quotes a buy, refuses less than $1 and more than is on offer", async () => {
    expect((await req("Ada", "GET", "/quote?event=5&market=9&side=a&usd=6")).json().quote).toMatchObject({ token: TOK, limit: .61, shares: 10 });
    expect((await req("Ada", "GET", "/quote?event=5&market=9&side=a&usd=0.5")).statusCode).toBe(400);
    expect((await req("Ada", "GET", "/quote?event=5&market=9&side=a&usd=600")).statusCode).toBe(409);
    book = { asset_id: "1", asks: [] }; expect((await req("Ada", "GET", "/quote?event=5&market=9&side=a&usd=6")).statusCode).toBe(502);
  });
  it("builds a deposit to their own Polymarket wallet, never below the smallest amount", async () => {
    await on(); const w = await walletId("Ada", "solana"), dep = (o: object) => req("Ada", "POST", "/deposit", { walletId: w, asset: "solana:USDC", amount: "10", ...o });
    expect((await dep({})).statusCode).toBe(409); // no Polymarket wallet yet
    await req("Ada", "PUT", "/wallet", { signer: ME, wallet: WALLET });
    const r = await dep({}); expect(r.json()).toMatchObject({ gets: 9.9, network: "solana" }); expect(built[0]).toMatchObject({ from: sol.Ada, to: bridgeSvm, amount: 10_000_000n });
    expect((await dep({ amount: "2" })).statusCode).toBe(400); expect((await dep({ asset: "solana:SOL", amount: "4.999" })).statusCode).toBe(409);
    expect((await dep({ walletId: await walletId("Tobi", "solana") })).statusCode).toBe(404);
    expect((await dep({ asset: "ethereum:USDC", walletId: await walletId("Ada", "evm") })).statusCode).toBe(409); // the bridge's contract isn't the real one
    const b = (await dep({ asset: "base:USDC", walletId: await walletId("Ada", "evm") })).json(); expect(b.tx.to).toBe("0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"); expect(b.tx.data).toContain(EVM_IN.slice(2)); expect(b.tx.value).toBe("0x0");
    const signed = (x: string) => ({ hold: r.json().hold, signedTransaction: x + "A".repeat(60) });
    expect((await req("Tobi", "POST", "/deposit/send", signed("good"))).statusCode).toBe(409);
    expect((await req("Ada", "POST", "/deposit/send", signed("good"))).json()).toEqual({ signature: "sig" });
    expect((await req("Ada", "POST", "/deposit/send", signed("good"))).statusCode).toBe(409); // once
    const h = (await dep({})).json().hold; expect((await req("Ada", "POST", "/deposit/send", { hold: h, signedTransaction: "evil" + "A".repeat(60) })).statusCode).toBe(400);
    expect((await req("Ada", "GET", "/moves")).json().moves).toEqual([{ state: "coming", at: 5, coin: null }]);
  });
  it("takes money out only to their own linked wallet, and no more than they have", async () => {
    await on(); await req("Ada", "PUT", "/wallet", { signer: ME, wallet: WALLET }); const w = await walletId("Ada", "solana"), out = (o: object) => req("Ada", "POST", "/withdraw", { walletId: w, asset: "solana:USDC", usd: 10, ...o });
    expect((await out({})).json()).toEqual({ to: "0x" + "6".repeat(40), amount: "10000000", wallet: sol.Ada }); expect(hosts.at(-1)).toContain(sol.Ada);
    expect((await out({ usd: 41 })).statusCode).toBe(409); expect((await out({ usd: 1 })).statusCode).toBe(400); expect((await out({ walletId: await walletId("Tobi", "solana") })).statusCode).toBe(404);
  });
});

describe("checking the builder key", () => {
  it("says whether Polymarket takes it, and never more than a word", async () => {
    for (const [status, word] of [[200, "on"], [401, "key refused"], [502, "no answer"]] as const) {
      const t = new PolyTrading({ key: "k", secret: "c2VjcmV0", passphrase: "p", code: "" }, { fetchImpl: (async () => new Response("[]", { status })) as typeof fetch });
      expect(await t.checkKey()).toBe(word);
    }
  });
});
