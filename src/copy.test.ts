import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CallService } from "./calls/service.js";
import * as store from "./chats/store.js";
import type { CgTrade } from "./coingecko/types.js";
import { loadConfig } from "./config.js";
import { COPY_DEFAULTS, type CopyService, type CopySettings } from "./copy/service.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import type { PushNote } from "./lib/push.js";
import type { MarketService } from "./market/service.js";
import { JupiterError, type Jupiter } from "./swap/jupiter.js";
import { WalletSync } from "./trades/sync.js";

const W = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", B = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", J = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const SOL = "So11111111111111111111111111111111111111112", USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", BASE_COIN = "0x" + "c".repeat(40), SIGNED = "A".repeat(80);
const url = process.env.TEST_DATABASE_URL;

(url ? describe : describe.skip)("copying a caller", () => {
  let db: Db, app: Awaited<ReturnType<typeof buildApp>>, copy: CopyService, chat = 0, n = 0, clock = Date.now();
  const cookies: Record<string, string> = {}, uid: Record<string, number> = {}, wallet: Record<string, number> = {}, address: Record<string, string> = {};
  const who = (k: string) => ({ pn: `23400${k}@s.whatsapp.net`, lid: `900${k}@lid` }), ids: Record<string, { pn: string; lid: string }> = { Ada: who("1"), Tobi: who("2"), Kunle: who("3") };
  const sent: { to: number; kind: string; note: PushNote }[] = [], quiet = { info() {}, warn() {}, error() {} };
  // The market as it stands: price, pool, the honeypot answer, the overall level and today's sells.
  type M = { price: number; pool: number; hp: string; level: string; sells: number };
  const market: Record<string, M> = {}, fine = (): M => ({ price: 1, pool: 5e6, hp: "ok", level: "ok", sells: 500 });
  const detail = (a: string, network = "solana") => { const m = market[a]; if (!m) throw new Error("none"); return { network, address: a, symbol: a === W ? "WIF" : a === B ? "BONK" : "SMPL", priceUsd: String(m.price), liquidityUsd: String(m.pool), decimals: 6,
    risk: { level: m.level, reasons: m.level === "danger" ? ["Top 10 wallets hold 91%"] : [], checks: [{ id: "honeypot", level: m.hp, reason: "" }] } }; };
  const mk = { token: async (a: string) => detail(a), tokenOn: async (net: string, a: string) => detail(a, net), watch: async (list: string[]) => list.map((a) => ({ address: a, priceUsd: market[a] ? String(market[a]!.price) : null, sells24h: market[a]?.sells ?? null })), exploreRisk: async (r: unknown[]) => r } as unknown as MarketService;
  let answer: () => object = () => ({ status: "Success" }), orders: { from: string; to: string; amount: string; slippageBps?: number; taker?: string | null }[] = [], executed = 0, haircut = 1;
  const px = (a: string) => (a === USDC ? 1 : a === SOL ? 100 : market[a]!.price), dec = (a: string) => (a === SOL ? 9 : 6);
  const jup = {
    order: async (p: { inputMint: string; outputMint: string; amount: string; taker?: string | null; slippageBps?: number }) => {
      orders.push({ from: p.inputMint, to: p.outputMint, amount: p.amount, slippageBps: p.slippageBps, taker: p.taker });
      const out = String(Math.floor((Number(p.amount) / 10 ** dec(p.inputMint)) * px(p.inputMint) / px(p.outputMint) * haircut * 10 ** dec(p.outputMint)));
      return { requestId: "r" + ++n, transaction: p.taker ? "TX" : null, inputMint: p.inputMint, outputMint: p.outputMint, inAmount: p.amount, outAmount: out, minimumOutputAmount: out, slippageBps: p.slippageBps, feeBps: 10, networkLamports: 100000, depositLamports: 2000000, errorMessage: null, route: [] };
    },
    execute: async () => { executed++; return { signature: "sig" + executed, error: "slippage", outputAmount: null, ...answer() }; },
  } as unknown as Jupiter;
  const req = (name: string, method: "GET" | "PUT" | "POST" | "DELETE", path: string, payload?: object) => app.inject({ method, url: path, headers: cookies[name] ? { cookie: cookies[name]! } : {}, ...(payload ? { payload } : {}) });
  const trade = (from: string, to: string, x: { amount?: number; price?: number | null; at?: number; id?: string } = {}) => ({ id: "t" + ++n, type: "trade", attributes: { kind: "buy", from_token_address: from, to_token_address: to, block_timestamp: new Date(x.at ?? clock - 60_000).toISOString(),
    tx_hash: x.id ?? "h" + n, from_token_amount: String(x.amount ?? 10), to_token_amount: String(x.amount ?? 10), price_to_in_usd: x.price === null ? null : String(x.price ?? 1), price_from_in_usd: "1", volume_in_usd: "10" } }) as unknown as CgTrade;
  /** Saved like a real one, then announced. */
  const does = async (name: string, t: CgTrade) => {
    const a = t.attributes;
    await db.query("INSERT INTO trades (id, wallet_id, network, tx_hash, block_number, block_time, kind, from_token, to_token, from_amount, to_amount, price_to_usd) VALUES ($1,$2,'solana',$3,1,$4,$5,$6,$7,$8,$9,$10)", [t.id, wallet[name], a.tx_hash, a.block_timestamp, a.kind, a.from_token_address, a.to_token_address, a.from_token_amount, a.to_token_amount, a.price_to_in_usd]);
    return copy.onTrade(wallet[name]!, t);
  };
  const call = async (name: string, a: string, x: { price?: number; direction?: string | null; at?: number } = {}) => "s" + (await db.query(`INSERT INTO calls (conversation_id, caller_pn, caller_lid, caller_name, token_address, symbol, called_at, price_at_call_usd, risk_level_at_call, direction)
    VALUES ($1,$2,$3,$4,$5,'WIF',$6,$7,'ok',$8) RETURNING id`, [chat, ids[name]!.pn, ids[name]!.lid, name, a, new Date(x.at ?? clock - 60_000), x.price ?? 1, x.direction ?? null])).rows[0].id;
  const holds = (name: string, list: [string, number, number][]) => db.query("INSERT INTO wallet_snapshots (wallet_id, kind, payload, fetched_at) VALUES ($1,'balances',$2,clock_timestamp())", [wallet[name], JSON.stringify({ data: { attributes: { balances: list.map(([a, amount, price]) => ({ network: "solana",
    address: a === SOL ? "11111111111111111111111111111111" : a, token_type: a === SOL ? "native" : "spl", name: "x", symbol: "X", decimals: dec(a), balance: String(amount), price_usd: String(price), value_usd: String(amount * price), total_reserve_in_usd: "9000000" })) } } })]);
  let ref = "";
  const set = (s: Partial<CopySettings> = {}, name = "Tobi") => req(name, "PUT", `/api/conversations/${chat}/copy`, { ref, ...COPY_DEFAULTS, ...s });
  const rows = async () => (await db.query("SELECT status, reason, practice, amount::float8 AS amount, left_amount::float8 AS left, spent_usd::float8 AS spent, back_usd::float8 AS back FROM copies ORDER BY id")).rows;
  const page = async (name = "Tobi") => (await req(name, "GET", "/api/copy")).json();
  const offer = async () => (await page()).offers[0]?.id as number, review = (id: number, name = "Tobi") => req(name, "POST", `/api/copy/offers/${id}/review`, {});
  const sign = (id: number, requestId: string, name = "Tobi") => req(name, "POST", `/api/copy/offers/${id}/execute`, { requestId, signedTransaction: SIGNED });
  /** One finished real copy of `a`. */
  const copied = async (a = W) => { await does("Ada", trade(SOL, a)); const id = await offer(), q = (await review(id)).json(); expect(q.blocked).toBeNull(); expect((await sign(id, q.quote.requestId)).statusCode).toBe(200); return id; };

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await migrate(db, () => {});
    const cg = { background: () => cg } as any, sync = new WalletSync(db, cg, quiet, async () => {}), calls = new CallService(db, cg, quiet, () => clock);
    sync.syncNow = (async () => {}) as any; sync.refreshIfStale = (async () => {}) as any;
    calls.currentPrices = async (a: string[]) => new Map(a.map((x) => [x, market[x] ? String(market[x]!.price) : null]));
    app = await buildApp({ config: loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" }), db, sync, wa: null, calls, market: mk, jupiter: jup });
    copy = app.copies!;
    Object.assign(copy as any, { now: () => clock, send: (to: number[], kind: string, note: PushNote) => { for (const t of to) sent.push({ to: t, kind, note }); } }); (copy as any).d.orders.now = () => clock;
    for (const name of ["Ada", "Tobi", "Kunle"]) {
      const kp = nacl.sign.keyPair(); address[name] = bs58.encode(kp.publicKey);
      const x = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address: address[name] } })).json();
      const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address: address[name], nonce: x.nonce, signature: bs58.encode(nacl.sign.detached(new TextEncoder().encode(x.message), kp.secretKey)) } });
      cookies[name] = String(v.headers["set-cookie"]).split(";")[0]!; uid[name] = v.json().userId;
      wallet[name] = (await db.query("SELECT id::int AS id FROM wallets WHERE address = $1", [address[name]])).rows[0].id;
      await store.saveIdentity(db, uid[name]!, ids[name]!, name);
    }
    chat = await store.upsertConversation(db, { externalId: "1@g.us", kind: "group", title: "Sample chat", memberCount: 3 });
    await store.replaceMembers(db, chat, ["Ada", "Tobi", "Kunle"].map((p) => ({ ids: ids[p]!, key: ids[p]!.pn, name: p, isAdmin: false })));
    for (const p of ["Ada", "Tobi", "Kunle"]) await store.follow(db, uid[p]!, chat);
  });
  beforeEach(async () => {
    clock = Date.now(); copy.asked.clear(); sent.length = 0; orders = []; executed = 0; haircut = 1; answer = () => ({ status: "Success" });
    for (const k of Object.keys(market)) delete market[k];
    Object.assign(market, { [W]: fine(), [B]: fine(), [J]: fine(), [BASE_COIN]: fine(), [SOL]: { ...fine(), price: 100 } });
    await db.query("DELETE FROM copy_rules; DELETE FROM calls; DELETE FROM trades; DELETE FROM shares; DELETE FROM hidden_tokens; DELETE FROM wallet_snapshots; DELETE FROM swaps; UPDATE users SET copy_paused = false");
    await db.query("INSERT INTO shares (user_id, conversation_id, status) VALUES ($1,$2,'approved')", [uid.Ada, chat]);
    await holds("Tobi", [[SOL, 1, 100], [USDC, 50, 1]]);
    ref = await call("Ada", J, { at: clock - 86400_000 });
  });
  afterAll(async () => { await app?.close(); await db?.end(); });

  it("changes someone's settings from the list, only for the person who set them", async () => {
    expect((await set()).statusCode).toBe(200);
    const r = (await page()).rules[0], send = { ...COPY_DEFAULTS, amountUsd: 7, dailyUsd: 20 };
    expect((await req("Kunle", "PUT", `/api/copy/rules/${r.id}`, send)).statusCode).toBe(404);
    expect((await req("Tobi", "PUT", `/api/copy/rules/${r.id}`, { ...send, dailyUsd: 2 })).statusCode).toBe(400);
    await req("Tobi", "PUT", `/api/copy/rules/${r.id}`, { active: false });
    expect((await req("Tobi", "PUT", `/api/copy/rules/${r.id}`, send)).statusCode).toBe(200);
    expect((await page()).rules[0]).toMatchObject({ amountUsd: 7, dailyUsd: 20, active: false });
  });
  it("saves settings only for a real caller, inside sane limits, and never for trades that aren't shared", async () => {
    expect((await set()).json()).toMatchObject({ mode: "practice", what: "buys", active: true });
    expect((await set({ amountUsd: 7 })).statusCode).toBe(200); // the same rule again, not a second one
    expect((await db.query("SELECT count(*)::int AS n FROM copy_rules")).rows[0].n).toBe(1);
    for (const bad of [{ amountUsd: 0 }, { amountUsd: 30 }, { dailyUsd: -1 }, { maxOpen: 0 }, { networks: [] }, { networks: ["doge"] as any }, { slippageBps: 5000 }, { staleMin: 600 }, { mode: "auto" as any }, { amountUsd: 5.001 }, { extra: 1 } as any]) expect((await set(bad)).statusCode, JSON.stringify(bad)).toBe(400);
    expect((await set({}, "Ada")).statusCode).toBe(400);
    expect((await set({}, "Nobody")).statusCode).toBe(401);
    await db.query("DELETE FROM shares");
    expect((await set({ what: "both" })).statusCode).toBe(403);
    expect((await set({ what: "calls" })).statusCode).toBe(200);
    await db.query("DELETE FROM copy_rules");
    expect((await set({}, "Kunle")).statusCode).toBe(403);
  });

  it("practice buys at a real quote with no money, then follows their sales", async () => {
    await set({ mode: "practice" }); haircut = 0.99;
    await does("Ada", trade(SOL, W, { amount: 100 }));
    expect(orders).toEqual([{ from: USDC, to: W, amount: "5000000", slippageBps: 100, taker: undefined }]);
    expect(await rows()).toMatchObject([{ status: "open", practice: true, amount: 4.95, spent: 5 }]);
    expect(sent).toEqual([]);
    let p = await page(); expect(p.rules[0]).toMatchObject({ name: "Ada", copies: 1, open: 1, spent: 5, mode: "practice" }); expect(p.rules[0].result).toBeCloseTo(-0.05);
    market[W]!.price = 2; haircut = 1; clock += 60_000;
    await does("Ada", trade(W, SOL, { amount: 50, at: clock }));
    expect((await rows())[0]).toMatchObject({ status: "open", left: 2.475, back: 4.95 });
    await does("Ada", trade(W, SOL, { amount: 50, at: clock + 1000 }));
    expect((await rows())[0]).toMatchObject({ status: "closed", left: 0 });
    p = await page(); expect(p.rules[0].result).toBeCloseTo(4.9); expect(p.rules[0].open).toBe(0);
    expect(executed).toBe(0);
  });

  it("offers a real buy, says it is one, and buys only what was signed for, once", async () => {
    await set({ mode: "review" });
    const t = trade(SOL, W), told = await does("Ada", t);
    expect([...told]).toEqual([uid.Tobi]);
    expect(sent).toHaveLength(1); expect(sent[0]).toMatchObject({ to: uid.Tobi, kind: "copies", note: { title: "Ada bought WIF", body: "Real buy. Copy with $5? 9 min left." } });
    await copy.onTrade(wallet.Ada!, t); await copy.onTrade(wallet.Ada!, { ...t, id: "again" } as CgTrade); expect(sent).toHaveLength(1); // the same swap from two sources
    const id = await offer(), q = (await review(id)).json();
    expect(q).toMatchObject({ source: "buy", name: "Ada", chat: "Sample chat", blocked: null, pay: { symbol: "USDC", amount: "5" }, movedPct: 0, today: { spent: 0, daily: 25, open: 0, maxOpen: 3 }, quote: { chain: "solana", transaction: "TX", out: "5000000" } });
    expect(orders.at(-1)).toMatchObject({ from: USDC, to: W, amount: "5000000", slippageBps: 100, taker: address.Tobi });
    expect(JSON.stringify(q)).not.toMatch(/9001@lid|234001/);
    // Not someone else's offer, not through the ordinary swap door, not a made-up order.
    expect((await review(id, "Kunle")).statusCode).toBe(404);
    expect((await sign(id, q.quote.requestId, "Kunle")).statusCode).toBe(404);
    expect((await req("Tobi", "POST", "/api/swap/execute", { requestId: q.quote.requestId, signedTransaction: SIGNED })).statusCode).toBe(409);
    expect((await sign(id, "nope")).statusCode).toBe(409); expect(executed).toBe(0);
    const both = await Promise.all([sign(id, q.quote.requestId), sign(id, q.quote.requestId)]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]); expect(executed).toBe(1);
    expect((await rows())[0]).toMatchObject({ status: "open", amount: 5, spent: 5 });
    // Another caller's buy, or a call, of the same coin doesn't double it.
    clock += 1000; await does("Ada", trade(SOL, W, { at: clock }));
    expect((await rows())[1]).toMatchObject({ status: "skipped", reason: "You already copied this coin" });
  });

  it("skips with the reason, and checks it all again when you open it and when you sign", async () => {
    await set({ mode: "review" });
    const skip = async (change: () => unknown, reason: RegExp | null, t = trade(SOL, W)) => {
      await db.query("DELETE FROM copies"); Object.assign(market, { [W]: fine() }); await change(); await does("Ada", t);
      const r = (await rows())[0]; if (reason) { expect(r?.status, String(reason)).toBe("skipped"); expect(r.reason).toMatch(reason); } else expect(r?.status).toBe("offered");
    };
    await skip(() => (market[W]!.price = 1.18), /^Price already moved 18%, your limit is 5%$/);
    await skip(() => (market[W]!.price = 0.9), /^Price already fell 10%/);
    await skip(() => (market[W]!.pool = 8200), /^Pool is only \$8,200$/);
    await skip(() => (market[W]!.level = "danger"), /^High risk: Top 10 wallets hold 91%$/);
    await skip(() => (market[W]!.hp = "caution"), /Selling isn't proven/);
    await skip(() => Object.assign(market[W]!, { hp: "not_checked", sells: 3 }), /Selling isn't proven/);
    await skip(() => Object.assign(market[W]!, { hp: "not_checked", sells: 300 }), null);
    await skip(() => delete market[W], /No price/);
    await skip(() => 0, /couldn't price their buy/, trade(SOL, W, { price: null }));
    await skip(() => 0, /Seen after more than 10 min/, trade(SOL, W, { at: clock - 12 * 60_000 }));
    await db.query("DELETE FROM copies"); await does("Ada", trade(SOL, W, { at: clock - 2 * 3600_000 })); await does("Ada", trade(SOL, USDC)); expect(await rows()).toEqual([]); // history and plain cash say nothing
    await skip(() => holds("Tobi", [[USDC, 50, 1], [W, 3, 1]]), /You already hold it/);
    await holds("Tobi", [[USDC, 50, 1]]); await skip(() => 0, null);
    // Offered while fine; then things change.
    const id = await offer(), ok = (await review(id)).json(); expect(ok.blocked).toBeNull();
    market[W]!.price = 1.2; let q = (await review(id)).json(); expect(q.blocked).toMatch(/moved 20%/); expect(q.quote).toBeNull();
    expect((await sign(id, ok.quote.requestId)).json().error).toMatch(/moved 20%.*Nothing was sent/);
    market[W]!.price = 1; market[W]!.level = "danger"; expect((await sign(id, ok.quote.requestId)).json().error).toMatch(/High risk/);
    market[W]!.level = "ok"; haircut = 0.8; q = (await review(id)).json(); expect(q.blocked).toMatch(/loses 20% on the price/); expect(q.quote).toBeNull(); haircut = 1;
    await holds("Tobi", [[USDC, 2, 1], [SOL, 0.01, 100]]); q = (await review(id)).json(); expect(q.blocked).toMatch(/less than \$5 in USDC or SOL/);
    await holds("Tobi", [[USDC, 2, 1], [SOL, 1, 100]]); q = (await review(id)).json(); expect(q.pay).toEqual({ symbol: "SOL", amount: "0.05" });
    clock += 61_000; expect((await sign(id, q.quote.requestId)).json().error).toMatch(/over a minute old/);
    q = (await review(id)).json(); clock += 9 * 60_000; expect((await sign(id, q.quote.requestId)).json().error).toMatch(/Too late/);
    expect(executed).toBe(0); expect((await rows())[0].status).toBe("expired");
  });

  it("holds the daily and open limits even when two offers are signed together", async () => {
    await set({ mode: "review", dailyUsd: 12, maxOpen: 5 });
    await does("Ada", trade(SOL, W)); await does("Ada", trade(SOL, B)); await does("Ada", trade(SOL, J));
    const list = (await page()).offers; expect(list).toHaveLength(3);
    const qs = await Promise.all(list.map((o: { id: number }) => review(o.id).then((r) => r.json().quote.requestId)));
    const done = await Promise.all(list.map((o: { id: number }, i: number) => sign(o.id, qs[i])));
    expect(done.map((r) => r.statusCode).sort()).toEqual([200, 200, 409]); expect(executed).toBe(2);
    await db.query("DELETE FROM copies"); await set({ mode: "review", maxOpen: 1 });
    await copied(W); await does("Ada", trade(SOL, B));
    expect((await rows())[1]).toMatchObject({ status: "skipped", reason: "You already have 1 open, your limit is 1" });
    clock += 25 * 3600_000; await db.query("UPDATE copies SET status = 'closed' WHERE status = 'open'"); expect((await page()).rules[0].spent).toBe(0);
  });

  it("stops at once: pause, switch off, change or remove, and it can't be used to buy twice", async () => {
    const start = async () => { await db.query("DELETE FROM copies"); await does("Ada", trade(SOL, W)); const id = await offer(); return { id, q: (await review(id)).json().quote.requestId as string }; };
    await set({ mode: "review" });
    let o = await start(); await req("Tobi", "PUT", "/api/copy/pause", { paused: true });
    expect((await sign(o.id, o.q)).statusCode).toBe(409); expect((await page()).offers).toEqual([]);
    await does("Ada", trade(SOL, B)); expect(await rows()).toHaveLength(1);
    await req("Tobi", "PUT", "/api/copy/pause", { paused: false });
    o = await start(); const rule = (await page()).rules[0].id;
    expect((await req("Kunle", "PUT", `/api/copy/rules/${rule}`, { active: false })).statusCode).toBe(404); expect((await req("Kunle", "DELETE", `/api/copy/rules/${rule}`)).statusCode).toBe(404);
    await req("Tobi", "PUT", `/api/copy/rules/${rule}`, { active: false }); expect((await sign(o.id, o.q)).statusCode).toBe(409);
    await req("Tobi", "PUT", `/api/copy/rules/${rule}`, { active: true });
    o = await start(); await set({ mode: "practice" }); expect((await sign(o.id, o.q)).statusCode).toBe(409);
    await set({ mode: "review" }); o = await start(); await db.query("DELETE FROM shares"); expect((await sign(o.id, o.q)).json().error).toMatch(/stopped sharing/);
    await db.query("INSERT INTO shares (user_id, conversation_id, status) VALUES ($1,$2,'approved')", [uid.Ada, chat]);
    expect((await req("Tobi", "POST", `/api/copy/offers/${o.id}/no`)).json().ok).toBe(true); expect((await sign(o.id, o.q)).statusCode).toBe(409); expect(executed).toBe(0);
    // Refused by the network: nothing bought, try again. No answer at all: never again from here.
    o = await start(); answer = () => ({ status: "Failed" }); expect((await sign(o.id, o.q)).json().error).toMatch(/Nothing was bought/); expect((await rows())[0].status).toBe("offered");
    answer = () => { throw new JupiterError("timeout", 502); }; const q = (await review(o.id)).json(); expect((await sign(o.id, q.quote.requestId)).json().error).toMatch(/Check your wallet/);
    expect((await rows())[0].status).toBe("unread"); expect((await review(o.id)).statusCode).toBe(409);
    expect((await req("Tobi", "DELETE", `/api/copy/rules/${rule}`)).statusCode).toBe(200); expect((await page()).rules).toEqual([]);
  });

  it("asks before selling, only the copied share, and never touches your own coins", async () => {
    await set({ mode: "review", skipHeld: false }); await holds("Tobi", [[USDC, 50, 1], [W, 120, 1]]);
    await does("Ada", trade(SOL, W, { amount: 100, at: clock - 120_000 }));
    const id = await offer(); await sign(id, (await review(id)).json().quote.requestId);
    await holds("Tobi", [[USDC, 45, 1], [W, 125, 1]]); market[W]!.price = 1.4; clock += 1000; sent.length = 0;
    await req("Tobi", "PUT", "/api/copy/pause", { paused: true }); // pausing stops buying; you still hear when they get out
    await does("Ada", trade(W, SOL, { amount: 50, at: clock }));
    expect(sent[0]).toMatchObject({ kind: "copies", note: { title: "Ada sold half of WIF" } }); expect(executed).toBe(1);
    const sale = (await page()).sales[0].id, look = () => req("Tobi", "POST", `/api/copy/sales/${sale}/review`, {}), v = (await look()).json();
    expect(v).toMatchObject({ copied: "5", sell: "2.5", own: "120", share: 0.5, exact: true, backUsd: 3.5, blocked: null }); expect(v.resultPct).toBeCloseTo(40);
    expect(orders.at(-1)).toMatchObject({ from: W, to: USDC, amount: "2500000" });
    expect((await req("Kunle", "POST", `/api/copy/sales/${sale}/review`, {})).statusCode).toBe(404);
    const sell = (requestId: string) => req("Tobi", "POST", `/api/copy/sales/${sale}/execute`, { requestId, signedTransaction: SIGNED });
    expect((await Promise.all([sell(v.quote.requestId), sell(v.quote.requestId)])).map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await rows())[0]).toMatchObject({ status: "open", left: 2.5, back: 3.5 });
    // Two more sales in a row become one question; then you say no and keep it.
    await does("Ada", trade(W, SOL, { amount: 25, at: clock + 1000 })); await does("Ada", trade(W, SOL, { amount: 25, at: clock + 2000 }));
    const p = await page(); expect(p.sales).toHaveLength(1); expect(p.sales[0].share).toBe(1);
    expect((await req("Tobi", "POST", `/api/copy/sales/${p.sales[0].id}/no`)).json().ok).toBe(true); expect((await page()).sales).toEqual([]); expect(executed).toBe(2);
    // Sold by hand meanwhile: never more than is there.
    await holds("Tobi", [[USDC, 45, 1], [W, 1, 1]]); await copy.onCall(await call("Ada", W, { direction: "sell", at: clock + 3000 })); expect((await page()).sales).toEqual([]); // calls weren't asked for
    await set({ mode: "review", what: "both", skipHeld: false }); await copy.onCall(await call("Ada", W, { direction: "sell", at: clock + 4000 }));
    const last = (await page()).sales[0]; expect(last.why).toBe("call"); expect((await req("Tobi", "POST", `/api/copy/sales/${last.id}/review`, {})).json()).toMatchObject({ sell: "1", own: "0" });
  });

  it("keeps calls and real buys apart, and other people's coins and hidden coins private", async () => {
    await set({ mode: "review", what: "calls" });
    await does("Ada", trade(SOL, W)); expect(await rows()).toEqual([]);
    await copy.onCall(await call("Ada", W)); expect(sent[0]!.note).toMatchObject({ title: "Ada called WIF", body: expect.stringContaining("not a confirmed buy") });
    expect((await review(await offer())).json().source).toBe("call");
    await copy.onCall(await call("Kunle", B)); await copy.onCall(await call("Ada", B, { direction: "short" })); expect(await rows()).toHaveLength(1);
    await set({ mode: "review" }); await db.query("DELETE FROM copies"); await copy.onCall(await call("Ada", B)); expect(await rows()).toEqual([]);
    await db.query("INSERT INTO hidden_tokens (user_id, token_address) VALUES ($1,$2)", [uid.Ada, W]);
    await does("Ada", trade(SOL, W)); expect(await rows()).toEqual([]);
    await db.query("DELETE FROM shares"); await does("Ada", trade(SOL, B)); expect(await rows()).toEqual([]);
  });

  it("shows a caller's record honestly, and tells only them how many copy them", async () => {
    await db.query("DELETE FROM calls");
    const H = 3600_000; Object.assign(market, { [W]: { ...fine(), price: 4.2 }, [B]: { ...fine(), price: 0.5 } });
    await call("Ada", B, { at: clock - 50 * H }); await call("Ada", B, { at: clock - 40 * H }); await call("Ada", J, { at: clock - 30 * H, price: 0.9 }); ref = await call("Ada", W, { at: clock - 20 * H }); await call("Kunle", W, { at: clock - 10 * H });
    await does("Ada", trade(SOL, W, { at: clock - 20 * H + 60_000 })); await does("Ada", trade(W, SOL, { at: clock - 20 * H + 30 * 60_000 }));
    const get = async (name: string) => (await req(name, "GET", `/api/conversations/${chat}/caller/profile?ref=${ref}`)), p = (await get("Tobi")).json();
    expect(p).toMatchObject({ name: "Ada", isYou: false, calls: 4, wonPct: 50, losingRun: 2, best: { symbol: "WIF", pct: 320 }, worst: { pct: -50 }, shares: true, buyCalls: 4, bought: 1, soldQuick: 1, copiers: null, copy: null });
    expect(p.avgPct).toBeCloseTo(57.78, 1); expect(p.medianPct).toBeCloseTo(-19.44, 1); expect(JSON.stringify(p)).not.toMatch(/lid|userId/);
    await set(); expect((await get("Tobi")).json().copy).toMatchObject({ mode: "practice", active: true });
    expect((await get("Ada")).json()).toMatchObject({ isYou: true, copiers: 1 }); expect((await get("Kunle")).json().copiers).toBeNull();
    await db.query("DELETE FROM shares"); expect((await get("Tobi")).json()).toMatchObject({ shares: false, bought: 0, soldQuick: 0 });
    expect((await get("Nobody")).statusCode).toBe(401);
    for (const [m, u] of [["GET", "/api/copy"], ["PUT", "/api/copy/pause"], ["PUT", "/api/copy/rules/1"], ["DELETE", "/api/copy/rules/1"], ["POST", "/api/copy/offers/1/review"], ["POST", "/api/copy/offers/1/execute"], ["POST", "/api/copy/offers/1/next"], ["POST", "/api/copy/offers/1/sent"], ["POST", "/api/copy/offers/1/no"], ["POST", "/api/copy/sales/1/execute"]] as const) expect((await req("Nobody", m, u, m === "GET" ? undefined : {})).statusCode, u).toBe(401);
  });

  it("copies on Base through KyberSwap and reads the result from the chain", async () => {
    await set({ mode: "review" });
    const kept = (copy as any).d.evm, uuid = (k: number) => `00000000-0000-4000-8000-${String(k).padStart(12, "0")}`, ew = (await db.query("INSERT INTO wallets (user_id, network, address, signed_message, signature) VALUES ($1,'evm',$2,'m','s') RETURNING id::int AS id", [uid.Tobi, "0x" + "d".repeat(40)])).rows[0].id;
    (copy as any).d.evm = { wallets: { facts: async (_n: string, a: string[]) => new Map(a.map((x) => [x, { decimals: 6 }])) }, swaps: {
      quote: async (_u: number, w: unknown, p: any) => ({ id: w ? uuid(1) : null, amountOut: "5000000", minOut: "4950000", gasUsd: 0.01, gasCoin: "ETH", steps: 1, enough: true, enoughGas: true, ...p }),
      next: async (u: number) => { await db.query("INSERT INTO evm_swaps (id, user_id, wallet_id, network, token_in, token_out, amount_in, min_out) VALUES ($1,$2,$3,'base','a','b',5000000,1)", [uuid(2), u, ew]); return { step: "swap", swapId: uuid(2), tx: {} }; },
      sent: async (_u: number, id: string, hash: string) => !!(await db.query("UPDATE evm_swaps SET status = 'sent', tx_hash = $2 WHERE id = $1 AND status = 'built'", [id, hash])).rowCount } };
    try {
      await db.query("INSERT INTO wallet_snapshots (wallet_id, kind, payload) VALUES ($1,'balances',$2)", [ew, JSON.stringify({ data: { attributes: { balances: [{ network: "base", address: "base:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", token_type: "erc20", symbol: "USDC", name: "USDC", decimals: 6, balance: "20", price_usd: "1", value_usd: "20", total_reserve_in_usd: "9000000" }] } } })]);
      await copy.onTrade(wallet.Ada!, trade("base:0x4200000000000000000000000000000000000006", "base:" + BASE_COIN));
      expect(sent[0]!.note.title).toMatch(/ on Base$/);
      const id = await offer(), q = (await review(id)).json(); expect(q).toMatchObject({ blocked: null, quote: { chain: "base", quoteId: uuid(1) } });
      const go = (p: string, body: object) => req("Tobi", "POST", `/api/copy/offers/${id}/${p}`, body);
      expect((await go("next", { quoteId: uuid(9) })).statusCode).toBe(409);
      market[BASE_COIN]!.price = 2; expect((await go("next", { quoteId: uuid(1) })).json().error).toMatch(/moved/); market[BASE_COIN]!.price = 1;
      expect((await go("next", { quoteId: uuid(1) })).json().swapId).toBe(uuid(2));
      const hash = "0x" + "e".repeat(64); expect((await go("sent", { swapId: uuid(3), hash })).statusCode).toBe(409); expect((await go("sent", { swapId: uuid(2), hash })).statusCode).toBe(200);
      expect((await rows())[0].status).toBe("sending"); await db.query("UPDATE evm_swaps SET status = 'success', amount_out = 4990000"); await copy.tick();
      expect((await rows())[0]).toMatchObject({ status: "open", amount: 4.99, spent: 5 });
      await copy.onTrade(wallet.Ada!, trade("bsc:0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", "bsc:" + BASE_COIN)); expect((await rows())[1].reason).toBe("BNB Chain is off in your limits");
    } finally { (copy as any).d.evm = kept; await db.query("DELETE FROM wallets WHERE id = $1", [ew]); }
  });
});
