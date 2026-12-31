import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "../db/pool.js";
import { readSession, signSession, SESSION_COOKIE, SESSION_TTL_MS } from "./session.js";

const JUDGE_COOKIE = "maces_judge";
const JUDGE_TTL = 2 * 60 * 60_000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function deviceLabel(ua: string) {
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" :
    /Windows/.test(ua) ? "Windows" : /Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  const browser = /Edg/.test(ua) ? "Edge" : /Firefox|FxiOS/.test(ua) ? "Firefox" : /Chrome|CriOS/.test(ua) ? "Chrome" :
    /Safari/.test(ua) ? "Safari" : "Browser";
  return os ? browser + " on " + os : browser;
}

type Session = { id: string; uid: number; judge: boolean; verified: Date; signer:string|null };

export function installDevices(app: FastifyInstance, db: Db, secret: string, secure: boolean, demoId: number, code: string) {
  const judgeSecret = secret + ":judge:" + digest(code);
  const active = new WeakMap<FastifyRequest, Session>();
  const userId = (req: FastifyRequest) => active.get(req)?.uid ?? null;
  const judgeId = (req: FastifyRequest) => active.get(req)?.judge ? userId(req) : null;
  const recent = (req: FastifyRequest) => {
    const session = active.get(req);
    return !!session && !session.judge && Date.now() - session.verified.getTime() < 5 * 60_000;
  };

  async function lookup(req: FastifyRequest) {
    for (const judge of [false, true]) {
      const raw = req.cookies[judge ? JUDGE_COOKIE : SESSION_COOKIE];
      if (!raw) continue;
      const uid = readSession(judge ? judgeSecret : secret, raw);
      if (!uid || (judge && (code.length < 12 || uid !== demoId))) continue;
      const { rows } = await db.query<Session & { seen: Date }>(
        "SELECT id, user_id::int AS uid, judge, verified_wallet AS signer, created_at AS verified, last_seen AS seen FROM device_sessions WHERE token_hash=$1 AND user_id=$2 AND judge=$3 AND expires_at > now()",
        [digest(raw), uid, judge]);
      const row = rows[0];
      if (!row) continue;
      if (Date.now() - row.seen.getTime() >= 60_000)
        await db.query("UPDATE device_sessions SET last_seen=now() WHERE id=$1", [row.id]);
      return row;
    }
    return null;
  }
  app.addHook("preHandler", async (req) => {
    if (!req.url.startsWith("/api/")) return;
    const row = await lookup(req);
    if (row) active.set(req, row);
  });
  async function revoke(req: FastifyRequest) {
    const tokens = [req.cookies[SESSION_COOKIE], req.cookies[JUDGE_COOKIE]].filter((v): v is string => !!v);
    if (tokens.length) await db.query("DELETE FROM device_sessions WHERE token_hash = ANY($1::text[])", [tokens.map(digest)]);
  }
  function clear(reply: FastifyReply) {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    reply.clearCookie(JUDGE_COOKIE, { path: "/" });
  }
  async function issue(req: FastifyRequest, reply: FastifyReply, uid: number, judge = false, signer:string|null=null) {
    const ttl = judge ? JUDGE_TTL : SESSION_TTL_MS;
    const raw = signSession(judge ? judgeSecret : secret, uid, Date.now(), ttl);
    await db.query("DELETE FROM device_sessions WHERE expires_at <= now()");
    const previous = active.get(req);
    if (!judge && previous && !previous.judge && previous.uid === uid) {
      // Keep this browser's push subscription when refreshing its signature.
      const updated = await db.query("UPDATE device_sessions SET token_hash=$1, verified_wallet=$4, created_at=now(), expires_at=$2 WHERE id=$3 AND expires_at>now()",
        [digest(raw), new Date(Date.now()+ttl), previous.id, signer]);
      if (!updated.rowCount) throw new Error("Session ended during verification");
    } else {
      await db.query("INSERT INTO device_sessions(id,user_id,token_hash,judge,label,expires_at,verified_wallet) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [randomUUID(), uid, digest(raw), judge, deviceLabel(req.headers["user-agent"] || ""), new Date(Date.now()+ttl), signer]);
      await revoke(req);
    }
    reply.setCookie(judge ? JUDGE_COOKIE : SESSION_COOKIE, raw, {
      path: "/", httpOnly: true, secure, sameSite: "lax", maxAge: ttl / 1000,
    });
    reply.clearCookie(judge ? SESSION_COOKIE : JUDGE_COOKIE, { path: "/" });
  }

  app.post("/api/auth/logout", async (req, reply) => {
    await revoke(req);
    clear(reply);
    return { ok: true };
  });
  app.get("/api/me/devices", async (req, reply) => {
    const session = active.get(req);
    if (!session || session.judge) return reply.code(403).send({ error: "Sign in with your wallet first" });
    const { rows } = await db.query(
      'SELECT id, label, judge, last_seen AS "lastSeen", created_at AS "signedIn", id=$2 AS current FROM device_sessions WHERE user_id=$1 AND expires_at>now() ORDER BY current DESC,last_seen DESC',
      [session.uid, session.id]);
    return { devices: rows, verified: recent(req) };
  });
  app.delete<{ Params: { id: string } }>("/api/me/devices/:id", async (req, reply) => {
    const s = active.get(req);
    if (!s || s.judge) return reply.code(403).send({ error: "Sign in with your wallet first" });
    const id = req.params.id;
    const all = id === "all";
    const result = all ? await db.query("DELETE FROM device_sessions WHERE user_id=$1", [s.uid])
      : await db.query("DELETE FROM device_sessions WHERE user_id=$1 AND id=$2", [s.uid, id]);
    if (!result.rowCount) return reply.code(404).send({ error: "Session already closed" });
    if (all || s.id === id) clear(reply);
    return { ok: true };
  });
  return { signer:(req:FastifyRequest)=>active.get(req)?.signer, sessionId: (req: FastifyRequest) => active.get(req)?.id, userId, judgeId, issue, clear, recent, stillActive: async (req: FastifyRequest) =>
    (await lookup(req))?.id === active.get(req)?.id && active.has(req) };
}
