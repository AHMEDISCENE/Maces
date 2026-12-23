import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { chainOn } from "../calls/evm.js";
import type { Db } from "../db/pool.js";
import { credit } from "../market/credit.js";
import { parseNetworks } from "../market/networks.js";
import { EXPLORE_WINDOWS } from "../market/service.js";
import type { SocialService } from "../social/service.js";

/** Following callers, coins your chats talk about, what you missed, and the weekly recap. */
export async function registerSocialRoutes(app: FastifyInstance, ctx: { db: Db; social: SocialService; requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null }) {
  const { db, social } = ctx;
  const id = z.object({ id: z.coerce.number().int().positive() });
  const ref = z.string().regex(/^[sep]\d{1,18}$/);
  /** The signed-in person and the chat, only if they follow it. Otherwise the reply is already sent. */
  async function chat(req: FastifyRequest, reply: FastifyReply): Promise<{ uid: number; chat: number } | null> {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return null;
    const p = id.safeParse(req.params);
    if (!p.success) { void reply.code(400).send({ error: "Bad id" }); return null; }
    const { rows } = await db.query("SELECT 1 FROM follows WHERE user_id = $1 AND conversation_id = $2", [uid, p.data.id]);
    if (!rows.length) { void reply.code(404).send({ error: "Chat not found" }); return null; }
    return { uid, chat: p.data.id };
  }

  app.get<{ Params: { id: string }; Querystring: { ref?: string } }>("/api/conversations/:id/caller", async (req, reply) => {
    const c = await chat(req, reply); if (!c) return;
    const r = ref.safeParse(req.query.ref);
    const who = r.success ? await social.callerOf(c.chat, r.data) : null;
    if (!who) return reply.code(404).send({ error: "That caller isn't in this chat any more" });
    return { sharesTrades: await social.canSeeTrades(c.uid, who.userId, c.chat) };
  });
  app.put("/api/conversations/:id/caller", async (req, reply) => {
    const c = await chat(req, reply); if (!c) return;
    const b = z.object({ ref, calls: z.boolean(), trades: z.boolean(), everywhere: z.boolean() }).strict().safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Check the settings" });
    const who = await social.callerOf(c.chat, b.data.ref);
    if (!who) return reply.code(404).send({ error: "That caller isn't in this chat any more" });
    if (who.userId === c.uid) return reply.code(400).send({ error: "That's you" });
    if (b.data.trades && !(await social.canSeeTrades(c.uid, who.userId, c.chat))) return reply.code(403).send({ error: "They don't share trades with you in this chat" });
    const follow = await social.follow(c.uid, c.chat, who, { calls: b.data.calls, trades: b.data.trades, everywhere: b.data.everywhere });
    if (follow === "full") return reply.code(409).send({ error: "You can follow up to 100 callers" });
    return { follow };
  });
  app.put("/api/conversations/:id/caller-rules", async (req, reply) => {
    const c = await chat(req, reply); if (!c) return;
    const b = z.object({ top3: z.boolean(), sameCoin: z.boolean() }).partial().strict().safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Check the settings" });
    return { rules: await social.setRules(c.uid, c.chat, b.data) };
  });

  app.get<{ Querystring: { w?: string; chains?: string } }>("/api/market/chats", async (req, reply) => {
    const uid = ctx.requireUser(req, reply); if (uid == null) return;
    const w = EXPLORE_WINDOWS.find((x) => x === req.query.w) ?? "24h";
    return { ...(await social.chatTrends(uid, w, parseNetworks(req.query.chains, chainOn()))), w, attribution: credit() };
  });

  app.get<{ Params: { id: string }; Querystring: { since?: string } }>("/api/conversations/:id/away", async (req, reply) => {
    const c = await chat(req, reply); if (!c) return;
    const since = z.string().datetime().safeParse(req.query.since);
    if (!since.success) return reply.code(400).send({ error: "Bad date" });
    return { ...(await social.away(c.uid, c.chat, new Date(since.data))), attribution: credit() };
  });
  app.get<{ Params: { id: string }; Querystring: { week?: string } }>("/api/conversations/:id/recap", async (req, reply) => {
    const c = await chat(req, reply); if (!c) return;
    return { ...(await social.recap(c.uid, c.chat, req.query.week === "this" ? "this" : "last")), attribution: credit() };
  });
}
