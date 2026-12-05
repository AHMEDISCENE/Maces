import { EventEmitter } from "node:events";
import makeWASocket, { Browsers, DisconnectReason, makeCacheableSignalKeyStore, type WASocket } from "baileys";
import pino from "pino";
import * as store from "../chats/store.js";
import type { Db } from "../db/pool.js";
import type { Sealer } from "../lib/crypto.js";
import { clearAuthState, usePostgresAuthState } from "./auth-state.js";
import { directChatKey, isGroupJid, isIgnoredJid, memberKey, normalizeJid, personIds, type PersonIds } from "./identity.js";
import { extractText } from "./text.js";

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
}

export const SEND_DAILY_CAP = 20;
export const SEND_MIN_GAP_MS = 5_000;

type Logger = { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void };

interface Session {
  sock: WASocket | null;
  status: WaStatus;
  qr: string | null;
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

  status(userId: number): { status: WaStatus; qr: string | null; pairingCode: string | null; me: PersonIds | null } {
    const s = this.sessions.get(userId);
    if (!s) return { status: "idle", qr: null, pairingCode: null, me: null };
    const waiting = s.status === "qr";
    return {
      status: s.status,
      qr: waiting && !s.pairingPhone ? s.qr : null,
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
    // Switching from QR to a typed code while WhatsApp is waiting to link.
    if (existing?.status === "qr" && existing.sock && opts.pairingPhone) {
      existing.pairingPhone = opts.pairingPhone.replace(/\D/g, "") || null;
      if (existing.pairingPhone) existing.pairingCode = await existing.sock.requestPairingCode(existing.pairingPhone);
      return;
    }
    if (existing && ["connecting", "qr", "connected"].includes(existing.status)) return;
    const s: Session = existing ?? {
      sock: null, status: "connecting", qr: null, pairingPhone: null, pairingCode: null, me: { pn: null, lid: null }, lidPn: new Map(),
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
    const baileysLog = pino({ level: "error" });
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

    sock.ev.on("messaging-history.set", ({ chats, contacts }) => {
      for (const c of contacts ?? []) if (c.id && (c.name || c.notify)) s.names.set(normalizeJid(c.id)!, (c.name || c.notify)!);
      for (const c of chats ?? []) this.learnChat(userId, s, c);
    });
    sock.ev.on("chats.upsert", (chats) => {
      for (const c of chats) this.learnChat(userId, s, c);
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
        if (c.name && pn) this.rememberDirect(userId, s, pn, c.name);
      }
    };
    sock.ev.on("contacts.upsert", learnContacts);
    sock.ev.on("contacts.update", (u) => learnContacts(u as { id?: string; name?: string; notify?: string }[]));

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      for (const m of messages) {
        // Live messages only, never old history. Messages you send yourself (from this app or another
        // linked device) arrive as "append": accepted when they are from you and recent.
        const ts = Number(m.messageTimestamp ?? 0) * 1000;
        const ownRecent = type === "append" && m.key?.fromMe && ts > Date.now() - 5 * 60_000;
        if (type !== "notify" && !ownRecent) continue;
        const remote = normalizeJid(m.key?.remoteJid);
        if (remote && !isGroupJid(remote) && !isIgnoredJid(remote)) {
          // On your own messages the "alt" id is yours, not the other person's: only learn from theirs.
          const alt = m.key?.fromMe ? null : normalizeJid(m.key?.remoteJidAlt);
          if (remote.endsWith("@lid")) this.learnLid(s, remote, alt);
          this.rememberDirect(userId, s, remote, m.key?.fromMe ? null : (m.pushName ?? null));
        }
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
  async handleMessage(userId: number, s: Session, m: { key: any; message?: any; pushName?: string | null; messageTimestamp?: any }): Promise<void> {
    const remote = normalizeJid(m.key?.remoteJid);
    if (!remote || isIgnoredJid(remote) || !m.key?.id) return;
    const text = extractText(m.message);
    if (!text) return;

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
    // Emitted once per message, even when several Maces users follow the same chat.
    if (id != null) this.emit("message", conversationId, { id, ...stored });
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
    const { s, sock } = this.requireSocket(userId);
    const groups = await sock.groupFetchAllParticipating();
    const out: DiscoveredChat[] = Object.values(groups).map((g) => ({
      jid: normalizeJid(g.id)!,
      kind: "group",
      title: g.subject,
      memberCount: g.participants?.length ?? null,
    }));
    // Direct chats: the ones saved earlier (they survive restarts) plus any seen since.
    const saved = await this.db.query<{ jid: string; title: string | null }>("SELECT jid, title FROM wa_known_chats WHERE user_id = $1", [userId]);
    const direct = new Map<string, string | null>();
    const add = (raw: string, title: string | null) => {
      const jid = (raw.endsWith("@lid") && s.lidPn.get(raw)) || raw;
      if (!direct.get(jid)) direct.set(jid, title);
    };
    for (const r of saved.rows) add(r.jid, r.title);
    for (const [jid, title] of s.directChats) add(jid, title);
    for (const [jid, title] of direct) if (jid !== s.me.pn && jid !== s.me.lid) out.push({ jid, kind: "direct", title: title || s.names.get(jid) || "+" + jid.split("@")[0]!, memberCount: 2 });
    return out.sort((a, b) => a.title.localeCompare(b.title));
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

  private learnChat(userId: number, s: Session, c: { id?: string | null; name?: string | null; pnJid?: string | null; lidJid?: string | null }): void {
    const id = normalizeJid(c.id);
    if (!id || isGroupJid(id) || isIgnoredJid(id)) return;
    if (id.endsWith("@lid")) this.learnLid(s, id, c.pnJid);
    else this.learnLid(s, c.lidJid, id);
    this.rememberDirect(userId, s, id, c.name ?? s.names.get(id) ?? null);
  }

  private rememberDirect(userId: number, s: Session, rawJid: string, title: string | null): void {
    // Keep people under their phone-number id whenever it is known, so one person is one chat.
    const jid = (rawJid.endsWith("@lid") && s.lidPn.get(rawJid)) || rawJid;
    const name = title || s.names.get(jid) || s.names.get(rawJid) || null;
    if (!s.directChats.has(jid) || name) s.directChats.set(jid, name ?? s.directChats.get(jid) ?? jid.split("@")[0]!);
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
      [userId, toJid, body, purpose, dropped ? "dropped" : "queued"],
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
        await s.sock?.logout();
      } catch {
        /* already closed */
      }
      s.sock = null;
      s.status = "logged_out";
    }
    await clearAuthState(this.db, userId);
    await store.setConnectionStatus(this.db, userId, "logged_out");
  }

  /** For tests: install a session without a real socket. */
  _testSession(userId: number, me: PersonIds): Session {
    const s: Session = { sock: null, status: "connected", qr: null, pairingPhone: null, pairingCode: null, me, directChats: new Map(), names: new Map(), lidPn: new Map(), attempts: 0, sendChain: Promise.resolve(), stopping: false };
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
