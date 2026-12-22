import { simulateSale } from "../swap/simulate.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { KNOWN_TOKENS } from "../risk/rules.js";
import { JupiterError, type Jupiter } from "../swap/jupiter.js";
import type { WalletRef, WalletSync } from "../trades/sync.js";

/**
 * Swaps through Jupiter. Maces asks Jupiter for an order made out to the user's own linked
 * wallet, the browser wallet signs it, and Maces passes the signed transaction back to Jupiter.
 * Maces never sees a private key and never moves funds by itself.
 */
interface Ctx {
  rpc: string;
  db: Db;
  sync: WalletSync;
  jupiter: Jupiter | null;
  requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null;
  now?: () => number;
}

const MINT = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
/** Quotes per person per minute: the panel re-quotes as you type. */
export const QUOTES_PER_MINUTE = 30;
/** How long an order can wait for its signature before it must be fetched again. */
const ORDER_TTL_MS = 2 * 60_000;

export async function registerSwapRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, requireUser } = ctx;
  const now = ctx.now ?? Date.now;
  const perUser = new Map<number, number[]>();
  // requestId -> who asked and what for. Executing needs a matching, fresh order from the same person.
  const orders = new Map<string, { uid: number; wallet: WalletRef; inputMint: string; outputMint: string; inAmount: string; outAmount: string; at: number }>();

  function jupiterOr503(reply: FastifyReply): Jupiter | null {
    if (!ctx.jupiter) void reply.code(503).send({ error: "Swaps are not set up on this server" });
    return ctx.jupiter;
  }
  // The wallet you picked in the swap box pays; with none picked, your first linked wallet.
  async function walletOf(uid: number, walletId?: number): Promise<WalletRef | null> {
    const { rows } = await db.query<WalletRef>(
      "SELECT id::int AS id, address, network FROM wallets WHERE user_id = $1 AND network = 'solana' AND ($2::bigint IS NULL OR id = $2) ORDER BY id LIMIT 1", [uid, walletId ?? null]);
    return rows[0] ?? null;
  }
  function limited(uid: number): boolean {
    const minuteAgo = now() - 60_000;
    const recent = (perUser.get(uid) ?? []).filter((t) => t > minuteAgo);
    if (recent.length >= QUOTES_PER_MINUTE) return true;
    recent.push(now()); perUser.set(uid, recent);
    return false;
  }
  function sweep() { for (const [k, o] of orders) if (now() - o.at > ORDER_TTL_MS) orders.delete(k); }

  app.post("/api/swap/simulate-sale", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const jup = jupiterOr503(reply);
    if (!jup) return;
    const input = z.object({
      mint: MINT.refine(m => m !== KNOWN_TOKENS.SOL),
      walletId: z.number().int().positive(),
      cap: z.string().regex(/^[1-9]\d{0,19}$/).refine(v => !/^\d{1,20}$/.test(v) || BigInt(v) < 2n ** 64n),
    }).strict().safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: "Invalid simulation request" });
    if (limited(uid)) return reply.code(429).send({ error: "Wait a moment before trying again" });
    const { walletId, mint, cap } = input.data;
    const wallet = await walletOf(uid, walletId);
    if (!wallet) return reply.code(404).send({ error: "Wallet not found" });
    reply.header("Cache-Control", "no-store");
    return simulateSale(ctx.rpc, jup, wallet.address, mint, cap);
  });

  app.get<{ Querystring: Record<string, string | undefined> }>("/api/swap/quote", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const jup = jupiterOr503(reply);
    if (!jup) return;
    const q = z.object({
      inputMint: MINT, outputMint: MINT,
      preview: z.literal("1").optional(),
      amount: z.string().regex(/^[1-9]\d{0,29}$/).optional(),
      minimumOutput: z.string().regex(/^[1-9]\d{0,19}$/).optional(),
      walletId: z.coerce.number().int().positive().optional(),
    }).safeParse(req.query);
    if (!q.success || !!q.data.amount === !!q.data.minimumOutput) return reply.code(400).send({ error: "Pick two tokens and an amount above zero" });
    if (q.data.minimumOutput && (!q.data.walletId || BigInt(q.data.minimumOutput) >= 2n ** 64n ||
        (q.data.inputMint !== KNOWN_TOKENS.SOL && q.data.inputMint !== KNOWN_TOKENS.USDC))) {
      return reply.code(400).send({ error: "Choose SOL or USDC and a valid amount for the payment swap." });
    }
    if (q.data.inputMint === q.data.outputMint) return reply.code(400).send({ error: "Pick two different tokens" });
    if (limited(uid)) return reply.code(429).send({ error: "Too many quotes, wait a few seconds" });
    if (q.data.preview && (q.data.walletId || q.data.minimumOutput)) return reply.code(400).send({ error: "Preview requires only an input amount" });
    const wallet = q.data.preview ? null : await walletOf(uid, q.data.walletId);
    if (q.data.walletId && !wallet) return reply.code(404).send({ error: "Wallet not found" });
    try {
      const { inputMint, outputMint, amount, minimumOutput } = q.data;
      const order = minimumOutput && wallet
        ? await jup.orderForMinimum({ inputMint, outputMint, minimumOutput, taker: wallet.address })
        : await jup.order({ inputMint, outputMint, amount: amount!, taker: wallet?.address ?? null });
      if (q.data.preview) return { routeQuoted: !order.errorMessage && Number(order.outAmount) > 0 };
      sweep();
      if (order.transaction && order.requestId && wallet) {
        orders.set(order.requestId, { uid, wallet, inputMint: order.inputMint, outputMint: order.outputMint, inAmount: order.inAmount, outAmount: order.outAmount, at: now() });
      }
      return { quote: { ...order, taker: wallet?.address ?? null }, via: "Jupiter" };
    } catch (e) {
      if (e instanceof JupiterError) return reply.code(e.status >= 500 ? 502 : 400).send({ error: e.message });
      throw e;
    }
  });

  // Compare routes: Jupiter's best order, then the best without that router, and so on (up to 3).
  // Router names come from Jupiter's own answers, so a renamed router needs no code change.
  // Every option is a real, signable order; the user picks which one to send.
  app.get<{ Querystring: Record<string, string | undefined> }>("/api/swap/routes", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const jup = jupiterOr503(reply);
    if (!jup) return;
    const q = z.object({ inputMint: MINT, outputMint: MINT, amount: z.string().regex(/^[1-9]\d{0,29}$/), walletId: z.coerce.number().int().positive().optional() }).safeParse(req.query);
    if (!q.success || q.data.inputMint === q.data.outputMint) return reply.code(400).send({ error: "Pick two different tokens and an amount above zero" });
    if (limited(uid)) return reply.code(429).send({ error: "Too many quotes, wait a few seconds" });
    const wallet = await walletOf(uid, q.data.walletId);
    if (q.data.walletId && !wallet) return reply.code(404).send({ error: "Wallet not found" });
    const options = [];
    const excluded: string[] = [];
    for (let i = 0; i < 3; i++) {
      let order;
      try { order = await jup.order({ inputMint: q.data.inputMint, outputMint: q.data.outputMint, amount: q.data.amount, taker: wallet?.address ?? null, excludeRouters: excluded }); }
      catch (e) { if (i === 0 && e instanceof JupiterError) return reply.code(e.status >= 500 ? 502 : 400).send({ error: e.message }); break; }
      if (!order.outAmount || order.outAmount === "0") break;
      if (order.transaction && order.requestId && wallet) {
        orders.set(order.requestId, { uid, wallet, inputMint: order.inputMint, outputMint: order.outputMint, inAmount: order.inAmount, outAmount: order.outAmount, at: now() });
      }
      options.push({ ...order, taker: wallet?.address ?? null });
      if (!order.router || excluded.includes(order.router)) break;
      excluded.push(order.router);
    }
    sweep();
    return { options, via: "Jupiter" };
  });

  app.post("/api/swap/execute", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const jup = jupiterOr503(reply);
    if (!jup) return;
    const b = z.object({ requestId: z.string().min(1).max(200), signedTransaction: z.string().min(40).max(8000).regex(/^[A-Za-z0-9+/=]+$/) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Missing the signed swap" });
    sweep();
    const o = orders.get(b.data.requestId);
    if (!o || o.uid !== uid) return reply.code(409).send({ error: "This quote expired. Get a fresh quote and try again." });
    orders.delete(b.data.requestId); // one try per order
    let result;
    try {
      result = await jup.execute(b.data);
    } catch (e) {
      if (e instanceof JupiterError) {
        await record(uid, o, { status: "failed", signature: null, out: null, error: e.message });
        return reply.code(502).send({ error: e.message });
      }
      throw e;
    }
    const ok = result.status === "Success";
    await record(uid, o, { status: ok ? "success" : "failed", signature: result.signature, out: result.outputAmount, error: result.error });
    // The swap shows up in the portfolio once CoinGecko has it; nudge a refresh shortly after.
    if (ok) setTimeout(() => { ctx.sync.syncNow(o.wallet).catch(() => {}); }, 15_000).unref?.();
    return { result };
  });

  async function record(uid: number, o: { wallet: WalletRef; inputMint: string; outputMint: string; inAmount: string; outAmount: string }, r: { status: "success" | "failed"; signature: string | null; out: string | null; error: string | null }) {
    await db.query(
      `INSERT INTO swaps (user_id, wallet_address, input_mint, output_mint, in_amount, quoted_out_amount, out_amount, status, signature, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [uid, o.wallet.address, o.inputMint, o.outputMint, o.inAmount, o.outAmount, r.out, r.status, r.signature, r.error],
    );
  }
}
