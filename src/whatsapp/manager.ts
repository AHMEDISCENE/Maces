import { toPlayable } from "./audio.js";
import { EventEmitter } from "node:events";
import makeWASocket, { Browsers, WAMessageStubType, DisconnectReason, downloadMediaMessage, makeCacheableSignalKeyStore, type WAMessageKey, type WASocket } from "baileys";
import pino from "pino";
import * as store from "../chats/store.js";
import type { Db } from "../db/pool.js";
import type { Sealer } from "../lib/crypto.js";
import { clearAuthState, usePostgresAuthState } from "./auth-state.js";
import { directChatKey, isGroupJid, isIgnoredJid, memberKey, normalizeJid, personIds, type PersonIds } from "./identity.js";
import { unwrap, extractText, mediaOf, pinOf, reactionOf } from "./text.js";

/**
 * One WhatsApp "linked device" session per Maces user, like WhatsApp Web. The user scans a QR code
 * in Maces; their phone stays the main device. No bots, no business API.
 *
 * Ban-risk rules: Maces reads far more than it writes. Sending is off by default, goes through a
 * slow queue (one message every 5 to 8 seconds) and is capped per day.
 */

export type WaStatus = "idle" | "connecting" | "qr" | "connected" | "disconnected" | "logged_out";

export interface DiscoveredChat {
  jid: string;
  kind: "group" | "direct";
  title: string;
  memberCount: number | null;
  /** Last message seen in this chat (ms), when known. Used to list recent chats first. */
  lastActiveAt?: number | null;
}

export const SEND_DAILY_CAP = 20;
export const SEND_MIN_GAP_MS = 5_000;
/** Largest sticker and GIF Maces keeps from chats, and largest GIF it sends. */
export const MEDIA_MAX = { sticker: 1_000_000, gif: 2_000_000, voice: 1_500_000, image: 3_000_000, video: 8_000_000, send: 3_000_000 };

type Logger = { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void };

interface Session {
  sock: WASocket | null;
  status: WaStatus;
  qr: string | null;
  /** When the current QR arrived and how many came before it: WhatsApp gives the first 60s, later ones 20s. */
  qrAt: number;
  qrN: number;
  /** Optional: link by typing a code on the phone instead of scanning a QR (for phone-only users). */
  pairingPhone: string | null;
  pairingCode: string | null;
  me: PersonIds;
  /** Direct chats seen in this session, kept in memory only and never stored. */
  directChats: Map<string, string>;
  names: Map<string, string>;
  /** WhatsApp's private ids (@lid) to phone-number ids, learned from contacts, chats and messages. */
  lidPn: Map<string, string>;
  attempts: number;
  sendChain: Promise<unknown>;
  stopping: boolean;
  /** GIFs sent from Maces: WhatsApp message id to the Giphy preview, so the chat shows the GIF. */
  sentGifs?: Map<string, string>;
  /** Stickers sent from Maces: WhatsApp message id to the WebP, so the chat shows it without a download. */
  sentStickers?: Map<string, Buffer>;
  /** Voice notes sent from Maces: WhatsApp message id to the MP3 copy that plays in Maces. */
  sentVoices?: Map<string, Buffer>;
  /** Group list from WhatsApp, kept 5 minutes so the chat picker opens at once. */
  groups?: { at: number; list: DiscoveredChat[] } | null;
  groupsLoading?: Promise<DiscoveredChat[]> | null;
  /** Last activity per chat id (ms), from history and live messages. */
  active?: Map<string, number>;
  /** WhatsApp online status per person, when their privacy settings share it. */
  presence?: Map<string, { online: boolean; at: number }>;
  presenceAsked?: Map<string, number>;
  /** While Maces is open and in view, it shows as online (like WhatsApp Web); this sets it back to offline. */
  awayTimer?: NodeJS.Timeout;
  /** Names saved in this person's phone, waiting to be written (batched). */
  savedNames?: Map<string, string>;
  savedNamesTimer?: NodeJS.Timeout | null;
  /** Profile picture lookups in the last 10 minutes, to stay well under WhatsApp's limits. */
  picTimes?: number[];
}

export type SocketFactory = (cfg: Parameters<typeof makeWASocket>[0]) => WASocket;

export class WhatsAppManager extends EventEmitter {
  private sessions = new Map<number, Session>();

  constructor(
    private readonly db: Db,
    private readonly sealer: Sealer,
    private readonly log: Logger,
    private readonly socketFactory: SocketFactory = makeWASocket,
  ) {
    super();
  }

  status(userId: number): { status: WaStatus; qr: string | null; qrExpiresInMs: number | null; pairingCode: string | null; me: PersonIds | null } {
    const s = this.sessions.get(userId);
    if (!s) return { status: "idle", qr: null, qrExpiresInMs: null, pairingCode: null, me: null };
    const waiting = s.status === "qr";
    return {
      status: s.status,
      qr: waiting && !s.pairingPhone ? s.qr : null,
      qrExpiresInMs: waiting && s.qr ? Math.max(0, s.qrAt + (s.qrN <= 1 ? 60_000 : 20_000) - Date.now()) : null,
      pairingCode: waiting ? s.pairingCode : null,
      me: s.status === "connected" ? s.me : null,
    };
  }

  /** Restart sessions that were connected before the server restarted. */
  async restoreAll(): Promise<void> {
    const { rows } = await this.db.query<{ user_id: number }>("SELECT user_id::int AS user_id FROM wa_connections WHERE status IN ('connected', 'disconnected')");
    for (const r of rows) await this.connect(r.user_id).catch((e) => this.log.error({ err: String(e), userId: r.user_id }, "restore failed"));
  }

  /** pairingPhone: digits with country code, e.g. "2348012345678", to get a code instead of a QR. */
  async connect(userId: number, opts: { pairingPhone?: string } = {}): Promise<void> {
    const existing = this.sessions.get(userId);
    // Switching between QR and a typed code while WhatsApp is waiting to link ("" goes back to QR).
    if (existing?.status === "qr" && existing.sock && opts.pairingPhone !== undefined) {
      existing.pairingPhone = opts.pairingPhone.replace(/\D/g, "") || null;
      existing.pairingCode = existing.pairingPhone ? await existing.sock.requestPairingCode(existing.pairingPhone) : null;
      return;
    }
    if (existing && ["connecting", "qr", "connected"].includes(existing.status)) return;
    const s: Session = existing ?? {
      sock: null, status: "connecting", qr: null, qrAt: 0, qrN: 0, pairingPhone: null, pairingCode: null, me: { pn: null, lid: null }, lidPn: new Map(),
      directChats: new Map(), names: new Map(), attempts: 0, sendChain: Promise.resolve(), stopping: false,
    };
    if (opts.pairingPhone !== undefined) {
      s.pairingPhone = opts.pairingPhone.replace(/\D/g, "") || null;
      s.pairingCode = null;
    }
    s.status = "connecting";
    s.stopping = false;
    this.sessions.set(userId, s);
    await store.setConnectionStatus(this.db, userId, "connecting");

    const { state, saveCreds } = await usePostgresAuthState(this.db, this.sealer, userId);
    const baileysLog = pino({ level: "silent" });
    const sock = this.socketFactory({
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, baileysLog) },
      logger: baileysLog,
      browser: Browsers.ubuntu("Maces"),
      // Keep the phone getting notifications: Maces should not look "online".
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
    });
    s.sock = sock;

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (u) => {
      try {
        if (u.qr) {
          if (u.qr !== s.qr) { s.qrAt = Date.now(); s.qrN++; }
          s.qr = u.qr;
          s.status = "qr";
          // WhatsApp is ready to link. For phone-only users, ask for a code to type instead.
          if (s.pairingPhone && !s.pairingCode && !state.creds.registered) {
            s.pairingCode = await sock.requestPairingCode(s.pairingPhone);
          }
          await store.setConnectionStatus(this.db, userId, "qr");
        }
        if (u.connection === "open") {
          s.status = "connected";
          s.qr = null;
          s.pairingCode = null;
          s.pairingPhone = null;
          s.attempts = 0;
          s.me = personIds(sock.user?.id, (sock.user as { lid?: string } | undefined)?.lid);
          await store.saveIdentity(this.db, userId, s.me, sock.user?.name ?? null);
          await store.setConnectionStatus(this.db, userId, "connected");
          this.log.info({ userId }, "whatsapp connected");
          s.groups = null;
          void this.loadGroups(s).catch(() => {});
          this.emit("status", userId, "connected");
        }
        if (u.connection === "close") {
          const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
          s.sock = null;
          if (s.stopping) return;
          if (code === DisconnectReason.loggedOut) {
            // The user removed Maces from Linked devices on their phone.
            s.status = "logged_out";
            await clearAuthState(this.db, userId);
            await store.setConnectionStatus(this.db, userId, "logged_out");
            this.emit("status", userId, "logged_out");
            return;
          }
          if (code === DisconnectReason.connectionReplaced) {
            // Another copy of Maces took over this link (a new deploy starting while the old one
            // still runs). Step aside instead of fighting it, and leave the saved status alone.
            s.status = "disconnected";
            s.stopping = true;
            this.log.info({ userId }, "whatsapp link taken over by another instance");
            return;
          }
          const wasQr = s.status === "qr";
          s.status = "disconnected";
          await store.setConnectionStatus(this.db, userId, "disconnected");
          this.emit("status", userId, "disconnected");
          // A QR nobody scanned expires: wait for the user to try again. Otherwise reconnect with backoff.
          if (wasQr && code !== DisconnectReason.restartRequired) return;
          // Keep trying for as long as the link is saved: a short WhatsApp outage should not need the user.
          const delay = code === DisconnectReason.restartRequired ? 0 : Math.min(5 * 60_000, 2_000 * 2 ** s.attempts);
          s.attempts++;
          setTimeout(() => void this.connect(userId).catch((e) => this.log.error({ err: String(e) }, "reconnect failed")), delay);
        }
      } catch (e) {
        this.log.error({ err: String(e), userId }, "connection update failed");
      }
    });

    sock.ev.on("messaging-history.set", ({ chats, contacts, messages }) => {
      for (const c of contacts ?? []) if (c.id && (c.name || c.notify)) s.names.set(normalizeJid(c.id)!, (c.name || c.notify)!);
      learnContacts((contacts ?? []) as { id?: string; name?: string; notify?: string }[]);
      for (const c of chats ?? []) this.learnChat(userId, s, c);
      // Chats with recent messages, even ones WhatsApp did not list as chats.
      for (const m of (messages ?? []) as { key?: any; messageTimestamp?: any; pushName?: string | null }[]) this.learnFromMessage(userId, s, m);
    });
    sock.ev.on("chats.upsert", (chats) => {
      for (const c of chats) this.learnChat(userId, s, c);
    });
    sock.ev.on("chats.update", (chats) => {
      for (const c of chats as { id?: string | null; name?: string | null; conversationTimestamp?: unknown }[]) this.learnChat(userId, s, c);
    });
    // Joined, left or renamed a group: the cached list is out of date.
    sock.ev.on("groups.upsert", () => { s.groups = null; });
    sock.ev.on("groups.update", () => { if (s.groups) s.groups.at = 0; });
    // Online status of people we asked about. Maces never marks you as online itself:
    // a linked device that says "available" can stop your phone's notifications.
    sock.ev.on("presence.update", ({ id, presences }: { id: string; presences: Record<string, { lastKnownPresence?: string }> }) => {
      s.presence ??= new Map();
      for (const [who, p] of Object.entries(presences ?? {})) {
        const raw = normalizeJid(isGroupJid(id) ? who : id);
        if (!raw) continue;
        const jid = (raw.endsWith("@lid") && s.lidPn.get(raw)) || raw;
        const online = p?.lastKnownPresence === "available" || p?.lastKnownPresence === "composing" || p?.lastKnownPresence === "recording";
        s.presence.set(jid, { online, at: Date.now() });
      }
    });
    sock.ev.on("lid-mapping.update", (u: unknown) => {
      for (const m of (Array.isArray(u) ? u : [u]) as { pn?: string; lid?: string }[]) this.learnLid(s, m.lid, m.pn);
    });
    // Saved contacts arrive on every reconnect: keep them so personal chats show up, not only groups.
    const learnContacts = (contacts: { id?: string | null; lid?: string | null; phoneNumber?: string | null; name?: string | null; notify?: string | null }[]) => {
      for (const c of contacts) {
        const id = normalizeJid(c.id);
        if (!id || isGroupJid(id) || isIgnoredJid(id)) continue;
        const lid = id.endsWith("@lid") ? id : normalizeJid(c.lid);
        const pn = !id.endsWith("@lid") ? id : normalizeJid(c.phoneNumber);
        this.learnLid(s, lid, pn);
        const name = c.name || c.notify;
        if (name) { for (const j of [pn, lid]) if (j) s.names.set(j, name); }
        if (c.name && (pn || lid)) this.rememberDirect(userId, s, (pn || lid)!, c.name);
        // c.name is what you saved them as in your phone (notify is the name they set themselves).
        if (c.name) for (const j of [pn, lid]) if (j) this.saveContactName(userId, s, j, c.name);
      }
    };
    sock.ev.on("contacts.upsert", learnContacts);
    sock.ev.on("contacts.update", (u) => learnContacts(u as { id?: string; name?: string; notify?: string }[]));

    const remove = async (key: WAMessageKey, scope: "everyone" | "me" | "clear") => {
      if (!key?.id) return;
      try { await this.handleMessage(userId, s, { key }, scope); }
      catch { this.log.error({}, "WhatsApp deletion failed"); }
    };
    sock.ev.on("messages.update", async updates => {
      for (const { key, update } of updates)
        if (update.messageStubType === WAMessageStubType.REVOKE) await remove(key, "everyone");
    });
    sock.ev.on("messages.delete", async event => {
      if ("keys" in event) for (const key of event.keys) await remove(key, "me");
      else if (event.all) await remove({ remoteJid: event.jid, id: "clear" }, "clear");
    });
    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      for (const m of messages) {
        // Live messages only, never old history. Messages you send yourself (from this app or another
        // linked device) arrive as "append": accepted when they are from you and recent.
        const ts = Number(m.messageTimestamp ?? 0) * 1000;
        const ownRecent = type === "append" && m.key?.fromMe && ts > Date.now() - 5 * 60_000;
        this.learnFromMessage(userId, s, m);
        if (m.messageStubType === WAMessageStubType.REVOKE) {
          await remove({ ...m.key, id: m.message?.protocolMessage?.key?.id || m.key.id }, "everyone");
          continue;
        }
        if (type !== "notify" && !ownRecent) continue;
        try {
          await this.handleMessage(userId, s, m);
        } catch (e) {
          this.log.error({ err: String(e) }, "message handling failed");
        }
      }
    });

    sock.ev.on("group-participants.update", async ({ id }) => {
      const convId = await store.followedConversationId(this.db, userId, normalizeJid(id)!);
      if (convId) await this.refreshGroup(userId, normalizeJid(id)!).catch((e) => this.log.warn({ err: String(e) }, "member refresh failed"));
    });
  }

  /** Exposed for tests. Stores a message only if this user follows the chat. */
  async handleMessage(userId: number, s: Session, m: { key: any; message?: any; pushName?: string | null; messageTimestamp?: any }, removal?: "me" | "everyone" | "clear"): Promise<void> {
    const remote = normalizeJid(m.key?.remoteJid);
    if (!remote || isIgnoredJid(remote) || !m.key?.id) return;
    const text = extractText(m.message);
    const pin = text ? null : pinOf(m.message);
    const react = text || pin ? null : reactionOf(m.message);
    if (!removal && !text && !pin && !react) return;

    let externalId: string;
    let sender: PersonIds;
    if (isGroupJid(remote)) {
      externalId = remote;
      sender = m.key.fromMe ? s.me : personIds(m.key.participant, m.key.participantAlt);
    } else {
      // The alt id on a message you sent is your own; never mistake it for the other person.
      const alt = normalizeJid(m.key.remoteJidAlt);
      const isMine = (j: string | null) => !!j && (j === s.me.pn || j === s.me.lid);
      const other = personIds(remote, m.key.fromMe || isMine(alt) ? undefined : alt);
      const otherPn = other.pn ?? (other.lid ? await this.pnForLid(s, other.lid) : null);
      if (!otherPn || !s.me.pn || isMine(otherPn)) return;
      if (!m.key.fromMe && other.lid) this.learnLid(s, other.lid, otherPn);
      externalId = directChatKey(s.me.pn, otherPn);
      sender = m.key.fromMe ? s.me : { pn: otherPn, lid: other.lid };
    }

    const conversationId = await store.followedConversationId(this.db, userId, externalId);
    if (!conversationId) return; // not followed: ignored and never stored
    if (removal) {
      const keys = removal === "clear" ? (await this.db.query<{ wa_id: string }>(
        "SELECT wa_id FROM messages WHERE conversation_id=$1", [conversationId])).rows.map(r => r.wa_id) : [String(m.key.id)];
      return store.removeMessages(this.db, conversationId, keys, removal === "everyone" ? null : userId);
    }
    if (pin) return this.applyPin(conversationId, pin.waId, pin.seconds);
    if (react) { await store.saveReaction(this.db, conversationId, react.waId, sender, react.emoji); return; }
    if (!text) return;

    const ts = Number(m.messageTimestamp ?? 0);
    const stored = {
      conversationId,
      waId: String(m.key.id),
      sender,
      senderName: m.key.fromMe ? null : (m.pushName ?? null),
      body: text.body,
      kind: text.kind,
      sentAt: ts ? new Date(ts * 1000) : new Date(),
    };
    const id = await store.saveMessage(this.db, stored);
    if (id != null) await this.keepMedia(s, m, id);
    // Emitted once per message, even when several Maces users follow the same chat.
    if (id != null) {
      const context=unwrap(m.message)?.extendedTextMessage?.contextInfo;
      this.emit("message", conversationId, { id, ...stored,replyKey:context?.stanzaId,forwarded:!!context?.isForwarded });
    }
  }

  /**
   * Keep a copy of a sticker or GIF for a few days so it shows in Maces. Only once per message,
   * only small files (stickers up to 500 KB, GIFs up to 2 MB). A GIF sent from Maces is shown
   * from Giphy instead of being downloaded again.
   */
  private async keepMedia(s: Session, m: { key: any; message?: any }, messageId: number): Promise<void> {
    const med = mediaOf(m.message);
    if (!med) return;
    const keep = "now() + interval '3 days'";
    try {
      const sent = m.key?.fromMe ? s.sentGifs?.get(String(m.key.id)) : undefined;
      if (med.kind === "gif" && sent) {
        await this.db.query(`INSERT INTO wa_media (message_id, mime, url, expires_at) VALUES ($1, 'image/webp', $2, ${keep}) ON CONFLICT DO NOTHING`, [messageId, sent]);
        return;
      }
      const own = m.key?.fromMe ? s.sentStickers?.get(String(m.key.id)) : undefined;
      if (med.kind === "sticker" && own) {
        await this.db.query(`INSERT INTO wa_media (message_id, mime, data, expires_at) VALUES ($1, 'image/webp', $2, ${keep}) ON CONFLICT DO NOTHING`, [messageId, own]);
        return;
      }
      const mine = m.key?.fromMe ? s.sentVoices?.get(String(m.key.id)) : undefined;
      if (med.kind === "voice" && mine) {
        await this.db.query(`INSERT INTO wa_media (message_id, mime, data, expires_at) VALUES ($1, 'audio/mpeg', $2, ${keep}) ON CONFLICT DO NOTHING`, [messageId, mine]);
        return;
      }
      const cap = MEDIA_MAX[med.kind];
      if (med.size > cap) return;
      const buf = await Promise.race([
        downloadMediaMessage(m as any, "buffer", {}, { logger: pino({ level: "silent" }) as any, reuploadRequest: s.sock!.updateMediaMessage }) as Promise<Buffer>,
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 15_000)),
      ]);
      if (!buf?.length || buf.length > cap) return;
      // Voice notes arrive as OGG Opus, which some browsers cannot play: keep an MP3 copy instead.
      const data = med.kind === "voice" ? await toPlayable(buf) : buf;
      await this.db.query(`INSERT INTO wa_media (message_id, mime, data, expires_at) VALUES ($1, $2, $3, ${keep}) ON CONFLICT DO NOTHING`, [messageId, med.kind === "voice" ? "audio/mpeg" : med.mime, data]);
    } catch (err) {
      this.log.warn({ err: String(err) }, "could not keep sticker or GIF");
    }
  }

  /** Drop stickers and GIFs past their few days. */
  async purgeMedia(): Promise<void> {
    await this.db.query("DELETE FROM wa_media WHERE expires_at < now()").catch(() => {});
  }

  /**
   * Send a GIF (an MP4 from Giphy) into a chat, the way WhatsApp sends GIFs: a looping silent video.
   * The file is fetched here from Giphy's media servers only, at most 3 MB.
   */
  /**
   * Send one media message in turn with the user's other sends, and wait for WhatsApp to take it
   * (up to 20 seconds), so the person sees "sent" only when it really went, or the real reason.
   */
  private async sendAndWait(userId: number, s: Session, outboxId: number, what: string, send: (sock: WASocket) => Promise<void>): Promise<void> {
    let fail: Error | null = null;
    const job = s.sendChain.then(async () => {
      try {
        await send(this.requireSocket(userId).sock);
        await this.db.query("UPDATE wa_outbox SET status = 'sent', sent_at = now() WHERE id = $1", [outboxId]);
      } catch (e) {
        fail = e as Error;
        await this.db.query("UPDATE wa_outbox SET status = 'failed' WHERE id = $1", [outboxId]);
        this.log.warn({ err: String(e) }, `${what} send failed`);
      }
    });
    s.sendChain = job;
    let timer: NodeJS.Timeout | undefined;
    const late = await Promise.race([job.then(() => false), new Promise<boolean>((r) => { timer = setTimeout(() => r(true), 20_000); })]);
    clearTimeout(timer);
    if (late) throw new Error(`WhatsApp has not confirmed the ${what} yet. It may still arrive, check the chat before sending again.`);
    if (fail) throw new Error(`WhatsApp did not take the ${what}: ${(fail as Error).message || "unknown reason"}`);
  }

  async sendGif(userId: number, toJid: string, gif: { id: string; mp4: string; preview: string }): Promise<"sent"> {
    const { s } = this.requireSocket(userId);
    if (!/^https:\/\/media[0-9]?\.giphy\.com\//.test(gif.mp4)) throw new Error("Not a Giphy file");
    const r = await fetch(gif.mp4, { signal: AbortSignal.timeout(15_000), redirect: "error" });
    if (!r.ok) throw new Error("Could not get that GIF");
    const len = Number(r.headers.get("content-length") ?? 0);
    if (len > MEDIA_MAX.send) throw new Error("That GIF is too big to send");
    const video = Buffer.from(await r.arrayBuffer());
    if (!video.length || video.length > MEDIA_MAX.send) throw new Error("That GIF is too big to send");
    const ins = await this.db.query<{ id: number }>(
      "INSERT INTO wa_outbox (user_id, to_jid, body, purpose, status) VALUES ($1,$2,$3,'chat','queued') RETURNING id::int AS id",
      [userId, toJid, `[gif] giphy:${gif.id}`],
    );
    const id = ins.rows[0]!.id;
    await this.sendAndWait(userId, s, id, "GIF", async (sock) => {
      const sent = await sock.sendMessage(toJid, { video, gifPlayback: true, mimetype: "video/mp4" });
      const waId = sent?.key?.id;
      if (waId) {
        s.sentGifs ??= new Map();
        s.sentGifs.set(waId, gif.preview);
        if (s.sentGifs.size > 200) s.sentGifs.delete(s.sentGifs.keys().next().value!);
      }
    });
    return "sent";
  }

  /** Record a pin seen in WhatsApp (seconds 0 = unpinned). Only for messages Maces has. */
  private async applyPin(conversationId: number, waId: string, seconds: number, byUser: number | null = null): Promise<void> {
    const { rows } = await this.db.query<{ id: number }>("SELECT id::int AS id FROM messages WHERE conversation_id = $1 AND wa_id = $2", [conversationId, waId]);
    const mid = rows[0]?.id;
    if (mid == null) return;
    if (seconds <= 0) await this.db.query("DELETE FROM message_pins WHERE message_id = $1", [mid]);
    else await this.db.query(
      `INSERT INTO message_pins (message_id, conversation_id, pinned_by_user, expires_at) VALUES ($1,$2,$3, now() + make_interval(secs => $4))
       ON CONFLICT (message_id) DO UPDATE SET pinned_by_user = EXCLUDED.pinned_by_user, pinned_at = now(), expires_at = EXCLUDED.expires_at`,
      [mid, conversationId, byUser, seconds]);
    this.emit("pins", conversationId);
  }

  /**
   * Pin or unpin a message in the real WhatsApp chat, then in Maces. Waits for WhatsApp to take it,
   * so a refusal shows as an error instead of a silent failure.
   */
  async pinMessage(userId: number, toJid: string, conversationId: number, msg: { waId: string; senderPn: string | null; senderLid: string | null }, seconds: number): Promise<void> {
    const { s, sock } = this.requireSocket(userId);
    const fromMe = (!!msg.senderPn && msg.senderPn === s.me.pn) || (!!msg.senderLid && msg.senderLid === s.me.lid);
    const key: any = { remoteJid: toJid, id: msg.waId, fromMe };
    if (isGroupJid(toJid) && !fromMe) key.participant = msg.senderLid ?? msg.senderPn ?? undefined;
    const send = sock.sendMessage(toJid, { pin: key, type: seconds > 0 ? 1 : 2, time: seconds > 0 ? (seconds as 86400 | 604800 | 2592000) : undefined } as any);
    await Promise.race([send, new Promise((_, no) => setTimeout(() => no(new Error("WhatsApp did not answer in time")), 10_000))]);
    await this.applyPin(conversationId, msg.waId, seconds, seconds > 0 ? userId : null);
  }

  /** React to a message in the real WhatsApp chat ("" takes your reaction back), then in Maces. */
  async reactMessage(userId: number, toJid: string, conversationId: number, msg: { waId: string; senderPn: string | null; senderLid: string | null }, emoji: string): Promise<void> {
    const { s, sock } = this.requireSocket(userId);
    const fromMe = (!!msg.senderPn && msg.senderPn === s.me.pn) || (!!msg.senderLid && msg.senderLid === s.me.lid);
    const key: any = { remoteJid: toJid, id: msg.waId, fromMe };
    if (isGroupJid(toJid) && !fromMe) key.participant = msg.senderLid ?? msg.senderPn ?? undefined;
    const send = sock.sendMessage(toJid, { react: { text: emoji, key } } as any);
    await Promise.race([send, new Promise((_, no) => setTimeout(() => no(new Error("WhatsApp did not answer in time")), 10_000))]);
    await store.saveReaction(this.db, conversationId, msg.waId, s.me, emoji);
  }

  /** Send a voice note recorded in Maces (already converted to OGG Opus, at most a minute). */
  async sendVoice(userId: number, toJid: string, voice: { ogg: Buffer; mp3: Buffer; seconds: number }): Promise<"sent"> {
    const { s } = this.requireSocket(userId);
    const ins = await this.db.query<{ id: number }>(
      "INSERT INTO wa_outbox (user_id, to_jid, body, purpose, status) VALUES ($1,$2,$3,'chat','queued') RETURNING id::int AS id",
      [userId, toJid, `[voice note] ${voice.seconds}s`],
    );
    await this.sendAndWait(userId, s, ins.rows[0]!.id, "voice note", async (sock) => {
      const sent = await sock.sendMessage(toJid, { audio: voice.ogg, mimetype: "audio/ogg; codecs=opus", ptt: true, seconds: voice.seconds } as any);
      const waId = sent?.key?.id;
      if (!waId) return;
      s.sentVoices ??= new Map();
      s.sentVoices.set(waId, voice.mp3);
      if (s.sentVoices.size > 30) s.sentVoices.delete(s.sentVoices.keys().next().value!);
      await this.db.query(
        `INSERT INTO wa_media (message_id, mime, data, expires_at)
         SELECT id, 'audio/mpeg', $2, now() + interval '3 days' FROM messages WHERE wa_id = $1 ON CONFLICT DO NOTHING`, [waId, voice.mp3]);
    });
    return "sent";
  }

  /** Send a sticker (a WebP Maces kept from one of your chats) as a real WhatsApp sticker. */
  async sendSticker(userId: number, toJid: string, sticker: Buffer, sourceMessageId: number): Promise<"sent"> {
    const { s } = this.requireSocket(userId);
    if (!sticker.length || sticker.length > MEDIA_MAX.sticker) throw new Error("That sticker is too big to send");
    const ins = await this.db.query<{ id: number }>(
      "INSERT INTO wa_outbox (user_id, to_jid, body, purpose, status) VALUES ($1,$2,$3,'chat','queued') RETURNING id::int AS id",
      [userId, toJid, `[sticker] from message ${sourceMessageId}`],
    );
    const id = ins.rows[0]!.id;
    await this.sendAndWait(userId, s, id, "sticker", async (sock) => {
      const sent = await sock.sendMessage(toJid, { sticker });
      const waId = sent?.key?.id;
      if (!waId) return;
      // Our own copy shows in Maces: WhatsApp's echo of a sent sticker often cannot be downloaded,
      // which left the chat showing the word [sticker] instead of the picture.
      s.sentStickers ??= new Map();
      s.sentStickers.set(waId, sticker);
      if (s.sentStickers.size > 50) s.sentStickers.delete(s.sentStickers.keys().next().value!);
      await this.db.query(
        `INSERT INTO wa_media (message_id, mime, data, expires_at)
         SELECT id, 'image/webp', $2, now() + interval '3 days' FROM messages WHERE wa_id = $1 ON CONFLICT DO NOTHING`, [waId, sticker]);
    });
    return "sent";
  }

  private async pnForLid(s: Session, lid: string): Promise<string | null> {
    const known = s.lidPn.get(lid);
    if (known) return known;
    try {
      const pn = await (s.sock as any)?.signalRepository?.lidMapping?.getPNForLID?.(lid);
      return normalizeJid(pn);
    } catch {
      return null;
    }
  }

  private requireSocket(userId: number): { s: Session; sock: WASocket } {
    const s = this.sessions.get(userId);
    if (!s?.sock || s.status !== "connected") throw new Error("WhatsApp is not connected");
    return { s, sock: s.sock };
  }

  /** Chats the user can choose to follow. Group list comes from WhatsApp; nothing here is stored. */
  async listChats(userId: number): Promise<DiscoveredChat[]> {
    const { s } = this.requireSocket(userId);
    // Fresh cache: use it. Old cache: use it now and refresh behind. None: wait for WhatsApp.
    let groups: DiscoveredChat[];
    if (s.groups && Date.now() - s.groups.at < 5 * 60_000) groups = s.groups.list;
    else if (s.groups) { groups = s.groups.list; void this.loadGroups(s).catch(() => {}); }
    else groups = await this.loadGroups(s);
    const out: DiscoveredChat[] = groups.map((g) => ({ ...g, lastActiveAt: s.active?.get(g.jid) ?? null }));
    // Direct chats: the ones saved earlier (they survive restarts) plus any seen since.
    const saved = await this.db.query<{ jid: string; title: string | null; updated_at: Date }>("SELECT jid, title, updated_at FROM wa_known_chats WHERE user_id = $1", [userId]);
    for (const r of saved.rows) if (!s.active?.has(r.jid)) this.touch(s, r.jid, r.updated_at.getTime());
    const direct = new Map<string, string | null>();
    const add = (raw: string, title: string | null) => {
      const jid = (raw.endsWith("@lid") && s.lidPn.get(raw)) || raw;
      if (!direct.get(jid)) direct.set(jid, title);
    };
    for (const r of saved.rows) add(r.jid, r.title);
    for (const [jid, title] of s.directChats) add(jid, title);
    for (const [jid, title] of direct) if (jid !== s.me.pn && jid !== s.me.lid) out.push({ jid, kind: "direct", title: (title && !/^\+?[0-9]+$/.test(title) ? title : null) || this.nameOf(userId, jid) || "+" + jid.split("@")[0]!, memberCount: 2, lastActiveAt: s.active?.get(jid) ?? null });
    // Most recent first; chats with no known activity after, by name.
    return out.sort((a, b) => (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0) || a.title.localeCompare(b.title));
  }

  /**
   * Which of these direct chats WhatsApp says are online now. Asks WhatsApp to report each one
   * (at most every 10 minutes per person); people who hide their status never show as online.
   */
  onlineNow(userId: number, jids: string[]): Set<string> {
    const out = new Set<string>();
    const s = this.sessions.get(userId);
    if (!s?.sock || s.status !== "connected") return out;
    s.presenceAsked ??= new Map();
    // WhatsApp only tells a device who is online while that device is online itself. The chat list
    // is asked for every 45 seconds while Maces is open and in view, so Maces shows as online only
    // then (as WhatsApp Web does) and goes back to offline 90 seconds after the last ask.
    if (!s.awayTimer) void s.sock.sendPresenceUpdate?.("available")?.catch(() => {});
    clearTimeout(s.awayTimer);
    s.awayTimer = setTimeout(() => { s.awayTimer = undefined; void s.sock?.sendPresenceUpdate?.("unavailable")?.catch(() => {}); }, 90_000);
    s.awayTimer.unref?.();
    let asks = 0;
    for (const raw of jids) {
      const jid = normalizeJid(raw);
      if (!jid || isGroupJid(jid)) continue;
      // The online report can come under the person's private id (LID) instead of their number.
      let p = s.presence?.get(jid);
      if (!p) for (const [lid, pn] of s.lidPn) if (pn === jid && s.presence?.get(lid)) { p = s.presence.get(lid); break; }
      if (p?.online && Date.now() - p.at < 5 * 60_000) out.add(jid);
      const asked = s.presenceAsked.get(jid) ?? 0;
      if (Date.now() - asked > 10 * 60_000 && asks < 30) {
        asks++; s.presenceAsked.set(jid, Date.now());
        void s.sock.presenceSubscribe(jid).catch(() => {});
      }
    }
    return out;
  }

  /** Contact names are written in batches: history sync can bring thousands at once. */
  private saveContactName(userId: number, s: Session, jid: string, name: string): void {
    const n = name.trim().slice(0, 80);
    if (!n) return;
    s.savedNames ??= new Map();
    s.savedNames.set(jid, n);
    if (s.savedNamesTimer) return;
    s.savedNamesTimer = setTimeout(() => {
      s.savedNamesTimer = null;
      const batch = [...(s.savedNames ?? new Map()).entries()];
      s.savedNames = new Map();
      if (!batch.length) return;
      this.db.query(
        `INSERT INTO wa_contact_names (user_id, jid, name)
         SELECT $1, j, n FROM unnest($2::text[], $3::text[]) AS t(j, n)
         ON CONFLICT (user_id, jid) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
         WHERE wa_contact_names.name IS DISTINCT FROM EXCLUDED.name`,
        [userId, batch.map((b) => b[0]), batch.map((b) => b[1])],
      ).catch((err) => this.log.warn({ err, userId }, "saving contact names failed"));
    }, 3000);
    s.savedNamesTimer.unref?.();
  }

  /** The name this person's WhatsApp knows for a chat id (saved contact name first, else the name they set). */
  nameOf(userId: number, jid: string): string | null {
    const s = this.sessions.get(userId);
    if (!s) return null;
    const direct = s.names.get(jid);
    if (direct) return direct;
    for (const [lid, pn] of s.lidPn) if (pn === jid && s.names.get(lid)) return s.names.get(lid)!;
    return null;
  }

  /** The phone-number id behind a private (@lid) id, when WhatsApp has told us. */
  async phoneIdFor(userId: number, jid: string): Promise<string | null> {
    if (!jid.endsWith("@lid")) return jid;
    const s = this.sessions.get(userId);
    return s ? this.pnForLid(s, jid) : null;
  }

  /** Whether this chat is in the person's own WhatsApp chat list (so they may see its picture). */
  inChatList(userId: number, jid: string): boolean {
    const s = this.sessions.get(userId);
    if (!s) return false;
    if (s.groups?.list.some((g) => g.jid === jid)) return true;
    if (s.directChats.has(jid)) return true;
    for (const [lid, pn] of s.lidPn) if (pn === jid && s.directChats.has(lid)) return true;
    return false;
  }

  /**
   * A small copy of someone's (or a group's) WhatsApp picture, as this person's WhatsApp sees it.
   * null: WhatsApp has no picture for them (or hides it). undefined: not available right now
   * (not linked, busy, or too many lookups lately), so try again later.
   */
  async profilePicture(userId: number, jid: string): Promise<{ image: Buffer; mime: string } | null | undefined> {
    const s = this.sessions.get(userId);
    if (!s?.sock || s.status !== "connected") return undefined;
    const now = Date.now();
    s.picTimes = (s.picTimes ?? []).filter((t) => now - t < 10 * 60_000);
    if (s.picTimes.length >= 120) return undefined;
    s.picTimes.push(now);
    let url: string | undefined;
    try {
      url = await Promise.race([s.sock.profilePictureUrl(jid, "preview"), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 6000))]);
    } catch (err) {
      // "item-not-found" / "not-authorized": no picture, or hidden from this person.
      const msg = String((err as Error)?.message ?? err);
      return /not-found|not-authorized|404|401|403/i.test(msg) ? null : undefined;
    }
    if (!url) return null;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) return undefined;
      const mime = r.headers.get("content-type")?.split(";")[0]?.trim() || "image/jpeg";
      if (!/^image\/(jpeg|png|webp)$/.test(mime)) return null;
      const image = Buffer.from(await r.arrayBuffer());
      return image.length > 0 && image.length < 400_000 ? { image, mime } : null;
    } catch { return undefined; }
  }

  /** A phone number to a WhatsApp chat id, if that number is on WhatsApp. */
  async lookupNumber(userId: number, phone: string): Promise<DiscoveredChat | null> {
    const { s, sock } = this.requireSocket(userId);
    const digits = phone.replace(/\D/g, "");
    const [hit] = (await sock.onWhatsApp(digits)) ?? [];
    if (!hit?.exists) return null;
    const jid = normalizeJid(hit.jid)!;
    const title = s.names.get(jid) ?? null;
    this.rememberDirect(userId, s, jid, title);
    return { jid, kind: "direct", title: title || "+" + digits, memberCount: 2 };
  }

  private learnLid(s: Session, lid: string | null | undefined, pn: string | null | undefined): void {
    const l = normalizeJid(lid), p = normalizeJid(pn);
    if (!l || !p || !l.endsWith("@lid") || p.endsWith("@lid")) return;
    if (p === s.me.pn || l === s.me.lid) return; // never map someone else's id to your own number
    s.lidPn.set(l, p);
    // A chat first seen under the private id moves to the phone-number id.
    const t = s.directChats.get(l);
    if (t != null) { s.directChats.delete(l); if (!s.directChats.has(p)) s.directChats.set(p, t); }
  }

  /** A message's chat goes on the chat list, with its time. Groups only record the time. */
  private learnFromMessage(userId: number, s: Session, m: { key?: any; messageTimestamp?: any; pushName?: string | null }): void {
    const remote = normalizeJid(m.key?.remoteJid);
    if (!remote || isIgnoredJid(remote)) return;
    const ts = Number(m.messageTimestamp ?? 0) * 1000;
    if (isGroupJid(remote)) { this.touch(s, remote, ts); return; }
    // On your own messages the "alt" id is yours, not the other person's: only learn from theirs.
    const alt = m.key?.fromMe ? null : normalizeJid(m.key?.remoteJidAlt);
    if (remote.endsWith("@lid")) this.learnLid(s, remote, alt);
    this.rememberDirect(userId, s, remote, m.key?.fromMe ? null : (m.pushName ?? null));
    this.touch(s, (remote.endsWith("@lid") && s.lidPn.get(remote)) || remote, ts);
  }

  private touch(s: Session, jid: string, ts: number): void {
    if (!Number.isFinite(ts) || ts <= 0) return;
    s.active ??= new Map();
    if ((s.active.get(jid) ?? 0) < ts) s.active.set(jid, ts);
  }

  /** Groups from WhatsApp; one request at a time, kept 5 minutes. */
  private loadGroups(s: Session): Promise<DiscoveredChat[]> {
    if (s.groupsLoading) return s.groupsLoading;
    const sock = s.sock;
    if (!sock) return Promise.resolve(s.groups?.list ?? []);
    s.groupsLoading = sock.groupFetchAllParticipating().then((groups) => {
      const list: DiscoveredChat[] = Object.values(groups).map((g) => ({ jid: normalizeJid(g.id)!, kind: "group" as const, title: g.subject, memberCount: g.participants?.length ?? null }));
      s.groups = { at: Date.now(), list };
      return list;
    }).finally(() => { s.groupsLoading = null; });
    return s.groupsLoading;
  }

  private learnChat(userId: number, s: Session, c: { id?: string | null; name?: string | null; pnJid?: string | null; lidJid?: string | null; conversationTimestamp?: unknown }): void {
    const id = normalizeJid(c.id);
    if (!id || isIgnoredJid(id)) return;
    const t = Number((c.conversationTimestamp as { low?: number } | null)?.low ?? c.conversationTimestamp ?? 0) * 1000;
    if (isGroupJid(id)) { this.touch(s, id, t); return; }
    this.touch(s, id, t);
    if (id.endsWith("@lid")) this.learnLid(s, id, c.pnJid);
    else this.learnLid(s, c.lidJid, id);
    this.rememberDirect(userId, s, id, c.name ?? s.names.get(id) ?? null);
  }

  private rememberDirect(userId: number, s: Session, rawJid: string, title: string | null): void {
    // Keep people under their phone-number id whenever it is known, so one person is one chat.
    const jid = (rawJid.endsWith("@lid") && s.lidPn.get(rawJid)) || rawJid;
    const name = title || s.names.get(jid) || s.names.get(rawJid) || null;
    const had = s.directChats.get(jid);
    if (had !== undefined && (!name || had === name)) return;
    s.directChats.set(jid, name ?? had ?? jid.split("@")[0]!);
    void this.db.query(
      `INSERT INTO wa_known_chats (user_id, jid, title) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, jid) DO UPDATE SET title = COALESCE(EXCLUDED.title, wa_known_chats.title), updated_at = now()`,
      [userId, jid, name],
    ).catch((e) => this.log.warn({ err: String(e) }, "could not save chat"));
  }

  async refreshGroup(userId: number, groupJid: string): Promise<number> {
    const { sock } = this.requireSocket(userId);
    const meta = await sock.groupMetadata(groupJid);
    const members = meta.participants.map((p) => {
      const ids = personIds(p.id, p.lid, p.phoneNumber);
      return { ids, key: memberKey(ids)!, name: p.notify ?? p.name ?? null, isAdmin: !!p.admin };
    }).filter((m) => m.key);
    const convId = await store.upsertConversation(this.db, { externalId: normalizeJid(meta.id)!, kind: "group", title: meta.subject, memberCount: members.length });
    await store.replaceMembers(this.db, convId, members);
    return convId;
  }

  /** Follow chats chosen in onboarding. Returns conversation ids. */
  async followChats(userId: number, jids: string[]): Promise<number[]> {
    const { s } = this.requireSocket(userId);
    const ids: number[] = [];
    for (const raw of jids) {
      const jid = normalizeJid(raw);
      if (!jid || isIgnoredJid(jid)) continue;
      let convId: number;
      if (isGroupJid(jid)) {
        convId = await this.refreshGroup(userId, jid);
      } else {
        const other = personIds(jid);
        const otherPn = other.pn ?? (other.lid ? await this.pnForLid(s, other.lid) : null);
        if (!otherPn || !s.me.pn) throw new Error("Cannot follow this chat yet: WhatsApp has not shared the contact's number");
        const otherIds = { pn: otherPn, lid: other.lid };
        convId = await store.upsertConversation(this.db, { externalId: directChatKey(s.me.pn, otherPn), kind: "direct", title: null, memberCount: 2 });
        await store.replaceMembers(this.db, convId, [
          { ids: s.me, key: memberKey(s.me)!, name: null, isAdmin: false },
          { ids: otherIds, key: otherPn, name: s.names.get(jid) ?? s.directChats.get(jid) ?? null, isAdmin: false },
        ]);
      }
      await store.follow(this.db, userId, convId);
      ids.push(convId);
    }
    return ids;
  }

  /**
   * Queue a text message. Off unless the user asked for it (an invite, or a posting setting).
   * Slow and capped to keep the number safe from WhatsApp's spam detection.
   */
  async sendText(userId: number, toJid: string, body: string, purpose: string): Promise<"queued" | "dropped"> {
    const { s } = this.requireSocket(userId);
    const { rows } = await this.db.query<{ n: string }>(
      "SELECT count(*) AS n FROM wa_outbox WHERE user_id = $1 AND created_at > now() - interval '24 hours' AND status IN ('queued','sent') AND purpose <> 'chat'",
      [userId],
    );
    // A message the person typed themselves is like typing it on their phone: not capped. Automated ones are.
    const dropped = purpose !== "chat" && Number(rows[0]?.n ?? 0) >= SEND_DAILY_CAP;
    const ins = await this.db.query<{ id: number }>(
      "INSERT INTO wa_outbox (user_id, to_jid, body, purpose, status) VALUES ($1,$2,$3,$4,$5) RETURNING id::int AS id",
      [userId, toJid, purpose === "chat" ? "[chat]" : body, purpose, dropped ? "dropped" : "queued"],
    );
    if (dropped) {
      this.log.warn({ userId }, "Alert: Ban risk: daily WhatsApp send cap reached, message dropped");
      return "dropped";
    }
    const id = ins.rows[0]!.id;
    s.sendChain = s.sendChain.then(async () => {
      try {
        const sock = this.requireSocket(userId).sock;
        await sock.sendMessage(toJid, { text: body });
        await this.db.query("UPDATE wa_outbox SET status = 'sent', sent_at = now() WHERE id = $1", [id]);
      } catch (e) {
        await this.db.query("UPDATE wa_outbox SET status = 'failed' WHERE id = $1", [id]);
        this.log.warn({ err: String(e) }, "send failed");
      }
      if (purpose !== "chat") await new Promise((r) => setTimeout(r, SEND_MIN_GAP_MS + Math.floor(Math.random() * 3_000)));
    });
    return "queued";
  }

  /** Unlink Maces from the user's WhatsApp and delete the stored login. */
  async disconnect(userId: number): Promise<void> {
    const s = this.sessions.get(userId);
    if (s) {
      s.stopping = true;
      try {
        // Don't wait forever on a dead socket: unlink here after 5 s whatever WhatsApp says.
        await Promise.race([s.sock?.logout(), new Promise((r) => setTimeout(r, 5000))]);
      } catch {
        /* already closed */
      }
      try { s.sock?.end(undefined); } catch { /* already closed */ }
      s.sock = null;
      s.status = "logged_out";
    }
    await clearAuthState(this.db, userId);
    await store.setConnectionStatus(this.db, userId, "logged_out");
  }

  /** For tests: install a session without a real socket. */
  _testSession(userId: number, me: PersonIds): Session {
    const s: Session = { sock: null, status: "connected", qr: null, qrAt: 0, qrN: 0, pairingPhone: null, pairingCode: null, me, directChats: new Map(), names: new Map(), lidPn: new Map(), attempts: 0, sendChain: Promise.resolve(), stopping: false };
    this.sessions.set(userId, s);
    return s;
  }

  async shutdown(): Promise<void> {
    for (const s of this.sessions.values()) {
      s.stopping = true;
      s.sock?.end(undefined);
    }
  }
}
