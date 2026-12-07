/**
 * WhatsApp IDs ("JIDs"). A person can appear as a phone-number ID ("2348012345678@s.whatsapp.net")
 * or a private LID ("123456789@lid") that hides their number. Device suffixes (":12") are removed.
 */

export function normalizeJid(jid: string | null | undefined): string | null {
  if (!jid) return null;
  const at = jid.indexOf("@");
  if (at < 0) return null;
  if (/@tgg?$/.test(jid)) return /^-?[0-9]+@tgg?$/.test(jid) ? jid : null; // Telegram ids are kept as they are
  const user = jid.slice(0, at).split(":")[0]!;
  let server = jid.slice(at + 1);
  if (server === "c.us") server = "s.whatsapp.net";
  if (!user) return null;
  return `${user}@${server}`;
}

/** Telegram: people are "<id>@tg", groups and channels "<id>@tgg". They follow the same rules as WhatsApp ids. */
export const isGroupJid = (jid: string) => jid.endsWith("@g.us") || jid.endsWith("@tgg");
export const isLidJid = (jid: string) => jid.endsWith("@lid");
export const isPnJid = (jid: string) => jid.endsWith("@s.whatsapp.net") || jid.endsWith("@tg");
export const isTelegramJid = (jid: string | null | undefined) => !!jid && /@tgg?$/.test(jid);

/** Chats Maces never follows: status updates, broadcast lists, channels. */
export function isIgnoredJid(jid: string): boolean {
  return jid === "status@broadcast" || jid.endsWith("@broadcast") || jid.endsWith("@newsletter");
}

/**
 * Both people in a one-on-one chat must land on the same conversation row, but each side sees the
 * other's ID. The key is the two phone-number IDs, sorted.
 */
export function directChatKey(a: string, b: string): string {
  return [a, b].sort().join("|");
}

export interface PersonIds {
  pn: string | null;
  lid: string | null;
}

/** Build both forms of a person's ID from whatever WhatsApp supplied. */
export function personIds(...candidates: (string | null | undefined)[]): PersonIds {
  let pn: string | null = null;
  let lid: string | null = null;
  for (const c of candidates) {
    const n = normalizeJid(c);
    if (!n) continue;
    if (!pn && isPnJid(n)) pn = n;
    if (!lid && isLidJid(n)) lid = n;
  }
  return { pn, lid };
}

/** Same person if either ID matches. */
export function samePerson(a: PersonIds, b: PersonIds): boolean {
  return (!!a.pn && a.pn === b.pn) || (!!a.lid && a.lid === b.lid);
}

export function memberKey(ids: PersonIds): string | null {
  return ids.pn ?? ids.lid;
}
