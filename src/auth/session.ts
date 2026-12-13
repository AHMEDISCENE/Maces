import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

// Signed, random session cookies are accepted only while their database record is active.
export const SESSION_COOKIE = "maces_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;

function mac(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function signSession(secret: string, userId: number, now = Date.now(), ttl = SESSION_TTL_MS): string {
  const payload = `${userId}.${now + ttl}.${randomUUID()}`;
  return `${payload}.${mac(secret, payload)}`;
}

export function readSession(secret: string, token: string | undefined, now = Date.now()): number | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [id, exp, nonce, sig] = parts as [string, string, string, string];
  const expected = Buffer.from(mac(secret, `${id}.${exp}.${nonce}`));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (!/^\d+$/.test(id) || !/^\d+$/.test(exp) || Number(exp) <= now) return null;
  return Number(id);
}

/** Constant-time string comparison for shared secrets such as the Helius auth header. */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
