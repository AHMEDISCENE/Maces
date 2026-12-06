import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { JupiterPerps, PERP_ASSETS, PERP_MINTS, PerpsError, txMessage, type PerpAction, type PerpPosition } from "../perps/jupiter-perps.js";

/**
 * Leveraged trading on Jupiter Perps. Same rules as swaps: Jupiter builds a transaction made out
 * to the user's own linked wallet, the browser wallet signs it, and Maces hands it back only if
 * it is the exact transaction Jupiter built for this person, once, within two minutes.
 */
interface Ctx {
  db: Db;
  perps: JupiterPerps | null;
  requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null;
  now?: () => number;
}

interface Wallet { id: number; address: string }
const PENDING_TTL_MS = 2 * 60_000;
export const PERP_REQUESTS_PER_MINUTE = 30;
const PUBKEY = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const RAW = z.string().regex(/^[1-9]\d{0,29}$/);
const PRICE = z.number().positive().max(1e9);
const receive = z.enum(["SOL", "ETH", "BTC", "USDC"]);
/** Dollars to the API's 6-decimal integers. */
const usd = (n: number) => String(Math.round(n * 1e6));

export async function registerPerpsRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, requireUser } = ctx;
  const now = ctx.now ?? Date.now;
  const perUser = new Map<number, number[]>();
  const pending = new Map<string, { uid: number; action: PerpAction; message: Buffer; at: number }>();
  let markets: { at: number; data: unknown } | null = null;

  function perpsOr503(reply: FastifyReply): JupiterPerps | null {
    if (!ctx.perps) void reply.code(503).send({ error: "Leveraged trading is not set up on this server" });
    return ctx.perps;
  }
  function limited(uid: number): boolean {
    const minuteAgo = now() - 60_000;
    const recent = (perUser.get(uid) ?? []).filter((t) => t > minuteAgo);
    if (recent.length >= PERP_REQUESTS_PER_MINUTE) return true;
    recent.push(now()); perUser.set(uid, recent);
    return false;
  }
  async function wallets(uid: number, walletId?: number): Promise<Wallet[]> {
    const { rows } = await db.query<Wallet>(
      "SELECT id::int AS id, address FROM wallets WHERE user_id = $1 AND network = 'solana' AND ($2::bigint IS NULL OR id = $2) ORDER BY id", [uid, walletId ?? null]);
    return rows;
  }
  /** Every open position across the person's Solana wallets, each tagged with its wallet. */
  async function positionsOf(p: JupiterPerps, ws: Wallet[]): Promise<(PerpPosition & { walletId: number; walletAddress: string })[]> {
    const lists = await Promise.all(ws.map(async (w) => ((await p.positions(w.address)).dataList ?? []).map((x) => ({ ...x, walletId: w.id, walletAddress: w.address }))));
    return lists.flat();
  }
  async function ownPosition(p: JupiterPerps, uid: number, pubkey: string) {
    return (await positionsOf(p, await wallets(uid))).find((x) => x.positionPubkey === pubkey) ?? null;
  }
  /** Keep Jupiter's transaction for the signature, and send the browser what it needs. */
  function hold(uid: number, action: PerpAction, tx: string | null) {
    if (!tx) return null;
    const message = txMessage(tx);
    if (!message) throw new PerpsError("Jupiter sent a transaction Maces could not read", 502);
    for (const [k, o] of pending) if (now() - o.at > PENDING_TTL_MS) pending.delete(k);
    const id = randomUUID();
    pending.set(id, { uid, action, message, at: now() });
    return id;
  }
  function fail(reply: FastifyReply, e: unknown) {
    if (e instanceof PerpsError) return reply.code(e.status >= 500 ? 502 : 400).send({ error: e.message });
    throw e;
  }
  /** Shared first steps for every write: signed in, set up, not flooding Jupiter, body valid. */
  function begin<T extends z.ZodTypeAny>(req: FastifyRequest, reply: FastifyReply, schema: T): { uid: number; p: JupiterPerps; b: z.infer<T> } | null {
    const uid = requireUser(req, reply);
    if (uid == null) return null;
    const p = perpsOr503(reply);
    if (!p) return null;
    const b = schema.safeParse(req.body);
    if (!b.success) { void reply.code(400).send({ error: b.error.issues[0]?.message || "Check the trade details" }); return null; }
    if (limited(uid)) { void reply.code(429).send({ error: "Too many requests, wait a few seconds" }); return null; }
    return { uid, p, b: b.data };
  }

  // Prices, 24h change and pool costs for SOL, ETH and BTC. Shared by everyone, kept 15 seconds.
  app.get("/api/perps/markets", async (req, reply) => {
    if (requireUser(req, reply) == null) return;
    const p = perpsOr503(reply);
    if (!p) return;
    if (markets && now() - markets.at < 15_000) return markets.data;
    try {
      const list = await Promise.all(PERP_ASSETS.map(async (asset) => {
        const [stats, pool] = await Promise.all([p.marketStats(PERP_MINTS[asset]), p.poolInfo(PERP_MINTS[asset]).catch(() => null)]);
        return { asset, mint: PERP_MINTS[asset], ...stats, pool };
      }));
      markets = { at: now(), data: { markets: list, via: "Jupiter Perps" } };
      return markets.data;
    } catch (e) { return fail(reply, e); }
  });

  app.get<{ Querystring: { walletId?: string } }>("/api/perps/positions", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = perpsOr503(reply);
    if (!p) return;
    const w = z.coerce.number().int().positive().optional().safeParse(req.query.walletId);
    const ws = await wallets(uid, w.success ? w.data : undefined);
    try { return { positions: await positionsOf(p, ws), via: "Jupiter Perps" }; } catch (e) { return fail(reply, e); }
  });

  // Open a position, or add to one: pay with SOL, ETH, BTC or USDC, pick the leverage.
  app.post("/api/perps/open", async (req, reply) => {
    const s = begin(req, reply, z.object({
      walletId: z.number().int().positive().optional(),
      asset: z.enum(PERP_ASSETS),
      side: z.enum(["long", "short"]),
      inputToken: receive,
      amount: RAW,
      leverage: z.number().min(1.1).max(500),
      slippageBps: z.number().int().min(1).max(1000).default(100),
      tp: PRICE.optional(),
      sl: PRICE.optional(),
    }));
    if (!s) return;
    const { uid, p, b } = s;
    const [w] = await wallets(uid, b.walletId);
    if (!w) return reply.code(404).send({ error: "Link a Solana wallet first" });
    const tpsl = [
      ...(b.tp ? [{ receiveToken: "USDC", triggerPrice: usd(b.tp), requestType: "tp" }] : []),
      ...(b.sl ? [{ receiveToken: "USDC", triggerPrice: usd(b.sl), requestType: "sl" }] : []),
    ];
    try {
      const r = await p.increase({ asset: b.asset, inputToken: b.inputToken, inputTokenAmount: b.amount, side: b.side, maxSlippageBps: String(b.slippageBps),
        walletAddress: w.address, leverage: String(b.leverage), ...(tpsl.length ? { tpsl } : {}) });
      return { id: hold(uid, "increase-position", r.serializedTxBase64), tx: r.serializedTxBase64, wallet: w.address, quote: r.quote, positionPubkey: r.positionPubkey, via: "Jupiter Perps" };
    } catch (e) { return fail(reply, e); }
  });

  // Close all of it, or a dollar amount of it.
  app.post("/api/perps/close", async (req, reply) => {
    const s = begin(req, reply, z.object({ positionPubkey: PUBKEY, receiveToken: receive.default("USDC"), sizeUsd: z.number().positive().optional(), slippageBps: z.number().int().min(1).max(1000).default(100) }));
    if (!s) return;
    const { uid, p, b } = s;
    try {
      const pos = await ownPosition(p, uid, b.positionPubkey);
      if (!pos) return reply.code(404).send({ error: "Position not found" });
      const entire = !b.sizeUsd || b.sizeUsd * 1e6 >= Number(pos.sizeUsd) * 0.999;
      const r = await p.decrease({ positionPubkey: b.positionPubkey, receiveToken: b.receiveToken, maxSlippageBps: String(b.slippageBps),
        ...(entire ? { entirePosition: true } : { sizeUsdDelta: usd(b.sizeUsd!), collateralUsdDelta: "0" }) });
      return { id: hold(uid, "decrease-position", r.serializedTxBase64), tx: r.serializedTxBase64, wallet: pos.walletAddress, quote: r.quote, via: "Jupiter Perps" };
    } catch (e) { return fail(reply, e); }
  });

  // Add collateral (lowers leverage) or take some out (raises it). Size stays the same.
  app.post("/api/perps/collateral", async (req, reply) => {
    const s = begin(req, reply, z.object({ positionPubkey: PUBKEY, mode: z.enum(["add", "remove"]), token: receive.default("USDC"), amount: RAW.optional(), usd: z.number().positive().optional() }));
    if (!s) return;
    const { uid, p, b } = s;
    try {
      const pos = await ownPosition(p, uid, b.positionPubkey);
      if (!pos) return reply.code(404).send({ error: "Position not found" });
      if (b.mode === "add") {
        if (!b.amount) return reply.code(400).send({ error: "Type how much to add" });
        const r = await p.increase({ asset: pos.asset, inputToken: b.token, inputTokenAmount: b.amount, side: pos.side, maxSlippageBps: "100", walletAddress: pos.walletAddress, sizeUsdDelta: "0" });
        return { id: hold(uid, "increase-position", r.serializedTxBase64), tx: r.serializedTxBase64, wallet: pos.walletAddress, quote: r.quote, via: "Jupiter Perps" };
      }
      if (!b.usd) return reply.code(400).send({ error: "Type how many dollars to take out" });
      const r = await p.decrease({ positionPubkey: b.positionPubkey, receiveToken: b.token, maxSlippageBps: "100", collateralUsdDelta: usd(b.usd), sizeUsdDelta: "0" });
      return { id: hold(uid, "decrease-position", r.serializedTxBase64), tx: r.serializedTxBase64, wallet: pos.walletAddress, quote: r.quote, via: "Jupiter Perps" };
    } catch (e) { return fail(reply, e); }
  });

  // Take profit and stop loss: set, move or cancel.
  app.post("/api/perps/tpsl", async (req, reply) => {
    const s = begin(req, reply, z.object({ positionPubkey: PUBKEY, kind: z.enum(["tp", "sl"]), price: PRICE, receiveToken: receive.default("USDC") }));
    if (!s) return;
    const { uid, p, b } = s;
    try {
      const pos = await ownPosition(p, uid, b.positionPubkey);
      if (!pos) return reply.code(404).send({ error: "Position not found" });
      const r = await p.createTpsl({ walletAddress: pos.walletAddress, positionPubkey: b.positionPubkey, tpsl: [{ receiveToken: b.receiveToken, entirePosition: true, triggerPrice: usd(b.price), requestType: b.kind }] });
      return { id: hold(uid, "create-tpsl", r.serializedTxBase64), tx: r.serializedTxBase64, wallet: pos.walletAddress, via: "Jupiter Perps" };
    } catch (e) { return fail(reply, e); }
  });

  async function ownRequest(p: JupiterPerps, uid: number, requestPubkey: string) {
    const all = await positionsOf(p, await wallets(uid));
    return all.find((x) => (x.tpslRequests ?? []).some((t) => t.positionRequestPubkey === requestPubkey)) ?? null;
  }
  app.patch("/api/perps/tpsl", async (req, reply) => {
    const s = begin(req, reply, z.object({ requestPubkey: PUBKEY, price: PRICE }));
    if (!s) return;
    const { uid, p, b } = s;
    try {
      const pos = await ownRequest(p, uid, b.requestPubkey);
      if (!pos) return reply.code(404).send({ error: "Order not found" });
      const r = await p.updateTpsl({ positionRequestPubkey: b.requestPubkey, triggerPrice: usd(b.price) });
      return { id: hold(uid, "update-tpsl", r.serializedTxBase64), tx: r.serializedTxBase64, wallet: pos.walletAddress, via: "Jupiter Perps" };
    } catch (e) { return fail(reply, e); }
  });
  app.delete("/api/perps/tpsl", async (req, reply) => {
    const s = begin(req, reply, z.object({ requestPubkey: PUBKEY }));
    if (!s) return;
    const { uid, p, b } = s;
    try {
      const pos = await ownRequest(p, uid, b.requestPubkey);
      if (!pos) return reply.code(404).send({ error: "Order not found" });
      const r = await p.cancelTpsl({ positionRequestPubkey: b.requestPubkey });
      return { id: hold(uid, "cancel-tpsl", r.serializedTxBase64), tx: r.serializedTxBase64, wallet: pos.walletAddress, via: "Jupiter Perps" };
    } catch (e) { return fail(reply, e); }
  });

  // The signed transaction goes to Jupiter only if it is the one Jupiter built for this person.
  app.post("/api/perps/execute", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = perpsOr503(reply);
    if (!p) return;
    const b = z.object({ id: z.string().uuid(), signedTransaction: z.string().min(40).max(8000).regex(/^[A-Za-z0-9+/=]+$/) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Missing the signed transaction" });
    const o = pending.get(b.data.id);
    if (!o || o.uid !== uid || now() - o.at > PENDING_TTL_MS) return reply.code(409).send({ error: "This expired. Try again for a fresh price." });
    pending.delete(b.data.id); // one try
    const signed = txMessage(b.data.signedTransaction);
    if (!signed || !signed.equals(o.message)) return reply.code(400).send({ error: "That is not the transaction Jupiter built. Nothing was sent." });
    try { return { ...(await p.execute(o.action, b.data.signedTransaction)), via: "Jupiter Perps" }; } catch (e) { return fail(reply, e); }
  });
}

/** What friends see of someone's perps in a shared portfolio: market, side, leverage and percent. Never dollars. */
export async function perpsSummary(perps: JupiterPerps | null, addresses: string[]) {
  if (!perps || !addresses.length) return [];
  const lists = await Promise.all(addresses.map((a) => perps.positions(a).then((r) => r.dataList ?? []).catch(() => [] as PerpPosition[])));
  return lists.flat().map((x) => ({ asset: x.asset, side: x.side, leverage: Number(x.leverage), pnlPct: Number(x.pnlAfterFeesPct) }));
}
