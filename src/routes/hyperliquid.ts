import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { call, type Chains, NATIVE } from "../evm/chain.js";
import { nearPct, type PerpCall, type PerpCalls } from "../perps/calls.js";
import { FRAMES, HyperError, moved, type Frame, type PerpMarket } from "../perps/hyperliquid.js";
import { readPerps, sensible } from "../perps/read-call.js";

const ID = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER), COIN = z.string().regex(/^[A-Za-z0-9]{1,16}$/), PRICE = z.number().positive().max(1e9);
const PIN = z.object({ chat: ID, coin: COIN, side: z.enum(["long", "short"]), leverage: z.number().min(1).max(200).nullable(), entry: PRICE.nullable(), target: PRICE.nullable(), stop: PRICE.nullable() }).strict();
const PER_MINUTE = 60;

/** Which version of the risks people accept before trading. Raise it when the text changes. */
export const HL_NOTICE = 1;
/** Closed whatever a browser says: Hyperliquid's terms (1.6) leave these out. Parts of Canada and Ukraine are checked in the browser, by region. */
const HL_CLOSED = new Set(["US", "PR", "GU", "VI", "AS", "MP", "UM", "CU", "IR", "KP", "SY", "MM", "RU", "BY"]);
/** Where USDC can come from, and the contract that takes it there. The same list is in src/web/hyperliquid.js, which builds the transactions. */
export const HL_PAY = { base: ["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", "0x28b5a0e9c621a5badaa536219b3a228c8168cf5d"], ethereum: ["0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", "0x28b5a0e9c621a5badaa536219b3a228c8168cf5d"], hyperevm: ["0xb88339cb7199b77e23db6e890353e22632ba630f", "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24"] } as const;

/**
 * Hyperliquid: prices, shared perp calls, positions, and who has agreed to trade. There is no route that trades:
 * orders, balances, the trading key and the location check stay in the person's own browser (src/web/hyperliquid.js).
 */
export async function registerHyperliquidRoutes(app: FastifyInstance, ctx: { db: Db; perps: PerpCalls | null; requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null; chains?: Chains | null; mayTrade?: (req: FastifyRequest, uid: number) => Promise<boolean> }) {
  const { db } = ctx, asked = new Map<number, number[]>();
  /** Signed in, not too fast, and with a server that has Hyperliquid on. Anything it can't do is said in plain words. */
  const route = (work: (uid: number, p: PerpCalls, req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => async (req: FastifyRequest, reply: FastifyReply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.perps) return reply.code(503).send({ error: "Hyperliquid is off on this server" });
    const t = Date.now(), recent = (asked.get(uid) ?? []).filter((x) => x > t - 60_000);
    if (recent.length >= PER_MINUTE) return reply.code(429).send({ error: "Too many requests, wait a few seconds" });
    recent.push(t); asked.set(uid, recent);
    reply.header("Cache-Control", "no-store");
    try { return await work(uid, ctx.perps, req, reply); }
    catch (e) { if (e instanceof HyperError) return reply.code(e.status).send({ error: e.message }); throw e; }
  };
  const bad = (reply: FastifyReply, error = "Bad request") => reply.code(400).send({ error });
  const follows = async (uid: number, chat: number) => (await db.query("SELECT 1 FROM follows WHERE user_id = $1 AND conversation_id = $2", [uid, chat])).rows.length > 0;
  /** A call as the screen shows it. The live list has a fresher price than the saved one. */
  const shape = (c: PerpCall, m: PerpMarket | null) => {
    const price = c.endedAt ? c.endPrice : m?.price ?? c.price;
    return { ...c, price, movePct: c.entry != null && price != null ? moved(c.side, c.entry, price) : null, funding: m?.funding ?? null, maxLeverage: m?.maxLeverage ?? null,
      nearPct: c.liquidation != null ? nearPct(c.entry ?? c.wanted!, c.liquidation) : null };
  };
  const shapeAll = async (p: PerpCalls, list: PerpCall[]) => {
    const live = list.length ? await p.hl.markets().catch(() => [] as PerpMarket[]) : [];
    return list.map((c) => shape(c, live.find((m) => m.coin === c.coin) ?? null));
  };
  const one = async (uid: number, p: PerpCalls, req: FastifyRequest) => { const id = ID.safeParse((req.params as { id?: string }).id); return id.success ? (await p.list(uid, { id: id.data }))[0] ?? null : null; };

  const trader = (work: (uid: number, req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => route(async (uid, _p, req, reply) => (await ctx.mayTrade?.(req, uid)) ? work(uid, req, reply) : reply.code(503).send({ error: "Trading on Hyperliquid isn't open here yet" }));
  const trade = async (uid: number) => { const r = (await db.query<{ notice: number | null; country: string | null; closed: boolean }>("SELECT notice, country, closed FROM hl_trading WHERE user_id = $1", [uid])).rows[0]; return { trade: { agreed: r?.notice === HL_NOTICE, notice: HL_NOTICE, country: r?.country ?? null, closed: r?.closed ?? false } }; };
  app.get("/api/hl/access", trader((uid) => trade(uid)));
  // What their own browser was told about where they are, and the risks accepted. Closing trades and taking money out never ask for this.
  app.put("/api/hl/access", trader(async (uid, req, reply) => {
    const b = z.object({ country: z.string().regex(/^[A-Z]{2}$/), closed: z.boolean(), notice: z.number().int().optional() }).strict().safeParse(req.body);
    if (!b.success) return bad(reply);
    const { country, notice } = b.data, closed = b.data.closed || HL_CLOSED.has(country);
    if (!closed && notice !== HL_NOTICE) return bad(reply, "Read and accept the risks first");
    await db.query("INSERT INTO hl_trading (user_id, country, closed, notice, agreed) VALUES ($1,$2,$3,$4::int,CASE WHEN $4::int IS NULL THEN NULL ELSE now() END) ON CONFLICT (user_id) DO UPDATE SET country = excluded.country, closed = excluded.closed, notice = coalesce(excluded.notice, hl_trading.notice), agreed = coalesce(excluded.agreed, hl_trading.agreed)", [uid, country, closed, closed ? null : HL_NOTICE]);
    return closed ? reply.code(403).send({ error: "Hyperliquid isn't open where you are", closed: true }) : trade(uid);
  }));
  /** Public facts about the person's own wallet: USDC it holds, how much of it may be moved, and coins for network fees. */
  app.get("/api/hl/funds", trader(async (uid, req, reply) => {
    const a = z.object({ address: z.string().regex(/^0x[0-9a-f]{40}$/) }).safeParse(req.query);
    if (!a.success || !ctx.chains) return bad(reply);
    const who = a.data.address, chains = ctx.chains;
    if (!(await db.query("SELECT 1 FROM wallets WHERE user_id = $1 AND network = 'evm' AND lower(address) = $2", [uid, who])).rows.length) return bad(reply, "Add that wallet to Maces first");
    const read = async (n: keyof typeof HL_PAY) => { const [usdc, to] = HL_PAY[n]; try { const [[has, may], gas] = await Promise.all([chains.read(n, [{ to: usdc, data: call.balanceOf(who) }, { to: usdc, data: call.allowance(who, to) }]), chains.balance(n, NATIVE, who)]); return [n, has == null || may == null ? null : { usdc: String(has), allowed: String(may), gas: gas > 0n }] as const; } catch { return [n, null] as const; } };
    return { funds: Object.fromEntries(await Promise.all((Object.keys(HL_PAY) as (keyof typeof HL_PAY)[]).map(read))) };
  }));

  app.get("/api/hl/markets", route(async (uid, p) => {
    const [markets, counts] = await Promise.all([p.hl.markets(), p.counts(uid)]);
    return { markets: markets.map((m) => ({ ...m, calls: counts[m.coin] ?? 0 })) };
  }));
  app.get("/api/hl/markets/:coin", route(async (uid, p, req, reply) => {
    const q = z.object({ coin: COIN, frame: z.enum(Object.keys(FRAMES) as [Frame, ...Frame[]]).default("24h"), chat: ID.optional() }).safeParse({ ...(req.params as object), ...(req.query as object) });
    if (!q.success) return bad(reply);
    const market = await p.hl.market(q.data.coin);
    if (!market) return reply.code(404).send({ error: "Hyperliquid doesn't list that coin" });
    const [chart, calls, alerts] = await Promise.all([p.hl.chart(market.coin, q.data.frame).catch(() => []), p.list(uid, { coin: market.coin, chat: q.data.chat ?? null, limit: 20 }), p.alerts(uid, market.coin)]);
    return { market, chart, calls: calls.map((c) => shape(c, market)), alerts };
  }));
  app.get("/api/hl/calls", route(async (uid, p, req, reply) => {
    const q = z.object({ chat: ID.optional() }).safeParse(req.query);
    if (!q.success) return bad(reply);
    return { calls: await shapeAll(p, await p.list(uid, q.data.chat ? { chat: q.data.chat } : { mine: true })) };
  }));
  app.get("/api/hl/calls/:id", route(async (uid, p, req, reply) => {
    const c = await one(uid, p, req);
    if (!c) return reply.code(404).send({ error: "That call isn't here any more" });
    const [shaped] = await shapeAll(p, [c]), chat = (await db.query("SELECT title FROM conversations WHERE id = $1", [c.chat])).rows[0]?.title ?? "Chat";
    return { call: shaped, chat, real: await p.real({ ...c, price: shaped!.price }) };
  }));
  // Fills in the form from a message. The text is read here and goes nowhere else.
  app.post("/api/hl/read", route(async (_uid, p, req, reply) => {
    const b = z.object({ text: z.string().max(4000) }).strict().safeParse(req.body);
    if (!b.success) return bad(reply);
    const markets = await p.hl.markets(), idea = readPerps(b.data.text, markets, true)[0], m = idea && markets.find((x) => x.coin === idea.coin);
    return { idea: m ? sensible(idea, m.price) : null };
  }));
  app.post("/api/hl/calls", route(async (uid, p, req, reply) => {
    const b = PIN.safeParse(req.body);
    if (!b.success) return bad(reply, "Check the numbers");
    const { chat, ...call } = b.data;
    if (!(await follows(uid, chat))) return reply.code(404).send({ error: "Chat not found" });
    if ((await db.query("SELECT count(*)::int AS n FROM perp_calls WHERE pinned_by = $1 AND called_at > now() - interval '1 hour'", [uid])).rows[0].n >= 10) return reply.code(429).send({ error: "You pinned 10 calls in the last hour. Wait a bit." });
    return { id: await p.pin(uid, chat, call) };
  }));
  app.delete("/api/hl/calls/:id", route(async (uid, p, req, reply) => {
    const id = ID.safeParse((req.params as { id?: string }).id);
    return id.success && (await p.unpin(uid, id.data)) ? { ok: true } : reply.code(404).send({ error: "You can only unpin your own calls" });
  }));
  app.put("/api/hl/calls/:id/watch", route(async (uid, p, req, reply) => {
    const b = z.object({ levels: z.boolean(), liquidation: z.boolean() }).strict().safeParse(req.body), c = await one(uid, p, req);
    if (!b.success) return bad(reply);
    if (!c) return reply.code(404).send({ error: "That call isn't here any more" });
    if (c.endedAt && (b.data.levels || b.data.liquidation)) return reply.code(409).send({ error: "That call has ended" });
    await p.watch(uid, c, b.data);
    return { ok: true };
  }));
  app.post("/api/hl/alerts", route(async (uid, p, req, reply) => {
    const b = z.object({ coin: COIN, price: PRICE }).strict().safeParse(req.body);
    if (!b.success) return bad(reply, "Enter a price");
    await p.addAlert(uid, b.data.coin, b.data.price);
    return { alerts: await p.alerts(uid, b.data.coin) };
  }));
  app.delete("/api/hl/alerts/:id", route(async (uid, p, req, reply) => {
    const id = ID.safeParse((req.params as { id?: string }).id);
    if (!id.success) return bad(reply);
    await p.removeAlert(uid, id.data);
    return { ok: true };
  }));
  app.get("/api/hl/positions", route(async (uid, p) => ({ accounts: await p.positions(uid), prefs: await p.prefs(uid) })));
  app.get("/api/hl/prefs", route(async (uid, p) => ({ prefs: await p.prefs(uid) })));
  app.put("/api/hl/prefs", route(async (uid, p, req, reply) => {
    const b = z.object({ warn: z.boolean().optional(), share: z.boolean().optional() }).strict().safeParse(req.body);
    return b.success ? { prefs: await p.setPrefs(uid, b.data) } : bad(reply);
  }));
}
