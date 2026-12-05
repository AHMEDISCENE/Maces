/**
 * Maces shows chats as text only. Text messages keep their words; everything else becomes a
 * placeholder such as "[image]". Media is never downloaded.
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
function unwrap(m: Msg): Msg {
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
  for (const [key, label] of PLACEHOLDERS) {
    if (m[key]) {
      const caption = m[key]?.caption;
      return { body: typeof caption === "string" && caption.trim() ? `${label} ${caption.slice(0, 1000)}` : label, kind: "placeholder" };
    }
  }
  return null;
}
