import { splitKey } from "../evm/chain.js";
import { credit } from "../market/credit.js";
import { NETWORKS, PERPS } from "../market/networks.js";
import { pushTo } from "../lib/push.js";
import { picFor } from "../lib/pics.js";
import { hasMacesOpen, onChange, tabClosed, tabOpened } from "../lib/live.js";
import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import QRCode from "qrcode";
import { z } from "zod";
import { upgradePlan } from "../plans/plan.js";
import { changePct, type CallRow, type CallService } from "../calls/service.js";
import * as store from "../chats/store.js";
import type { Db } from "../db/pool.js";
import { hiddenFor, visibility } from "../sharing/permissions.js";
import type { SharingService } from "../sharing/service.js";
import type { WhatsAppManager } from "../whatsapp/manager.js";
import type { TelegramManager } from "../telegram/manager.js";
import { linkFor } from "../chats/link.js";
import type { SocialService } from "../social/service.js";
import type { JupiterPerps } from "../perps/jupiter-perps.js";
import { perpsSummary } from "./perps.js";
import type { PerpCalls } from "../perps/calls.js";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60_000;

interface Ctx {
  db: Db;
  sharing: SharingService;
  wa: WhatsAppManager | null;
  tg?: TelegramManager | null;
  calls: CallService | null;
  social: SocialService | null;
  /** Leveraged positions shown in shared portfolios, as percent and leverage only. */
  perps?: JupiterPerps | null;
  hyper?: PerpCalls | null;
  appOrigin: string;
  stillActive?: (req: FastifyRequest) => Promise<boolean>;
  requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null;
}

const idParam = z.object({ id: z.coerce.number().int().positive() });

export async function registerChatRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, sharing, requireUser } = ctx;

  // ---- Live updates: a server-sent event stream that says "chat N changed" ----
  // Only chats this person follows; the list is re-read every minute so new follows join in.
  app.get("/api/live", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    let follows = new Set<number>();
    const readFollows = async () => {
      const { rows } = await db.query<{ id: number }>("SELECT conversation_id::int AS id FROM follows WHERE user_id = $1", [uid]);
      follows = new Set(rows.map((r) => r.id));
    };
    await readFollows();
    reply.hijack();
    tabOpened(uid);
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    res.write("retry: 3000\n\n");
    const off = onChange((e) => { if (follows.has(e.c)) res.write(`data: ${JSON.stringify(e)}\n\n`); });
    // A comment every 20s keeps proxies from closing a quiet connection.
    const beat = setInterval(async () => {
      if (ctx.stillActive && !(await ctx.stillActive(req).catch(() => false))) {
        res.end("event: session-ended\ndata: {}\n\n");
        return;
      }
      res.write(": ping\n\n");
    }, 20_000);
    const refresh = setInterval(() => { readFollows().catch(() => {}); }, 60_000);
    req.raw.on("close", () => { off(); clearInterval(beat); clearInterval(refresh); tabClosed(uid); });
  });

  function waOr503(reply: FastifyReply): WhatsAppManager | null {
    if (!ctx.wa) void reply.code(503).send({ error: "WhatsApp is not configured on this server" });
    return ctx.wa;
  }
  async function followedOr404(userId: number, conversationId: number, reply: FastifyReply): Promise<boolean> {
    const { rows } = await db.query("SELECT 1 FROM follows WHERE user_id = $1 AND conversation_id = $2", [userId, conversationId]);
    if (!rows.length) {
      void reply.code(404).send({ error: "Chat not found" });
      return false;
    }
    return true;
  }

  // ---- WhatsApp connection ----
  app.post("/api/whatsapp/connect", async (req, reply) => {
    const uid = requireUser(req, reply);
    const wa = uid != null && waOr503(reply);
    if (uid == null || !wa) return;
    const body = z.object({ pairingPhone: z.union([z.literal(""), z.string().regex(/^\+?[0-9 ]{8,20}$/)]).optional() }).safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: "Phone number should be digits with country code, e.g. 2348012345678" });
    await wa.connect(uid, { pairingPhone: body.data.pairingPhone });
    const s = wa.status(uid);
    return { status: s.status };
  });

  app.get("/api/whatsapp/status", async (req, reply) => {
    const uid = requireUser(req, reply);
    const wa = uid != null && waOr503(reply);
    if (uid == null || !wa) return;
    const s = wa.status(uid);
    return { status: s.status, qrDataUrl: s.qr ? await QRCode.toDataURL(s.qr, { margin: 1, width: 280 }) : null, qrExpiresInMs: s.qrExpiresInMs, pairingCode: s.pairingCode };
  });

  app.post("/api/whatsapp/disconnect", async (req, reply) => {
    const uid = requireUser(req, reply);
    const wa = uid != null && waOr503(reply);
    if (uid == null || !wa) return;
    await wa.disconnect(uid);
    return { status: "logged_out" };
  });

  app.get("/api/whatsapp/chats", async (req, reply) => {
    const uid = requireUser(req, reply);
    const wa = uid != null && waOr503(reply);
    if (uid == null || !wa) return;
    const chats = await wa.listChats(uid);
    // Everything you follow is listed as followed, groups and direct chats alike, even when
    // WhatsApp has not sent that chat again since the last restart.
    const followed = await db.query<{ id: number; external_id: string; kind: string; title: string | null; member_count: number | null }>(
      `SELECT c.id::int AS id, c.external_id, c.kind, c.title, c.member_count FROM conversations c JOIN follows f ON f.conversation_id = c.id
       WHERE f.user_id = $1 AND c.platform = 'whatsapp'`,
      [uid],
    );
    const set = new Map(followed.rows.map((r) => [r.external_id, r.id]));
    const listed = new Set(chats.map((c) => c.jid));
    const extra = followed.rows.filter((r) => !listed.has(r.external_id)).map((r) => ({
      jid: r.external_id, kind: r.kind === "group" ? "group" : "direct", title: r.title || "+" + r.external_id.split("@")[0], memberCount: r.member_count, lastActiveAt: null,
    }));
    const all = [...chats, ...extra];
    // Direct chats show the name you saved them as (or the name they set), not just their number.
    const bare = (t: string | null | undefined) => !t || /^\+?[0-9 ]+$/.test(t);
    // A private id (@lid) is not a phone number: find the number behind it, then the saved name.
    const needy = all.filter((c) => c.kind === "direct" && (bare(c.title) || c.jid.endsWith("@lid")));
    const pnOf = new Map<string, string | null>();
    for (const c of needy) pnOf.set(c.jid, c.jid.endsWith("@lid") ? await wa.phoneIdFor(uid, c.jid).catch(() => null) : c.jid);
    const saved = needy.length ? await contactNames(uid, needy.flatMap((c) => [c.jid, pnOf.get(c.jid)])) : new Map<string, string>();
    for (const c of needy) {
      const pn = pnOf.get(c.jid) ?? null;
      const name = saved.get(c.jid) ?? (pn ? saved.get(pn) : undefined) ?? wa.nameOf(uid, c.jid) ?? (pn ? wa.nameOf(uid, pn) : null);
      if (name) c.title = name;
      else if (bare(c.title) || c.title === "+" + c.jid.split("@")[0]) c.title = pn && !pn.endsWith("@lid") ? "+" + pn.split("@")[0] : "Hidden number";
      if (pn && pn !== c.jid) (c as { phone?: string }).phone = pn.split("@")[0];
    }
    return { chats: all.map((c) => ({ ...c, followed: set.has(c.jid), conversationId: set.get(c.jid) ?? null })) };
  });

  // Find a WhatsApp chat by phone number (for direct chats WhatsApp has not listed yet).
  app.post("/api/whatsapp/lookup", async (req, reply) => {
    const uid = requireUser(req, reply);
    const wa = uid != null && waOr503(reply);
    if (uid == null || !wa) return;
    const body = z.object({ phone: z.string().regex(/^\+?[0-9 ()-]{7,24}$/) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Type the number with country code, e.g. 2348012345678" });
    const chat = await wa.lookupNumber(uid, body.data.phone);
    if (!chat) return reply.code(404).send({ error: "That number is not on WhatsApp" });
    return { chat };
  });

  app.post("/api/conversations/follow", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const body = z.object({ jids: z.array(z.string()).min(1).max(50) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Choose at least one chat" });
    // WhatsApp and Telegram chats can be followed together; each goes to its own app.
    const tgJids = body.data.jids.filter((j) => store.platformOf(j) === "telegram");
    const waJids = body.data.jids.filter((j) => store.platformOf(j) !== "telegram");
    if (tgJids.length && !ctx.tg) return reply.code(503).send({ error: "Telegram is not configured on this server" });
    const wa = waJids.length ? waOr503(reply) : null;
    if (waJids.length && !wa) return;
    const ids = [...(wa ? await wa.followChats(uid, waJids) : []), ...(tgJids.length ? await ctx.tg!.followChats(uid, tgJids) : [])];
    return { conversationIds: ids };
  });

  // ---- Telegram connection: the person's own account, like WhatsApp (QR, or phone number and code) ----
  function tgOr503(reply: FastifyReply): TelegramManager | null {
    if (!ctx.tg) void reply.code(503).send({ error: "Telegram is not configured on this server" });
    return ctx.tg ?? null;
  }
  app.post("/api/telegram/connect", async (req, reply) => {
    const uid = requireUser(req, reply);
    const tg = uid != null && tgOr503(reply);
    if (uid == null || !tg) return;
    const body = z.object({ phone: z.string().regex(/^\+?[0-9 ]{8,20}$/).optional() }).safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: "Phone number should be digits with country code, e.g. 2348012345678" });
    try { await tg.connect(uid, { phone: body.data.phone }); }
    catch (e) { req.log.warn({ macesEvent: "telegram connect failed" }); return reply.code(502).send({ error: "Telegram is not answering right now. Try again." }); }
    return { status: tg.status(uid).status };
  });

  app.get("/api/telegram/status", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.tg) return { status: "off" };
    const s = ctx.tg.status(uid);
    return { status: s.status, qrDataUrl: s.qr ? await QRCode.toDataURL(s.qr, { margin: 1, width: 280 }) : null, qrExpiresInMs: s.qrExpiresInMs, hint: s.hint, error: s.error };
  });

  /** The code Telegram sent, or the two-step password. Passed straight to Telegram, never stored or logged. */
  app.post("/api/telegram/answer", async (req, reply) => {
    const uid = requireUser(req, reply);
    const tg = uid != null && tgOr503(reply);
    if (uid == null || !tg) return;
    const body = z.object({ kind: z.enum(["code", "password"]), value: z.string().trim().min(1).max(256) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Type the code first" });
    if (!tg.answer(uid, body.data.kind, body.data.value)) return reply.code(409).send({ error: "Telegram is not waiting for that. Start again." });
    return { ok: true };
  });

  app.post("/api/telegram/disconnect", async (req, reply) => {
    const uid = requireUser(req, reply);
    const tg = uid != null && tgOr503(reply);
    if (uid == null || !tg) return;
    await tg.disconnect(uid);
    return { status: "logged_out" };
  });

  app.get("/api/telegram/chats", async (req, reply) => {
    const uid = requireUser(req, reply);
    const tg = uid != null && tgOr503(reply);
    if (uid == null || !tg) return;
    if (tg.status(uid).status !== "connected") return reply.code(409).send({ error: "Telegram is not linked. Link it first." });
    const chats = await tg.listChats(uid);
    const me = tg.status(uid).me?.pn ?? "";
    const followed = await db.query<{ id: number; external_id: string }>(
      `SELECT c.id::int AS id, c.external_id FROM conversations c JOIN follows f ON f.conversation_id = c.id
       WHERE f.user_id = $1 AND c.platform = 'telegram'`, [uid]);
    // Direct chats are stored under both people's ids ("a|b"); the picker lists the other person's id.
    const set = new Map(followed.rows.map((r) => [r.external_id.includes("|") ? r.external_id.split("|").find((x) => x !== me) ?? r.external_id : r.external_id, r.id]));
    return { chats: chats.map((c) => ({ ...c, followed: set.has(c.jid), conversationId: set.get(c.jid) ?? null })) };
  });

  app.delete<{ Params: { id: string } }>("/api/conversations/:id/follow", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    await store.unfollow(db, uid, p.data.id);
    return { ok: true };
  });

  // ---- Followed chats (left column) ----
  app.get("/api/conversations", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const { rows } = await db.query(
      `SELECT c.id::int AS id, c.kind, c.title, c.member_count, c.external_id, c.platform, f.ring_view, f.pinned_at, me.pn_jid AS my_pn,
         (SELECT ci2.user_id::int FROM conversation_members m2 JOIN chat_identities ci2 ON ci2.platform = c.platform
            AND ((m2.pn_jid IS NOT NULL AND ci2.pn_jid = m2.pn_jid) OR (m2.lid_jid IS NOT NULL AND ci2.lid_jid = m2.lid_jid))
            WHERE m2.conversation_id = c.id AND ci2.user_id <> $1 LIMIT 1) AS other_user,
         (SELECT COALESCE(contact_name($1, m.pn_jid, m.lid_jid), m.display_name) FROM conversation_members m
            LEFT JOIN chat_identities ci ON ci.user_id = $1 AND ci.platform = c.platform
            WHERE m.conversation_id = c.id AND m.pn_jid IS DISTINCT FROM ci.pn_jid LIMIT 1) AS other_name,
         (SELECT maces_avatar(m.pn_jid, m.lid_jid) FROM conversation_members m
            LEFT JOIN chat_identities ci ON ci.user_id = $1 AND ci.platform = c.platform
            WHERE m.conversation_id = c.id AND m.pn_jid IS DISTINCT FROM ci.pn_jid LIMIT 1) AS other_avatar,
         last.body AS last_body, last.kind AS last_kind, last.sent_at AS last_at, last.sender AS last_sender, last.mine AS last_mine,
         (SELECT count(*)::int FROM visible_messages($1) msg
            WHERE msg.conversation_id = c.id AND msg.sent_at > GREATEST(f.created_at, COALESCE(f.last_read_at, f.created_at))
              AND NOT ((msg.sender_pn IS NOT NULL AND msg.sender_pn = me.pn_jid) OR (msg.sender_lid IS NOT NULL AND msg.sender_lid = me.lid_jid))) AS unread,
         (SELECT CASE WHEN bool_or(k.risk_level_at_call = 'danger') THEN 'danger' WHEN bool_or(k.risk_level_at_call = 'caution') THEN 'caution' END
            FROM calls k WHERE k.conversation_id = c.id AND k.called_at > now() - interval '24 hours' AND k.unpinned_at IS NULL
              AND (k.expires_at IS NULL OR k.expires_at > now())) AS risk
       FROM conversations c JOIN follows f ON f.conversation_id = c.id
       LEFT JOIN chat_identities me ON me.user_id = $1 AND me.platform = c.platform
       LEFT JOIN LATERAL (
         SELECT msg.body, msg.kind, msg.sent_at, COALESCE(contact_name($1, msg.sender_pn, msg.sender_lid), mm.display_name, msg.sender_name) AS sender,
                ((msg.sender_pn IS NOT NULL AND msg.sender_pn = me.pn_jid) OR (msg.sender_lid IS NOT NULL AND msg.sender_lid = me.lid_jid)) AS mine
         FROM visible_messages($1) msg
         LEFT JOIN conversation_members mm ON mm.conversation_id = msg.conversation_id
           AND ((msg.sender_pn IS NOT NULL AND mm.pn_jid = msg.sender_pn) OR (msg.sender_lid IS NOT NULL AND mm.lid_jid = msg.sender_lid))
         WHERE msg.conversation_id = c.id AND msg.sent_at >= f.created_at
         ORDER BY msg.sent_at DESC LIMIT 1) last ON true
       WHERE f.user_id = $1 ORDER BY f.pinned_at ASC NULLS LAST, last.sent_at DESC NULLS LAST, c.title NULLS LAST`,
      [uid],
    );
    // A direct chat is stored under both people's numbers ("a|b"); the picture and online dot are the other person's.
    const otherJid = (r: { external_id: string | null; my_pn: string | null }) => {
      const parts = String(r.external_id ?? "").split("|").filter(Boolean);
      return parts.find((pn) => pn !== r.my_pn) ?? parts[0] ?? null;
    };
    const directJids = rows.filter((r) => r.kind === "direct").map((r) => otherJid(r)!).filter(Boolean);
    const waOnline = new Set<string>([
      ...(ctx.wa ? ctx.wa.onlineNow(uid, directJids.filter((j) => store.platformOf(j) === "whatsapp")) : []),
      ...(ctx.tg ? ctx.tg.onlineNow(uid, directJids.filter((j) => store.platformOf(j) === "telegram")) : []),
    ]);
    const callAvg = ctx.calls ? await ctx.calls.liveAverages(rows.map((r) => r.id)).catch(() => new Map<number, number>()) : new Map<number, number>();
    const out = [];
    for (const r of rows) {
      out.push({
        id: r.id,
        kind: r.kind,
        platform: r.platform,
        title: r.kind === "direct" ? (r.other_name ?? "Direct chat") : r.title,
        pic: r.kind === "direct" ? picFor(r.other_avatar, otherJid(r)) : picFor(null, r.external_id),
        memberCount: r.member_count,
        needsSharingDecision: await sharing.needsPrompt(uid, r.id),
        // For the chat list: the latest message (text only, trimmed), unread count and recent call risk.
        lastMessage: r.last_at
          ? { body: r.last_kind === "text" ? String(r.last_body).replace(/\s+/g, " ").slice(0, 90) : "Media message", sentAt: r.last_at, senderName: r.last_sender ?? null, isYou: !!r.last_mine }
          : null,
        unread: r.unread ?? 0,
        risk: r.risk ?? null,
        pinned: r.pinned_at != null,
        // Average result of this chat's live calls, for the ring on the chat's picture.
        ringOverride:r.ring_view,
        callsPct: callAvg.has(r.id) ? callAvg.get(r.id)!.toFixed(1) : null,
        // Direct chats only: the other person has Maces open, or WhatsApp says they are online.
        online: r.kind === "direct" && (hasMacesOpen(r.other_user) || waOnline.has(otherJid(r) ?? "")),
      });
    }
    return { conversations: out };
  });

  /** What this viewer saved these WhatsApp ids as in their phone. */
  async function contactNames(uid: number, jids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const list = [...new Set(jids.filter((j): j is string => !!j))];
    if (!list.length) return new Map();
    const { rows } = await db.query<{ jid: string; name: string }>("SELECT jid, name FROM wa_contact_names WHERE user_id = $1 AND jid = ANY($2::text[])", [uid, list]);
    return new Map(rows.map((r) => [r.jid, r.name]));
  }

  // ---- WhatsApp pictures: a copy per viewer, refreshed weekly ----
  // Only for chats you follow or that are in your own WhatsApp chat list (or yourself), and only as your own WhatsApp sees them.
  const WEEK = 7 * 24 * 60 * 60_000;
  const picLoads = new Map<string, Promise<unknown>>();
  app.get<{ Params: { jid: string } }>("/api/wa-pic/:jid", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    let jid = String(req.params.jid ?? "");
    // A direct chat's id holds both numbers ("a|b"): show the other person's picture.
    if (jid.includes("|")) {
      const parts = jid.split("|").filter(Boolean);
      const me = await db.query<{ pn_jid: string | null; lid_jid: string | null }>(
        "SELECT pn_jid, lid_jid FROM chat_identities WHERE user_id = $1", [uid]);
      const mine = new Set(me.rows.flatMap((r) => [r.pn_jid, r.lid_jid]).filter(Boolean));
      jid = parts.find((p) => !mine.has(p)) ?? parts[0] ?? "";
    }
    if (!/^[0-9a-zA-Z.:_-]{3,80}@(s\.whatsapp\.net|lid|g\.us)$|^-?[0-9]{3,24}@tgg?$/.test(jid)) return reply.code(400).send({ error: "Bad id" });
    const ok = await db.query(
      `SELECT 1 FROM follows f JOIN conversations c ON c.id = f.conversation_id
       WHERE f.user_id = $1 AND (c.external_id = $2 OR EXISTS (
         SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.id AND (m.pn_jid = $2 OR m.lid_jid = $2)))
       UNION ALL SELECT 1 FROM chat_identities ci WHERE ci.user_id = $1 AND (ci.pn_jid = $2 OR ci.lid_jid = $2)
       UNION ALL SELECT 1 FROM wa_known_chats k WHERE k.user_id = $1 AND k.jid = $2
       LIMIT 1`, [uid, jid]);
    // Chats in your own WhatsApp list (the Add chats picker) show their picture too, before you follow them.
    const link = linkFor(ctx.wa, ctx.tg, jid);
    if (!ok.rowCount && !link?.inChatList(uid, jid)) return reply.code(404).send({ error: "Not found" });
    const read = () => db.query<{ image: Buffer | null; mime: string | null; fetched_at: Date }>(
      "SELECT image, mime, fetched_at FROM wa_photos WHERE user_id = $1 AND jid = $2", [uid, jid]);
    let row = (await read()).rows[0];
    if ((!row || Date.now() - row.fetched_at.getTime() > WEEK) && link) {
      // One lookup per picture at a time; a cached copy is served at once while it refreshes.
      const key = uid + "|" + jid;
      let load = picLoads.get(key);
      if (!load) {
        load = link.profilePicture(uid, jid).then(async (got) => {
          if (got === undefined) return; // not available right now: keep what we have, try later
          await db.query(
            `INSERT INTO wa_photos (user_id, jid, image, mime, fetched_at) VALUES ($1,$2,$3,$4,now())
             ON CONFLICT (user_id, jid) DO UPDATE SET image = EXCLUDED.image, mime = EXCLUDED.mime, fetched_at = now()`,
            [uid, jid, got?.image ?? null, got?.mime ?? null]);
        }).catch(() => {}).finally(() => picLoads.delete(key));
        picLoads.set(key, load);
      }
      if (!row) { await load; row = (await read()).rows[0]; }
    }
    if (!row?.image) return reply.code(404).header("cache-control", "private, max-age=3600").send({ error: "No picture" });
    return reply.header("content-type", row.mime || "image/jpeg").header("x-content-type-options", "nosniff")
      .header("cache-control", "private, max-age=86400").header("content-security-policy", "default-src 'none'").send(row.image);
  });

  // ---- Pinned chats (up to 3) and personal folders ----
  app.post<{ Params: { id: string } }>("/api/conversations/:id/pin", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    const b = z.object({ pinned: z.boolean() }).safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send({ error: "Bad request" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    if (b.data.pinned) {
      const n = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM follows WHERE user_id = $1 AND pinned_at IS NOT NULL AND conversation_id <> $2", [uid, p.data.id]);
      if (n.rows[0]!.n >= 3) return reply.code(409).send({ error: "You can pin up to 3 chats. Unpin one first." });
    }
    await db.query("UPDATE follows SET pinned_at = CASE WHEN $3 THEN COALESCE(pinned_at, now()) END WHERE user_id = $1 AND conversation_id = $2", [uid, p.data.id, b.data.pinned]);
    return { ok: true };
  });

  const folderBody = z.object({ name: z.string().trim().min(1).max(24), chatIds: z.array(z.number().int().positive()).max(500).default([]), platform: z.enum(["whatsapp", "telegram"]).default("whatsapp") });
  async function folderOut(uid: number) {
    const { rows } = await db.query<{ id: number; name: string; platform: string; chat_ids: number[] | null }>(
      `SELECT f.id::int AS id, f.name, f.platform, array_agg(i.conversation_id::int) FILTER (WHERE i.conversation_id IS NOT NULL) AS chat_ids
       FROM chat_folders f LEFT JOIN chat_folder_items i ON i.folder_id = f.id
       WHERE f.user_id = $1 GROUP BY f.id ORDER BY f.position, f.id`, [uid]);
    return rows.map((r) => ({ id: r.id, name: r.name, platform: r.platform, chatIds: r.chat_ids ?? [] }));
  }
  async function setFolderChats(uid: number, folderId: number, chatIds: number[]) {
    await db.query("DELETE FROM chat_folder_items WHERE folder_id = $1", [folderId]);
    // Only chats this person follows, from the folder's own app, can go in their folders.
    if (chatIds.length) await db.query(
      `INSERT INTO chat_folder_items (folder_id, conversation_id)
       SELECT $1, f.conversation_id FROM follows f JOIN conversations c ON c.id = f.conversation_id
       JOIN chat_folders cf ON cf.id = $1 AND cf.platform = c.platform
       WHERE f.user_id = $2 AND f.conversation_id = ANY($3::bigint[]) ON CONFLICT DO NOTHING`,
      [folderId, uid, chatIds]);
  }
  app.get("/api/folders", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    return { folders: await folderOut(uid) };
  });
  app.post("/api/folders", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const b = folderBody.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Give the folder a name (up to 24 characters)" });
    const n = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM chat_folders WHERE user_id = $1 AND platform = $2", [uid, b.data.platform]);
    if (n.rows[0]!.n >= 10) return reply.code(409).send({ error: "Up to 10 folders" });
    const r = await db.query<{ id: number }>("INSERT INTO chat_folders (user_id, name, position, platform) VALUES ($1,$2,$3,$4) RETURNING id::int AS id", [uid, b.data.name, n.rows[0]!.n, b.data.platform]);
    await setFolderChats(uid, r.rows[0]!.id, b.data.chatIds);
    return { folders: await folderOut(uid), id: r.rows[0]!.id };
  });
  app.put<{ Params: { id: string } }>("/api/folders/:id", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    const b = folderBody.safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send({ error: "Give the folder a name (up to 24 characters)" });
    const r = await db.query("UPDATE chat_folders SET name = $3 WHERE id = $1 AND user_id = $2", [p.data.id, uid, b.data.name]);
    if (!r.rowCount) return reply.code(404).send({ error: "Folder not found" });
    await setFolderChats(uid, p.data.id, b.data.chatIds);
    return { folders: await folderOut(uid) };
  });
  app.delete<{ Params: { id: string } }>("/api/folders/:id", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    await db.query("DELETE FROM chat_folders WHERE id = $1 AND user_id = $2", [p.data.id, uid]);
    return { folders: await folderOut(uid) };
  });

  // ---- One chat: members and what this viewer may see of each ----
  app.get<{ Params: { id: string } }>("/api/conversations/:id", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const convo = (await sharing.conversation(p.data.id))!;
    const members = await sharing.members(p.data.id, uid);
    const rows = [];
    for (const m of members) {
      if (m.userId == null) {
        rows.push({ memberKey: m.memberKey, name: m.displayName, pic: m.pic ?? null, onMaces: false, isYou: false, visible: false, why: "not_on_maces" });
        continue;
      }
      const { vis, portfolio, wallets } = await sharing.portfolioFor(uid, m.userId, p.data.id);
      const isYou = m.userId === uid;
      rows.push({
        // Shared, but nothing to show yet: an empty wallet, or none switched on. Not the same as "not shared".
        empty: vis.visible && !portfolio ? (wallets && wallets.length ? "empty_wallet" : "no_wallet") : null,
        sharedHere: isYou ? await sharing.sharesHere(uid, p.data.id) : vis.visible,
        memberKey: m.memberKey,
        userId: m.userId,
        name: m.displayName,
        pic: m.pic ?? null,
        onMaces: true,
        isYou,
        visible: vis.visible,
        why: vis.visible ? null : vis.why,
        // Summary only; full holdings come from the member portfolio route.
        summary: portfolio
          ? {
              totalValueUsd: portfolio.totalValueUsd,
              unrealizedPnlPct: portfolio.unrealizedPnlPct,
              level: portfolio.level,
              summary: portfolio.summary,
              fetchedAt: portfolio.fetchedAt,
            }
          : null,
      });
    }
    return {
      id: convo.id,
      kind: convo.kind,
      title: convo.title,
      memberCount: convo.memberCount,
      sharingCount: rows.filter((r) => r.visible && !r.isYou).length + (rows.find((r) => r.isYou) ? 1 : 0),
      needsSharingDecision: await sharing.needsPrompt(uid, convo.id),
      members: rows,
      attribution: credit(),
    };
  });

  // Ask a member to share their portfolio here: they get a notification, and a past "Not now" asks again.
  const askedAt = new Map<string, number>();
  app.post<{ Params: { id: string; userId: string } }>("/api/conversations/:id/members/:userId/ask-share", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = z.object({ id: z.coerce.number().int().positive(), userId: z.coerce.number().int().positive() }).safeParse(req.params);
    if (!p.success || p.data.userId === uid) return reply.code(400).send({ error: "Bad request" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const members = await sharing.members(p.data.id);
    if (!members.some((m) => m.userId === uid) || !members.some((m) => m.userId === p.data.userId)) return reply.code(404).send({ error: "They aren't in this chat on Maces" });
    const key = `${uid}:${p.data.userId}:${p.data.id}`;
    if (Date.now() - (askedAt.get(key) ?? 0) < 12 * 3600_000) return reply.code(429).send({ error: "You already asked today" });
    const r = await sharing.reask(p.data.userId, p.data.id);
    if (r === "already") return { ok: true, already: true };
    askedAt.set(key, Date.now());
    if (r === "asked") {
      const me = (await db.query<{ n: string | null }>("SELECT display_name AS n FROM users WHERE id = $1", [uid])).rows[0]?.n || "Someone";
      const t = (await db.query<{ t: string | null }>("SELECT title AS t FROM conversations WHERE id = $1", [p.data.id])).rows[0]?.t || "your chat";
      pushTo([p.data.userId], "messages", { title: "Portfolio request", body: `${me} asked you to share your portfolio in ${t}`, tag: `share${p.data.id}`, url: `/?chat=${p.data.id}` });
    }
    // "stopped" answers the same as "asked": the asker isn't told someone chose to stop.
    return { ok: true };
  });

  app.get<{ Params: { id: string; userId: string } }>("/api/conversations/:id/members/:userId/portfolio", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = z.object({ id: z.coerce.number().int().positive(), userId: z.coerce.number().int().positive() }).safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const { vis, portfolio, wallets } = await sharing.portfolioFor(uid, p.data.userId, p.data.id);
    // Same answer whether the person does not exist or does not share: no probing.
    if (!vis.visible) return reply.code(403).send({ error: "Not shared with this chat" });
    if (!portfolio) return reply.code(404).send({ error: "No portfolio yet" });
    // Their open perps, if any: market, side, leverage and percent, never dollars. Waits 3 seconds at most.
    const addrs = (wallets ?? []).filter((w) => w.network === "solana").map((w) => w.address);
    const soon = <T>(p: Promise<T[]>) => Promise.race([p.catch(() => [] as T[]), new Promise<T[]>((r) => setTimeout(() => r([]), 3000).unref?.())]);
    // Hyperliquid only when they turned that on themselves: their address is public, so it is their choice.
    const [perps, hyper] = await Promise.all([soon(perpsSummary(ctx.perps ?? null, addrs)), soon(ctx.hyper?.shared(p.data.userId) ?? Promise.resolve([]))]);
    return { ...portfolio, perps: [...perps, ...hyper], attribution: credit() };
  });

  // Your own portfolio for the general Overview (not tied to a chat). Only you see this.
  app.get("/api/me/portfolio", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const portfolio = await sharing.myPortfolio(uid);
    return { portfolio, attribution: credit() };
  });

  // General Overview: your live calls in every chat you follow, each tagged with its chat.
  app.get("/api/me/calls", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.calls) return { calls: [], attribution: credit() };
    const mine = await ctx.calls.forCaller(uid);
    const byConvo = new Map<number, CallRow[]>();
    for (const c of mine) byConvo.set(c.conversationId, [...(byConvo.get(c.conversationId) ?? []), c]);
    const titles = await chatTitles(uid, [...byConvo.keys()]);
    const out = [];
    for (const [cid, calls] of byConvo) for (const c of await shapeCalls(uid, cid, calls)) out.push({ ...c, chat: { id: cid, title: titles.get(cid) ?? "Chat" } });
    out.sort((a, b) => new Date(b.calledAt).getTime() - new Date(a.calledAt).getTime());
    return { calls: out, attribution: credit() };
  });

  // Call history in every chat you follow: yours, ones you took, or friends', live and ended, by date.
  app.get<{ Querystring: { who?: string; from?: string; to?: string } }>("/api/me/call-history", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
    const q = z.object({ who: z.enum(["all", "mine", "taken", "friends"]).default("all"), from: day.optional(), to: day.optional() }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "Bad filter" });
    if (!ctx.calls) return { calls: [], attribution: credit() };
    const span = { who: q.data.who, from: q.data.from ? new Date(q.data.from + "T00:00:00Z") : null, to: q.data.to ? new Date(q.data.to + "T23:59:59Z") : null };
    const [rows, onChains, perps] = await Promise.all([ctx.calls.history(uid, span), ctx.calls.evmHistory(uid, span), ctx.calls.perpHistory(uid, span)]), evm = [...onChains, ...perps];
    const byConvo = new Map<number, CallRow[]>();
    for (const c of rows) byConvo.set(c.conversationId, [...(byConvo.get(c.conversationId) ?? []), c]);
    const titles = await chatTitles(uid, [...new Set([...byConvo.keys(), ...evm.map((c) => c.conversationId)])]);
    const out: ({ calledAt: Date } & Record<string, unknown>)[] = evm.map(({ conversationId, ...c }) => ({ ...c, chat: { id: conversationId, title: titles.get(conversationId) ?? "Chat" } }));
    for (const [cid, calls] of byConvo) for (const c of await shapeCalls(uid, cid, calls)) out.push({ ...c, chat: { id: cid, title: titles.get(cid) ?? "Chat" } });
    out.sort((a, b) => new Date(b.calledAt).getTime() - new Date(a.calledAt).getTime());
    return { calls: out, attribution: credit() };
  });

  // General Overview: your call record over 30 days, in total and per chat.
  app.get("/api/me/record", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.calls) return { total: null, byChat: [], days: 30 };
    const r = await ctx.calls.myRecord(uid, 30);
    const titles = await chatTitles(uid, r.byChat.map((x) => x.conversationId));
    return { total: r.total, byChat: r.byChat.map((x) => ({ ...x, title: titles.get(x.conversationId) ?? "Chat" })), days: 30, attribution: credit() };
  });

  /** Chat names as the viewer sees them: the group title, or the other person's saved name. */
  async function chatTitles(uid: number, ids: number[]): Promise<Map<number, string>> {
    if (!ids.length) return new Map();
    const { rows } = await db.query<{ id: number; title: string | null }>(
      `SELECT c.id::int AS id, CASE WHEN c.kind = 'direct' THEN
         (SELECT COALESCE(contact_name($1, m.pn_jid, m.lid_jid), m.display_name) FROM conversation_members m
            LEFT JOIN chat_identities ci ON ci.user_id = $1 AND ci.platform = c.platform
            WHERE m.conversation_id = c.id AND m.pn_jid IS DISTINCT FROM ci.pn_jid LIMIT 1) ELSE c.title END AS title
       FROM conversations c WHERE c.id = ANY($2)`, [uid, ids]);
    return new Map(rows.map((r) => [r.id, r.title ?? "Chat"]));
  }

  // ---- Messages: text only, since the viewer followed the chat ----
  // Calls: tokens posted in this chat, how they did since, and who followed them.
  // Who calls well here: results of every call in the last 30 days, by caller.
  app.get<{ Params: { id: string }; Querystring: { month?: string; network?: string } }>("/api/conversations/:id/scoreboard", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const month = req.query.month;
    if (month != null && !/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return reply.code(400).send({ error: "Pick a month like 2026-11" });
    if (!ctx.calls || !ctx.social) return { callers: [], days: 30, months: [] };
    // One ranking for every chain; `network` narrows it only when the viewer asks.
    const network = ([...NETWORKS, PERPS] as readonly string[]).includes(req.query.network ?? "") ? req.query.network! : null;
    const [board, months, rules] = await Promise.all([ctx.calls.scoreboard(p.data.id, uid, 30, month, network), ctx.calls.callMonths(p.data.id, network), ctx.social.rules(uid, p.data.id)]);
    return { callers: await ctx.social.withFollows(uid, p.data.id, board), rules, days: 30, month: month ?? null, months, attribution: credit() };
  });

  /** One chat's calls as the viewer sees them: prices now, and follows only where that person shares. */
  async function shapeCalls(uid: number, convoId: number, calls: CallRow[]) {
    const convo = (await sharing.conversation(convoId))!;
    const [prices, follows, members] = await Promise.all([
      ctx.calls!.currentPrices(calls.map((c) => c.tokenAddress)),
      ctx.calls!.followsFor(calls.map((c) => c.id)),
      sharing.members(convoId, uid),
    ]);
    const callerNames = await contactNames(uid, calls.flatMap((c) => [c.callerPn, c.callerLid]));
    const viewerIsMember = members.some((m) => m.userId === uid);
    const nameOf = new Map(members.filter((m) => m.userId != null).map((m) => [m.userId!, m.displayName]));

    // A follow is a member's trade: shown only under the same rules as their portfolio,
    // and never for a token they hid. Hidden follows are left out entirely, not counted.
    const canSee = new Map<number, { visible: boolean; hidden: Set<string> }>();
    async function seeable(ownerId: number, token: string): Promise<boolean> {
      if (ownerId === uid) return true;
      let v = canSee.get(ownerId);
      if (!v) {
        const facts = await sharing.ownerFacts(ownerId, convoId, members);
        const vis = visibility(facts, uid, viewerIsMember, { id: convo.id, memberCount: convo.memberCount });
        v = { visible: vis.visible, hidden: hiddenFor(await sharing.hiddenTokens(ownerId), convoId) };
        canSee.set(ownerId, v);
      }
      return v.visible && !v.hidden.has(token);
    }

    const out = [];
    for (const c of calls) {
      // An ended call is scored at its price when it ended, so its result can't drift afterwards.
      const ended = !!c.endedAt;
      const now = ended && c.priceAtEndUsd ? c.priceAtEndUsd : prices.get(c.tokenAddress) ?? null;
      const followers = [];
      for (const f of follows.filter((f) => f.callId === c.id)) {
        if (!(await seeable(f.userId, c.tokenAddress))) continue;
        followers.push({
          name: nameOf.get(f.userId) ?? null,
          isYou: f.userId === uid,
          followedAt: f.followedAt,
          entryPriceUsd: f.entryPriceUsd,
          pnlPct: changePct(f.entryPriceUsd, now),
        });
      }
      out.push({
        id: c.id,
        token: { address: c.tokenAddress, symbol: c.symbol, name: c.name },
        caller: {
          name: (c.callerPn && callerNames.get(c.callerPn)) || (c.callerLid && callerNames.get(c.callerLid)) || c.callerName,
          isYou: c.callerUserId === uid, pic: picFor(c.callerAvatar, c.callerPn ?? c.callerLid),
        },
        calledAt: c.calledAt,
        priceAtCallUsd: c.priceAtCallUsd,
        priceNowUsd: now,
        changeSinceCallPct: changePct(c.priceAtCallUsd, now),
        riskAtCall: { level: c.riskLevelAtCall, reasons: c.riskReasonsAtCall },
        direction: c.direction,
        note: c.note,
        plan: c.plan ? upgradePlan(c.plan) : null,
        expiresAt: c.expiresAt,
        drawdownAlertedAt: c.drawdownAlertedAt,
        endedAt: c.endedAt ?? null,
        followers,
      });
    }
    return out;
  }

  app.get<{ Params: { id: string } }>("/api/conversations/:id/calls", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    if (!ctx.calls) return { calls: [], attribution: credit() };
    const out = await shapeCalls(uid, p.data.id, await ctx.calls.forConversation(p.data.id));
    return { calls: out, attribution: credit() };
  });

  app.get<{ Params: { id: string }; Querystring: { before?: string } }>("/api/conversations/:id/messages", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const before = req.query.before ? new Date(req.query.before) : new Date(Date.now() + 60_000);
    const { rows } = await db.query(
      `SELECT msg.id::int AS id, msg.body, msg.kind, msg.sent_at, msg.markup,
              COALESCE(contact_name($2, msg.sender_pn, msg.sender_lid), m.display_name, msg.sender_name) AS sender_name,
              ci.user_id::int AS ring_user, (ci.user_id = $2) AS is_you, msg.sender_pn, msg.sender_lid, (SELECT avatar FROM users WHERE id = ci.user_id) AS avatar,
              wm.mime AS media_mime, wm.url AS media_url, (wm.data IS NOT NULL) AS media_kept,
              (SELECT json_agg(json_build_object('e', x.emoji, 'n', x.n, 'mine', x.mine, 'who', x.who) ORDER BY x.n DESC, x.first)
                 FROM (SELECT y.emoji, count(*)::int AS n, min(y.reacted_at) AS first, bool_or(y.is_me) AS mine,
                              (array_agg(CASE WHEN y.is_me THEN 'You' ELSE y.name END ORDER BY y.is_me DESC, y.reacted_at))[1:5] AS who
                       FROM (SELECT DISTINCT ON (r.reactor) r.emoji, r.reacted_at,
                                    EXISTS (SELECT 1 FROM chat_identities me WHERE me.user_id = $2
                                      AND ((r.reactor_pn IS NOT NULL AND me.pn_jid = r.reactor_pn) OR (r.reactor_lid IS NOT NULL AND me.lid_jid = r.reactor_lid))) AS is_me,
                                    COALESCE(contact_name($2, r.reactor_pn, r.reactor_lid), rm.display_name, 'Someone') AS name
                             FROM message_reactions r
                             LEFT JOIN conversation_members rm ON rm.conversation_id = msg.conversation_id
                               AND ((r.reactor_pn IS NOT NULL AND rm.pn_jid = r.reactor_pn) OR (r.reactor_lid IS NOT NULL AND rm.lid_jid = r.reactor_lid))
                             WHERE r.message_id = msg.id ORDER BY r.reactor) y
                       GROUP BY y.emoji) x) AS reactions,
              (SELECT json_agg(json_build_object('address', k.token_address, 'symbol', k.symbol, 'name', k.name, 'priceUsd', k.price_at_call_usd::text) ORDER BY k.id)
                 FROM calls k WHERE k.message_id = msg.id) AS tokens
       FROM visible_messages($2) msg
       LEFT JOIN wa_media wm ON wm.message_id = msg.id AND wm.expires_at > now()
       JOIN follows f ON f.conversation_id = msg.conversation_id AND f.user_id = $2
       LEFT JOIN conversation_members m ON m.conversation_id = msg.conversation_id
         AND ((msg.sender_pn IS NOT NULL AND m.pn_jid = msg.sender_pn) OR (msg.sender_lid IS NOT NULL AND m.lid_jid = msg.sender_lid))
       LEFT JOIN chat_identities ci ON TRUE
         AND ((msg.sender_pn IS NOT NULL AND ci.pn_jid = msg.sender_pn) OR (msg.sender_lid IS NOT NULL AND ci.lid_jid = msg.sender_lid))
       WHERE msg.conversation_id = $1 AND msg.sent_at >= f.created_at AND msg.sent_at < $3
       ORDER BY msg.sent_at DESC LIMIT 100`,
      [p.data.id, uid, before],
    );
    // Loading the newest page means you are looking at the chat: it counts as read.
    // The answer says when you last looked, for "While you were away".
    const readAt = req.query.before ? null : (await db.query<{ at: Date | null }>(
      `UPDATE follows f SET last_read_at = now() FROM (SELECT COALESCE(last_read_at, created_at) AS at FROM follows WHERE user_id = $1 AND conversation_id = $2 FOR UPDATE) was
       WHERE f.user_id = $1 AND f.conversation_id = $2 RETURNING was.at`, [uid, p.data.id])).rows[0]?.at ?? null;
    const pins = (await db.query(
      `SELECT mp.message_id::int AS id, mp.expires_at, msg.body, msg.kind, msg.sent_at,
              COALESCE(contact_name($2, msg.sender_pn, msg.sender_lid), m.display_name, msg.sender_name) AS sender_name,
              EXISTS (SELECT 1 FROM chat_identities ci WHERE ci.user_id = $2
                AND ((msg.sender_pn IS NOT NULL AND ci.pn_jid = msg.sender_pn) OR (msg.sender_lid IS NOT NULL AND ci.lid_jid = msg.sender_lid))) AS is_you
       FROM message_pins mp JOIN visible_messages($2) msg ON msg.id = mp.message_id
       LEFT JOIN conversation_members m ON m.conversation_id = msg.conversation_id
         AND ((msg.sender_pn IS NOT NULL AND m.pn_jid = msg.sender_pn) OR (msg.sender_lid IS NOT NULL AND m.lid_jid = msg.sender_lid))
       WHERE mp.conversation_id = $1 AND mp.expires_at > now() ORDER BY mp.pinned_at DESC LIMIT 3`,
      [p.data.id, uid],
    )).rows.map((r) => ({ id: r.id, body: r.body, kind: r.kind, sentAt: r.sent_at, senderName: r.sender_name, isYou: !!r.is_you, expiresAt: r.expires_at }));
    return { pins, readAt, messages: rows.reverse().map((r) => ({ ringUser:r.ring_user, id: r.id, body: r.body, kind: r.kind, sentAt: r.sent_at, senderName: r.sender_name, isYou: !!r.is_you, pic: picFor(r.avatar, r.sender_pn ?? r.sender_lid),
      media: r.media_url ? { url: r.media_url, mime: r.media_mime } : r.media_kept ? { url: `/api/media/${r.id}`, mime: r.media_mime } : null,
      // A bot's buttons, without the callback data (the server keeps that; the browser sends row and column).
      buttons: r.markup ? publicMarkup(r.markup) : null,
      // Tokens Maces found in the message (checked with CoinGecko, so never a wallet address).
      reactions: Array.isArray(r.reactions) ? r.reactions : [],
      tokens: Array.isArray(r.tokens) ? r.tokens.slice(0, 3) : [] })) };
  });

  // Search one chat's messages by text, newest first. Only messages since you followed it, like the chat itself.
  app.get<{ Params: { id: string }; Querystring: { q?: string } }>("/api/conversations/:id/search", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    const q = String(req.query.q ?? "").trim().slice(0, 100);
    if (q.length < 2) return { results: [] };
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const like = "%" + q.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
    const { rows } = await db.query(
      `SELECT msg.id::int AS id, msg.body, msg.sent_at,
              COALESCE(contact_name($2, msg.sender_pn, msg.sender_lid), msg.sender_name) AS sender_name,
              EXISTS (SELECT 1 FROM chat_identities ci WHERE ci.user_id = $2
                AND ((msg.sender_pn IS NOT NULL AND ci.pn_jid = msg.sender_pn) OR (msg.sender_lid IS NOT NULL AND ci.lid_jid = msg.sender_lid))) AS is_you
       FROM visible_messages($2) msg JOIN follows f ON f.conversation_id = msg.conversation_id AND f.user_id = $2
       WHERE msg.conversation_id = $1 AND msg.sent_at >= f.created_at AND msg.body ILIKE $3
       ORDER BY msg.sent_at DESC LIMIT 30`,
      [p.data.id, uid, like],
    );
    return { results: rows.map((r) => ({ id: r.id, body: r.body, sentAt: r.sent_at, senderName: r.sender_name, isYou: !!r.is_you })) };
  });

  // A sticker, GIF or voice note kept from a chat you follow (see wa_media).
  app.get<{ Params: { id: string } }>("/api/media/:id", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    const { rows } = await db.query<{ mime: string; data: Buffer }>(
      `SELECT wm.mime, wm.data FROM wa_media wm JOIN visible_messages($2) msg ON msg.id = wm.message_id
       JOIN follows f ON f.conversation_id = msg.conversation_id AND f.user_id = $2
       WHERE wm.message_id = $1 AND wm.data IS NOT NULL AND wm.expires_at > now()`, [p.data.id, uid]);
    const r = rows[0];
    if (!r || !/^(image\/(webp|jpeg|png)|video\/mp4|audio\/mpeg)$/.test(r.mime)) return reply.code(404).send({ error: "Not found" });
    return reply.header("content-type", r.mime).header("x-content-type-options", "nosniff").header("cache-control", "private, no-store")
      .header("content-security-policy", "default-src 'none'").send(r.data);
  });

  // ---- Sharing settings ----
  app.get("/api/sharing", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const [settings, shares, exclusions, hidden] = await Promise.all([
      sharing.settings(uid),
      db.query("SELECT conversation_id::int AS conversation_id, status, decided_at FROM shares WHERE user_id = $1", [uid]),
      db.query("SELECT conversation_id::int AS conversation_id FROM sharing_exclusions WHERE user_id = $1", [uid]),
      sharing.hiddenTokens(uid),
    ]);
    return {
      settings,
      shares: shares.rows.map((r) => ({ conversationId: r.conversation_id, status: r.status, decidedAt: r.decided_at })),
      excludedConversationIds: exclusions.rows.map((r) => r.conversation_id),
      hiddenTokens: hidden,
    };
  });

  app.patch("/api/sharing/settings", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const body = z
      .object({
        paused: z.boolean(),
        shareWithAll: z.boolean(),
        largeGroupLimit: z.number().int().min(2).max(1024),
        postTrades: z.boolean(),
        postPriceAlerts: z.boolean(),
        postCalls: z.boolean(),
      })
      .partial()
      .strict()
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid settings" });
    return { settings: await sharing.updateSettings(uid, body.data) };
  });

  app.post("/api/sharing/decision", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const body = z.object({ conversationId: z.number().int().positive(), status: z.enum(["approved", "not_now", "stopped"]) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid decision" });
    if (!(await followedOr404(uid, body.data.conversationId, reply))) return;
    await sharing.decide(uid, body.data.conversationId, body.data.status);
    return { ok: true };
  });

  app.post("/api/sharing/exclusions", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const body = z.object({ conversationId: z.number().int().positive(), excluded: z.boolean() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid request" });
    if (!(await followedOr404(uid, body.data.conversationId, reply))) return;
    await sharing.setExcluded(uid, body.data.conversationId, body.data.excluded);
    return { ok: true };
  });

  const hiddenBody = z.object({ tokenAddress: z.string().refine((a) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a) || splitKey(a) != null), conversationId: z.number().int().positive().nullable().default(null) });
  app.post("/api/sharing/hidden", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const body = hiddenBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid token" });
    await sharing.hideToken(uid, body.data.tokenAddress, body.data.conversationId);
    return { ok: true };
  });
  app.delete("/api/sharing/hidden", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const body = hiddenBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid token" });
    await sharing.unhideToken(uid, body.data.tokenAddress, body.data.conversationId);
    return { ok: true };
  });

  // ---- Invites ----
  app.post("/api/invites", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const body = z.object({ conversationId: z.number().int().positive(), sendToMemberKey: z.string().optional() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid invite" });
    if (!(await followedOr404(uid, body.data.conversationId, reply))) return;
    const token = randomBytes(18).toString("base64url");
    await db.query("INSERT INTO invites (token, inviter_id, conversation_id, expires_at) VALUES ($1,$2,$3,$4)", [
      token, uid, body.data.conversationId, new Date(Date.now() + INVITE_TTL_MS),
    ]);
    const inviteUrl = `${ctx.appOrigin}/invite/${token}`;
    let sent: "queued" | "dropped" | null = null;
    if (body.data.sendToMemberKey) {
      // The invite goes to a private chat with that person, never into the group.
      const member = (await sharing.members(body.data.conversationId)).find((m) => m.memberKey === body.data.sendToMemberKey);
      if (!member) return reply.code(404).send({ error: "Member not found" });
      const chatLink = linkFor(ctx.wa, ctx.tg, member.memberKey);
      if (!chatLink) return reply.code(503).send({ error: "That chat app is not configured on this server" });
      const convo = await sharing.conversation(body.data.conversationId);
      sent = await chatLink.sendText(uid, member.memberKey, `Join me on Maces to see each other's Solana trades in ${convo?.title ?? "our chat"}, with a risk check on every token: ${inviteUrl}`, "invite");
    }
    return { token, link: inviteUrl, sent };
  });

  /** Public: what the invite page shows before sign-in. No numbers, no member names. */
  app.get<{ Params: { token: string } }>("/api/invites/:token", async (req, reply) => {
    const { rows } = await db.query(
      `SELECT i.expires_at, u.display_name AS inviter, c.kind, c.title, c.member_count
       FROM invites i JOIN users u ON u.id = i.inviter_id JOIN conversations c ON c.id = i.conversation_id WHERE i.token = $1`,
      [req.params.token],
    );
    const r = rows[0];
    if (!r) return reply.code(404).send({ error: "Invite not found" });
    if (new Date(r.expires_at) < new Date()) return reply.code(410).send({ error: "This invite has expired. Ask for a new one.", inviter: r.inviter });
    return { inviter: r.inviter, chatTitle: r.kind === "group" ? r.title : null, memberCount: r.member_count, expiresAt: r.expires_at };
  });

  app.post<{ Params: { token: string } }>("/api/invites/:token/accept", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const r = await db.query(
      "UPDATE invites SET used_by = $2, used_at = now() WHERE token = $1 AND expires_at > now() AND used_by IS NULL RETURNING conversation_id",
      [req.params.token, uid],
    );
    if (!r.rowCount) return reply.code(410).send({ error: "This invite has expired or was already used" });
    return { ok: true };
  });
}

/** What the browser needs to draw a bot's buttons. Callback data stays on the server. */
function publicMarkup(m: { inline?: { t: string; k: string; u?: string }[][]; reply?: string[][]; hide?: boolean; force?: boolean }) {
  return {
    force: !!m.force,
    inline: m.inline?.map((row) => row.map((b) => ({ t: b.t, k: b.k, ...(b.k === "url" ? { u: b.u } : {}) }))) ?? null,
    reply: m.reply ?? null,
    hide: !!m.hide,
  };
}
