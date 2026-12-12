import { chatAudience, pushTo } from "../lib/push.js";
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { reactionBody } from "../chats/reactions.js";
import { changed } from "../lib/live.js";
import { picFor } from "../lib/pics.js";
import { TransferError, Transfers } from "../pay/transfer.js";

/**
 * Send and request tokens inside a chat.
 *
 * The person receiving always decides which of their wallets gets the money; the sender never
 * sees or picks an address. A wallet switched to "can't receive" is never paid. With one
 * receiving wallet (or a default), a send goes straight there; with several, the receiver picks
 * one first ("choosing"), then the sender signs.
 */
interface Ctx {
  db: Db;
  transfers: Transfers | null;
  requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null;
  now?: () => number;
}

const MINT = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const AMOUNT = z.string().trim().regex(/^\d{1,15}(\.\d{1,12})?$/, "Type an amount like 20 or 0.5");
const HOLD_MS = 2 * 60_000;
const PER_MINUTE = 20;

interface Pay {
  id: number; kind: "send" | "request"; conversation_id: number; from_user_id: number | null; to_user_id: number | null;
  to_wallet_id: number | null; mint: string; symbol: string | null; decimals: number; amount: string; note: string | null;
  status: string; paid_amount: string | null; signature: string | null; error: string | null; created_at: Date; expires_at: Date;
}

/** "20.5" with 6 decimals to "20500000". Null when it has more decimals than the token. */
export function toBaseUnits(ui: string, decimals: number): bigint | null {
  const [w, f = ""] = ui.split(".");
  if (f.length > decimals) return null;
  return BigInt((w || "0") + f.padEnd(decimals, "0"));
}
export function fromBaseUnits(raw: string, decimals: number): string {
  const s = raw.padStart(decimals + 1, "0");
  const w = s.slice(0, s.length - decimals), f = s.slice(s.length - decimals).replace(/0+$/, "");
  return f ? `${w}.${f}` : w;
}

export async function registerPayRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, requireUser } = ctx;
  const now = ctx.now ?? Date.now;
  const perUser = new Map<number, number[]>();
  const held = new Map<string, { uid: number; payId: number; amount: string; fromWallet: string; moves: string[]; lastValid: number; minContextSlot: number; at: number }>();

  function limited(uid: number): boolean {
    const ago = now() - 60_000;
    const recent = (perUser.get(uid) ?? []).filter((t) => t > ago);
    if (recent.length >= PER_MINUTE) return true;
    recent.push(now()); perUser.set(uid, recent);
    return false;
  }
  function on(reply: FastifyReply): Transfers | null {
    if (!ctx.transfers) void reply.code(503).send({ error: "Sending tokens is not set up on this server" });
    return ctx.transfers;
  }
  async function follows(uid: number, conversationId: number): Promise<boolean> {
    return (await db.query("SELECT 1 FROM follows WHERE user_id = $1 AND conversation_id = $2", [uid, conversationId])).rows.length > 0;
  }
  async function receivingWallets(uid: number) {
    const { rows } = await db.query<{ id: number; address: string; label: string | null }>(
      "SELECT id::int AS id, address, label FROM wallets WHERE user_id = $1 AND network = 'solana' AND can_receive ORDER BY id", [uid]);
    return rows;
  }
  /** The wallet a send goes to without asking: the default if it can still receive, or the only one. */
  async function autoWallet(uid: number): Promise<{ id: number | null; count: number }> {
    const ws = await receivingWallets(uid);
    const d = await db.query<{ w: number | null }>("SELECT receive_wallet_id::int AS w FROM users WHERE id = $1", [uid]);
    const def = d.rows[0]?.w;
    if (def && ws.some((w) => w.id === def)) return { id: def, count: ws.length };
    return { id: ws.length === 1 ? ws[0]!.id : null, count: ws.length };
  }
  async function payerWallet(uid: number, walletId?: number) {
    const { rows } = await db.query<{ id: number; address: string }>(
      "SELECT id::int AS id, address FROM wallets WHERE user_id = $1 AND network = 'solana' AND ($2::bigint IS NULL OR id = $2) ORDER BY id LIMIT 1", [uid, walletId ?? null]);
    return rows[0] ?? null;
  }
  async function notePay(from: number, to: number[], conversationId: number, what: string) {
    const n = (await db.query<{ n: string | null }>("SELECT display_name AS n FROM users WHERE id = $1", [from])).rows[0]?.n || "Someone";
    pushTo(to, "payments", { title: "Maces payment", body: `${n} ${what}`, tag: `p${conversationId}`, url: `/?chat=${conversationId}` });
  }
  async function convoOf(id: number): Promise<number> {
    return Number((await db.query<{ c: string }>("SELECT conversation_id AS c FROM payments WHERE id = $1", [id])).rows[0]?.c ?? 0);
  }
  async function load(id: number): Promise<Pay | null> {
    return (await db.query<Pay>("SELECT * FROM payments WHERE id = $1", [id])).rows[0] ?? null;
  }
  async function setStatus(p: Pay, status: string, extra: { signature?: string | null; error?: string | null; to_wallet_id?: number; from_user_id?: number } = {}) {
    await db.query(
      `UPDATE payments SET status = $2, signature = COALESCE($3, signature), error = $4,
         to_wallet_id = COALESCE($5, to_wallet_id), from_user_id = COALESCE($6, from_user_id), updated_at = now() WHERE id = $1`,
      [p.id, status, extra.signature ?? null, extra.error ?? null, extra.to_wallet_id ?? null, extra.from_user_id ?? null]);
    changed(Number(p.conversation_id), "messages");
  }
  function fail(reply: FastifyReply, e: unknown) {
    if (e instanceof TransferError) return reply.code(e.status).send({ error: e.message });
    throw e;
  }
  const idParam = z.object({ id: z.coerce.number().int().positive() });
  const unavailableChat = (reply: FastifyReply) => reply.code(409).send({
    code: "payment_chat_unavailable", error: "This chat is no longer available for payments. Choose a chat you follow in Maces.",
  });

  // People in this chat who use Maces, and whether they can receive right now. No addresses.
  app.get<{ Querystring: { conversationId?: string } }>("/api/pay/people", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const c = z.coerce.number().int().positive().safeParse(req.query.conversationId);
    if (!c.success || !(await follows(uid, c.data))) return unavailableChat(reply);
    const { rows } = await db.query<{ id: number; name: string | null; avatar: string | null; jid: string | null; n: number }>(
      `SELECT DISTINCT ON (u.id) u.id::int AS id, COALESCE(u.display_name, cm.display_name, ci.display_name) AS name, u.avatar,
              COALESCE(ci.pn_jid, ci.lid_jid) AS jid,
              (SELECT count(*)::int FROM wallets w WHERE w.user_id = u.id AND w.network = 'solana' AND w.can_receive) AS n
         FROM follows f JOIN users u ON u.id = f.user_id
         LEFT JOIN chat_identities ci ON ci.user_id = u.id AND ci.platform = (SELECT platform FROM conversations WHERE id = f.conversation_id)
         LEFT JOIN conversation_members cm ON cm.conversation_id = f.conversation_id AND (cm.pn_jid = ci.pn_jid OR cm.lid_jid = ci.lid_jid)
        WHERE f.conversation_id = $1 AND u.id <> $2 ORDER BY u.id`, [c.data, uid]);
    // Nobody here: say why, if a member of this chat does use Maces (they don't follow it, or follow
    // another copy of it). Names only, never numbers or addresses.
    let missing: { name: string; why: "not_following" | "other_copy" }[] = [];
    if (!rows.length) {
      const { rows: m } = await db.query<{ id: number; name: string | null; other: string | null; ext: string }>(
        `SELECT DISTINCT ON (u.id) u.id::int AS id, COALESCE(u.display_name, cm.display_name) AS name, conv.external_id AS ext,
                (SELECT c2.external_id FROM follows f2 JOIN conversations c2 ON c2.id = f2.conversation_id
                   JOIN conversation_members m2 ON m2.conversation_id = c2.id
                   JOIN chat_identities me ON me.user_id = $2 AND me.platform = c2.platform AND (m2.pn_jid = me.pn_jid OR m2.lid_jid = me.lid_jid)
                  WHERE f2.user_id = u.id AND c2.kind = conv.kind AND c2.id <> conv.id AND (conv.kind = 'direct' OR c2.external_id = conv.external_id) LIMIT 1) AS other
           FROM conversations conv JOIN conversation_members cm ON cm.conversation_id = conv.id
           JOIN chat_identities ci ON ci.platform = conv.platform AND (cm.pn_jid = ci.pn_jid OR cm.lid_jid = ci.lid_jid)
           JOIN users u ON u.id = ci.user_id
          WHERE conv.id = $1 AND u.id <> $2 ORDER BY u.id`, [c.data, uid]);
      missing = m.map((r) => ({ name: r.name || "Maces user", why: r.other ? "other_copy" as const : "not_following" as const }));
      for (const r of m) if (r.other) req.log.warn({ conversation: c.data, here: r.ext, theirs: r.other }, "pay: the other person follows a different copy of this chat");
    }
    return { people: rows.map((r) => ({ userId: r.id, name: r.name || "Maces user", pic: picFor(r.avatar, r.jid), canReceive: r.n > 0 })), missing };
  });

  // Payments in a chat: every request, and sends you are part of.
  app.get<{ Querystring: { conversationId?: string } }>("/api/pay", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const c = z.coerce.number().int().positive().safeParse(req.query.conversationId);
    if (!c.success || !(await follows(uid, c.data))) return reply.code(404).send({ error: "Chat not found" });
    await db.query("UPDATE payments SET status = 'expired', updated_at = now() WHERE conversation_id = $1 AND status IN ('choosing','ready') AND expires_at < now()", [c.data]);
    const { rows } = await db.query<Pay & { from_name: string | null; to_name: string | null; pinned_until: Date | null; reactions: unknown[] }>(
      `SELECT p.*, fu.display_name AS from_name, tu.display_name AS to_name, pp.expires_at AS pinned_until,
              COALESCE(pr.reactions, '[]'::jsonb) AS reactions FROM payments p
         LEFT JOIN users fu ON fu.id = p.from_user_id LEFT JOIN users tu ON tu.id = p.to_user_id
         LEFT JOIN payment_pins pp ON pp.payment_id = p.id AND pp.user_id = $2 AND pp.expires_at > now()
         LEFT JOIN LATERAL (
           SELECT jsonb_agg(to_jsonb(g) ORDER BY g.e) AS reactions FROM (
             SELECT r.emoji AS e, count(*)::int AS n, bool_or(r.user_id = $2) AS mine,
                    array_agg(CASE WHEN r.user_id = $2 THEN 'You'
                                   WHEN r.user_id = p.from_user_id THEN COALESCE(fu.display_name, 'Someone')
                                   ELSE COALESCE(tu.display_name, 'Someone') END ORDER BY (r.user_id = $2) DESC) AS who
               FROM payment_reactions r
              WHERE r.payment_id = p.id AND p.status = 'paid' AND $2 IN (p.from_user_id, p.to_user_id)
                AND r.user_id IN (p.from_user_id, p.to_user_id)
              GROUP BY r.emoji
           ) g
         ) pr ON true
        WHERE p.conversation_id = $1 AND (p.kind = 'request' OR p.from_user_id = $2 OR p.to_user_id = $2)
        ORDER BY p.created_at DESC LIMIT 50`, [c.data, uid]);
    const mine = await receivingWallets(uid);
    const names = await db.query<{ id: number; label: string | null; address: string }>("SELECT id::int AS id, label, address FROM wallets WHERE user_id = $1", [uid]);
    const walletLabel = (id: number | null) => {
      const w = names.rows.find((x) => x.id === Number(id));
      return w ? `${w.label || "Wallet"} ··${w.address.slice(-4)}` : null;
    };
    return {
      payments: rows.map((p) => {
        const iReceive = Number(p.to_user_id) === uid, iPay = Number(p.from_user_id) === uid;
        return {
          id: Number(p.id), kind: p.kind, status: p.status, mint: p.mint, symbol: p.symbol, amount: fromBaseUnits(p.amount, p.decimals), note: p.note,
          paidAmount: p.paid_amount && (p.status === "sending" || p.status === "paid") ? fromBaseUnits(p.paid_amount, p.decimals) : null,
          fromUserId: p.from_user_id == null ? null : Number(p.from_user_id), toUserId: p.to_user_id == null ? null : Number(p.to_user_id),
          fromName: p.from_name, toName: p.to_name, iReceive, iPay, reactions: p.reactions,
          // Only the receiver ever sees their own wallet's name; nobody sees an address.
          toWallet: iReceive ? walletLabel(p.to_wallet_id) : null,
          choices: iReceive && p.status === "choosing" ? mine.map((w) => ({ id: w.id, label: `${w.label || "Wallet"} ··${w.address.slice(-4)}` })) : undefined,
          signature: p.status === "paid" || p.status === "sending" || p.status === "failed" ? p.signature : null,
          error: p.error, createdAt: p.created_at, expiresAt: p.expires_at, pinnedUntil: p.pinned_until,
        };
      }),
    };
  });

  // A sends to B. Goes straight to B's wallet if B has one receiving wallet or a default, otherwise B picks first.
  app.post("/api/pay/send", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = on(reply);
    if (!t) return;
    const b = z.object({ conversationId: z.number().int().positive(), toUserId: z.number().int().positive(), mint: MINT, symbol: z.string().max(16).optional(),
      amount: AMOUNT, note: z.string().trim().max(80).optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: b.error.issues[0]?.message || "Check the payment" });
    if (limited(uid)) return reply.code(429).send({ error: "Too many payments, wait a minute" });
    if (b.data.toUserId === uid) return reply.code(400).send({ error: "Pick someone else" });
    if (!(await follows(uid, b.data.conversationId)) || !(await follows(b.data.toUserId, b.data.conversationId))) return reply.code(404).send({ error: "That person isn't in this chat on Maces" });
    const dest = await autoWallet(b.data.toUserId);
    if (!dest.count) return reply.code(409).send({ error: "They aren't receiving payments right now" });
    try {
      const { decimals } = await t.mintInfo(b.data.mint);
      const raw = toBaseUnits(b.data.amount, decimals);
      if (!raw || raw <= 0n) return reply.code(400).send({ error: `This token allows up to ${decimals} decimals` });
      const { rows } = await db.query<{ id: number }>(
        `INSERT INTO payments (kind, conversation_id, from_user_id, to_user_id, to_wallet_id, mint, symbol, decimals, amount, note, status)
         VALUES ('send',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id::int AS id`,
        [b.data.conversationId, uid, b.data.toUserId, dest.id, b.data.mint, b.data.symbol ?? null, decimals, raw.toString(), b.data.note || null, dest.id ? "ready" : "choosing"]);
      changed(b.data.conversationId, "messages");
      void notePay(uid, [b.data.toUserId], b.data.conversationId, `is sending you ${b.data.amount} ${b.data.symbol ?? ""}`.trim());
      return { id: rows[0]!.id, status: dest.id ? "ready" : "choosing" };
    } catch (e) { return fail(reply, e); }
  });

  // B asks the chat for an amount, into a wallet B picks now.
  app.post("/api/pay/request", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = on(reply);
    if (!t) return;
    const b = z.object({ conversationId: z.number().int().positive(), walletId: z.number().int().positive(), mint: MINT, symbol: z.string().max(16).optional(),
      amount: AMOUNT, note: z.string().trim().max(80).optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: b.error.issues[0]?.message || "Check the request" });
    if (limited(uid)) return reply.code(429).send({ error: "Too many requests, wait a minute" });
    if (!(await follows(uid, b.data.conversationId))) return unavailableChat(reply);
    if (!(await receivingWallets(uid)).some((w) => w.id === b.data.walletId)) return reply.code(409).send({ error: "That wallet is switched off for receiving" });
    try {
      const { decimals } = await t.mintInfo(b.data.mint);
      const raw = toBaseUnits(b.data.amount, decimals);
      if (!raw || raw <= 0n) return reply.code(400).send({ error: `This token allows up to ${decimals} decimals` });
      const { rows } = await db.query<{ id: number }>(
        `INSERT INTO payments (kind, conversation_id, to_user_id, to_wallet_id, mint, symbol, decimals, amount, note, status)
         VALUES ('request',$1,$2,$3,$4,$5,$6,$7,$8,'ready') RETURNING id::int AS id`,
        [b.data.conversationId, uid, b.data.walletId, b.data.mint, b.data.symbol ?? null, decimals, raw.toString(), b.data.note || null]);
      changed(b.data.conversationId, "messages");
      void chatAudience(db, b.data.conversationId, { userId: uid }).then((who) => notePay(uid, who, b.data.conversationId, `requested ${b.data.amount} ${b.data.symbol ?? ""}`.trim())).catch(() => {});
      return { id: rows[0]!.id, status: "ready" };
    } catch (e) { return fail(reply, e); }
  });

  // The receiver picks which of their wallets gets a send.
  app.post<{ Params: { id: string } }>("/api/pay/:id/choose", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const id = idParam.safeParse(req.params);
    const b = z.object({ walletId: z.number().int().positive() }).safeParse(req.body);
    if (!id.success || !b.success) return reply.code(400).send({ error: "Pick a wallet" });
    const p = await load(id.data.id);
    if (!p || Number(p.to_user_id) !== uid) return reply.code(404).send({ error: "Payment not found" });
    if (p.status !== "choosing" || p.expires_at.getTime() < now()) return reply.code(409).send({ error: "This payment can't change any more" });
    if (!(await receivingWallets(uid)).some((w) => w.id === b.data.walletId)) return reply.code(409).send({ error: "That wallet is switched off for receiving" });
    await setStatus(p, "ready", { to_wallet_id: b.data.walletId });
    return { ok: true };
  });

  // Cancel (the payer of a send, or the person who asked) or decline (the receiver of a send).
  app.post<{ Params: { id: string } }>("/api/pay/:id/cancel", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const id = idParam.safeParse(req.params);
    if (!id.success) return reply.code(400).send({ error: "Bad id" });
    const p = await load(id.data.id);
    if (!p) return reply.code(404).send({ error: "Payment not found" });
    const payer = p.kind === "send" && Number(p.from_user_id) === uid, asker = Number(p.to_user_id) === uid;
    if (!payer && !asker) return reply.code(404).send({ error: "Payment not found" });
    if (p.status !== "choosing" && p.status !== "ready") return reply.code(409).send({ error: "This payment can't change any more" });
    await setStatus(p, p.kind === "send" && asker ? "declined" : "cancelled");
    return { ok: true };
  });

  // Payment cards are private Maces items. A reaction never goes to WhatsApp or Telegram.
  app.post<{ Params: { id: string } }>("/api/pay/:id/react", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const id = idParam.safeParse(req.params);
    const body = reactionBody.safeParse(req.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: "Pick an emoji" });
    const { rows } = await db.query<{ conversation_id: number }>(
      "SELECT p.conversation_id::int FROM payments p JOIN follows f ON f.conversation_id = p.conversation_id AND f.user_id = $2 WHERE p.id = $1 AND p.status = 'paid' AND $2 IN (p.from_user_id, p.to_user_id)",
      [id.data.id, uid],
    );
    if (!rows[0]) return reply.code(404).send({ error: "Payment not found" });
    if (body.data.emoji) await db.query(
      `INSERT INTO payment_reactions (payment_id, user_id, emoji) VALUES ($1, $2, $3)
       ON CONFLICT (payment_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji`, [id.data.id, uid, body.data.emoji],
    );
    else await db.query("DELETE FROM payment_reactions WHERE payment_id = $1 AND user_id = $2", [id.data.id, uid]);
    changed(rows[0].conversation_id, "messages");
    return { ok: true };
  });

  // Pin a payment card in the chat for yourself (days 0 unpins). Only someone who can see it can pin it.
  app.post<{ Params: { id: string } }>("/api/pay/:id/pin", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const id = idParam.safeParse(req.params);
    const b = z.object({ days: z.union([z.literal(0), z.literal(1), z.literal(7), z.literal(30)]) }).safeParse(req.body);
    if (!id.success || !b.success) return reply.code(400).send({ error: "Bad request" });
    const p = await load(id.data.id);
    const sees = p && (p.kind === "request" || Number(p.from_user_id) === uid || Number(p.to_user_id) === uid) && (await follows(uid, Number(p.conversation_id)));
    if (!p || !sees) return reply.code(404).send({ error: "Payment not found" });
    if (b.data.days === 0) await db.query("DELETE FROM payment_pins WHERE user_id = $1 AND payment_id = $2", [uid, p.id]);
    else await db.query(
      `INSERT INTO payment_pins (user_id, payment_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))
       ON CONFLICT (user_id, payment_id) DO UPDATE SET expires_at = EXCLUDED.expires_at, pinned_at = now()`, [uid, p.id, b.data.days]);
    return { ok: true };
  });

  // The payer gets the transaction to sign, from the wallet they pick.
  app.post<{ Params: { id: string } }>("/api/pay/:id/build", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = on(reply);
    if (!t) return;
    const id = idParam.safeParse(req.params);
    const b = z.object({ walletId: z.number().int().positive().optional(), amount: AMOUNT.optional(), preview: z.boolean().optional() }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "Bad request" });
    if (limited(uid)) return reply.code(429).send({ error: "Too many tries, wait a minute" });
    const p = await load(id.data.id);
    if (!p || !(await follows(uid, Number(p.conversation_id)))) return reply.code(404).send({ error: "Payment not found" });
    const mayPay = p.kind === "send" ? Number(p.from_user_id) === uid : Number(p.to_user_id) !== uid;
    if (!mayPay) return reply.code(403).send({ error: p.kind === "request" ? "You can't pay your own request" : "Only the sender can pay this" });
    if (p.status !== "ready" || p.expires_at.getTime() < now()) return reply.code(409).send({ error: p.status === "choosing" ? "Waiting for them to choose a wallet" : "This payment can't be paid any more" });
    // The receiving wallet must still be theirs and still switched on.
    const dest = (await db.query<{ address: string }>("SELECT address FROM wallets WHERE id = $1 AND user_id = $2 AND can_receive", [p.to_wallet_id, p.to_user_id])).rows[0];
    if (!dest) return reply.code(409).send({ error: "Their receiving wallet changed. Ask them to send a new request." });
    const from = await payerWallet(uid, b.data.walletId);
    if (!from) return reply.code(404).send({ error: "Link a Solana wallet first" });
    try {
      const requested = BigInt(p.amount);
      if ((b.data.amount || b.data.preview) && p.kind !== "request") return reply.code(400).send({ error: "Only a request can use a different payment amount." });
      const amount = b.data.amount == null ? requested : toBaseUnits(b.data.amount, p.decimals);
      if (amount == null || amount < requested || amount >= 2n ** 64n) {
        return reply.code(400).send({ error: "Enter at least the requested amount, within this token’s precision and transfer limit." });
      }
      if (p.kind === "request") {
        let available: bigint;
        try { available = await t.balance(from.address, p.mint); }
        catch (e) {
          if (e instanceof TransferError) throw e;
          throw new TransferError("Could not check the payer's wallet balance. Try again.", 502);
        }
        const shortfall = amount > available ? amount - available : 0n;
        const funding = { shortfall: String(shortfall), decimals: p.decimals, mint: p.mint, walletId: from.id };
        if (b.data.preview) return funding;
        if (shortfall) return reply.code(409).send({
          ...funding, code: "request_balance_shortfall", error: "This wallet is short of the requested token.",
        });
      }
      const built = await t.build({ from: from.address, to: dest.address, mint: p.mint, amount });
      for (const [k, h] of held) if (now() - h.at > HOLD_MS) held.delete(k);
      const hold = randomUUID();
      held.set(hold, { uid, payId: Number(p.id), amount: String(amount), fromWallet: from.address, moves: built.moves, lastValid: built.lastValidBlockHeight, minContextSlot: built.minContextSlot, at: now() });
      return { hold, tx: built.tx, wallet: from.address };
    } catch (e) { return fail(reply, e); }
  });

  // Sent only if it is the exact transaction Maces built for this person, once.
  app.post("/api/pay/execute", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = on(reply);
    if (!t) return;
    const b = z.object({ hold: z.string().uuid(), signedTransaction: z.string().min(40).max(4000).regex(/^[A-Za-z0-9+/=]+$/) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Missing the signed payment" });
    const h = held.get(b.data.hold);
    if (!h || h.uid !== uid || now() - h.at > HOLD_MS) return reply.code(409).send({ error: "This expired. Tap Pay again." });
    held.delete(b.data.hold);
    const chk = await t.checkSigned(b.data.signedTransaction, h.fromWallet, h.moves);
    if (!chk.ok) req.log.warn({ why: chk.why, programs: chk.programs }, "signed payment refused");
    if (!chk.ok) {
      const msg = `That is not the payment Maces built (${chk.why}). Nothing was sent.`;
      await db.query("UPDATE payments SET error = $2, updated_at = now() WHERE id = $1 AND status = 'ready'", [h.payId, msg]);
      changed(await convoOf(h.payId), "messages");
      return reply.code(400).send({ error: msg });
    }
    const p = await load(h.payId);
    if (!p) return reply.code(404).send({ error: "Payment not found" });
    // Claim it, so two people can't pay one request at the same time.
    const claim = await db.query("UPDATE payments SET status = 'sending', from_user_id = $2, paid_amount = CASE WHEN kind = 'request' THEN $3 ELSE NULL END, updated_at = now() WHERE id = $1 AND status = 'ready' AND expires_at > now()", [p.id, uid, h.amount]);
    if (!claim.rowCount) return reply.code(409).send({ error: "Someone already paid this, or it expired" });
    let signature: string;
    try { signature = await t.send(b.data.signedTransaction, h.minContextSlot); }
    catch (e) {
      // Kept on the card, so the reason doesn't vanish with the pop-up.
      const msg = e instanceof Error ? e.message : String(e);
      await db.query("UPDATE payments SET status = 'ready', paid_amount = NULL, error = $2, from_user_id = CASE WHEN kind = 'request' THEN NULL ELSE from_user_id END WHERE id = $1", [p.id, `Last try failed: ${msg.slice(0, 200)}`]);
      changed(Number(p.conversation_id), "messages");
      return fail(reply, e);
    }
    await setStatus(p, "sending", { signature });
    void t.confirm(signature, h.lastValid).then((r) => (r ? setStatus(p, r, r === "failed" ? { error: "Solana did not confirm it. Nothing left your wallet." } : {}) : undefined)).catch(() => {});
    return { signature, status: "sending" };
  });

  // Receiving settings: which of your wallets can be paid, and the default.
  app.put("/api/pay/receiving", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const b = z.object({ walletId: z.number().int().positive(), canReceive: z.boolean().optional(), isDefault: z.boolean().optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Bad request" });
    const own = await db.query("SELECT 1 FROM wallets WHERE id = $1 AND user_id = $2", [b.data.walletId, uid]);
    if (!own.rows.length) return reply.code(404).send({ error: "Wallet not found" });
    if (b.data.canReceive !== undefined) {
      await db.query("UPDATE wallets SET can_receive = $3 WHERE id = $1 AND user_id = $2", [b.data.walletId, uid, b.data.canReceive]);
      if (!b.data.canReceive) {
        await db.query("UPDATE users SET receive_wallet_id = NULL WHERE id = $1 AND receive_wallet_id = $2", [uid, b.data.walletId]);
        // Anything still waiting to be paid into it is stopped, so money never goes to a wallet you switched off.
        await db.query("UPDATE payments SET status = 'cancelled', error = 'Their receiving wallet changed', updated_at = now() WHERE to_wallet_id = $1 AND status = 'ready'", [b.data.walletId]);
      }
    }
    if (b.data.isDefault !== undefined) {
      const ok = await db.query("SELECT can_receive FROM wallets WHERE id = $1", [b.data.walletId]);
      if (b.data.isDefault && !ok.rows[0]?.can_receive) return reply.code(409).send({ error: "Switch receiving on for that wallet first" });
      await db.query(b.data.isDefault ? "UPDATE users SET receive_wallet_id = $2 WHERE id = $1" : "UPDATE users SET receive_wallet_id = NULL WHERE id = $1 AND receive_wallet_id = $2", [uid, b.data.walletId]);
    }
    return { ok: true };
  });
}
