import webpush from "web-push";
import type { Db as Pool } from "../db/pool.js";

/**
 * Phone and desktop notifications through Web Push, like WhatsApp's: they arrive while Maces is closed.
 * Off by default: nothing is sent until a person turns them on in Settings, which subscribes that browser.
 * Payloads are end-to-end encrypted to the browser by the Web Push standard; the push service can't read them.
 */
export type PushKind = "messages" | "calls" | "callers" | "copies" | "alerts" | "payments" | "links" | "test";
export interface PushNote { title: string; body: string; tag?: string; url?: string; actions?: { action: string; title: string; url: string }[] }
export const PUSH_KINDS: PushKind[] = ["messages", "calls", "callers", "copies", "alerts", "payments", "links"];

let current: Push | null = null;
/** Send to people; a no-op when push isn't set up (tests, local runs). Never throws. */
export function pushTo(userIds: number[], kind: PushKind, note: PushNote | ((preview: boolean) => PushNote)): void {
  if (current && userIds.length) void current.send(userIds, kind, note).catch(() => {});
}
export function setPush(p: Push | null): void { current = p; }
export function pushKey(): string | null { return current?.publicKey || null; }
export function pushNow(userIds: number[], kind: PushKind, note: PushNote) { return current ? current.send(userIds, kind, note) : Promise.resolve([]); }

export class Push {
  publicKey = "";
  constructor(private db: Pool, private log: { warn: (o: unknown, m?: string) => void } = console) {}

  async init(env: { VAPID_PUBLIC_KEY?: string; VAPID_PRIVATE_KEY?: string; VAPID_SUBJECT?: string }): Promise<this> {
    let pub = env.VAPID_PUBLIC_KEY, priv = env.VAPID_PRIVATE_KEY;
    if (!pub || !priv) {
      const { rows } = await this.db.query<{ name: string; value: string }>("SELECT name, value FROM app_keys WHERE name IN ('vapid_public','vapid_private')");
      pub = rows.find((r) => r.name === "vapid_public")?.value; priv = rows.find((r) => r.name === "vapid_private")?.value;
      if (!pub || !priv) {
        const k = webpush.generateVAPIDKeys(); pub = k.publicKey; priv = k.privateKey;
        await this.db.query("INSERT INTO app_keys (name, value) VALUES ('vapid_public',$1),('vapid_private',$2) ON CONFLICT (name) DO NOTHING", [pub, priv]);
        const again = await this.db.query<{ name: string; value: string }>("SELECT name, value FROM app_keys WHERE name IN ('vapid_public','vapid_private')");
        pub = again.rows.find((r) => r.name === "vapid_public")!.value; priv = again.rows.find((r) => r.name === "vapid_private")!.value;
      }
    }
    webpush.setVapidDetails(env.VAPID_SUBJECT || "mailto:notifications@maces.app", pub, priv);
    this.publicKey = pub;
    return this;
  }

  async send(userIds: number[], kind: PushKind, note: PushNote | ((preview: boolean) => PushNote)): Promise<{ host: string; ok: boolean; code?: number }[]> {
    const { rows } = await this.db.query<{ id: number; endpoint: string; p256dh: string; auth: string; preview: boolean }>(
      `SELECT s.id::int AS id, s.endpoint, s.p256dh, s.auth, COALESCE((u.push_prefs->>'preview')::boolean, true) AS preview
         FROM push_subs s JOIN users u ON u.id = s.user_id
         JOIN device_sessions d ON d.id=s.session_id AND d.user_id=s.user_id AND d.expires_at>now()
        WHERE s.user_id = ANY($1::bigint[]) AND COALESCE((u.push_prefs->>$2)::boolean, true)`, [userIds, kind]);
    return Promise.all(rows.map(async (s) => {
      const host = (() => { try { return new URL(s.endpoint).host; } catch { return "?"; } })();
      const n = typeof note === "function" ? note(s.preview) : note;
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ kind, ...n }), { TTL: 3600, urgency: "high" });
        await this.db.query("UPDATE push_subs SET last_ok_at = now(), last_error = NULL WHERE id = $1", [s.id]);
        return { host, ok: true };
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await this.db.query("DELETE FROM push_subs WHERE id = $1", [s.id]);
        else await this.db.query("UPDATE push_subs SET last_error = $2 WHERE id = $1", [s.id, code ?? 0]);
        if (code !== 404 && code !== 410) this.log.warn({ err: String(e).slice(0, 200), code }, "push failed");
        return { host, ok: false, code };
      }
    }));
  }
}

/** Followers of a chat who should hear about something in it, minus whoever did it. */
export async function chatAudience(db: Pool, conversationId: number, not: { userId?: number | null; pn?: string | null; lid?: string | null }): Promise<number[]> {
  const { rows } = await db.query<{ u: number }>(
    `SELECT f.user_id::int AS u FROM follows f
      WHERE f.conversation_id = $1 AND f.user_id IS DISTINCT FROM $2::bigint
        AND NOT EXISTS (SELECT 1 FROM chat_identities i WHERE i.user_id = f.user_id
              AND ((i.pn_jid IS NOT NULL AND i.pn_jid = $3) OR (i.lid_jid IS NOT NULL AND i.lid_jid = $4)))`,
    [conversationId, not.userId ?? null, not.pn ?? null, not.lid ?? null]);
  return rows.map((r) => r.u);
}
