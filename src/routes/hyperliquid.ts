import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { nearPct, type PerpCall, type PerpCalls } from "../perps/calls.js";
import { FRAMES, HyperError, moved, type Frame, type PerpMarket } from "../perps/hyperliquid.js";
import { readPerps, sensible } from "../perps/read-call.js";

const ID = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER), COIN = z.string().regex(/^[A-Za-z0-9]{1,16}$/), PRICE = z.number().positive().max(1e9);
const PIN = z.object({ chat: ID, coin: COIN, side: z.enum(["long", "short"]), leverage: z.number().min(1).max(200).nullable(), entry: PRICE.nullable(), target: PRICE.nullable(), stop: PRICE.nullable() }).strict();
const PER_MINUTE = 60;

/** Hyperliquid: prices, shared perp calls and view-only positions. There is no route that trades. */
export async function registerHyperliquidRoutes(app: FastifyInstance, ctx: { db: Db; perps: PerpCalls | null; requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null }) {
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
  app.put("/api/hl/prefs", route(async (uid, p, req, reply) => {
    const b = z.object({ warn: z.boolean().optional(), share: z.boolean().optional() }).strict().safeParse(req.body);
    return b.success ? { prefs: await p.setPrefs(uid, b.data) } : bad(reply);
  }));
}
