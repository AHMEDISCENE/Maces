import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import QRCode from "qrcode";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { ChainError, checksum } from "../evm/chain.js";
import { art, artPath, openArt, square } from "../nfts/art.js";
import { checkAddress, type NftSends } from "../nfts/send.js";
import type { Nfts, Row } from "../nfts/service.js";
import { picFor } from "../lib/pics.js";
import { NftError, type Piece, type PricedNet } from "../nfts/sources.js";

const ID = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER), NET = z.enum(["solana", "ethereum", "base"]), ANY = z.enum(["solana", "ethereum", "base", "sui"]);
const KEY = z.string().regex(/^(?:(?:os|cg):)?[A-Za-z0-9][\w.-]{0,90}$/), ITEM = z.string().regex(/^(?:0x[0-9a-f]{40}:\d{1,78}|0x[0-9a-f]{64}|[1-9A-HJ-NP-Za-km-z]{32,44})$/);
const PER_MINUTE = 60, ART_PER_MINUTE = 300;

export async function registerNftRoutes(app: FastifyInstance, ctx: { db: Db; nfts: Nfts | null; sends: NftSends | null; secret: string; requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null; judge: (req: FastifyRequest) => boolean }) {
  const { db } = ctx, asked = new Map<string, number[]>();
  const over = (k: string, max: number) => { const t = Date.now(), r = (asked.get(k) ?? []).filter((x) => x > t - 60_000); if (r.length >= max) return true; r.push(t); asked.set(k, r); if (asked.size > 5000) asked.clear(); return false; };
  const route = (work: (uid: number, n: Nfts, req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => async (req: FastifyRequest, reply: FastifyReply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.nfts) return reply.code(503).send({ error: "NFTs are off on this server" });
    if (over("a" + uid, PER_MINUTE)) return reply.code(429).send({ error: "Too many requests, wait a few seconds" });
    reply.header("Cache-Control", "no-store");
    try { return await work(uid, ctx.nfts, req, reply); }
    catch (e) { if (e instanceof NftError) return reply.code(e.status).send({ error: e.message }); if (e instanceof ChainError) return reply.code(502).send({ error: "The chain isn't answering right now. Try again in a moment." }); throw e; }
  };
  const bad = (reply: FastifyReply, error = "Bad request") => reply.code(400).send({ error });
  const follows = async (uid: number, chat: number) => (await db.query("SELECT 1 FROM follows WHERE user_id = $1 AND conversation_id = $2", [uid, chat])).rows.length > 0;
  // Pictures only ever leave as addresses inside Maces.
  const pic = (u: unknown) => artPath(ctx.secret, u);
  const out = <T extends { image: string | null; art?: string[] }>(c: T) => ({ ...c, image: pic(c.image), ...(c.art ? { art: c.art.map(pic).filter(Boolean) } : {}) });
  const nets = (s: string | undefined): PricedNet[] => { const want = (s ?? "").split(",").filter((x): x is PricedNet => NET.safeParse(x).success); return want.length ? want : ["solana", "ethereum", "base"]; };
  const NETS = z.string().max(80).optional();

  app.get("/api/nft-art", async (req, reply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    const q = z.object({ m: z.string().length(22), u: z.string().max(2100).regex(/^[\w-]+$/) }).safeParse(req.query), url = q.success ? openArt(ctx.secret, q.data.m, q.data.u) : null;
    if (!url) return reply.code(404).send({ error: "No picture" });
    if (over("p" + uid, ART_PER_MINUTE)) return reply.code(429).send({ error: "Too many pictures at once" });
    const got = await art(url);
    if (!got) return reply.code(404).header("Cache-Control", "private, max-age=600").send({ error: "No picture" });
    return reply.header("Content-Type", got.type).header("X-Content-Type-Options", "nosniff").header("Content-Security-Policy", "default-src 'none'; sandbox").header("Content-Disposition", "inline").header("Cache-Control", "private, max-age=604800, immutable").send(got.body);
  });

  app.get("/api/nfts/list", route(async (uid, n, req, reply) => {
    const q = z.object({ sort: z.enum(["volume", "up", "down", "mine"]).default("volume"), chains: NETS }).safeParse(req.query);
    return q.success ? { rows: (await n.list(uid, q.data.sort, nets(q.data.chains))).map(out) } : bad(reply);
  }));
  app.get("/api/nfts/search", route(async (uid, n, req, reply) => {
    const q = z.object({ q: z.string().trim().min(2).max(80), chains: NETS }).safeParse(req.query);
    return q.success ? { rows: (await n.search(uid, q.data.q, nets(q.data.chains))).map((r: any) => out(r)) } : bad(reply);
  }));
  const ref = (req: FastifyRequest) => z.object({ net: NET, key: KEY }).safeParse(req.params);
  const found = async (n: Nfts, req: FastifyRequest): Promise<Row> => { const p = ref(req); if (!p.success) throw new NftError("Bad request", 400); const c = await n.get(p.data.net, p.data.key); if (!c) throw new NftError("Maces can't find that collection", 404); return c; };
  app.get("/api/nfts/c/:net/:key", route(async (uid, n, req, reply) => {
    const q = z.object({ chat: ID.optional() }).safeParse(req.query);
    if (!q.success || (q.data.chat && !(await follows(uid, q.data.chat)))) return reply.code(404).send({ error: "Chat not found" });
    const c = await found(n, req), [checks, calls, watch] = await Promise.all([n.checks(c), n.calls(uid, { chat: q.data.chat ?? null, network: c.network, key: c.key, days: 90, limit: 20 }), n.watching(uid, c.network, c.key)]);
    return { collection: out(c), checks: checks.list, twin: checks.twin, calls: calls.map(out), watch };
  }));
  app.get("/api/nfts/c/:net/:key/history", route(async (_uid, n, req, reply) => {
    const q = z.object({ span: z.enum(["24h", "7d", "30d"]).default("30d") }).safeParse(req.query);
    return q.success ? n.history(await found(n, req), q.data.span) : bad(reply);
  }));
  const PRICE = z.number().positive().max(1e9).nullable().optional();
  app.put("/api/nfts/c/:net/:key/watch", route(async (uid, n, req, reply) => {
    const p = ref(req), b = z.object({ moves: z.boolean().optional(), sales: z.boolean().optional(), above: PRICE, below: PRICE }).strict().safeParse(req.body);
    return p.success && b.success ? { watch: await n.watch(uid, p.data.net, p.data.key, b.data) } : bad(reply);
  }));

  app.get("/api/nfts/chat/:id", route(async (uid, n, req, reply) => {
    const id = ID.safeParse((req.params as { id?: string }).id);
    return id.success && (await follows(uid, id.data)) ? { cards: (await n.cards(uid, id.data)).map(out), calls: (await n.calls(uid, { chat: id.data })).map(out) } : reply.code(404).send({ error: "Chat not found" });
  }));
  app.get("/api/nfts/calls", route(async (uid, n) => ({ calls: (await n.calls(uid, { own: true })).map(out) })));
  app.get("/api/nfts/board/:id", route(async (uid, n, req, reply) => {
    const id = ID.safeParse((req.params as { id?: string }).id);
    return id.success && (await follows(uid, id.data)) ? { people: await n.board(uid, id.data) } : reply.code(404).send({ error: "Chat not found" });
  }));
  // The only way an NFT call is ever made: someone tapped Pin.
  app.post("/api/nfts/calls", route(async (uid, n, req, reply) => {
    const b = z.object({ chat: ID, network: NET, key: KEY }).strict().safeParse(req.body);
    if (!b.success) return bad(reply);
    return (await follows(uid, b.data.chat)) ? { id: await n.call(uid, b.data.chat, b.data.network, b.data.key) } : reply.code(404).send({ error: "Chat not found" });
  }));
  app.post("/api/nfts/dismiss", route(async (uid, n, req, reply) => {
    const b = z.object({ message: ID }).strict().safeParse(req.body);
    return b.success && (await n.dismiss(uid, b.data.message)) ? { ok: true } : reply.code(404).send({ error: "That card isn't here any more" });
  }));

  // ---- Your own NFTs. Never for the read-only guest: these are the owner's wallets. ----
  const own = (work: Parameters<typeof route>[0]) => route(async (uid, n, req, reply) => (ctx.judge(req) ? reply.code(403).send({ error: "Not in the guest view" }) : work(uid, n, req, reply)));
  const mine = (p: Piece & { hidden?: boolean }) => ({ ...p, image: pic(p.image) });
  app.get("/api/nfts/mine", own(async (uid, n) => { const r = await n.mine(uid); return { ...r, groups: r.groups.map((g) => ({ ...g, c: g.c && out(g.c), pieces: g.pieces.map(mine) })), keys: n.src.keys }; }));
  app.put("/api/nfts/hidden", own(async (uid, n, req, reply) => {
    const b = z.object({ network: ANY, id: ITEM, hidden: z.boolean() }).strict().safeParse(req.body);
    if (!b.success) return bad(reply);
    await n.hide(uid, b.data.network + ":" + b.data.id, b.data.hidden); return { ok: true };
  }));
  app.put("/api/nfts/picture", own(async (uid, n, req, reply) => {
    const b = z.object({ network: ANY, id: ITEM }).strict().safeParse(req.body);
    if (!b.success) return bad(reply);
    const avatar = await n.picture(uid, b.data.network, b.data.id, async (url) => { const got = await art(url); return got && square(got.body); });
    return { avatar, pic: picFor(avatar, null) };
  }));
  app.get("/api/nfts/offer", own(async (uid, n, req, reply) => {
    const q = z.object({ network: ANY, id: ITEM }).safeParse(req.query), p = q.success ? await n.piece(uid, q.data.network, q.data.id) : null;
    return p ? { offer: await n.src.offer(p) } : reply.code(404).send({ error: "That NFT isn't in your wallets" });
  }));
  app.get("/api/nfts/sui", own(async (uid, n) => ({ wallets: (await n.wallets(uid)).filter((w) => w.network === "sui").map((w) => ({ id: w.id, address: w.address })) })));
  app.post("/api/nfts/sui", own(async (uid, n, req, reply) => {
    const b = z.object({ address: z.string().max(100) }).strict().safeParse(req.body);
    if (!b.success) return bad(reply);
    const address = checkAddress("sui", b.data.address); await n.addSui(uid, address); return { address };
  }));
  app.delete("/api/nfts/sui/:id", own(async (uid, n, req, reply) => { const id = ID.safeParse((req.params as { id?: string }).id); return id.success && (await n.dropSui(uid, id.data)) ? { ok: true } : reply.code(404).send({ error: "Not found" }); }));
  app.get("/api/nfts/receive", own(async (uid, n, req, reply) => {
    const q = z.object({ network: ANY, wallet: ID }).safeParse(req.query), w = q.success ? (await n.wallets(uid)).find((x) => x.network === q.data.network && x.id === q.data.wallet) : null;
    if (!w) return reply.code(404).send({ error: "That wallet isn't here any more" });
    const address = w.network === "ethereum" || w.network === "base" ? checksum(w.address) : w.address;
    return { address, qr: await QRCode.toDataURL(address, { margin: 1, width: 480 }) };
  }));
  const sends = (work: (uid: number, s: NftSends, n: Nfts, req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => own(async (uid, n, req, reply) => (ctx.sends ? work(uid, ctx.sends, n, req, reply) : reply.code(503).send({ error: "Sending NFTs is off on this server" })));
  app.post("/api/nfts/send", sends(async (uid, s, n, req, reply) => {
    const b = z.object({ network: ANY, id: ITEM, to: z.string().trim().min(20).max(100) }).strict().safeParse(req.body);
    if (!b.success) return bad(reply, "Paste the address it should go to");
    checkAddress(b.data.network, b.data.to);
    const p = await n.piece(uid, b.data.network, b.data.id);
    return p ? s.prepare(uid, p, b.data.to) : reply.code(404).send({ error: "That NFT isn't in your wallets any more" });
  }));
  app.post("/api/nfts/send/:id", sends(async (uid, s, _n, req, reply) => {
    const id = z.uuid().safeParse((req.params as { id?: string }).id), b = z.object({ signed: z.string().max(4000).optional(), hash: z.string().max(100).optional() }).strict().safeParse(req.body);
    return id.success && b.success ? s.sent(uid, id.data, b.data) : bad(reply);
  }));
  app.get("/api/nfts/send/:id", sends(async (uid, s, _n, req, reply) => { const id = z.uuid().safeParse((req.params as { id?: string }).id), r = id.success ? await s.status(uid, id.data) : null; return r ?? reply.code(404).send({ error: "Not found" }); }));
}
