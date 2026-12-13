import { changed } from "../lib/live.js";
import type { Db } from "../db/pool.js";
import type { PersonIds } from "../whatsapp/identity.js";
import { hideSecrets } from "./secrets.js";

/** Telegram ids end in "@tg" (people) or "@tgg" (groups); everything else is WhatsApp. */
export function platformOf(id: string | null | undefined): "telegram" | "whatsapp" {
  return id && /@tgg?$|@tgg?\|/.test(id) ? "telegram" : "whatsapp";
}

export interface MemberInput {
  ids: PersonIds;
  key: string;
  name: string | null;
  isAdmin: boolean;
}

export async function upsertConversation(
  db: Db,
  c: { externalId: string; kind: "group" | "direct"; title: string | null; memberCount: number },
): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO conversations (platform, external_id, kind, title, member_count) VALUES ($5, $1, $2, $3, $4)
     ON CONFLICT (platform, external_id) DO UPDATE SET title = COALESCE(EXCLUDED.title, conversations.title),
       member_count = EXCLUDED.member_count, updated_at = now()
     RETURNING id::int AS id`,
    [c.externalId, c.kind, c.title, c.memberCount, platformOf(c.externalId)],
  );
  return rows[0]!.id;
}

/** Replaces the member list with the current one from WhatsApp; people who left are removed. */
export async function replaceMembers(db: Db, conversationId: number, members: MemberInput[]): Promise<void> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM conversation_members WHERE conversation_id = $1", [conversationId]);
    for (const m of members) {
      await client.query(
        `INSERT INTO conversation_members (conversation_id, member_key, pn_jid, lid_jid, display_name, is_admin)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (conversation_id, member_key) DO NOTHING`,
        [conversationId, m.key, m.ids.pn, m.ids.lid, m.name, m.isAdmin],
      );
    }
    await client.query("UPDATE conversations SET member_count = $2, updated_at = now() WHERE id = $1", [conversationId, members.length]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function follow(db: Db, userId: number, conversationId: number): Promise<void> {
  await db.query("INSERT INTO follows (user_id, conversation_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [userId, conversationId]);
}

export async function unfollow(db: Db, userId: number, conversationId: number): Promise<void> {
  await db.query("DELETE FROM follows WHERE user_id = $1 AND conversation_id = $2", [userId, conversationId]);
}

/** The conversation id if this user follows the chat; null means "do not store anything from it". */
export async function followedConversationId(db: Db, userId: number, externalId: string): Promise<number | null> {
  const { rows } = await db.query<{ id: number }>(
    `SELECT c.id::int AS id FROM conversations c JOIN follows f ON f.conversation_id = c.id
     WHERE c.platform = $3 AND c.external_id = $1 AND f.user_id = $2`,
    [externalId, userId, platformOf(externalId)],
  );
  return rows[0]?.id ?? null;
}

/** Hide wallet secrets, with a note naming the app this chat is on. Skips the lookup when there's nothing to hide. */
async function hideFor(db: Db, conversationId: number, body: string): Promise<string> {
  if (hideSecrets(body) === body) return body;
  const { rows } = await db.query<{ platform: "telegram" | "whatsapp" }>("SELECT platform FROM conversations WHERE id = $1", [conversationId]);
  return hideSecrets(body, rows[0]?.platform ?? "whatsapp");
}

export async function saveMessage(
  db: Db,
  m: { conversationId: number; waId: string; sender: PersonIds; senderName: string | null; body: string; kind: "text" | "placeholder"; sentAt: Date;
    markup?: unknown; account?: string; extOwner?: number; extMsgId?: number },
): Promise<number | null> {
  // Returns the new row id, or null when the message was already stored (e.g. two followers got it).
  // A wallet key in the text is swapped for a note first; this changes the caller's copy on purpose,
  // so nothing passed on after saving (live updates, call checks) carries the key either.
  m.body = await hideFor(db, m.conversationId, m.body);
  const r = await db.query<{ id: number }>(
    `INSERT INTO messages (conversation_id, wa_id, sender_pn, sender_lid, sender_name, body, kind, sent_at, markup, ext_owner, ext_msg_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (conversation_id, wa_id) DO NOTHING RETURNING id::int AS id`,
    [m.conversationId, m.waId, m.sender.pn, m.sender.lid, m.senderName, m.body, m.kind, m.sentAt,
     m.markup ? JSON.stringify(m.markup) : null, m.extOwner ?? null, m.extMsgId ?? null],
  );
  const id = r.rows[0]?.id ?? null;
  if (m.account && m.extOwner && m.extMsgId != null) {
    await db.query(`INSERT INTO telegram_message_refs(owner_id,account,external_id,message_id)
      SELECT $1,$2,$3,id FROM messages WHERE conversation_id=$4 AND wa_id=$5 FOR KEY SHARE
      ON CONFLICT DO NOTHING`, [m.extOwner, m.account, m.extMsgId, m.conversationId, m.waId]);
  }
  if (id != null) changed(m.conversationId, "messages");
  return id;
}

/**
 * Someone reacted to a message (or took the reaction back with an empty emoji). One reaction per
 * person per message. A person can show up by phone id or by LID, so both are matched.
 */
export async function saveReaction(db: Db, conversationId: number, waId: string, who: PersonIds, emoji: string): Promise<boolean> {
  // Fill in the other id when the chat's member list or a linked account knows both.
  if (!who.pn || !who.lid) {
    const { rows: k } = await db.query<{ pn: string | null; lid: string | null }>(
      `SELECT pn_jid AS pn, lid_jid AS lid FROM conversation_members WHERE conversation_id = $1 AND (($2::text IS NOT NULL AND pn_jid = $2) OR ($3::text IS NOT NULL AND lid_jid = $3))
       UNION ALL SELECT pn_jid, lid_jid FROM chat_identities WHERE ($2::text IS NOT NULL AND pn_jid = $2) OR ($3::text IS NOT NULL AND lid_jid = $3)`,
      [conversationId, who.pn, who.lid]);
    who = { pn: who.pn ?? k.find((x) => x.pn)?.pn ?? null, lid: who.lid ?? k.find((x) => x.lid)?.lid ?? null };
  }
  const reactor = who.pn ?? who.lid;
  if (!reactor) return false;
  const { rows } = await db.query<{ id: number }>("SELECT id::int AS id FROM messages WHERE conversation_id = $1 AND wa_id = $2", [conversationId, waId]);
  const mid = rows[0]?.id;
  if (mid == null) return false;
  await db.query(
    `DELETE FROM message_reactions WHERE message_id = $1 AND (reactor = $2 OR ($3::text IS NOT NULL AND reactor_pn = $3) OR ($4::text IS NOT NULL AND reactor_lid = $4))`,
    [mid, reactor, who.pn, who.lid]);
  const e = emoji.trim().slice(0, 16);
  if (e) await db.query("INSERT INTO message_reactions (message_id, reactor, reactor_pn, reactor_lid, emoji) VALUES ($1,$2,$3,$4,$5)", [mid, reactor, who.pn, who.lid, e]);
  changed(conversationId, "messages");
  return true;
}

// A local deletion affects only the viewer. Shared revocations remove the original
// and its media, pins and reactions, and prevent a delayed copy from restoring it.
export async function removeMessages(db: Db, conversationId: number, keys: string[], viewer: number | null) {
  if (!keys.length) return;
  const ids = [...new Set(keys)].sort();
  if (viewer !== null) {
    await db.query("INSERT INTO hidden_messages SELECT $1,$2,unnest($3::text[]) ON CONFLICT DO NOTHING", [viewer, conversationId, ids]);
  } else {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const params = [conversationId, ids];
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text || ':' || k,0)) FROM unnest($2::text[]) k", params);
      await client.query("INSERT INTO revoked_messages SELECT $1,unnest($2::text[]) ON CONFLICT DO NOTHING", params);
      await client.query("DELETE FROM messages WHERE conversation_id=$1 AND wa_id=ANY($2::text[])", params);
      await client.query("COMMIT");
    } catch (e) { await client.query("ROLLBACK"); throw e; }
    finally { client.release(); }
  }
  changed(conversationId, "messages");
}

// Ordinary Telegram delete updates identify messages only within one account.
// A channel update instead carries the channel id and shared message numbers.
export async function removeTelegramMessages(db: Db, owner: number, account: string, ids: number[]) {
  if (!ids.length) return;
  const { rows } = await db.query<{ cid: number; keys: string[]; bot: boolean }>(
    `SELECT m.conversation_id::int AS cid, array_agg(m.wa_id) AS keys,
      (c.kind='direct' AND m.sender_name LIKE '% (bot)') AS bot
     FROM telegram_message_refs r JOIN messages m ON m.id=r.message_id
     JOIN conversations c ON c.id=m.conversation_id
     WHERE r.owner_id=$1 AND r.account=$2 AND r.external_id=ANY($3::bigint[])
     GROUP BY m.conversation_id,bot`, [owner, account, ids]);
  for (const row of rows) await removeMessages(db, row.cid, row.keys, row.bot ? null : owner);
}

/** A bot edited its message (new text or new buttons): update Maces' copy. */
export async function updateMessage(
  db: Db, conversationId: number, where: { waId: string } | { owner: number; msgId: number },
  m: { body: string; kind: "text" | "placeholder"; markup: unknown },
): Promise<boolean> {
  m = { ...m, body: await hideFor(db, conversationId, m.body) };
  const r = "waId" in where
    ? await db.query("UPDATE messages SET body = $3, kind = $4, markup = $5 WHERE conversation_id = $1 AND wa_id = $2", [conversationId, where.waId, m.body, m.kind, m.markup ? JSON.stringify(m.markup) : null])
    : await db.query("UPDATE messages SET body = $4, kind = $5, markup = $6 WHERE conversation_id = $1 AND ext_owner = $2 AND ext_msg_id = $3", [conversationId, where.owner, where.msgId, m.body, m.kind, m.markup ? JSON.stringify(m.markup) : null]);
  if (r.rowCount) changed(conversationId, "messages");
  return !!r.rowCount;
}

export async function saveIdentity(db: Db, userId: number, ids: PersonIds, name: string | null): Promise<void> {
  await db.query(
    `INSERT INTO chat_identities (user_id, platform, pn_jid, lid_jid, display_name) VALUES ($1, $5, $2, $3, $4)
     ON CONFLICT (user_id, platform) DO UPDATE SET pn_jid = EXCLUDED.pn_jid, lid_jid = COALESCE(EXCLUDED.lid_jid, chat_identities.lid_jid),
       display_name = COALESCE(EXCLUDED.display_name, chat_identities.display_name), linked_at = now()`,
    [userId, ids.pn, ids.lid, name, platformOf(ids.pn ?? ids.lid)],
  );
  if (name) await db.query("UPDATE users SET display_name = COALESCE(display_name, $2) WHERE id = $1", [userId, name]);
}

export async function setConnectionStatus(db: Db, userId: number, status: string): Promise<void> {
  await db.query(
    `INSERT INTO wa_connections (user_id, status) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now()`,
    [userId, status],
  );
}
