import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { buildEvmMessage, signerOf } from "../evm/siwe.js";
import type { WalletRef } from "../trades/sync.js";
import type { installDevices } from "./devices.js";
import { newNonce, NONCE_TTL_MS } from "./siws.js";

const LINK_TTL_MS = 10 * 60_000;
const ADDRESS = z.string().transform((a) => a.toLowerCase()).pipe(z.string().regex(/^0x[0-9a-f]{40}$/));

/**
 * Ethereum-style wallets (Phantom, Zerion, Base app, MetaMask and others). They join an account that
 * already has a Solana wallet, and can sign in to it afterwards. On a phone the wallet's own browser
 * isn't signed in to Maces, so the account makes a one-time link that adds a wallet and nothing else.
 * The same link adds a Solana wallet (src/app.ts), through what this returns.
 */
export function installEvmSignIn(app: FastifyInstance, ctx: { maintenance:()=>boolean; owner:(uid:number)=>Promise<boolean>; db: Db; devices: ReturnType<typeof installDevices>; origin: URL; verifyAgain: string; on: boolean; linked: (w: WalletRef) => void }) {
  const { db, devices, origin } = ctx;
  const links = new Map<string, { uid: number; until: number }>(), forLink = new Map<string, string>();
  const link = (t: unknown) => { const l = typeof t === "string" ? links.get(t) : undefined; return l && l.until > Date.now() ? l : null; };
  const nameOf = async (uid: number) => {
    const { rows } = await db.query<{ name: string | null; address: string | null }>("SELECT u.display_name AS name, (SELECT address FROM wallets WHERE user_id = u.id AND network = 'solana' ORDER BY id LIMIT 1) AS address FROM users u WHERE u.id = $1", [uid]);
    const r = rows[0], name = (r?.name ?? "").replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 40), a = r?.address;
    return [name, a ? `${a.slice(0, 4)}...${a.slice(-4)}` : ""].filter(Boolean).join(", ") || "your account";
  };
  const statementFor = async (uid: number) => `Prove this wallet is yours, for the Maces account ${await nameOf(uid)}. This is not a transaction, costs no fees and can't move money.`;
  const off = (reply: FastifyReply) => reply.code(503).send({ error: "Ethereum-style chains wallets are not set up on this server" });

  app.post("/api/auth/evm/link", async (req, reply) => {
    if (!ctx.on) return off(reply);
    const uid = devices.userId(req);
    if (uid == null) return reply.code(401).send({ error: "Sign in first" });
    if (!devices.recent(req)) return reply.code(403).send({ error: ctx.verifyAgain, verifyWallet: true });
    for (const [k, l] of links) if (l.until < Date.now() || l.uid === uid) links.delete(k);
    for (const [k, t] of forLink) if (!links.has(t)) forLink.delete(k);
    const token = randomBytes(24).toString("base64url");
    links.set(token, { uid, until: Date.now() + LINK_TTL_MS });
    return { url: `${origin.origin}/add/${token}`, validForMs: LINK_TTL_MS };
  });
  app.get<{ Params: { token: string } }>("/api/auth/evm/link/:token", async (req, reply) => {
    const l = link(req.params.token);
    return l ? { account: await nameOf(l.uid) } : reply.code(404).send({ error: "This link has expired. Go back to Maces and tap the wallet again." });
  });

  app.post("/api/auth/evm/nonce", async (req, reply) => {
    if (!ctx.on) return off(reply);
    const b = z.object({ address: ADDRESS, link: z.string().max(64).optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Not an Ethereum address" });
    const l = b.data.link ? link(b.data.link) : null;
    if (b.data.link && !l) return reply.code(404).send({ error: "This link has expired. Go back to Maces and tap the wallet again." });
    const nonce = newNonce(), joins = l?.uid ?? devices.userId(req);
    const statement = joins != null ? await statementFor(joins) : undefined;
    const message = buildEvmMessage({ domain: origin.host, origin: origin.origin, address: b.data.address, nonce, issuedAt: new Date(), statement });
    await db.query("DELETE FROM auth_nonces WHERE expires_at < now()");
    await db.query("INSERT INTO auth_nonces (nonce, address, message, expires_at) VALUES ($1,$2,$3,$4)", [nonce, b.data.address, message, new Date(Date.now() + NONCE_TTL_MS)]);
    if (b.data.link) forLink.set(nonce, b.data.link);
    return { nonce, message };
  });

  app.post("/api/auth/evm/verify", async (req: FastifyRequest, reply) => {
    if (!ctx.on) return off(reply);
    const b = z.object({ address: ADDRESS, nonce: z.string().max(200), signature: z.string().max(2000), name: z.string().max(40).optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Missing address, nonce or signature" });
    const { address, nonce, signature } = b.data;
    // Single use, like the Solana sign-in: gone whether or not the signature is right.
    const { rows } = await db.query<{ message: string; address: string; expires_at: Date }>("DELETE FROM auth_nonces WHERE nonce = $1 RETURNING message, address, expires_at", [nonce]);
    const row = rows[0], token = forLink.get(nonce), l = token ? link(token) : null;
    forLink.delete(nonce);
    if (!row || row.address !== address || row.expires_at < new Date() || (token && !l)) return reply.code(400).send({ error: "That request expired. Try again." });
    if (signerOf(row.message, signature) !== address) return reply.code(401).send({ error: signature.length > 132 ? "This is a smart wallet, which Maces can't check yet. Use a regular account in your wallet app." : "Signature does not match this wallet" });

    const owner = (await db.query<{ uid: number }>("SELECT user_id::int AS uid FROM wallets WHERE network = 'evm' AND address = $1", [address])).rows[0]?.uid ?? null;
    const me = l?.uid ?? devices.userId(req);
    if (owner != null && me != null && owner !== me) return reply.code(409).send({ error: "This wallet is already linked to another Maces account" });
    if (ctx.maintenance() && (owner == null || !await ctx.owner(owner) || l)) return reply.code(503).send({error:"Maces is temporarily paused."});
    if (owner == null) {
      if (me == null) return reply.code(404).send({ error: "This wallet isn't linked to Maces yet. Sign in with your Solana wallet first, then add this one in Settings." });
      if (!l && !devices.recent(req)) return reply.code(403).send({ error: ctx.verifyAgain, verifyWallet: true });
      const made = await db.query<WalletRef>(
        "INSERT INTO wallets (user_id, network, address, signed_message, signature, can_receive, label) VALUES ($1, 'evm', $2, $3, $4, false, $5) ON CONFLICT DO NOTHING RETURNING id::int AS id, address, network", [me, address, row.message, signature, b.data.name?.trim().slice(0, 24) || null]);
      if (!made.rows[0]) return reply.code(409).send({ error: "This wallet was just linked. Refresh the page." });
      ctx.linked(made.rows[0]);
    }
    // The one-time link only adds a wallet: it never signs that browser in.
    if (l) { links.delete(token!); return { userId: null, added: owner == null }; }
    if (owner != null) await devices.issue(req, reply, owner, false, address);
    return { userId: me ?? owner, added: owner == null };
  });
  return { uidOf: (t: unknown) => link(t)?.uid ?? null, used: (t: string) => { links.delete(t); }, statementFor };
}
