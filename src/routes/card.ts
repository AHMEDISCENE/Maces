import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { CARD_COINS, CARD_COUNTRIES, CardError, type StripeOnramp } from "../onramp/stripe.js";

const HOUR = 3_600_000, OPENS_AN_HOUR = 10, LOOKS_A_MINUTE = 20;
/** Buy with card, into the person's own linked wallet only. */
export async function registerCardRoutes(app: FastifyInstance, ctx: { db: Db; card: StripeOnramp | null; requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null; judge: (req: FastifyRequest) => boolean }) {
  const made = new Map<string, { uid: number; at: number }>(), opens = new Map<number, number[]>(), looks = new Map<number, number[]>();
  const allow = (m: Map<number, number[]>, uid: number, span: number, max: number) => { const t = Date.now(), r = (m.get(uid) ?? []).filter((x) => x > t - span); m.set(uid, r); return r.length < max && !!r.push(t); };
  const route = (work: (uid: number, card: StripeOnramp, req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => async (req: FastifyRequest, reply: FastifyReply) => {
    const uid = ctx.requireUser(req, reply); if (uid == null) return;
    if (!ctx.card || ctx.judge(req)) return reply.code(503).send({ error: "Card payments aren't switched on for this server yet" });
    reply.header("Cache-Control", "no-store");
    try { return await work(uid, ctx.card, req, reply); } catch (e) { if (e instanceof CardError) return reply.code(e.status).send({ error: e.message }); throw e; }
  };
  app.get("/api/card", route(async (_uid, card) => ({ countries: CARD_COUNTRIES, test: card.test })));
  app.post("/api/card", route(async (uid, card, req, reply) => {
    const b = z.object({ walletId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), usd: z.number().min(5).max(2000) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Pick an amount from $5 to $2,000" });
    const w = (await ctx.db.query<{ address: string; network: string }>("SELECT address, network FROM wallets WHERE id = $1 AND user_id = $2 AND network IN ('solana','evm')", [b.data.walletId, uid])).rows[0];
    if (!w) return reply.code(404).send({ error: "Wallet not found" });
    if (!allow(opens, uid, HOUR, OPENS_AN_HOUR)) return reply.code(429).send({ error: "That's a lot of tries. Wait an hour, then try again." });
    const network = w.network === "solana" ? "solana" : "ethereum", s = await card.open({ network, address: w.address, usd: b.data.usd, ip: req.ip });
    for (const [k, v] of made) if (Date.now() - v.at > 24 * HOUR) made.delete(k);
    made.set(s.id, { uid, at: Date.now() });
    return { ...s, network, symbol: CARD_COINS[network].symbol, test: card.test };
  }));
  app.get<{ Params: { id: string } }>("/api/card/:id", route(async (uid, card, req, reply) => {
    const id = (req.params as { id: string }).id;
    if (made.get(id)?.uid !== uid) return reply.code(404).send({ error: "Payment not found" });
    if (!allow(looks, uid, 60_000, LOOKS_A_MINUTE)) return reply.code(429).send({ error: "Too many requests, wait a few seconds" });
    return card.status(id);
  }));
}
