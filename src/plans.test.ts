import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import type { MarketService } from "./market/service.js";
import { averageOf, buyOrders, exitOrders, planProblem, planText, upgradePlan, type Plan } from "./plans/plan.js";
import { Trigger } from "./plans/trigger.js";
import { WalletSync } from "./trades/sync.js";

// Trade plans with a fake Jupiter Trigger API. All prices, amounts and ids are test values.
const PLAN: Plan = { buys: [{ at: 0, part: 50 }, { at: -20, part: 50 }], sells: [{ up: 50, part: 50 }, { up: 100, part: 50 }], stops: [{ down: 40, part: 100 }] };

describe("plan math", () => {
  it("checks a plan and reads it back in words", () => {
    expect(planProblem(PLAN)).toBeNull();
    expect(planProblem({ ...PLAN, stops: [{ down: 10, part: 100 }] })).toMatch(/below your deepest dip/);
    expect(planProblem({ ...PLAN, buys: [{ at: 5, part: 100 }] })).toMatch(/buy now/);
    expect(planProblem({ buys: [{ at: 0, part: 100 }], sells: [], stops: [] })).toMatch(/take profit or a stop/);
    expect(planProblem({ ...PLAN, stops: [{ down: 60, part: 50 }, { down: 50, part: 50 }] })).toMatch(/deeper/);
    expect(planText(PLAN)).toBe("50% now, 50% at -20% · Sell 50% at +50%, rest at +100% · Stop -40%");
    expect(planText({ buys: [{ at: 0, part: 70 }, { at: 20, part: 30 }], sells: [], stops: [{ down: 40, part: 50 }, { down: 60, part: 50 }] }))
      .toBe("70% now, 30% at +20% · Stop 50% at -40%, rest at -60%");
  });
  it("reads plans saved in the old shape", () => {
    expect(upgradePlan({ buys: [{ down: 0, part: 60 }, { down: 15, part: 40 }], sells: [], stop: 40 }))
      .toEqual({ buys: [{ at: 0, part: 60 }, { at: -15, part: 40 }], sells: [], stops: [{ down: 40, part: 100 }] });
  });
  it("averages after extra buys and splits exits without dust", () => {
    expect(averageOf(PLAN, 1, [])).toBe(1);
    expect(averageOf(PLAN, 1, [1])).toBeCloseTo(0.888889, 5); // $50 at 1 and $50 at 0.8
    const ex = exitOrders(PLAN, 1001n, 2);
    expect(ex.map((o) => o.amount)).toEqual([500n, 501n]);
    expect(ex[0]).toMatchObject({ orderType: "oco", tp: 3, sl: 1.2, tpStep: 0, slStep: 0 });
    const partial = exitOrders({ ...PLAN, sells: [{ up: 100, part: 50 }] }, 1000n, 1);
    expect(partial.map((o) => [o.orderType, o.amount, o.tp, o.sl])).toEqual([["oco", 500n, 2, 0.6], ["single", 500n, null, 0.6]]);
  });
  it("pairs take-profit steps with stop steps slice by slice", () => {
    const p: Plan = { buys: [{ at: 0, part: 100 }], sells: [{ up: 100, part: 30 }, { up: 200, part: 70 }], stops: [{ down: 40, part: 50 }, { down: 60, part: 50 }] };
    expect(exitOrders(p, 1000n, 1).map((o) => [o.amount, o.tp, o.sl])).toEqual([[300n, 2, 0.6], [200n, 3, 0.6], [500n, 3, 0.4]]);
    const onlyStops: Plan = { buys: [{ at: 0, part: 100 }], sells: [], stops: [{ down: 40, part: 50 }] };
    expect(exitOrders(onlyStops, 1000n, 1).map((o) => [o.orderType, o.amount])).toEqual([["single", 500n]]);
  });
  it("buys higher as well as lower", () => {
    const p: Plan = { buys: [{ at: 0, part: 50 }, { at: -20, part: 25 }, { at: 20, part: 25 }], sells: [{ up: 50, part: 100 }], stops: [] };
    expect(buyOrders(p, 1000n, 1).map((o) => [o.amount, o.price, o.above])).toEqual([[500n, 0.8, false], [500n, 1.2, true]]);
  });
});

const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const SOL = "So11111111111111111111111111111111111111112";
const COIN = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";

run("trade plans", () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let cookie = "";
  let wallet = "";
  let kp: nacl.SignKeyPair;
  const calls: { method: string; path: string; body: any; auth: string | null }[] = [];
  const states = new Map<string, { state: string; out?: string }>();
  const dca = new Map<string, Record<string, unknown>>();
  let n = 0;

  const fakeTrigger = (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input));
    const path = u.pathname.replace("/trigger/v2", "");
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method: init?.method ?? "GET", path, body, auth: new Headers(init?.headers).get("authorization") });
    const ok = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
    if (path === "/auth/challenge") return ok({ challenge: "Sign in to Jupiter test" });
    if (path === "/auth/verify") return ok({ accessToken: "acc", refreshToken: "ref", expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() });
    if (path === "/vault") return ok({ vault: "v" });
    if (path === "/deposit/craft") return ok({ transaction: "DEP" + "A".repeat(60), requestId: "dep-" + ++n });
    if (path === "/orders/price") { const id = "ord-" + ++n; states.set(id, { state: "open" }); return ok({ id, txSignature: "sig" }); }
    if (path.startsWith("/orders/price/cancel/")) return ok({ transaction: "CAN" + "A".repeat(60), requestId: "can-" + ++n });
    if (path.startsWith("/orders/price/confirm-cancel/")) return ok({});
    if (path.startsWith("/orders/price/")) return ok({});
    if (path === "/orders/dca") { const id = "dca-" + ++n; dca.set(id, { id, inputMint: body.inputMint, outputMint: body.outputMint, inputAmountInitial: body.inputAmount, numberOfRounds: body.orderCount, intervalSeconds: body.intervalSeconds, roundsFilled: 0 }); return ok({ id, txSignature: "sig" }); }
    if (path === "/orders/history/dca") return ok({ orders: u.searchParams.get("state") === "active" ? [...dca.values()] : [] });
    if (path.startsWith("/orders/dca/cancel/")) return ok({ id: path.split("/").pop(), roundsRemaining: 2, refundAmount: "1", transaction: "WDR" + "A".repeat(60), requestId: "wd-1" });
    if (path.startsWith("/orders/dca/confirm-cancel/")) { dca.delete(path.split("/").pop()!); return ok({ id: "x", txSignature: "sig" }); }
    if (path === "/orders/history") {
      const active = u.searchParams.get("state") === "active";
      return ok({ orders: [...states].filter(([, s]) => (s.state === "open") === active).map(([id, s]) => ({ id, orderState: s.state, outputAmount: s.out ?? null })) });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  // The coin costs $1 and has 6 decimals; SOL costs $100.
  const market = { token: async (a: string) => ({ priceUsd: a === SOL ? "100" : "1", decimals: a === SOL ? 9 : 6, symbol: a === SOL ? "SOL" : "TEST" }) } as unknown as MarketService;
  const req = (method: "GET" | "POST", u: string, payload?: object) => app.inject({ method, url: u, headers: { cookie }, payload });

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
    const config = loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" });
    const cg = new CoinGecko({ apiKey: "test", fetchImpl: (async () => new Response("{}", { status: 404 })) as typeof fetch, sleep: async () => {} });
    app = await buildApp({ config, db, sync: new WalletSync(db, cg, quiet, async () => {}), market,
      trigger: new Trigger({ apiKey: "test-key", baseUrl: "https://jup.test/trigger/v2", fetch: fakeTrigger }) });
    kp = nacl.sign.keyPair();
    wallet = bs58.encode(kp.publicKey);
    const r = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address: wallet } })).json();
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address: wallet, nonce: r.nonce, signature: bs58.encode(nacl.sign.detached(new TextEncoder().encode(r.message), kp.secretKey)) } });
    cookie = String(v.headers["set-cookie"]).split(";")[0]!;
  });
  afterAll(async () => { await app?.close(); await db?.end(); });

  it("signs in to Jupiter with a wallet message", async () => {
    const a = (await req("POST", "/api/plans/auth", {})).json();
    expect(a).toMatchObject({ wallet, challenge: "Sign in to Jupiter test" });
    const sig = Buffer.from(nacl.sign.detached(new TextEncoder().encode(a.challenge), kp.secretKey)).toString("base64");
    expect((await req("POST", "/api/plans/auth/verify", { wallet, signature: sig })).statusCode).toBe(200);
    expect(calls.find((c) => c.path === "/auth/verify")!.body.signature).toBe(bs58.encode(Buffer.from(sig, "base64")));
    expect((await req("POST", "/api/plans/auth", {})).json().signedIn).toBe(true);
  });

  it("refuses steps under $10", async () => {
    const r = await req("POST", "/api/plans/prepare", { token: COIN, payMint: SOL, plan: PLAN, coins: "10000000", dipBudget: "100000000" });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toMatch(/at least \$10/);
  });

  let planId = 0;
  it("places exits and dip buys, then lists the plan", async () => {
    // 100 coins bought ($100), and 0.5 SOL ($50) kept for the dip.
    const p = (await req("POST", "/api/plans/prepare", { token: COIN, payMint: SOL, plan: PLAN, coins: "100000000", dipBudget: "500000000" })).json();
    expect(p.transactions).toHaveLength(3);
    const s = (await req("POST", "/api/plans/submit", { key: p.key, signed: p.transactions })).json();
    expect(s).toMatchObject({ placed: 3, of: 3, error: null });
    planId = s.id;
    const made = calls.filter((c) => c.path === "/orders/price").map((c) => c.body);
    expect(made[0]).toMatchObject({ orderType: "oco", inputMint: COIN, outputMint: SOL, inputAmount: "50000000", tpPriceUsd: 1.5, slPriceUsd: 0.6, userPubkey: wallet });
    expect(made[2]).toMatchObject({ orderType: "single", inputMint: SOL, outputMint: COIN, triggerCondition: "below", triggerPriceUsd: 0.8, inputAmount: "500000000" });
    expect(made.every((b) => b.expiresAt > Date.now())).toBe(true);
    const list = (await req("GET", "/api/plans")).json();
    expect(list.enabled).toBe(true);
    expect(list.plans[0]).toMatchObject({ id: planId, symbol: "TEST", needsUpdate: false, averageUsd: 1 });
    expect(list.plans[0].orders.map((o: any) => o.state)).toEqual(["open", "open", "open"]);
  });

  it("after a dip fills, moves targets to the new average and protects the new coins", async () => {
    const dip = (await req("GET", "/api/plans")).json().plans[0].orders.find((o: any) => o.kind === "dip");
    states.set(dip.id, { state: "filled", out: "62500000" }); // $50 at $0.80
    expect((await req("GET", "/api/plans")).json().plans[0].needsUpdate).toBe(true);
    const u = (await req("POST", `/api/plans/${planId}/update`)).json();
    expect(u.updated).toBe(2);
    const edits = calls.filter((c) => c.method === "PATCH").map((c) => c.body);
    expect(edits[0].tpPriceUsd).toBeCloseTo(1.333333, 5);
    expect(edits[0].slPriceUsd).toBeCloseTo(0.533333, 5);
    expect(u.transactions).toHaveLength(2);
    await req("POST", "/api/plans/submit", { key: u.key, signed: u.transactions });
    const list = (await req("GET", "/api/plans")).json().plans[0];
    expect(list.needsUpdate).toBe(false);
    expect(list.orders).toHaveLength(5);
  });

  it("spreads a buy over time with a DCA order, lists it, and stops it", async () => {
    // 0.2 SOL is $20: two rounds of $10 pass, three would not.
    expect((await req("POST", "/api/dca/prepare", { token: COIN, payMint: SOL, amount: "200000000", rounds: 3, intervalSeconds: 86400 })).json().error).toMatch(/at least \$10/);
    const p = (await req("POST", "/api/dca/prepare", { token: COIN, payMint: SOL, amount: "200000000", rounds: 2, intervalSeconds: 86400 })).json();
    expect(calls.find((c) => c.path === "/deposit/craft" && c.body.orderType === "dca")!.body).toMatchObject({ inputMint: SOL, outputMint: COIN, amount: "200000000" });
    const s = (await req("POST", "/api/dca/submit", { key: p.key, signed: p.transaction })).json();
    expect(calls.find((c) => c.path === "/orders/dca")!.body).toMatchObject({ orderCount: 2, intervalSeconds: 86400, orderType: "time_based", userPubkey: wallet, inputAmount: "200000000" });
    const list = (await req("GET", `/api/dca?token=${COIN}`)).json();
    expect(list.orders.map((o: any) => o.id)).toEqual([s.id]);
    const c = (await req("POST", `/api/dca/${s.id}/cancel`, { wallet })).json();
    expect((await req("POST", `/api/dca/${s.id}/cancel/confirm`, { signed: c.transaction })).json()).toEqual({ ok: true });
    expect((await req("GET", "/api/dca")).json().orders).toHaveLength(0);
  });

  it("cancels every open order with one signature batch", async () => {
    const c = (await req("POST", `/api/plans/${planId}/cancel`)).json();
    expect(c.transactions).toHaveLength(4);
    expect((await req("POST", `/api/plans/${planId}/cancel/confirm`, { signed: c.transactions })).json()).toMatchObject({ closed: true, failed: 0 });
    expect((await req("GET", "/api/plans")).json().plans).toHaveLength(0);
  });
});
