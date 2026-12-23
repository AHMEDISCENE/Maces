import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { CopyError, type CopyService } from "../copy/service.js";
import type { Db } from "../db/pool.js";
import { ChainError } from "../evm/chain.js";
import { SwapError } from "../evm/kyber.js";
import { credit } from "../market/credit.js";
import { TRADE_NETWORKS } from "../market/networks.js";
import type { SocialService } from "../social/service.js";
import { JupiterError } from "../swap/jupiter.js";

const REF = z.string().regex(/^[se]\d{1,18}$/), ANY_REF = z.string().regex(/^[sep]\d{1,18}$/), ID = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const money = (min: number, max: number) => z.number().min(min).max(max).refine((v) => Number.isInteger(Math.round(v * 1e6) / 1e4), "two decimals");
export const COPY_BODY = z.object({
  mode: z.enum(["practice", "review"]), what: z.enum(["buys", "calls", "both"]), amountUsd: money(1, 10_000), dailyUsd: money(1, 100_000), maxOpen: z.number().int().min(1).max(20), copySells: z.boolean(),
  networks: z.array(z.enum(TRADE_NETWORKS)).min(1).max(4).transform((a) => [...new Set(a)]), skipRisky: z.boolean(), skipUnproven: z.boolean(), skipHeld: z.boolean(),
  minPoolUsd: z.number().min(0).max(1e9), maxMovePct: z.number().min(0.5).max(50), slippageBps: z.number().int().min(10).max(1000), staleMin: z.number().int().min(1).max(60),
}).strict();
const fits = [(b: { dailyUsd: number; amountUsd: number }) => b.dailyUsd >= b.amountUsd, { message: "Most in one day must be at least one trade" }] as const;
const START = COPY_BODY.extend({ ref: ANY_REF }).strict().refine(...fits), CHANGE = COPY_BODY.refine(...fits);
const PER_MINUTE = 30;

/** Copying a caller: their profile, your limits, offers to review and what came of them. */
export async function registerCopyRoutes(app: FastifyInstance, ctx: { db: Db; copy: CopyService; social: SocialService; requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null }) {
  const { db, copy, social } = ctx, { asked } = copy;
  const refuse = (reply: FastifyReply, e: unknown) => {
    if (e instanceof CopyError || e instanceof SwapError) return reply.code(e.status).send({ error: e.message });
    if (e instanceof JupiterError) return reply.code(502).send({ error: e.message });
    if (e instanceof ChainError) return reply.code(502).send({ error: e.message + ". Try again in a moment." });
    throw e;
  };
  /** Signed in, a good id, and not asking too fast. Otherwise the reply is already sent. */
  function begin(req: FastifyRequest, reply: FastifyReply, slow: "look" | "sign" | null = null): { uid: number; id: number } | null {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return null;
    const id = ID.safeParse((req.params as { id?: string }).id);
    if (!id.success) { void reply.code(400).send({ error: "Bad id" }); return null; }
    if (slow) {
      const t = Date.now(), recent = (asked.get(slow + uid) ?? []).filter((x) => x > t - 60_000);
      if (recent.length >= PER_MINUTE) { void reply.code(429).send({ error: "Too many requests, wait a few seconds" }); return null; }
      recent.push(t); asked.set(slow + uid, recent);
      reply.header("Cache-Control", "no-store");
    }
    return { uid, id: id.data };
  }
  const follows = async (uid: number, chat: number) => (await db.query("SELECT 1 FROM follows WHERE user_id = $1 AND conversation_id = $2", [uid, chat])).rows.length > 0;

  app.get<{ Params: { id: string }; Querystring: { ref?: string } }>("/api/conversations/:id/caller/profile", async (req, reply) => {
    const b = begin(req, reply, "look"); if (!b) return;
    const ref = ANY_REF.safeParse(req.query.ref);
    if (!(await follows(b.uid, b.id))) return reply.code(404).send({ error: "Chat not found" });
    const p = ref.success ? await copy.profile(b.uid, b.id, ref.data) : null;
    return p ? { ...p, attribution: credit() } : reply.code(404).send({ error: "That caller isn't in this chat any more" });
  });
  app.put("/api/conversations/:id/copy", async (req, reply) => {
    const b = begin(req, reply); if (!b) return;
    const s = START.safeParse(req.body);
    if (!s.success) return reply.code(400).send({ error: s.error.issues.find((i) => i.message.startsWith("Most"))?.message ?? "Check the amounts and limits" });
    if (!(await follows(b.uid, b.id))) return reply.code(404).send({ error: "Chat not found" });
    const { ref, ...settings } = s.data, who = await social.callerOf(b.id, ref);
    if (!who) return reply.code(404).send({ error: "That caller isn't in this chat any more" });
    if (who.userId === b.uid) return reply.code(400).send({ error: "That's you" });
    const name = (await db.query<{ n: string | null }>(`SELECT COALESCE((SELECT display_name FROM conversation_members m WHERE m.conversation_id = $1 AND ((m.pn_jid IS NOT NULL AND m.pn_jid = $2) OR (m.lid_jid IS NOT NULL AND m.lid_jid = $3)) LIMIT 1), (SELECT display_name FROM users WHERE id = $4)) AS n`, [b.id, who.pn, who.lid, who.userId])).rows[0]?.n ?? null;
    try { const r = await copy.save(b.uid, b.id, who, name, settings); return { id: r.id, active: r.active, ...settings }; } catch (e) { return refuse(reply, e); }
  });

  app.get("/api/copy", async (req, reply) => {
    const uid = ctx.requireUser(req, reply); if (uid == null) return;
    return { ...(await copy.overview(uid)), attribution: credit() };
  });
  app.put("/api/copy/pause", async (req, reply) => {
    const uid = ctx.requireUser(req, reply); if (uid == null) return;
    const b = z.object({ paused: z.boolean() }).strict().safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Check the settings" });
    await copy.pauseAll(uid, b.data.paused);
    return { paused: b.data.paused };
  });
  app.put("/api/copy/rules/:id", async (req, reply) => {
    const c = begin(req, reply); if (!c) return;
    const b = z.object({ active: z.boolean() }).strict().safeParse(req.body);
    if (!b.success) {
      const s = CHANGE.safeParse(req.body);
      if (!s.success) return reply.code(400).send({ error: s.error.issues.find((i) => i.message.startsWith("Most"))?.message ?? "Check the amounts and limits" });
      try { return (await copy.change(c.uid, c.id, s.data)) ? { ok: true } : reply.code(404).send({ error: "Not found" }); } catch (e) { return refuse(reply, e); }
    }
    return (await copy.setActive(c.uid, c.id, b.data.active)) ? { active: b.data.active } : reply.code(404).send({ error: "Not found" });
  });
  app.delete("/api/copy/rules/:id", async (req, reply) => {
    const c = begin(req, reply); if (!c) return;
    try { return (await copy.stop(c.uid, c.id)) ? { ok: true } : reply.code(404).send({ error: "Not found" }); } catch (e) { return refuse(reply, e); }
  });

  // An offer to buy, or a question about selling: look, say no, or sign.
  const SIGNED = z.object({ requestId: z.string().min(1).max(200), signedTransaction: z.string().min(40).max(8000).regex(/^[A-Za-z0-9+/=]+$/) }).strict();
  const HASH = z.string().transform((a) => a.toLowerCase()).pipe(z.string().regex(/^0x[0-9a-f]{64}$/));
  for (const [path, kind] of [["offers", "copy"], ["sales", "sale"]] as const) {
    app.post(`/api/copy/${path}/:id/review`, async (req, reply) => {
      const c = begin(req, reply, "look"); if (!c) return;
      const b = z.object({ walletId: z.number().int().positive().optional() }).strict().safeParse(req.body ?? {});
      if (!b.success) return reply.code(400).send({ error: "Bad wallet" });
      try { return kind === "copy" ? await copy.review(c.uid, c.id, b.data.walletId) : await copy.reviewSale(c.uid, c.id); } catch (e) { return refuse(reply, e); }
    });
    app.post(`/api/copy/${path}/:id/no`, async (req, reply) => {
      const c = begin(req, reply); if (!c) return;
      return { ok: kind === "copy" ? await copy.dismiss(c.uid, c.id) : await copy.keep(c.uid, c.id) };
    });
    app.post(`/api/copy/${path}/:id/execute`, async (req, reply) => {
      const c = begin(req, reply, "sign"); if (!c) return;
      const b = SIGNED.safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "Missing the signed swap" });
      try { return kind === "copy" ? await copy.execute(c.uid, c.id, b.data.requestId, b.data.signedTransaction) : await copy.executeSale(c.uid, c.id, b.data.requestId, b.data.signedTransaction); } catch (e) { return refuse(reply, e); }
    });
    app.post(`/api/copy/${path}/:id/next`, async (req, reply) => {
      const c = begin(req, reply, "sign"); if (!c) return;
      const b = z.object({ quoteId: z.string().uuid() }).strict().safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "Missing the quote" });
      try { return await copy.next(c.uid, kind, c.id, b.data.quoteId); } catch (e) { return refuse(reply, e); }
    });
    app.post(`/api/copy/${path}/:id/sent`, async (req, reply) => {
      const c = begin(req, reply); if (!c) return;
      const b = z.object({ swapId: z.string().uuid(), hash: HASH }).strict().safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "Missing the transaction" });
      return (await copy.sent(c.uid, kind, c.id, b.data.swapId, b.data.hash)) ? { ok: true } : reply.code(409).send({ error: "This swap was already recorded" });
    });
  }
}
