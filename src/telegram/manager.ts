import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import bigInt from "big-integer";
import { getPeerId } from "telegram/Utils.js";
import { Api, TelegramClient } from "telegram";
import { CustomFile } from "telegram/client/uploads.js";
import { NewMessage, type NewMessageEvent } from "telegram/events/index.js";
import { EditedMessage, type EditedMessageEvent } from "telegram/events/EditedMessage.js";
import { Raw } from "telegram/events/Raw.js";
import { Logger, LogLevel } from "telegram/extensions/Logger.js";
import { StringSession } from "telegram/sessions/index.js";
import * as store from "../chats/store.js";
import type { Db } from "../db/pool.js";
import type { Sealer } from "../lib/crypto.js";
import { directChatKey, memberKey, type PersonIds } from "../whatsapp/identity.js";
import { type DiscoveredChat, MEDIA_MAX, SEND_DAILY_CAP, SEND_MIN_GAP_MS } from "../whatsapp/manager.js";

/**
 * Telegram, linked the same way as WhatsApp: the person's own account, signed in from Maces like a
 * second Telegram app (QR code, or phone number and code). Maces itself runs no bot, but bots people
 * use (in groups, or in a private chat like a trading bot) work: their buttons show and can be pressed.
 * Maces reads followed chats,
 * stores nothing from chats that are not followed, and sends slowly and capped, as with WhatsApp.
 *
 * Ids: people are "<id>@tg", groups and channels "<id>@tgg" (Telegram's marked id, negative).
 */

export type TgStatus = "idle" | "connecting" | "qr" | "code" | "password" | "connected" | "disconnected" | "logged_out";

type Logger_ = { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void };

interface Session {
  deleted?: Map<number, number>;
  client: TelegramClient | null;
  status: TgStatus;
  qr: string | null;
  qrExpiresAt: number;
  /** Waiting for the person to type the login code or their two-step password in Maces. */
  waitCode?: ((v: string) => void) | null;
  waitPassword?: ((v: string) => void) | null;
  hint: string | null;
  error: string | null;
  me: PersonIds;
  names: Map<string, string>;
  /** Senders already looked up: true for bots (Rick, Phanes, buy bots, trading bots...). */
  bots: Map<string, boolean>;
  botMenus: Map<string, { at: number; v: { isBot: boolean; commands: { command: string; description: string }[] } }>;
  chats?: { at: number; list: DiscoveredChat[] } | null;
  online: Map<string, boolean>;
  sendChain: Promise<unknown>;
  stopping: boolean;
  picTimes?: number[];
  awayTimer?: NodeJS.Timeout;
}

const tgUser = (id: unknown) => `${String(id)}@tg`;
const tgGroup = (id: unknown) => `${String(id)}@tgg`;
const idOf = (jid: string) => jid.replace(/@tgg?$/, "");

/** Telegram shows text as text; everything else becomes a placeholder such as "[image]". */
export function tgText(m: Api.Message): { body: string; kind: "text" | "placeholder" } | null {
  const words = (m.message ?? "").trim();
  if (words) return { body: words.slice(0, 4000), kind: "text" };
  const md = m.media;
  if (!md) return null;
  if (md instanceof Api.MessageMediaPhoto) return { body: "[image]", kind: "placeholder" };
  if (md instanceof Api.MessageMediaGeo || md instanceof Api.MessageMediaGeoLive || md instanceof Api.MessageMediaVenue) return { body: "[location]", kind: "placeholder" };
  if (md instanceof Api.MessageMediaContact) return { body: "[contact]", kind: "placeholder" };
  if (md instanceof Api.MessageMediaPoll) return { body: "[poll]", kind: "placeholder" };
  if (md instanceof Api.MessageMediaDocument) {
    const attrs = md.document instanceof Api.Document ? md.document.attributes : [];
    if (attrs.some((a) => a instanceof Api.DocumentAttributeSticker)) return { body: "[sticker]", kind: "placeholder" };
    if (attrs.some((a) => a instanceof Api.DocumentAttributeAnimated)) return { body: "[gif]", kind: "placeholder" };
    const audio = attrs.find((a) => a instanceof Api.DocumentAttributeAudio) as Api.DocumentAttributeAudio | undefined;
    if (audio) return { body: audio.voice ? "[voice note]" : "[audio]", kind: "placeholder" };
    const video = attrs.find((a) => a instanceof Api.DocumentAttributeVideo) as Api.DocumentAttributeVideo | undefined;
    if (video) return { body: video.roundMessage ? "[video note]" : "[video]", kind: "placeholder" };
    return { body: "[document]", kind: "placeholder" };
  }
  return null;
}

/** One button under a bot's message: press it (callback), open a link, or (other) use Telegram for it. */
export type TgButton = { t: string; k: "cb" | "url" | "other"; d?: string; u?: string };
/** A bot's buttons: inline ones under the message, and reply-keyboard ones that send their text. */
export type TgMarkup = { inline?: TgButton[][]; reply?: string[][]; hide?: true; force?: true };
/** Where a stored message is in Telegram, for a reply or a button press. */
export type TgMsgRef = { waId: string; extOwner: number | null; extMsgId: number | null; sentAt: Date; senderPn: string | null };
const safeUrl = (u: unknown) => (typeof u === "string" && /^https?:\/\//i.test(u) && u.length <= 2048 ? u : undefined);
export function tgMarkup(m: Api.Message): TgMarkup | null {
  const r = m.replyMarkup;
  const text = (t: unknown) => String(t ?? "").slice(0, 64);
  if (r instanceof Api.ReplyInlineMarkup) {
    const inline = r.rows.slice(0, 12).map((row) => row.buttons.slice(0, 8).map((b): TgButton => {
      if (b instanceof Api.KeyboardButtonCallback && !b.requiresPassword) return { t: text(b.text), k: "cb", d: Buffer.from(b.data).toString("base64") };
      const u = safeUrl((b as { url?: unknown }).url);
      if (u) return { t: text(b.text), k: "url", u };
      return { t: text((b as { text?: unknown }).text), k: "other" };
    })).filter((row) => row.length);
    return inline.length ? { inline } : null;
  }
  if (r instanceof Api.ReplyKeyboardMarkup) {
    const reply = r.rows.slice(0, 12).map((row) => row.buttons.slice(0, 8).map((b) => text((b as { text?: unknown }).text)).filter(Boolean)).filter((row) => row.length);
    return reply.length ? { reply } : null;
  }
  if (r instanceof Api.ReplyKeyboardHide) return { hide: true };
  // "Reply to this message": the bot reads the answer only from a reply (BONKbot's buy amount, for one).
  if (r instanceof Api.ReplyKeyboardForceReply) return { force: true };
  return null;
}

/**
 * Message ids in channels and supergroups are the same for everyone; in direct chats and small
 * groups each account numbers them itself. Those get a key every follower computes the same way,
 * so a message two Maces users both receive is stored once.
 */
function messageKey(m: Api.Message, senderKey: string | null, body: string): string {
  if (m.peerId instanceof Api.PeerChannel) return String(m.id);
  return `d:${m.date}:${senderKey ?? ""}:${createHash("sha1").update(body).digest("hex").slice(0, 12)}`;
}

function nameOfEntity(e: unknown): string | null {
  if (e instanceof Api.User) return [e.firstName, e.lastName].filter(Boolean).join(" ") || (e.username ? "@" + e.username : null);
  if (e instanceof Api.Chat || e instanceof Api.Channel) return e.title || null;
  return null;
}

export async function removeChannelMessages(db: Db, userId: number, u: Api.UpdateDeleteChannelMessages) {
  const chat = tgGroup(getPeerId(new Api.PeerChannel({ channelId: u.channelId })));
  const cid = await store.followedConversationId(db, userId, chat);
  if (cid) await store.removeMessages(db, cid, u.messages.map(String), null);
}

/** true: Telegram says this login is over. false: it works. null: no answer, which proves nothing. */
export async function refused(client: Pick<TelegramClient, "invoke">): Promise<boolean | null> {
  try { await client.invoke(new Api.updates.GetState()); return false; }
  catch (e) { return (e as { code?: number }).code === 401 || /AUTH_KEY|SESSION_(REVOKED|EXPIRED)|USER_DEACTIVATED/.test(String((e as { errorMessage?: string }).errorMessage ?? "")) ? true : null; }
}

export class TelegramManager extends EventEmitter {
  private sessions = new Map<number, Session>();

  constructor(
    private readonly db: Db,
    private readonly sealer: Sealer,
    private readonly log: Logger_,
    private readonly api: { id: number; hash: string },
  ) {
    super();
  }

  status(userId: number): { status: TgStatus; qr: string | null; qrExpiresInMs: number | null; hint: string | null; error: string | null; me: PersonIds | null } {
    const s = this.sessions.get(userId);
    if (!s) return { status: "idle", qr: null, qrExpiresInMs: null, hint: null, error: null, me: null };
    return {
      status: s.status,
      qr: s.status === "qr" ? s.qr : null,
      qrExpiresInMs: s.status === "qr" && s.qrExpiresAt ? Math.max(0, s.qrExpiresAt - Date.now()) : null,
      hint: s.status === "password" ? s.hint : null,
      error: s.error,
      me: s.status === "connected" ? s.me : null,
    };
  }

  /** Restart sessions that were connected before the server restarted. */
  async restoreAll(): Promise<void> {
    const { rows } = await this.db.query<{ user_id: number }>("SELECT user_id::int AS user_id FROM tg_sessions WHERE session IS NOT NULL AND status IN ('connected', 'disconnected')");
    for (const r of rows) await this.connect(r.user_id).catch((e) => this.log.error({ err: String(e), userId: r.user_id }, "telegram restore failed"));
  }

  /** Someone who ends Maces' session in Telegram's own settings isn't announced to us: ask now and then. */
  async checkLinks(): Promise<void> {
    for (const [userId, s] of this.sessions) {
      if (s.status === "disconnected" && !s.stopping) { await this.connect(userId).catch(() => {}); continue; }
      if (s.status !== "connected" || !s.client || !(await refused(s.client)) || s.status !== "connected") continue;
      s.stopping = true; s.status = "logged_out";
      await s.client.destroy().catch(() => {});
      await this.saveStatus(userId, "logged_out", null);
      this.emit("status", userId, "logged_out");
    }
  }

  private async saveStatus(userId: number, status: TgStatus, session?: string | null): Promise<void> {
    if (session === undefined) {
      await this.db.query(
        `INSERT INTO tg_sessions (user_id, status) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now()`,
        [userId, status]);
    } else {
      await this.db.query(
        `INSERT INTO tg_sessions (user_id, status, session) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET status = EXCLUDED.status, session = EXCLUDED.session, updated_at = now()`,
        [userId, status, session == null ? null : this.sealer.seal(session)]);
    }
  }

  /**
   * Start linking, or reconnect a stored login. With a phone number Telegram sends a code to the
   * person's Telegram app; without one Maces shows a QR code to scan in Telegram (Settings, Devices).
   */
  async connect(userId: number, opts: { phone?: string } = {}): Promise<void> {
    const existing = this.sessions.get(userId);
    if (existing && existing.status === "connected") return;
    // A new attempt while one is waiting replaces it (e.g. switching from QR to phone number).
    if (existing && existing.client && ["qr", "code", "password", "connecting"].includes(existing.status)) {
      if (opts.phone === undefined && existing.status !== "connecting") return;
      existing.stopping = true;
      await existing.client.destroy().catch(() => {});
    }
    const { rows } = await this.db.query<{ session: Buffer | null }>("SELECT session FROM tg_sessions WHERE user_id = $1", [userId]);
    let saved = "";
    try { saved = rows[0]?.session ? this.sealer.open(rows[0].session) : ""; } catch { saved = ""; }
    const s: Session = {
      client: null, status: "connecting", qr: null, qrExpiresAt: 0, hint: null, error: null, me: { pn: null, lid: null },
      names: new Map(), bots: new Map(), botMenus: new Map(), online: new Map(), sendChain: Promise.resolve(), stopping: false,
    };
    this.sessions.set(userId, s);
    const client = new TelegramClient(new StringSession(saved), this.api.id, this.api.hash, {
      connectionRetries: 5, baseLogger: new Logger(LogLevel.NONE), deviceModel: "Maces", appVersion: "1.0",
    });
    s.client = client;
    try { await client.connect(); }
    catch (e) { s.status = "disconnected"; throw e; }
    if (saved) {
      const no = await refused(client);
      if (no === false) return this.ready(userId, s);
      if (no === null) { s.status = "disconnected"; await client.destroy().catch(() => {}); throw new Error("Telegram didn't answer"); } // try again later, keep the login
      await this.saveStatus(userId, "logged_out", null); // the stored login no longer works
      this.emit("status", userId, "logged_out");
    }
    if (opts.phone === undefined && saved) { s.status = "logged_out"; return; }

    const ask = (kind: "code" | "password", hint?: string) => new Promise<string>((resolve) => {
      s.status = kind;
      s.hint = hint ?? null;
      if (kind === "code") s.waitCode = resolve; else s.waitPassword = resolve;
    });
    const onError = async (err: Error) => {
      const msg = String(err?.message ?? err);
      if (s.stopping) return true;
      if (/PHONE_CODE_INVALID/.test(msg)) { s.error = "That code is not right. Check Telegram and try again."; return false; }
      if (/PASSWORD_HASH_INVALID/.test(msg)) { s.error = "That password is not right."; return false; }
      s.error = /PHONE_NUMBER_INVALID/.test(msg) ? "Telegram does not know that number. Use the country code, e.g. 2348012345678."
        : /PHONE_CODE_EXPIRED/.test(msg) ? "That code expired. Start again."
        : /FLOOD/.test(msg) ? "Telegram asked Maces to wait before trying again. Try in a few minutes."
        : "Telegram did not accept the login. Try again.";
      s.status = "idle";
      this.log.warn({ userId, err: msg }, "telegram login failed");
      return true;
    };
    const done = () => { if (!s.stopping) return this.ready(userId, s); };
    if (opts.phone) {
      const phone = "+" + opts.phone.replace(/\D/g, "");
      void client.start({ phoneNumber: phone, phoneCode: () => ask("code"), password: (h) => ask("password", h), onError })
        .then(done).catch((e) => void onError(e));
    } else {
      void client.signInUserWithQrCode({ apiId: this.api.id, apiHash: this.api.hash }, {
        qrCode: async ({ token, expires }) => {
          s.status = "qr";
          s.qr = "tg://login?token=" + token.toString("base64url");
          s.qrExpiresAt = expires * 1000;
        },
        password: (h) => ask("password", h),
        onError,
      }).then(done).catch((e) => void onError(e));
    }
  }

  /** The login code Telegram sent, or the two-step password, typed in Maces. Never stored. */
  answer(userId: number, kind: "code" | "password", value: string): boolean {
    const s = this.sessions.get(userId);
    const waiter = kind === "code" ? s?.waitCode : s?.waitPassword;
    if (!s || !waiter || s.status !== kind) return false;
    s.error = null;
    s.status = "connecting";
    if (kind === "code") s.waitCode = null; else s.waitPassword = null;
    waiter(value);
    return true;
  }

  private async ready(userId: number, s: Session): Promise<void> {
    const client = s.client!;
    const me = await client.getMe();
    s.me = { pn: tgUser(me.id), lid: null };
    s.status = "connected";
    s.error = null;
    s.qr = null;
    await this.saveStatus(userId, "connected", String(client.session.save()));
    await store.saveIdentity(this.db, userId, s.me, nameOfEntity(me));
    client.addEventHandler((e: NewMessageEvent) => {
      this.handleMessage(userId, s, e.message).catch((err) => this.log.warn({ err: String(err) }, "telegram message failed"));
    }, new NewMessage({}));
    client.addEventHandler((e: EditedMessageEvent) => {
      this.handleEdit(userId, s, e.message).catch((err) => this.log.warn({ err: String(err) }, "telegram edit failed"));
    }, new EditedMessage({}));
    // A delete can arrive while getSender or saveMessage is still in flight.
    const pending = new Map<number, number>();
    s.deleted = pending;
    client.addEventHandler(async (u: unknown) => {
      if (!s.me.pn) return;
      try {
        if (u instanceof Api.UpdateDeleteMessages) {
          const now = Date.now();
          for (const [id, until] of pending) if (until < now) pending.delete(id);
          for (const id of u.messages) pending.set(id, now + 120_000);
          await store.removeTelegramMessages(this.db, userId, s.me.pn, u.messages);
        } else if (u instanceof Api.UpdateDeleteChannelMessages) {
          await removeChannelMessages(this.db, userId, u);
        }
      } catch { this.log.warn({}, "Telegram deletion failed"); }
    }, new Raw({ types: [Api.UpdateDeleteMessages, Api.UpdateDeleteChannelMessages] }));
    client.addEventHandler((u: unknown) => {
      if (u instanceof Api.UpdateUserStatus) s.online.set(tgUser(u.userId), u.status instanceof Api.UserStatusOnline);
    }, new Raw({ types: [Api.UpdateUserStatus] }));
    // The chat list also fills Telegram's address book in this session, so sending works at once.
    void this.listChats(userId).catch(() => {});
    this.log.info({ userId }, "telegram connected");
  }

  async handleMessage(userId: number, s: Session, m: Api.Message): Promise<void> {
    if (!(m instanceof Api.Message) || !s.me.pn) return;
    const chatId = m.chatId?.toString();
    if (!chatId) return;
    const text = tgText(m);
    if (!text) return;
    let externalId: string;
    let sender: PersonIds;
    if (m.peerId instanceof Api.PeerUser) {
      const other = tgUser(chatId);
      if (other === s.me.pn) return; // Saved Messages
      externalId = directChatKey(s.me.pn, other);
      sender = m.out ? s.me : { pn: other, lid: null };
    } else {
      externalId = tgGroup(chatId);
      const from = m.senderId?.toString();
      sender = m.out ? s.me : { pn: from ? tgUser(from) : null, lid: null };
    }
    const conversationId = await store.followedConversationId(this.db, userId, externalId);
    if (!conversationId) return; // not followed: ignored and never stored
    let senderName: string | null = null;
    let fromBot = false;
    if (!m.out) {
      const known = sender.pn ? s.names.get(sender.pn) : undefined;
      const seen = sender.pn ? s.bots.get(sender.pn) : undefined;
      const ent = known && seen !== undefined ? undefined : await m.getSender().catch(() => undefined);
      fromBot = seen ?? (ent instanceof Api.User && !!ent.bot);
      if (sender.pn) s.bots.set(sender.pn, fromBot);
      senderName = known || nameOfEntity(ent) || m.postAuthor || null;
      if (senderName && sender.pn) s.names.set(sender.pn, senderName);
      // Bots stay in the chat, marked as bots, so nobody mistakes a buy bot for a person.
      if (fromBot && senderName && !senderName.endsWith(" (bot)")) senderName += " (bot)";
    }
    const stored = {
      conversationId,
      waId: messageKey(m, sender.pn, text.body),
      sender,
      senderName,
      body: text.body,
      kind: text.kind,
      sentAt: m.date ? new Date(m.date * 1000) : new Date(),
      markup: tgMarkup(m),
      account: m.peerId instanceof Api.PeerChannel ? undefined : s.me.pn,
      extOwner: userId,
      extMsgId: m.id,
    };
    const id = await store.saveMessage(this.db, stored);
    if (stored.account && (s.deleted?.get(m.id) ?? 0) > Date.now()) {
      await store.removeTelegramMessages(this.db, userId, stored.account, [m.id]);
      return;
    }
    // A bot's message is shown, but never counted as a call: bots repeat contracts people post and
    // post every buy, which would flood Top callers and use up the chat's token lookups.
    if (id != null) {
      const ref=m.replyTo instanceof Api.MessageReplyHeader ? m.replyTo.replyToMsgId : null;
      const replyKey=ref && !stored.account ? String(ref) : undefined;
      const replyMid=ref && stored.account && text.body.length<60 ?
        (await this.db.query("SELECT message_id FROM telegram_message_refs WHERE owner_id=$1 AND account=$2 AND external_id=$3 LIMIT 1",[userId,stored.account,ref]).catch(()=>({rows:[]}))).rows[0]?.message_id : undefined;
      this.emit("message", conversationId, { id, ...stored, fromBot,replyMid,replyKey,forwarded:!!m.fwdFrom });
    }
  }

  /** Bots edit their messages all the time (a trading bot updates the same message after a button press). */
  async handleEdit(userId: number, s: Session, m: Api.Message): Promise<void> {
    if (!(m instanceof Api.Message) || !s.me.pn) return;
    const chatId = m.chatId?.toString();
    if (!chatId) return;
    const text = tgText(m);
    if (!text) return;
    const externalId = m.peerId instanceof Api.PeerUser ? directChatKey(s.me.pn, tgUser(chatId)) : tgGroup(chatId);
    const conversationId = await store.followedConversationId(this.db, userId, externalId);
    if (!conversationId) return;
    const where = m.peerId instanceof Api.PeerChannel ? { waId: String(m.id) } : { owner: userId, msgId: m.id };
    await store.updateMessage(this.db, conversationId, where, { body: text.body, kind: text.kind, markup: tgMarkup(m) });
  }

  /**
   * Press a bot's button, as Telegram would. Returns what the bot answered: a short note, a pop-up,
   * or a link to open. The bot usually also edits its message or sends a new one, which arrives as usual.
   */
  async pressButton(userId: number, toJid: string, msg: TgMsgRef, data: string):
    Promise<{ text: string | null; alert: boolean; url: string | null }> {
    const { client } = this.requireClient(userId);
    const peer = await this.peer(userId, toJid);
    const msgId = await this.idOn(userId, peer, msg);
    if (msgId == null) throw new Error("Couldn't find that message in Telegram any more.");
    try {
      const r = await client.invoke(new Api.messages.GetBotCallbackAnswer({ peer, msgId, data: Buffer.from(data, "base64") }));
      return { text: r.message ? String(r.message).slice(0, 400) : null, alert: !!r.alert, url: safeUrl(r.url) ?? null };
    } catch (e) {
      const m = String((e as Error).message || e);
      if (/BOT_RESPONSE_TIMEOUT|timeout/i.test(m)) return { text: null, alert: false, url: null }; // the bot is slow; its reply still arrives as a message
      if (/MESSAGE_ID_INVALID|DATA_INVALID/i.test(m)) throw new Error("That button has expired. Use the bot's newest message.");
      throw new Error("Telegram refused that button: " + m.slice(0, 80));
    }
  }

  /** This account's Telegram id for a stored message (another follower may have stored it). */
  private async idOn(userId: number, peer: Api.TypeInputPeer, msg: TgMsgRef): Promise<number | null> {
    if (msg.extOwner === userId && msg.extMsgId != null) return msg.extMsgId;
    if (/^[0-9]+$/.test(msg.waId)) return Number(msg.waId);
    const { client } = this.requireClient(userId);
    const date = Math.floor(msg.sentAt.getTime() / 1000);
    const near = await client.getMessages(peer, { limit: 40, offsetDate: date + 1 });
    const hit = near.find((x) => x instanceof Api.Message && x.date === date && (!msg.senderPn || (x.senderId && tgUser(x.senderId) === msg.senderPn)));
    return hit?.id ?? null;
  }

  /** Is this direct chat a bot, and what commands does it offer (from the bot's own menu)? */
  async botCommands(userId: number, toJid: string): Promise<{ isBot: boolean; commands: { command: string; description: string }[] }> {
    const { s, client } = this.requireClient(userId);
    const hit = s.botMenus.get(toJid);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.v;
    const peer = await this.peer(userId, toJid);
    if (!(peer instanceof Api.InputPeerUser)) return { isBot: false, commands: [] };
    const full = await client.invoke(new Api.users.GetFullUser({ id: new Api.InputUser({ userId: peer.userId, accessHash: peer.accessHash }) }));
    const user = full.users.find((u) => u instanceof Api.User && String(u.id) === String(peer.userId)) as Api.User | undefined;
    const v = {
      isBot: !!user?.bot,
      commands: (full.fullUser.botInfo?.commands ?? []).slice(0, 30).map((c) => ({ command: String(c.command).slice(0, 32), description: String(c.description ?? "").slice(0, 80) })),
    };
    s.botMenus.set(toJid, { at: Date.now(), v });
    return v;
  }

  private requireClient(userId: number): { s: Session; client: TelegramClient } {
    const s = this.sessions.get(userId);
    if (!s?.client || s.status !== "connected") throw new Error("Telegram is not linked. Link it in Settings.");
    return { s, client: s.client };
  }

  /** Telegram needs to have seen a chat in this session before it can send there. */
  private async peer(userId: number, jid: string): Promise<Api.TypeInputPeer> {
    const { s, client } = this.requireClient(userId);
    if (jid === s.me.pn) return new Api.InputPeerSelf(); // your own Saved Messages (alerts)
    const id = bigInt(idOf(jid));
    try { return await client.getInputEntity(id); }
    catch { await client.getDialogs({ limit: 300 }); return client.getInputEntity(id); }
  }

  async listChats(userId: number): Promise<DiscoveredChat[]> {
    const { s, client } = this.requireClient(userId);
    if (s.chats && Date.now() - s.chats.at < 5 * 60_000) return s.chats.list;
    const dialogs = await client.getDialogs({ limit: 300 });
    const list: DiscoveredChat[] = [];
    for (const d of dialogs) {
      if (!d.id) continue;
      const e = d.entity;
      if (e instanceof Api.User) {
        if (e.self || e.deleted) continue;
        const jid = tgUser(d.id);
        // Bots you talk to (trading bots and the like) can be followed and used from Maces too.
        const name = nameOfEntity(e) ? nameOfEntity(e) + (e.bot ? " (bot)" : "") : null;
        if (name) s.names.set(jid, name);
        if (e.status) s.online.set(jid, e.status instanceof Api.UserStatusOnline);
        list.push({ jid, kind: "direct", title: name || "Telegram user", memberCount: 2, lastActiveAt: d.date ? d.date * 1000 : null });
      } else if (e instanceof Api.Chat || e instanceof Api.Channel) {
        if ((e as Api.Chat).deactivated || (e as Api.Chat).left) continue;
        const count = (e as { participantsCount?: number }).participantsCount ?? null;
        list.push({ jid: tgGroup(d.id), kind: "group", title: e.title || "Telegram group", memberCount: count, lastActiveAt: d.date ? d.date * 1000 : null });
      }
    }
    list.sort((a, b) => (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0) || a.title.localeCompare(b.title));
    s.chats = { at: Date.now(), list };
    return list;
  }

  /**
   * Which of these people Telegram says are online now (only those who share it). While Maces is
   * open and in view the person shows as online, as with WhatsApp, and goes offline 90 seconds later.
   */
  onlineNow(userId: number, jids: string[]): Set<string> {
    const out = new Set<string>();
    const s = this.sessions.get(userId);
    if (!s?.client || s.status !== "connected") return out;
    const client = s.client;
    if (!s.awayTimer) void client.invoke(new Api.account.UpdateStatus({ offline: false })).catch(() => {});
    clearTimeout(s.awayTimer);
    s.awayTimer = setTimeout(() => { s.awayTimer = undefined; void client.invoke(new Api.account.UpdateStatus({ offline: true })).catch(() => {}); }, 90_000);
    s.awayTimer.unref?.();
    for (const j of jids) if (s.online.get(j)) out.add(j);
    return out;
  }

  nameOf(userId: number, jid: string): string | null {
    return this.sessions.get(userId)?.names.get(jid) ?? null;
  }

  inChatList(userId: number, jid: string): boolean {
    return !!this.sessions.get(userId)?.chats?.list.some((c) => c.jid === jid);
  }

  /** null: no picture. undefined: not available right now. */
  async profilePicture(userId: number, jid: string): Promise<{ image: Buffer; mime: string } | null | undefined> {
    const s = this.sessions.get(userId);
    if (!s?.client || s.status !== "connected") return undefined;
    const now = Date.now();
    s.picTimes = (s.picTimes ?? []).filter((t) => now - t < 10 * 60_000);
    if (s.picTimes.length >= 120) return undefined;
    s.picTimes.push(now);
    try {
      const p = await this.peer(userId, jid);
      const got = await Promise.race([s.client.downloadProfilePhoto(p, { isBig: false }), new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), 8000))]);
      if (!Buffer.isBuffer(got) || !got.length) return null;
      return got.length < 400_000 ? { image: got, mime: "image/jpeg" } : null;
    } catch { return undefined; }
  }

  async refreshGroup(userId: number, groupJid: string): Promise<number> {
    const { s, client } = this.requireClient(userId);
    const p = await this.peer(userId, groupJid);
    const entity = await client.getEntity(p);
    const title = nameOfEntity(entity);
    const total = (entity as { participantsCount?: number }).participantsCount ?? null;
    // Big channels only show their members to admins; then Maces knows the count but not the list.
    let users: Api.User[] = [];
    try { users = await client.getParticipants(p, { limit: 500 }); } catch { users = []; }
    const members = users.filter((u) => !u.bot && !u.deleted).map((u) => {
      const ids: PersonIds = { pn: tgUser(u.id), lid: null };
      const name = nameOfEntity(u);
      if (name) s.names.set(ids.pn!, name);
      return { ids, key: ids.pn!, name, isAdmin: false };
    });
    if (!members.some((m) => m.key === s.me.pn)) members.push({ ids: s.me, key: s.me.pn!, name: null, isAdmin: false });
    const convId = await store.upsertConversation(this.db, { externalId: groupJid, kind: "group", title, memberCount: total ?? members.length });
    await store.replaceMembers(this.db, convId, members);
    if (total && total > members.length) await store.upsertConversation(this.db, { externalId: groupJid, kind: "group", title, memberCount: total });
    return convId;
  }

  async followChats(userId: number, jids: string[]): Promise<number[]> {
    const { s } = this.requireClient(userId);
    const ids: number[] = [];
    for (const jid of jids) {
      let convId: number;
      if (/^-?[0-9]+@tgg$/.test(jid)) convId = await this.refreshGroup(userId, jid);
      else if (/^[0-9]+@tg$/.test(jid) && jid !== s.me.pn) {
        convId = await store.upsertConversation(this.db, { externalId: directChatKey(s.me.pn!, jid), kind: "direct", title: null, memberCount: 2 });
        await store.replaceMembers(this.db, convId, [
          { ids: s.me, key: memberKey(s.me)!, name: null, isAdmin: false },
          { ids: { pn: jid, lid: null }, key: jid, name: s.names.get(jid) ?? null, isAdmin: false },
        ]);
      } else continue;
      await store.follow(this.db, userId, convId);
      ids.push(convId);
    }
    return ids;
  }

  /** Same rules as WhatsApp: typed messages go at once, automated ones are slow and capped per day. */
  async sendText(userId: number, toJid: string, body: string, purpose: string, replyTo?: TgMsgRef): Promise<"queued" | "dropped"> {
    const { s } = this.requireClient(userId);
    const { rows } = await this.db.query<{ n: string }>(
      "SELECT count(*) AS n FROM wa_outbox WHERE user_id = $1 AND created_at > now() - interval '24 hours' AND status IN ('queued','sent') AND purpose <> 'chat'",
      [userId],
    );
    const dropped = purpose !== "chat" && Number(rows[0]?.n ?? 0) >= SEND_DAILY_CAP;
    const ins = await this.db.query<{ id: number }>(
      "INSERT INTO wa_outbox (user_id, to_jid, body, purpose, status) VALUES ($1,$2,$3,$4,$5) RETURNING id::int AS id",
      [userId, toJid, purpose === "chat" ? "[chat]" : body, purpose, dropped ? "dropped" : "queued"],
    );
    if (dropped) {
      this.log.warn({ userId }, "Alert: Ban risk: daily send cap reached, Telegram message dropped");
      return "dropped";
    }
    const id = ins.rows[0]!.id;
    s.sendChain = s.sendChain.then(async () => {
      try {
        const { client } = this.requireClient(userId);
        const peer = await this.peer(userId, toJid);
        const replyId = replyTo ? await this.idOn(userId, peer, replyTo).catch(() => null) : null;
        const sent = await client.sendMessage(peer, { message: body, ...(replyId ? { replyTo: replyId } : {}) });
        await this.db.query("UPDATE wa_outbox SET status = 'sent', sent_at = now() WHERE id = $1", [id]);
        await this.handleMessage(userId, s, sent).catch(() => {});
      } catch (e) {
        await this.db.query("UPDATE wa_outbox SET status = 'failed' WHERE id = $1", [id]);
        this.log.warn({ err: String(e) }, "telegram send failed");
      }
      if (purpose !== "chat") await new Promise((r) => setTimeout(r, SEND_MIN_GAP_MS + Math.floor(Math.random() * 3_000)));
    });
    return "queued";
  }

  /** Send a file and wait for Telegram to take it, so a refusal shows as an error. */
  private async sendFile(userId: number, toJid: string, label: string, file: CustomFile, extra: { voiceNote?: boolean; attributes?: Api.TypeDocumentAttribute[] }): Promise<"sent"> {
    const { s, client } = this.requireClient(userId);
    const ins = await this.db.query<{ id: number }>(
      "INSERT INTO wa_outbox (user_id, to_jid, body, purpose, status) VALUES ($1,$2,$3,'chat','queued') RETURNING id::int AS id",
      [userId, toJid, label],
    );
    const id = ins.rows[0]!.id;
    const job = s.sendChain.then(async () => {
      const sent = await client.sendFile(await this.peer(userId, toJid), { file, ...extra });
      await this.db.query("UPDATE wa_outbox SET status = 'sent', sent_at = now() WHERE id = $1", [id]);
      await this.handleMessage(userId, s, sent).catch(() => {});
    });
    s.sendChain = job.catch(() => {});
    try {
      await Promise.race([job, new Promise((_, no) => setTimeout(() => no(new Error("Telegram did not answer in time")), 30_000))]);
    } catch (e) {
      await this.db.query("UPDATE wa_outbox SET status = 'failed' WHERE id = $1", [id]);
      throw e;
    }
    return "sent";
  }

  async sendGif(userId: number, toJid: string, gif: { id: string; mp4: string; preview: string }): Promise<"sent"> {
    this.requireClient(userId);
    if (!/^https:\/\/media[0-9]?\.giphy\.com\//.test(gif.mp4)) throw new Error("Not a Giphy file");
    const r = await fetch(gif.mp4, { signal: AbortSignal.timeout(15_000), redirect: "error" });
    if (!r.ok) throw new Error("Could not get that GIF");
    const video = Buffer.from(await r.arrayBuffer());
    if (!video.length || video.length > MEDIA_MAX.send) throw new Error("That GIF is too big to send");
    return this.sendFile(userId, toJid, `[gif] giphy:${gif.id}`, new CustomFile("gif.mp4", video.length, "", video), { attributes: [new Api.DocumentAttributeAnimated()] });
  }

  async sendVoice(userId: number, toJid: string, voice: { ogg: Buffer; mp3: Buffer; seconds: number }): Promise<"sent"> {
    return this.sendFile(userId, toJid, "[voice note]", new CustomFile("voice.ogg", voice.ogg.length, "", voice.ogg), {
      voiceNote: true,
      attributes: [new Api.DocumentAttributeAudio({ voice: true, duration: Math.max(1, Math.round(voice.seconds)) })],
    });
  }

  async sendSticker(userId: number, toJid: string, sticker: Buffer, _sourceMessageId: number): Promise<"sent"> {
    return this.sendFile(userId, toJid, "[sticker]", new CustomFile("sticker.webp", sticker.length, "", sticker), {
      attributes: [new Api.DocumentAttributeSticker({ alt: "", stickerset: new Api.InputStickerSetEmpty() })],
    });
  }

  /** Telegram's own id for a stored message (direct chats and small groups are looked up by time). */
  private async realId(userId: number, toJid: string, waId: string): Promise<number | null> {
    if (/^[0-9]+$/.test(waId)) return Number(waId);
    const [, date, sender, hash] = waId.split(":");
    const { client } = this.requireClient(userId);
    const near = await client.getMessages(await this.peer(userId, toJid), { limit: 40, offsetDate: Number(date) + 1 });
    const s = this.sessions.get(userId)!;
    for (const m of near) {
      if (!(m instanceof Api.Message) || m.date !== Number(date)) continue;
      const from = m.out ? s.me.pn : m.peerId instanceof Api.PeerUser ? tgUser(m.chatId) : m.senderId ? tgUser(m.senderId) : null;
      const t = tgText(m);
      if (t && (from ?? "") === sender && messageKey(m, from, t.body).endsWith(hash!)) return m.id;
    }
    return null;
  }

  /** Pin or unpin in the real Telegram chat, then in Maces. Telegram pins have no end, Maces' copy does. */
  async pinMessage(userId: number, toJid: string, conversationId: number, msg: { waId: string; senderPn: string | null; senderLid: string | null }, seconds: number): Promise<void> {
    const { client } = this.requireClient(userId);
    const id = await this.realId(userId, toJid, msg.waId);
    if (id == null) throw new Error("Telegram no longer has that message");
    const p = await this.peer(userId, toJid);
    const work = seconds > 0 ? client.pinMessage(p, id, { notify: false }) : client.unpinMessage(p, id);
    await Promise.race([work, new Promise((_, no) => setTimeout(() => no(new Error("Telegram did not answer in time")), 10_000))]);
    const { rows } = await this.db.query<{ id: number }>("SELECT id::int AS id FROM messages WHERE conversation_id = $1 AND wa_id = $2", [conversationId, msg.waId]);
    const mid = rows[0]?.id;
    if (mid == null) return;
    if (seconds <= 0) await this.db.query("DELETE FROM message_pins WHERE message_id = $1", [mid]);
    else await this.db.query(
      `INSERT INTO message_pins (message_id, conversation_id, pinned_by_user, expires_at) VALUES ($1,$2,$3, now() + make_interval(secs => $4))
       ON CONFLICT (message_id) DO UPDATE SET pinned_by_user = EXCLUDED.pinned_by_user, pinned_at = now(), expires_at = EXCLUDED.expires_at`,
      [mid, conversationId, userId, seconds]);
    this.emit("pins", conversationId);
  }

  /** React in the real Telegram chat ("" takes it back), then in Maces. */
  async reactMessage(userId: number, toJid: string, conversationId: number, msg: { waId: string; senderPn: string | null; senderLid: string | null }, emoji: string): Promise<void> {
    const { client } = this.requireClient(userId);
    const id = await this.realId(userId, toJid, msg.waId);
    if (id == null) throw new Error("Telegram no longer has that message");
    const p = await this.peer(userId, toJid);
    const work = client.invoke(new Api.messages.SendReaction({ peer: p, msgId: id, reaction: emoji ? [new Api.ReactionEmoji({ emoticon: emoji })] : [] }));
    await Promise.race([work, new Promise((_, no) => setTimeout(() => no(new Error("Telegram did not answer in time")), 10_000))]);
    await store.saveReaction(this.db, conversationId, msg.waId, this.sessions.get(userId)!.me, emoji);
  }

  /** Sign Maces out of the person's Telegram and delete the stored login. */
  async disconnect(userId: number): Promise<void> {
    const s = this.sessions.get(userId);
    if (s) {
      s.stopping = true;
      // Don't wait forever on a stuck connection: unlink here after 5 s whatever Telegram says.
      const capped = (p: Promise<unknown> | undefined) => Promise.race([p?.catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
      if (s.client && s.status === "connected") await capped(s.client.invoke(new Api.auth.LogOut()));
      await capped(s.client?.destroy());
      s.client = null;
      s.status = "logged_out";
    }
    this.sessions.delete(userId);
    await this.saveStatus(userId, "logged_out", null);
  }

  async shutdown(): Promise<void> {
    for (const s of this.sessions.values()) {
      s.stopping = true;
      await s.client?.disconnect().catch(() => {});
    }
  }
}
