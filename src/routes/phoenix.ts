import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { Transfers } from "../pay/transfer.js";
import { PhoenixError, type Built, type Phoenix } from "../perps/phoenix.js";

/**
 * Leveraged trading on Phoenix (about 115 markets: crypto, stocks, FX, commodities). Maces builds
 * each transaction for the person's own linked wallet and checks it on Solana first; the browser
 * wallet signs; Maces sends it only if every step that moves money is exactly what it built, for
 * this person, once, within two minutes. Every trade sits in its own isolated account, so one bad
 * trade can never eat the rest.
 */
interface Ctx {
  db: Db;
  phoenix: Phoenix | null;
  requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null;
  now?: () => number;
}

interface Wallet { id: number; address: string }
type Kind = "register" | "open" | "close" | "withdraw" | "exits";
const PENDING_TTL_MS = 2 * 60_000;
export const PHOENIX_REQUESTS_PER_MINUTE = 30;
const SYMBOL = z.string().regex(/^[A-Za-z0-9._-]{1,24}$/);
const WALLET = z.number().int().positive().optional();

export async function registerPhoenixRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, requireUser } = ctx;
  const now = ctx.now ?? Date.now;
  const perUser = new Map<number, number[]>();
  const pending = new Map<string, { uid: number; kind: Kind; built: Built; at: number }>();

  function phxOr503(reply: FastifyReply): Phoenix | null {
    if (!ctx.phoenix) void reply.code(503).send({ error: "Leveraged trading is not set up on this server" });
    return ctx.phoenix;
  }
  function limited(uid: number): boolean {
    const minuteAgo = now() - 60_000;
    const recent = (perUser.get(uid) ?? []).filter((t) => t > minuteAgo);
    if (recent.length >= PHOENIX_REQUESTS_PER_MINUTE) return true;
    recent.push(now()); perUser.set(uid, recent);
    return false;
  }
  async function wallet(uid: number, walletId?: number): Promise<Wallet | null> {
    const { rows } = await db.query<Wallet>(
      "SELECT id::int AS id, address FROM wallets WHERE user_id = $1 AND network = 'solana' AND ($2::bigint IS NULL OR id = $2) ORDER BY id LIMIT 1", [uid, walletId ?? null]);
    return rows[0] ?? null;
  }
  const slippage = async (uid: number) => (await db.query<{ s: number }>("SELECT perp_slippage_bps AS s FROM users WHERE id = $1", [uid])).rows[0]?.s;
  function hold(uid: number, kind: Kind, built: Built) {
    for (const [k, o] of pending) if (now() - o.at > PENDING_TTL_MS) pending.delete(k);
    const id = randomUUID();
    pending.set(id, { uid, kind, built, at: now() });
    return id;
  }
  function fail(reply: FastifyReply, e: unknown) {
    if (e instanceof PhoenixError) return reply.code(e.status >= 500 ? 502 : e.status).send({ error: e.message });
    throw e;
  }
  /** Shared first steps for every write: signed in, set up, not flooding Phoenix, body valid, wallet linked. */
  async function begin<T extends z.ZodTypeAny>(req: FastifyRequest, reply: FastifyReply, schema: T): Promise<{ uid: number; p: Phoenix; b: z.infer<T>; w: Wallet } | null> {
    const uid = requireUser(req, reply);
    if (uid == null) return null;
    const p = phxOr503(reply);
    if (!p) return null;
    const b = schema.safeParse(req.body);
    if (!b.success) { void reply.code(400).send({ error: b.error.issues[0]?.message || "Check the trade details" }); return null; }
    if (limited(uid)) { void reply.code(429).send({ error: "Too many requests, wait a few seconds" }); return null; }
    const w = await wallet(uid, (b.data as { walletId?: number }).walletId);
    if (!w) { void reply.code(404).send({ error: "Link a Solana wallet first" }); return null; }
    return { uid, p, b: b.data, w };
  }

  // Every Phoenix market with its price, 24h change and top leverage. Shared, kept 30 seconds by Phoenix.markets().
  app.get("/api/phoenix/markets", async (req, reply) => {
    if (requireUser(req, reply) == null) return;
    const p = phxOr503(reply);
    if (!p) return;
    try { return { markets: await p.markets(), via: "Phoenix" }; } catch (e) { return fail(reply, e); }
  });

  app.get("/api/phoenix/comparison", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = phxOr503(reply);
    if (!p) return;
    const query = z.object({ walletId: z.coerce.number().int().positive(), symbol: SYMBOL }).safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: "Choose a wallet and market" });
    if (limited(uid)) return reply.code(429).send({ error: "Try again in a minute" });
    const w = await wallet(uid, query.data.walletId);
    if (!w) return reply.code(404).send({ error: "Wallet unavailable" });
    reply.header("Cache-Control", "private, no-store");
    try { return { ...await p.comparison(query.data.symbol, w.address), slippage: (await slippage(uid) ?? 100) / 10000 }; }
    catch (e) { return fail(reply, e); }
  });

  // The wallet's Phoenix account: set up or not, spare balance, and open trades.
  app.get<{ Querystring: { walletId?: string } }>("/api/phoenix/state", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = phxOr503(reply);
    if (!p) return;
    const id = z.coerce.number().int().positive().optional().safeParse(req.query.walletId);
    const w = await wallet(uid, id.success ? id.data : undefined);
    if (!w) return { registered: false, balanceUsd: 0, withdrawableUsd: 0, positions: [], wallet: null, via: "Phoenix" };
    try {
      const st = await p.state(w.address);
      // Remembered so the warning near liquidation knows whom to look at. Not worth failing the page for.
      if (st.registered) await db.query("INSERT INTO phoenix_wallets (wallet_id, read_at, open) VALUES ($1,$2,$3) ON CONFLICT (wallet_id) DO UPDATE SET read_at = excluded.read_at, open = excluded.open", [w.id, new Date(now()), st.positions.length]).catch(() => {});
      return { ...st, wallet: w.address, walletId: w.id, via: "Phoenix" };
    } catch (e) { return fail(reply, e); }
  });

  // First time only: one signature creates the wallet's Phoenix account.
  app.post("/api/phoenix/register", async (req, reply) => {
    const s = await begin(req, reply, z.object({ walletId: WALLET }));
    if (!s) return;
    try {
      const built = await s.p.buildRegister(s.w.address);
      if (!built) return { id: null, done: true };
      return { id: hold(s.uid, "register", built), tx: built.tx, wallet: s.w.address };
    } catch (e) { return fail(reply, e); }
  });

  // Open a trade: dollars of USDC in, a market, long or short, and the leverage.
  app.post("/api/phoenix/open", async (req, reply) => {
    const s = await begin(req, reply, z.object({
      walletId: WALLET, symbol: SYMBOL, side: z.enum(["long", "short"]),
      collateralUsd: z.number().min(1).max(1_000_000), leverage: z.number().min(1).max(200),
    }));
    if (!s) return;
    const { uid, p, b, w } = s;
    try {
      const st = await p.state(w.address);
      if (!st.registered) return reply.code(409).send({ error: "Set up your Phoenix account first", needsSetup: true });
      const built = await p.buildOpen({ authority: w.address, symbol: b.symbol, side: b.side, collateralUsd: b.collateralUsd, leverage: b.leverage, balanceUsd: st.withdrawableUsd, slippageBps: await slippage(uid) });
      return { id: hold(uid, "open", built), tx: built.tx, wallet: w.address, preview: built.preview, via: "Phoenix" };
    } catch (e) { return fail(reply, e); }
  });

  // Close a trade Maces opened. What's left goes to the Phoenix balance, ready for the next trade or the wallet.
  app.post("/api/phoenix/close", async (req, reply) => {
    const s = await begin(req, reply, z.object({ walletId: WALLET, subaccountIndex: z.number().int().min(1).max(255) }));
    if (!s) return;
    try {
      const built = await s.p.buildClose(s.w.address, s.b.subaccountIndex, await slippage(s.uid));
      return { id: hold(s.uid, "close", built), tx: built.tx, wallet: s.w.address, symbol: built.symbol, via: "Phoenix" };
    } catch (e) { return fail(reply, e); }
  });

  // Laddered exits on an open trade: take profit in steps and a stop loss, in profit percent.
  app.post("/api/phoenix/exits", async (req, reply) => {
    const s = await begin(req, reply, z.object({ walletId: WALLET, subaccountIndex: z.number().int().min(1).max(255),
      sells: z.array(z.object({ up: z.number().min(1).max(10_000), part: z.number().int().min(1).max(100) })).max(4),
      stops: z.array(z.object({ down: z.number().min(1).max(99), part: z.number().int().min(1).max(100) })).max(3) }));
    if (!s) return;
    const { sells, stops } = s.b;
    const sum = (a: { part: number }[]) => a.reduce((t, x) => t + x.part, 0);
    if (sum(sells) > 100 || sum(stops) > 100) return reply.code(400).send({ error: "You can't close more than 100%" });
    if (sells.some((x, i) => i && x.up <= sells[i - 1]!.up)) return reply.code(400).send({ error: "Each take profit must be higher than the one before" });
    if (stops.some((x, i) => i && x.down <= stops[i - 1]!.down)) return reply.code(400).send({ error: "Each stop loss must be deeper than the one before" });
    if (!sells.length && !stops.length) return reply.code(400).send({ error: "Add a take profit or a stop loss" });
    try {
      const built = await s.p.buildExits(s.w.address, s.b.subaccountIndex, { sells, stops });
      return { id: hold(s.uid, "exits", built), tx: built.tx, wallet: s.w.address, prices: built.prices, via: "Phoenix" };
    } catch (e) { return fail(reply, e); }
  });

  // Move the spare Phoenix balance back to the wallet. Leave amount out to move all of it.
  app.post("/api/phoenix/withdraw", async (req, reply) => {
    const s = await begin(req, reply, z.object({ walletId: WALLET, amountUsd: z.number().positive().max(1e9).optional() }));
    if (!s) return;
    try {
      const st = await s.p.state(s.w.address);
      const amount = Math.min(s.b.amountUsd ?? st.withdrawableUsd, st.withdrawableUsd);
      if (!(amount > 0.01)) return reply.code(400).send({ error: "There's nothing spare to move right now" });
      const built = await s.p.buildWithdraw(s.w.address, amount);
      return { id: hold(s.uid, "withdraw", built), tx: built.tx, wallet: s.w.address, amountUsd: amount, via: "Phoenix" };
    } catch (e) { return fail(reply, e); }
  });

  // The signed transaction goes out only if it is the one Maces built for this person, unchanged.
  app.post("/api/phoenix/execute", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = phxOr503(reply);
    if (!p) return;
    const b = z.object({ id: z.string().uuid(), signedTransaction: z.string().min(40).max(8000).regex(/^[A-Za-z0-9+/=]+$/) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Missing the signed transaction" });
    const o = pending.get(b.data.id);
    if (!o || o.uid !== uid || now() - o.at > PENDING_TTL_MS) return reply.code(409).send({ error: "This expired. Try again for a fresh price." });
    pending.delete(b.data.id); // one try
    const check = Transfers.check(b.data.signedTransaction, o.built.payer, o.built.moves);
    if (!check.ok) return reply.code(400).send({ error: "That is not the transaction Maces built. Nothing was sent." });
    try {
      const signature = o.kind === "register" ? await p.submitRegister(b.data.signedTransaction, o.built.payer) : await p.send(b.data.signedTransaction);
      const status = signature ? await p.confirm(signature, o.built.lastValidBlockHeight) : null;
      if (status === "failed") return reply.code(400).send({ error: "Solana didn't accept it. Nothing changed. Try again.", signature });
      return { signature, status: status ?? "pending", via: "Phoenix" };
    } catch (e) { return fail(reply, e); }
  });
}

declare module "fastify" { interface FastifyInstance { phoenix: Phoenix | null } }
