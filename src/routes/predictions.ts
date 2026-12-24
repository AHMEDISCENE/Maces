import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { alike, lead, matchOf, PolyError, SPANS, TOPIC_KEYS, type PolyEvent, type Span } from "../predictions/polymarket.js";
import type { Predictions, Split } from "../predictions/service.js";
import type { SocialService } from "../social/service.js";

const ID = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER), MARKET = z.string().regex(/^\d{1,12}$/), TOPIC = z.enum(TOPIC_KEYS);
const PER_MINUTE = 60;

/** Prediction markets: public odds, and a record of what people said. Nothing here buys anything (see trading.ts), and there is no route that deletes a prediction. */
export async function registerPredictionRoutes(app: FastifyInstance, ctx: { db: Db; predictions: Predictions | null; social: SocialService | null; requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null }) {
  const { db } = ctx, asked = new Map<number, number[]>();
  const route = (work: (uid: number, p: Predictions, req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => async (req: FastifyRequest, reply: FastifyReply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.predictions) return reply.code(503).send({ error: "Predictions are off on this server" });
    const t = Date.now(), recent = (asked.get(uid) ?? []).filter((x) => x > t - 60_000);
    if (recent.length >= PER_MINUTE) return reply.code(429).send({ error: "Too many requests, wait a few seconds" });
    recent.push(t); asked.set(uid, recent);
    reply.header("Cache-Control", "no-store");
    try { return await work(uid, ctx.predictions, req, reply); }
    catch (e) { if (e instanceof PolyError) return reply.code(e.status).send({ error: e.message }); throw e; }
  };
  const bad = (reply: FastifyReply, error = "Bad request") => reply.code(400).send({ error });
  const follows = async (uid: number, chat: number) => (await db.query("SELECT 1 FROM follows WHERE user_id = $1 AND conversation_id = $2", [uid, chat])).rows.length > 0;
  /** A row in a list: the question, and the one choice worth showing. */
  const row = (e: PolyEvent, counts: Record<string, number>, splits: Record<string, Split>) => {
    const c = lead(e), one = e.choices.length === 1;
    return { event: e.id, slug: e.slug, market: c.id, a: c.a, b: c.b, title: one ? c.question : e.title, topic: e.topic, volume: e.volumeUsd, volume24h: e.volume24hUsd, ends: (e.exclusive ? e.ends : null) ?? c.ends ?? e.ends, starts: e.kickoff ?? null, league: e.league ?? null, choices: e.choices.length, label: c.a !== "Yes" ? c.a : one ? c.a : c.name ?? c.a, odds: c.odds, change24h: c.change24h, predicted: counts[e.id] ?? 0, split: splits[c.id] ?? null };
  };
  const rows = async (uid: number, p: Predictions, list: PolyEvent[]) => { const [counts, splits] = await Promise.all([p.counts(uid), p.splits(uid, null, list.map((e) => lead(e).id))]); return fold(list, list.map((e) => row(e, counts, splits))); };
  /** The same question for another day goes under the first one, so a list isn't five Bitcoin prices in a row. */
  const fold = <T extends object>(list: PolyEvent[], all: T[]) => {
    const first = new Map<string, T & { more: T[] }>(), out: (T & { more: T[] })[] = [];
    all.forEach((r, i) => { const k = alike(list[i]!), had = k && first.get(k); if (had) return void had.more.push(r); const x = { ...r, more: [] as T[] }; if (k) first.set(k, x); out.push(x); });
    return out;
  };

  app.get("/api/predictions/markets", route(async (uid, p, req, reply) => {
    const q = z.object({ sort: z.enum(["popular", "new", "ending"]).default("popular"), topic: TOPIC.optional() }).safeParse(req.query);
    if (!q.success) return bad(reply);
    const [list, prefs] = await Promise.all([p.poly.markets(q.data.sort, q.data.topic ?? null), p.prefs(uid)]);
    // Dozens of small matches open every hour; under New they only show when Sports is picked.
    return { markets: await rows(uid, p, list.filter((e) => q.data.topic || ((!e.topic || !prefs.hidden.includes(e.topic)) && (q.data.sort !== "new" || e.choices[0]!.a === "Yes"))).slice(0, 100)) };
  }));
  // Two teams side by side, for Trade. Someone who hid Sports doesn't get them.
  app.get("/api/predictions/matches", route(async (uid, p) => {
    const [list, prefs] = await Promise.all([p.poly.matches(), p.prefs(uid)]);
    return { matches: prefs.hidden.includes("sports") ? [] : list.slice(0, 12).map((e) => ({ event: e.id, title: e.title, volume: e.volumeUsd, ...matchOf(e)! })) };
  }));
  app.get("/api/predictions/mine", route(async (uid, p) => { const markets = await p.inChats(uid), splits = await p.splits(uid, null, markets.map((m) => m.market)); return { markets: markets.map((m) => ({ ...m, split: splits[m.market] ?? null })) }; }));
  app.get("/api/predictions/search", route(async (uid, p, req, reply) => {
    const q = z.object({ q: z.string().trim().min(2).max(80) }).safeParse(req.query);
    if (!q.success) return bad(reply);
    return { markets: await rows(uid, p, await p.poly.search(q.data.q)) };
  }));
  // Small charts for the full-width table: only for markets a list just showed.
  app.get("/api/predictions/sparks", route(async (_uid, p, req, reply) => {
    const q = z.object({ m: z.string().regex(/^\d{1,12}(,\d{1,12}){0,19}$/) }).safeParse(req.query);
    if (!q.success) return bad(reply);
    const got = await Promise.all(q.data.m.split(",").map(async (id) => { const c = p.poly.known.get(id), h = c ? await p.poly.history(c, "7d").catch(() => []) : [], step = Math.max(1, Math.floor(h.length / 28)); return [id, h.filter((_, i) => i % step === 0 || i === h.length - 1).map((x) => x.odds)] as const; }));
    return { sparks: Object.fromEntries(got) };
  }));
  app.get("/api/predictions/events/:id", route(async (uid, p, req, reply) => {
    const q = z.object({ id: MARKET, chat: ID.optional() }).safeParse({ ...(req.params as object), ...(req.query as object) });
    if (!q.success) return bad(reply);
    const e = await p.poly.event(q.data.id);
    if (!e) return reply.code(404).send({ error: "Polymarket doesn't have that market any more" });
    const ids = e.choices.map((c) => c.id), [splits, said] = await Promise.all([p.splits(uid, q.data.chat ?? null, ids), p.list(uid, { chat: q.data.chat ?? null, markets: ids })]);
    return { event: { id: e.id, title: e.title, topic: e.topic, volume: e.volumeUsd, ends: e.ends, match: matchOf(e), url: "https://polymarket.com/event/" + e.slug, choices: e.choices.map(({ token: _t, tokenB, condition: _c, starts: _s, ...c }) => ({ ...c, tradable: !!tokenB, split: splits[c.id] ?? null })) }, said };
  }));
  app.get("/api/predictions/events/:id/history", route(async (_uid, p, req, reply) => {
    const q = z.object({ id: MARKET, market: MARKET, span: z.enum(Object.keys(SPANS) as [Span, ...Span[]]).default("30d") }).safeParse({ ...(req.params as object), ...(req.query as object) });
    if (!q.success) return bad(reply);
    const c = (await p.poly.event(q.data.id))?.choices.find((x) => x.id === q.data.market);
    return c ? { points: await p.poly.history(c, q.data.span) } : reply.code(404).send({ error: "Polymarket doesn't have that market any more" });
  }));
  app.get("/api/predictions/events/:id/watch", route(async (uid, p, req, reply) => {
    const q = z.object({ id: MARKET, market: MARKET }).safeParse({ ...(req.params as object), ...(req.query as object) });
    if (!q.success) return bad(reply);
    const c = (await p.poly.event(q.data.id))?.choices.find((x) => x.id === q.data.market);
    return c ? { question: c.question, watch: await p.watching(uid, c.id) } : reply.code(404).send({ error: "Polymarket doesn't have that market any more" });
  }));
  app.put("/api/predictions/events/:id/watch", route(async (uid, p, req, reply) => {
    const q = z.object({ id: MARKET, market: MARKET, decided: z.boolean().optional(), moves: z.boolean().optional() }).strict().safeParse({ ...(req.body as object), ...(req.params as object) });
    if (!q.success) return bad(reply);
    const { id, market, ...patch } = q.data, watch = await p.watchMarket(uid, id, market, patch);
    return watch ? { watch } : reply.code(404).send({ error: "Polymarket doesn't have that market any more" });
  }));
  app.get("/api/predictions/chat/:id", route(async (uid, p, req, reply) => {
    const id = ID.safeParse((req.params as { id?: string }).id);
    return id.success && (await follows(uid, id.data)) ? { cards: await p.cards(uid, id.data) } : reply.code(404).send({ error: "Chat not found" });
  }));
  // The predictions pinned in a chat (or your own, across chats): the open ones, and decided ones for two days.
  app.get("/api/predictions/pinned", route(async (uid, p, req, reply) => {
    const q = z.object({ chat: ID.optional() }).safeParse(req.query);
    if (!q.success || (q.data.chat && !(await follows(uid, q.data.chat)))) return reply.code(404).send({ error: "Chat not found" });
    const rows = await p.list(uid, { chat: q.data.chat ?? null }), since = Date.now() - 2 * 86_400_000;
    return { pinned: rows.filter((x) => (q.data.chat || x.isYou) && (x.result == null || new Date(x.ends ?? 0).getTime() > since)).slice(0, 40) };
  }));
  app.get("/api/predictions/board/:id", route(async (uid, p, req, reply) => {
    const id = ID.safeParse((req.params as { id?: string }).id);
    return id.success && (await follows(uid, id.data)) ? { people: await p.board(uid, id.data) } : reply.code(404).send({ error: "Chat not found" });
  }));
  // The only way a prediction is ever made: someone tapped Predict.
  app.post("/api/predictions", route(async (uid, p, req, reply) => {
    const b = z.object({ chat: ID, event: MARKET, market: MARKET, side: z.enum(["a", "b"]), named: z.boolean(), tell: z.boolean() }).strict().safeParse(req.body);
    if (!b.success) return bad(reply);
    const { chat, ...w } = b.data;
    if (!(await follows(uid, chat))) return reply.code(404).send({ error: "Chat not found" });
    return { id: await p.predict(uid, chat, w) };
  }));
  app.get("/api/predictions/:id", route(async (uid, p, req, reply) => {
    const id = ID.safeParse((req.params as { id?: string }).id), x = id.success ? (await p.list(uid, { id: id.data }))[0] : null;
    if (!x) return reply.code(404).send({ error: "That prediction isn't here any more" });
    const [splits, said, watch, chat] = await Promise.all([p.splits(uid, x.chat, [x.market]), p.list(uid, { chat: x.chat, markets: [x.market] }), p.watching(uid, x.market), db.query("SELECT title FROM conversations WHERE id = $1", [x.chat])]);
    return { prediction: x, split: splits[x.market] ?? null, said, watch, chat: chat.rows[0]?.title ?? "Chat" };
  }));
  app.put("/api/predictions/:id/watch", route(async (uid, p, req, reply) => {
    const id = ID.safeParse((req.params as { id?: string }).id), b = z.object({ decided: z.boolean().optional(), moves: z.boolean().optional() }).strict().safeParse(req.body);
    if (!id.success || !b.success) return bad(reply);
    const x = (await p.list(uid, { id: id.data }))[0];
    if (!x) return reply.code(404).send({ error: "That prediction isn't here any more" });
    if (x.result != null) return reply.code(409).send({ error: "That one is already decided" });
    await p.watch(uid, x.market, b.data);
    return { watch: await p.watching(uid, x.market) };
  }));
  app.put("/api/predictions/:id/follow", route(async (uid, p, req, reply) => {
    const id = ID.safeParse((req.params as { id?: string }).id), b = z.object({ on: z.boolean() }).strict().safeParse(req.body);
    if (!id.success || !b.success) return bad(reply);
    const c = ctx.social ? await p.caller(uid, id.data) : null;
    if (!c) return reply.code(404).send({ error: "You can't follow that person here" });
    const now = (await ctx.social!.withFollows(uid, c.chat, [{ who: c.who }]))[0]!.follow, r = await ctx.social!.follow(uid, c.chat, c.who, { trades: now?.trades ?? false, everywhere: now?.everywhere ?? false, calls: b.data.on });
    return r === "full" ? reply.code(409).send({ error: "You follow as many callers as Maces allows" }) : { follow: !!r?.calls };
  }));
  app.post("/api/predictions/dismiss", route(async (uid, p, req, reply) => {
    const b = z.object({ message: ID }).strict().safeParse(req.body);
    return b.success && (await p.dismiss(uid, b.data.message)) ? { ok: true } : reply.code(404).send({ error: "That card isn't here any more" });
  }));
  app.get("/api/predictions/prefs", route(async (uid, p) => ({ prefs: await p.prefs(uid) })));
  app.put("/api/predictions/prefs", route(async (uid, p, req, reply) => {
    const b = z.object({ shown: z.boolean().optional(), suggest: z.boolean().optional(), hidden: z.array(TOPIC).max(6).optional() }).strict().safeParse(req.body);
    return b.success ? { prefs: await p.setPrefs(uid, b.data) } : bad(reply);
  }));
}
