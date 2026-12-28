import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CallService } from "./calls/service.js";
import { mentions, security } from "./calls/evm.js";
import * as store from "./chats/store.js";
import { loadConfig } from "./config.js";
import { COPY_DEFAULTS } from "./copy/service.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { nearPct, PerpCalls } from "./perps/calls.js";
import { Hyperliquid, liquidationAt } from "./perps/hyperliquid.js";
import { readPerps, sensible } from "./perps/read-call.js";
import { WalletSync } from "./trades/sync.js";

const LISTED = ["BTC", "ETH", "SOL", "ME", "NEAR", "W", "OP", "kPEPE", "LINK"].map((coin) => ({ coin, maxLeverage: coin === "ETH" ? 25 : 10 }));
const read = (t: string, loose = false) => readPerps(t, LISTED, loose);

describe("reading perp calls", () => {
  it("counts a side and a coin with leverage or a target", () => {
    expect(read("Long ETH 5x, entry 3,420, target 3.8k, SL 3200")).toEqual([{ coin: "ETH", side: "long", leverage: 5, wanted: 3420, target: 3800, stop: 3200 }]);
    expect(read("LONG ETH-PERP 10X\nEntry: 3400\nTP1: 3600\nTP2: 3800\nStop loss: $3,250")).toMatchObject([{ coin: "ETH", side: "long", leverage: 10, target: 3600, stop: 3250 }]);
    expect(read("shorting bitcoin here, tp 90000")).toMatchObject([{ coin: "BTC", side: "short", leverage: null, target: 90000 }]);
    expect(read("short $sol x20")).toMatchObject([{ coin: "SOL", side: "short", leverage: 20 }]);
    expect(read("long NEAR 5x\nshort LINK 3x")).toMatchObject([{ coin: "NEAR", side: "long" }, { coin: "LINK", side: "short" }]);
    expect(read("long PEPE 3x target 0.00001")).toMatchObject([{ coin: "kPEPE", target: 0.01 }]);
  });
  it("ignores talk that isn't a call", () => {
    for (const t of ["long ETH", "ETH to 3800", "5x on ETH", "should I long ETH 5x?", "don't long ETH 5x", "if ETH breaks 3500 long 5x", "he's long ETH 5x", "I was long ETH 5x", "closed my ETH long 5x", "long or short ETH 5x",
      "long term ETH target 5000", "how long until ETH hits target 5000", "ETH short squeeze target 4000", "> long ETH 5x", "long me 5x", "LONG ME 5X BRO", "long ETH against BTC 5x", "long ETH, easy 2x", "https://x.com/long-ETH-5x",
      "long near the lows 5x", "long ETH target 20%"]) expect(read(t), t).toEqual([]);
    expect(read("long ETH", true)).toMatchObject([{ coin: "ETH", side: "long", leverage: null }]); // enough to fill in the form
  });
  it("drops levels on the wrong side of the price", () => {
    const i = { coin: "ETH", side: "short" as const, leverage: 5, wanted: 3401, target: 3600, stop: 3500 };
    expect(sensible(i, 3400)).toMatchObject({ wanted: null, target: null, stop: 3500 });
    expect(sensible({ ...i, wanted: 3600, target: 3300, stop: 3700 }, 3400)).toMatchObject({ wanted: 3600, target: 3300, stop: 3700 });
  });
  it("estimates liquidation with Hyperliquid's own formula", () => {
    expect(liquidationAt(3420, "long", 5, 25)).toBeCloseTo(2791.8, 1);
    expect(liquidationAt(3420, "short", 5, 25)).toBeCloseTo(4023.5, 1);
    expect(liquidationAt(3420, "long", 1, 25)).toBeNull();
    expect(liquidationAt(3420, "long", 50, 25)).toBeNull(); // not possible there, so nothing is claimed
    expect(nearPct(3420, 2791.8)).toBeLessThanOrEqual(10);
    expect(nearPct(100, 97)).toBe(1.5);
  });
  it("knows HyperEVM, and never says a coin there was checked", async () => {
    const a = "0x" + "a".repeat(40);
    expect(mentions(a + " on HyperEVM")[0]?.network).toBe("hyperevm");
    expect(mentions("https://dexscreener.com/hyperevm/" + a)[0]).toMatchObject({ network: "hyperevm", pair: true });
    const real = global.fetch; let asked = 0;
    try { global.fetch = (async () => { asked++; return Response.json({ result: {} }); }) as typeof fetch; expect(new Set(Object.values(await security("hyperevm", a)))).toEqual(new Set(["Unknown"])); }
    finally { global.fetch = real; }
    expect(asked).toBe(0);
  });
});

const url = process.env.TEST_DATABASE_URL;
(url ? describe : describe.skip)("perp calls on Hyperliquid", () => {
  let db: Db, app: Awaited<ReturnType<typeof buildApp>>, perps: PerpCalls, hl: Hyperliquid, calls: CallService, chat = 0, clock = Date.now(), n = 0, down = false;
  const px: Record<string, number> = {}, cookies: Record<string, string> = {}, uid: Record<string, number> = {}, looked: string[] = [], told: { u: number; body: string }[] = [], news: any[] = [];
  const who = (k: string) => ({ pn: `23400${k}@s.whatsapp.net`, lid: `900${k}@lid` }), ids: Record<string, { pn: string; lid: string }> = { Ada: who("1"), Tobi: who("2"), Kunle: who("3") };
  const EVM = "0x" + "ab".repeat(20); let account: any = { marginSummary: { accountValue: "4180.5" }, assetPositions: [] }, mode = "disabled";
  const hour = 3600_000, quiet = { info() {}, warn() {}, error() {} };
  const fetchImpl = (async (_u: string, init: RequestInit) => {
    if (down) return new Response("", { status: 500 });
    const b = JSON.parse(String(init.body));
    if (b.type === "metaAndAssetCtxs") return Response.json([{ universe: [...Object.keys(px).map((name) => ({ name, maxLeverage: name === "ETH" ? 25 : 10 })), { name: "OLD", maxLeverage: 5, isDelisted: true }] },
      [...Object.values(px).map((p) => ({ funding: "0.0000125", openInterest: "1000", prevDayPx: String(p / 1.1), dayNtlVlm: "5000000", markPx: String(p) })), { markPx: "1" }]]);
    if (b.type === "candleSnapshot") return Response.json([{ t: clock - hour, c: "3400" }, { t: clock, c: "3420" }]);
    if (b.type === "fundingHistory") return Response.json([1, 2, 3, 4].map((i) => ({ time: b.startTime + i * hour, fundingRate: "0.0001" })).filter((r) => r.time <= clock));
    if (b.type === "clearinghouseState") { looked.push(b.user); return Response.json(account); }
    if (b.type === "userAbstraction") return Response.json(mode);
    throw new Error("unexpected " + b.type);
  }) as unknown as typeof fetch;
  const req = (name: string, method: "GET" | "PUT" | "POST" | "DELETE", path: string, payload?: object) => app.inject({ method, url: path, headers: cookies[name] ? { cookie: cookies[name]! } : {}, ...(payload ? { payload } : {}) });
  const says = async (name: string, body: string, x: object = {}) => {
    const id = (await db.query("INSERT INTO messages (conversation_id, wa_id, sender_pn, sender_lid, sender_name, body, kind, sent_at) VALUES ($1,$2,$3,$4,$5,$6,'text',$7) RETURNING id::int AS id", [chat, "w" + ++n, ids[name]!.pn, ids[name]!.lid, name, body, new Date(clock)])).rows[0].id;
    return perps.onMessage({ id, conversationId: chat, sender: ids[name]!, senderName: name, body, sentAt: new Date(clock), ...x });
  };
  /** Time passes, the price changes, and the once-a-minute check runs. */
  const later = async (prices: Record<string, number>, ms = 60_000) => { clock += ms; Object.assign(px, prices); await perps.tick(async (u, _k, body) => { told.push({ u, body }); }); };
  const list = async (name = "Tobi", q = `?chat=${chat}`) => (await req(name, "GET", "/api/hl/calls" + q)).json().calls as any[];
  const board = async () => calls.scoreboard(chat, uid.Tobi!);
  const pin = (name: string, b: object) => req(name, "POST", "/api/hl/calls", { chat, coin: "ETH", side: "long", leverage: 5, entry: null, target: 3800, stop: 3200, ...b });

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await migrate(db, () => {});
    const cg = { background: () => cg } as any, sync = new WalletSync(db, cg, quiet, async () => {});
    calls = new CallService(db, cg, quiet, () => clock); hl = new Hyperliquid({ fetchImpl, now: () => clock }); perps = new PerpCalls(db, hl, () => clock);
    perps.on("call", (c) => news.push(c));
    app = await buildApp({ config: loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" }), db, sync, wa: null, calls, hyper: perps });
    for (const name of ["Ada", "Tobi", "Kunle"]) {
      const kp = nacl.sign.keyPair(), address = bs58.encode(kp.publicKey), x = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address } })).json();
      const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address, nonce: x.nonce, signature: bs58.encode(nacl.sign.detached(new TextEncoder().encode(x.message), kp.secretKey)) } });
      cookies[name] = String(v.headers["set-cookie"]).split(";")[0]!; uid[name] = v.json().userId;
      await store.saveIdentity(db, uid[name]!, ids[name]!, name);
    }
    chat = await store.upsertConversation(db, { externalId: "1@g.us", kind: "group", title: "Sample chat", memberCount: 3 });
    await store.replaceMembers(db, chat, ["Ada", "Tobi", "Kunle"].map((p) => ({ ids: ids[p]!, key: ids[p]!.pn, name: p, isAdmin: false })));
    for (const p of ["Ada", "Tobi"]) await store.follow(db, uid[p]!, chat);
    await db.query("UPDATE follows SET created_at = now() - interval '1 day'");
  });
  beforeEach(async () => {
    clock = Math.max(clock, Date.now()) + 5 * 60_000; down = false; told.length = 0; news.length = 0; looked.length = 0; mode = "disabled";
    (hl as any).kept.clear(); (hl as any).spent = []; (perps as any).made.clear();
    Object.assign(px, { BTC: 100_000, ETH: 3420, SOL: 200 });
    await db.query("DELETE FROM perp_calls; DELETE FROM perp_marks; DELETE FROM perp_alerts; DELETE FROM perp_prefs; DELETE FROM perp_wallets; DELETE FROM messages; DELETE FROM wallets WHERE network <> 'solana'");
  });
  afterAll(async () => { await app?.close(); await db?.end(); });

  it("records a call at the market price, whatever price the message claims", async () => {
    expect(await says("Ada", "Long ETH 5x entry 3425 target 3800 stop 3200")).toHaveLength(1);
    const [c] = await list();
    expect(c).toMatchObject({ coin: "ETH", side: "long", leverage: 5, entry: 3420, target: 3800, stop: 3200, caller: "Ada", isYou: false, movePct: 0, maxLeverage: 25 });
    expect(c.liquidation).toBeCloseTo(2791.8, 1);
    expect(news).toMatchObject([{ coin: "ETH", side: "long", planned: true }]);
    expect((await list("Ada"))[0].caller).toBe("You");
    expect(await list("Kunle")).toEqual([]); // not in a chat he reads
    expect((await req("Kunle", "GET", `/api/hl/calls/${c.id}`)).statusCode).toBe(404);
  });
  it("skips bots, forwards, old messages, repeats and calls whose only target is wrong", async () => {
    expect(await says("Ada", "Long ETH 5x", { fromBot: true })).toEqual([]);
    expect(await says("Ada", "Long ETH 5x", { forwarded: true })).toEqual([]);
    expect(await says("Ada", "Long ETH 5x", { sentAt: new Date(clock - hour) })).toEqual([]);
    expect(await says("Ada", "Long ETH target 3000")).toEqual([]);
    expect(await says("Ada", "Long ETH 5x")).toHaveLength(1);
    expect(await says("Ada", "still long ETH 5x")).toEqual([]);
    expect(await says("Tobi", "Long ETH 5x")).toHaveLength(1);
  });
  it("ranks by the price move only, never the leverage", async () => {
    await says("Ada", "Long ETH 25x"); await says("Tobi", "Short SOL 2x");
    await later({ ETH: 3591, SOL: 180 });
    const b = await board();
    expect(b.map((x) => [x.name, x.avgPct])).toEqual([["Tobi", "10.0"], ["Ada", "5.0"]]);
    expect(b[0]!.ref).toMatch(/^p\d+$/);
    expect((await calls.scoreboard(chat, uid.Tobi!, 30, undefined, "hyperliquid"))).toHaveLength(2);
    expect((await req("Tobi", "GET", `/api/conversations/${chat}/caller?ref=${b[1]!.ref}`)).statusCode).toBe(200);
    expect((await req("Tobi", "GET", `/api/conversations/${chat}/caller/profile?ref=${b[1]!.ref}`)).json()).toMatchObject({ calls: 1, avgPct: 5, buyCalls: 0 });
    expect((await calls.perpHistory(uid.Ada!, { who: "mine" }))).toMatchObject([{ token: { symbol: "ETH" }, changeSinceCallPct: "5" }]);
  });
  it("stops at the target price, and at the market when a stop is jumped", async () => {
    await says("Ada", "Long ETH 5x target 3800 stop 3200"); await says("Tobi", "Long SOL 3x stop 190");
    await later({ ETH: 3900, SOL: 150 });
    const by = Object.fromEntries((await list()).map((c) => [c.coin, c]));
    expect(by.ETH).toMatchObject({ endedBy: "target", endPrice: 3800 }); expect(by.SOL).toMatchObject({ endedBy: "stop", endPrice: 150, movePct: -25 });
    await later({ ETH: 1000, SOL: 500 });
    expect(Object.fromEntries((await board()).map((x) => [x.name, x.avgPct]))).toEqual({ Ada: "11.1", Tobi: "-25.0" }); // settled: later prices change nothing
  });
  it("marks a would-be liquidation without cutting the loss short in the ranking", async () => {
    await says("Ada", "Long ETH 25x");
    await later({ ETH: 3300 }); await later({ ETH: 2736 });
    expect((await list())[0]).toMatchObject({ endedAt: null }); expect((await list())[0].liquidatedAt).toBeTruthy();
    expect((await board())[0]!.avgPct).toBe("-20.0");
  });
  it("waits for a named entry, then counts from there; gives up after a week", async () => {
    await says("Ada", "Long ETH 5x entry 3300 target 3800");
    expect((await list())[0]).toMatchObject({ entry: null, wanted: 3300, movePct: null }); expect(await board()).toEqual([]);
    await later({ ETH: 3290 });
    expect((await list())[0]).toMatchObject({ entry: 3300, endedAt: null });
    await says("Tobi", "Long SOL 5x entry 150"); clock += 8 * 24 * hour; await later({});
    expect((await list()).map((c) => c.coin)).toEqual(["ETH"]);
  });
  it("pins checked numbers only, for people in the chat, and lets only the caller unpin", async () => {
    for (const [b, why] of [[{ leverage: 50 }, "up to 25×"], [{ target: 3000 }, "above"], [{ stop: 3500 }, "below"], [{ leverage: null, target: null }, "leverage or a target"], [{ entry: 10 }, "too far"]] as const)
      { const r = await pin("Ada", b); expect(r.statusCode).toBe(400); expect(r.json().error).toContain(why); }
    expect((await pin("Ada", { extra: 1 })).statusCode).toBe(400); expect((await pin("Ada", { coin: "OLD" })).statusCode).toBe(404);
    expect((await pin("Kunle", {})).statusCode).toBe(404);
    const id = (await pin("Ada", {})).json().id;
    expect((await req("Tobi", "DELETE", `/api/hl/calls/${id}`)).statusCode).toBe(404);
    await later({ ETH: 3591 }); await req("Ada", "DELETE", `/api/hl/calls/${id}`); await later({ ETH: 3000 });
    expect((await board())[0]).toMatchObject({ name: "Ada", avgPct: "5.0" }); // still on the record
    await pin("Ada", { target: 3300, stop: 2900 }); expect(await calls.unpinAll(uid.Ada!, chat)).toBe(1);
  });
  it("shows what the trade would really have made, funding included", async () => {
    await says("Ada", "Long ETH 5x"); await later({ ETH: 3762 }, 4 * hour + 60_000);
    const r = (await req("Tobi", "GET", `/api/hl/calls/${(await list())[0].id}`)).json();
    expect(r.chat).toBe("Sample chat"); expect(r.real.movePct).toBeCloseTo(10); expect(r.real.leveragedPct).toBeCloseTo(50);
    expect(r.real.fundingPct).toBeCloseTo(r.real.fundingHours * 0.05); expect(r.real.afterPct).toBeCloseTo(50 - r.real.fundingPct);
  });
  it("tells watchers once at a level and once near liquidation", async () => {
    await says("Ada", "Long ETH 5x target 3800 stop 2900"); const id = (await list())[0].id;
    expect((await req("Kunle", "PUT", `/api/hl/calls/${id}/watch`, { levels: true, liquidation: true })).statusCode).toBe(404);
    await req("Tobi", "PUT", `/api/hl/calls/${id}/watch`, { levels: true, liquidation: true });
    await later({ ETH: 3100 }); expect(told).toEqual([]);
    await later({ ETH: 3000 }); await later({ ETH: 2940 }); expect(told).toHaveLength(1); expect(told[0]!.body).toContain("from its estimated liquidation");
    await later({ ETH: 3900 }); await later({ ETH: 3950 }); expect(told).toHaveLength(2); expect(told[1]!.body).toContain("reached its target");
    expect(told.every((t) => t.u === uid.Tobi)).toBe(true);
  });
  it("fires a price alert once, only for its owner", async () => {
    expect((await req("Tobi", "POST", "/api/hl/alerts", { coin: "BTC", price: 110_000 })).json().alerts).toMatchObject([{ direction: "above", target: 110_000 }]);
    const id = (await req("Tobi", "GET", "/api/hl/markets/BTC")).json().alerts[0].id;
    await req("Ada", "DELETE", `/api/hl/alerts/${id}`);
    await later({ BTC: 111_000 }); await later({ BTC: 112_000 });
    expect(told).toHaveLength(1); expect(told[0]).toMatchObject({ u: uid.Tobi });
  });
  it("lists markets with how many calls your chats have, and keeps going when Hyperliquid is down", async () => {
    await says("Ada", "Long ETH 5x");
    const m = (await req("Tobi", "GET", "/api/hl/markets")).json().markets;
    expect(m.map((x: any) => [x.coin, x.calls])).toEqual([["BTC", 0], ["ETH", 1], ["SOL", 0]]); expect(m[1].openInterestUsd).toBe(3_420_000); expect(m[1].change24hPct).toBeCloseTo(10);
    expect((await req("Tobi", "GET", `/api/hl/markets/ETH?frame=7d&chat=${chat}`)).json()).toMatchObject({ market: { coin: "ETH" }, calls: [{ side: "long" }], chart: [{ price: 3400 }, { price: 3420 }] });
    down = true; clock += 30_000; expect((await req("Tobi", "GET", "/api/hl/markets")).statusCode).toBe(200);
    clock += 10 * 60_000; expect((await req("Tobi", "GET", "/api/hl/markets")).statusCode).toBe(502); // too old to call it the price now
    expect((await req("nobody", "GET", "/api/hl/markets")).statusCode).toBe(401);
    expect((await req("Tobi", "GET", "/api/hl/markets/..%2F")).statusCode).toBe(400);
  });
  it("shows someone their own positions, warns them, and shares only when they say so", async () => {
    await db.query("INSERT INTO wallets (user_id, network, address, signed_message, signature) VALUES ($1,'base',$2,'m','s'), ($1,'ethereum',$2,'m','s')", [uid.Ada, EVM]);
    account = { marginSummary: { accountValue: "4180.5" }, assetPositions: [{ position: { coin: "ETH", szi: "0.6", entryPx: "3420", positionValue: "2052", unrealizedPnl: "12", returnOnEquity: "0.03", liquidationPx: "2792", marginUsed: "410", leverage: { type: "isolated", value: 5 }, cumFunding: { sinceOpen: "0.8" } } }] };
    await later({}); expect(looked).toEqual([]); // nobody opened it, so the address was never sent anywhere
    const r = (await req("Ada", "GET", "/api/hl/positions")).json();
    expect(r).toMatchObject({ prefs: { warn: true, share: false }, accounts: [{ address: EVM, account: { valueUsd: 4180.5, positions: [{ coin: "ETH", side: "long", leverage: 5, sizeUsd: 2052, liquidation: 2792, fundingUsd: 0.8 }] } }] });
    expect((await req("Tobi", "GET", "/api/hl/positions")).json().accounts).toEqual([]);
    expect(await perps.shared(uid.Ada!)).toEqual([]);
    await later({ ETH: 2900 }); await later({ ETH: 2890 }); expect(told).toHaveLength(1); expect(told[0]!.body).toContain("Your ETH long");
    await req("Ada", "PUT", "/api/hl/prefs", { share: true, warn: false });
    const s = await perps.shared(uid.Ada!); expect(s).toEqual([{ asset: "ETH", side: "long", leverage: 5, pnlPct: 3, venue: "Hyperliquid" }]); expect(JSON.stringify(s)).not.toContain(EVM);
    mode = "unifiedAccount"; (hl as any).kept.clear();
    expect((await req("Ada", "GET", "/api/hl/positions")).json().accounts[0].account).toMatchObject({ valueUsd: null, shared: true });
  });
  it("never lets a perp or a HyperEVM coin be copied", async () => {
    await says("Ada", "Long ETH 5x"); const ref = "p" + (await list())[0].id;
    expect((await req("Tobi", "PUT", `/api/conversations/${chat}/copy`, { ref, ...COPY_DEFAULTS, networks: ["hyperevm"] })).statusCode).toBe(400);
    expect((await req("Tobi", "PUT", `/api/conversations/${chat}/copy`, { ref, ...COPY_DEFAULTS, what: "calls" })).statusCode).toBe(200);
    expect((await app.copies!.onCall(ref)).size).toBe(0);
    expect((await db.query("SELECT 1 FROM copies")).rowCount).toBe(0);
  });
  it("has no route that could place, change or close a trade", () => {
    expect(app.printRoutes({ commonPrefix: false }).split("\n").filter((l) => /api\/hl\/.*(open|close|order|execute|trade|leverage|withdraw)/.test(l))).toEqual([]);
  });

  it("opens Morpho leverage on Ethereum only when switched on, with a 0x key", async () => {
    const chains = { read: async () => [0n, 0n], balance: async () => 0n } as any;
    const made = (env: Record<string, string>) => buildApp({ config: loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test", ...env }), db, sync: new WalletSync(db, { background() { return this; } } as any, quiet, async () => {}), wa: null, calls, hyper: perps, evm: { wallets: { chains } as any, swaps: null } as any });
    const off = await made({ MORPHO_TRADES: "off", ZEROEX_API_KEY: "k" }), noKey = await made({ MORPHO_TRADES: "on" }), all = await made({ ZEROEX_API_KEY: "k" }), t = await made({ MORPHO_TRADES: "0x" + "1".repeat(40), ZEROEX_API_KEY: "k" });
    const hit = (a: typeof t, name: string, path: string) => a.inject({ method: "GET", url: path, headers: { cookie: cookies[name]! } });
    expect(await Promise.all([off, noKey, all, t].map(async (a) => (await a.inject("/healthz")).json().morphoTrades))).toEqual(["off", "missing ZEROEX_API_KEY", "on", "testers"]);
    expect(await Promise.all([[off, "Ada"], [noKey, "Ada"], [all, "Ada"], [all, "Tobi"], [t, "Ada"]].map(async ([a, n]) => (await hit(a as typeof t, n as string, "/api/me")).json().morphoTrades))).toEqual([false, false, true, true, false]);
    expect((await hit(off, "Ada", "/api/morpho/markets")).statusCode).toBe(503);
    expect((await hit(t, "Tobi", "/api/morpho/markets")).statusCode).toBe(403);
    expect((await all.inject("/api/morpho/markets")).statusCode).toBe(401);
    expect(String((await all.inject("/")).headers["content-security-policy"])).toContain("https://polymarket.com");
    // Every Morpho route builds or reads. Nothing on the server signs or sends.
    expect(all.printRoutes({ commonPrefix: false }).split("\n").filter((l) => /api\/morpho\/.*(sign|send|execute|submit)/.test(l))).toEqual([]);
    await Promise.all([off, noKey, all, t].map((a) => a.close()));
  });

  it("lets only the accounts being tried out trade, after a location and the risks", async () => {
    const ada = (await db.query("SELECT address FROM wallets WHERE user_id = $1", [uid.Ada])).rows[0].address, chains = { read: async () => [214_600_000n, 0n], balance: async () => 5n } as any;
    const made = (v: string) => buildApp({ config: loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test", HYPERLIQUID_TRADES: v }), db, sync: new WalletSync(db, { background() { return this; } } as any, quiet, async () => {}), wa: null, calls, hyper: perps, evm: { wallets: { chains } as any, swaps: null } as any });
    const t = await made(ada), off = await made("off"), all = await made("on");
    const hit = (a: typeof t, name: string, method: "GET" | "PUT", path: string, payload?: object) => a.inject({ method, url: path, headers: { cookie: cookies[name]! }, ...(payload ? { payload } : {}) });
    expect((await all.inject("/healthz")).json().hyperliquidTrades).toBe("on");
    for (const name of ["Ada", "Tobi"]) expect((await hit(all, name, "GET", "/api/me")).json().hlTrades).toBe(true);
    expect((await all.inject("/api/hl/access")).statusCode).toBe(401);
    await all.close();
    expect([(await hit(t, "Ada", "GET", "/api/me")).json().hlTrades, (await hit(t, "Tobi", "GET", "/api/me")).json().hlTrades, (await hit(off, "Ada", "GET", "/api/me")).json().hlTrades]).toEqual([true, false, false]);
    expect((await hit(t, "Tobi", "GET", "/api/hl/access")).statusCode).toBe(503); expect((await hit(off, "Ada", "GET", "/api/hl/access")).statusCode).toBe(503);
    expect((await t.inject("/healthz")).json().hyperliquidTrades).toBe("testers"); expect((await off.inject("/assets/hyperliquid.js")).statusCode).toBe(404);
    expect((await t.inject("/assets/hyperliquid.js")).statusCode).toBe(200); expect(String((await t.inject("/")).headers["content-security-policy"])).toContain("https://api.hyperliquid.xyz"); expect(String((await off.inject("/")).headers["content-security-policy"])).not.toContain("api.hyperliquid.xyz");
    const put = (b: object) => hit(t, "Ada", "PUT", "/api/hl/access", b);
    expect((await put({ country: "NG", closed: false })).statusCode).toBe(400); // the risks first
    expect((await put({ country: "US", closed: false, notice: 1 })).statusCode).toBe(403); // whatever the browser says
    expect((await hit(t, "Ada", "GET", "/api/hl/access")).json().trade).toEqual({ agreed: false, notice: 1, country: "US", closed: true });
    expect((await put({ country: "NG", closed: false, notice: 1 })).json().trade).toEqual({ agreed: true, notice: 1, country: "NG", closed: false });
    expect((await put({ country: "CA", closed: true })).statusCode).toBe(403);
    expect((await hit(t, "Ada", "GET", "/api/hl/access")).json().trade).toMatchObject({ agreed: true, closed: true });
    // Someone else's wallet is never looked up.
    expect((await hit(t, "Ada", "GET", "/api/hl/funds?address=" + EVM)).statusCode).toBe(400);
    await db.query("INSERT INTO wallets (user_id, network, address, signed_message, signature) VALUES ($1,'evm',$2,'m','s')", [uid.Ada, EVM]);
    expect((await hit(t, "Ada", "GET", "/api/hl/funds?address=" + EVM)).json().funds.base).toEqual({ usdc: "214600000", allowed: "0", gas: true });
    await t.close(); await off.close();
  });
});
