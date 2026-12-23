/**
 * Maces shows chats as text. Text messages keep their words; everything else becomes a
 * placeholder such as "[image]". Stickers and GIFs are the only media Maces downloads, and only
 * small ones, kept for a few days (see mediaOf).
 */
export interface ExtractedText {
  body: string;
  kind: "text" | "placeholder";
}

// Minimal shape of a WhatsApp message content object (proto.IMessage).
type Msg = Record<string, any> | null | undefined;

const PLACEHOLDERS: [string, string][] = [
  ["imageMessage", "[image]"],
  ["videoMessage", "[video]"],
  ["ptvMessage", "[video note]"],
  ["audioMessage", "[voice note]"],
  ["stickerMessage", "[sticker]"],
  ["documentMessage", "[document]"],
  ["documentWithCaptionMessage", "[document]"],
  ["contactMessage", "[contact]"],
  ["contactsArrayMessage", "[contacts]"],
  ["locationMessage", "[location]"],
  ["liveLocationMessage", "[live location]"],
  ["pollCreationMessage", "[poll]"],
  ["pollCreationMessageV3", "[poll]"],
];

/** Wrappers WhatsApp puts around the real content. */
export function unwrap(m: Msg): Msg {
  let cur = m;
  for (let i = 0; i < 5 && cur; i++) {
    const inner = cur.ephemeralMessage?.message ?? cur.viewOnceMessage?.message ?? cur.viewOnceMessageV2?.message ??
      cur.viewOnceMessageV2Extension?.message ?? cur.editedMessage?.message ?? cur.documentWithCaptionMessage?.message;
    if (!inner) break;
    cur = inner;
  }
  return cur;
}

/** Returns null for things that are not chat messages (reactions, receipts, protocol updates). */
export function extractText(message: Msg): ExtractedText | null {
  const m = unwrap(message);
  if (!m) return null;
  const text = m.conversation ?? m.extendedTextMessage?.text;
  if (typeof text === "string" && text.trim()) return { body: text.slice(0, 4000), kind: "text" };
  if (m.videoMessage?.gifPlayback) {
    const caption = m.videoMessage.caption;
    return { body: typeof caption === "string" && caption.trim() ? `[gif] ${caption.slice(0, 1000)}` : "[gif]", kind: "placeholder" };
  }
  for (const [key, label] of PLACEHOLDERS) {
    if (m[key]) {
      const caption = m[key]?.caption;
      return { body: typeof caption === "string" && caption.trim() ? `${label} ${caption.slice(0, 1000)}` : label, kind: "placeholder" };
    }
  }
  return null;
}

/** A sticker, GIF or voice note in this message that Maces may keep a copy of, with its size when WhatsApp says. */
export function mediaOf(message: Msg): { kind: "sticker" | "gif" | "voice" | "image" | "video"; mime: string; size: number } | null {
  const m = unwrap(message);
  if (!m) return null;
  // "View once" photos and videos are never kept or shown in Maces.
  const viewOnce = !!(message?.viewOnceMessage || message?.viewOnceMessageV2 || message?.viewOnceMessageV2Extension || m.imageMessage?.viewOnce || m.videoMessage?.viewOnce);
  // Voice notes (and short audio) up to a minute play in Maces.
  if (m.audioMessage && Number(m.audioMessage.seconds ?? 0) <= 60) return { kind: "voice", mime: String(m.audioMessage.mimetype || "audio/ogg"), size: Number(m.audioMessage.fileLength ?? 0) };
  if (m.stickerMessage) return { kind: "sticker", mime: "image/webp", size: Number(m.stickerMessage.fileLength ?? 0) };
  if (m.videoMessage?.gifPlayback) return { kind: "gif", mime: "video/mp4", size: Number(m.videoMessage.fileLength ?? 0) };
  // Photos and short videos (up to 60 seconds) can be viewed in Maces. Maces does not send them.
  if (viewOnce) return null;
  const im = m.imageMessage;
  if (im && /^image\/(jpeg|png|webp)$/.test(String(im.mimetype || "image/jpeg"))) return { kind: "image", mime: String(im.mimetype || "image/jpeg"), size: Number(im.fileLength ?? 0) };
  const vd = m.videoMessage;
  if (vd && Number(vd.seconds ?? 0) <= 60 && String(vd.mimetype || "video/mp4").startsWith("video/mp4")) return { kind: "video", mime: "video/mp4", size: Number(vd.fileLength ?? 0) };
  return null;
}

/** A reaction made in WhatsApp: which message, and the emoji ("" means the reaction was removed). */
export function reactionOf(message: Msg): { waId: string; emoji: string } | null {
  const r = unwrap(message)?.reactionMessage;
  if (!r?.key?.id) return null;
  return { waId: String(r.key.id), emoji: String(r.text ?? "") };
}

/** A pin or unpin made in WhatsApp: which message, and for how long (seconds; 0 means unpin). */
export function pinOf(message: Msg): { waId: string; seconds: number } | null {
  const m = unwrap(message);
  const pin = m?.pinInChatMessage;
  if (!pin?.key?.id) return null;
  const type = Number(pin.type ?? 0);
  if (type !== 1 && type !== 2) return null;
  const secs = Number(message?.messageContextInfo?.messageAddOnDurationInSecs ?? m?.messageContextInfo?.messageAddOnDurationInSecs ?? 0);
  return { waId: String(pin.key.id), seconds: type === 2 ? 0 : secs > 0 ? Math.min(secs, 30 * 86400) : 7 * 86400 };
}
