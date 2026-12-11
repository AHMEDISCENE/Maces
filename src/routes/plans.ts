import { randomUUID } from "node:crypto";
import bs58 from "bs58";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import type { MarketService } from "../market/service.js";
import { averageOf, buyOrders, exitOrders, MIN_ORDER_USD, PlanSchema, planProblem, planText, slPrice, tpPrice, upgradePlan, type Plan } from "../plans/plan.js";
import { Trigger, TriggerError, type TriggerOrder } from "../plans/trigger.js";

/**
 * Trade plans: after a buy, Maces places the plan's take-profit, stop-loss and buy-the-dip steps
 * as Jupiter trigger orders. The user's wallet signs every deposit and cancel; Maces never holds
 * funds or keys. Coins waiting in an order sit in the wallet's Jupiter vault.
 */
interface Ctx {
  db: Db;
  trigger: Trigger | null;
  market: MarketService | null;
  requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null;
  now?: () => number;
}

export const SOL = "So11111111111111111111111111111111111111112";
export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PAY = { [SOL]: 9, [USDC]: 6 } as Record<string, number>;
const MINT = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const RAW = z.string().regex(/^\d{1,30}$/);
const TX = z.string().min(40).max(12000).regex(/^[A-Za-z0-9+/=]+$/);
/** Price orders must expire; a month, renewed by editing. */
const EXPIRES_MS = 30 * 86_400_000;
/** Memecoins move fast: 3% slippage once an order fires. */
const SLIP = 300;
const PENDING_MS = 5 * 60_000;

// An exit keeps which take-profit and stop step it carries, so targets can follow the average entry.
// A buy order is "covered" once exits protect the coins it bought.
interface Saved { id: string; kind: "exit" | "dip"; step: number | null; amount: string; tp: number | null; sl: number | null; price: number | null;
  tpStep?: number | null; slStep?: number | null; above?: boolean; covered?: boolean }
interface Pending { uid: number; wallet: string; planId: number | null; token: string; symbol: string | null; pay: string; plan: Plan; start: number; callId: number | null; covers: string[]; at: number;
  orders: (Omit<Saved, "id"> & { orderType: "oco" | "single"; requestId: string })[] }
interface PlanRow { id: number; wallet_address: string; token_address: string; symbol: string | null; pay_mint: string; plan: Plan; start_price_usd: string; orders: Saved[]; covered: number; status: string; call_id: number | null; created_at: Date }

export async function registerPlanRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, requireUser } = ctx;
  const now = ctx.now ?? Date.now;
  const pending = new Map<string, Pending>();
  const cancels = new Map<number, { uid: number; items: { id: string; requestId: string }[] }>();

  function sweep() { for (const [k, p] of pending) if (now() - p.at > PENDING_MS) pending.delete(k); }
  function triggerOr503(reply: FastifyReply): Trigger | null {
    if (!ctx.trigger) void reply.code(503).send({ error: "Trade plans need a Jupiter API key on this server" });
    return ctx.trigger;
  }
  async function walletOf(uid: number, walletId?: number): Promise<string | null> {
    const { rows } = await db.query<{ address: string }>(
      "SELECT address FROM wallets WHERE user_id = $1 AND network = 'solana' AND ($2::bigint IS NULL OR id = $2) ORDER BY id LIMIT 1", [uid, walletId ?? null]);
    return rows[0]?.address ?? null;
  }
  async function priceOf(mint: string): Promise<{ price: number; decimals: number | null; symbol: string | null }> {
    if (mint === USDC) return { price: 1, decimals: 6, symbol: "USDC" };
    const t = ctx.market ? await ctx.market.token(mint).catch(() => null) : null;
    const price = Number(t?.priceUsd);
    if (!t || !(price > 0)) throw new TriggerError(400, "No live price for this coin right now");
    return { price, decimals: t.decimals, symbol: t.symbol };
  }
  async function planOf(uid: number, id: number): Promise<PlanRow | null> {
    const { rows } = await db.query<PlanRow>(
      "SELECT id::int AS id, wallet_address, token_address, symbol, pay_mint, plan, start_price_usd::text, orders, covered, status, call_id::int AS call_id, created_at FROM trade_plans WHERE id = $1 AND user_id = $2", [id, uid]);
    return rows[0] ? fix(rows[0]) : null;
  }
  // Older rows: plan shape from before 12 Dec 2026, and exits saved without their steps.
  const fix = (r: PlanRow): PlanRow => ({ ...r, plan: upgradePlan(r.plan),
    orders: r.orders.map((o) => (o.kind === "exit" && o.tpStep === undefined ? { ...o, tpStep: o.tp != null ? o.step : null, slStep: o.sl != null ? 0 : null } : o)) });
  const filledBuys = (r: PlanRow, live: Map<string, TriggerOrder>) => r.orders.filter((o) => o.kind === "dip" && live.get(o.id)?.orderState === "filled");
  const usd = (raw: bigint, decimals: number, price: number) => (Number(raw) / 10 ** decimals) * price;
  function fail(reply: FastifyReply, e: unknown) {
    if (e instanceof TriggerError) return reply.code(e.status === 401 ? 401 : e.status >= 500 ? 502 : 400).send({ error: e.message, signIn: e.status === 401 });
    throw e;
  }

  /** Crafts a deposit for each order; the wallet signs them all in one prompt. */
  async function craft(t: Trigger, p: Omit<Pending, "orders" | "at">, list: (ReturnType<typeof exitOrders>[number] | ReturnType<typeof buyOrders>[number])[]) {
    await t.ensureVault(p.wallet);
    const orders: Pending["orders"] = [];
    const transactions: string[] = [];
    for (const o of list) {
      const exit = o.kind === "exit";
      const d = await t.craftDeposit(p.wallet, { inputMint: exit ? p.token : p.pay, outputMint: exit ? p.pay : p.token, amount: o.amount.toString(), subType: o.orderType });
      orders.push(exit ? { kind: "exit", step: o.tpStep, amount: o.amount.toString(), tp: o.tp, sl: o.sl, price: null, tpStep: o.tpStep, slStep: o.slStep, orderType: o.orderType, requestId: d.requestId }
        : { kind: "dip", step: o.step, amount: o.amount.toString(), tp: null, sl: null, price: o.price, above: o.above, orderType: o.orderType, requestId: d.requestId });
      transactions.push(d.transaction);
    }
    sweep();
    const key = randomUUID();
    pending.set(key, { ...p, orders, at: now() });
    return { key, transactions };
  }

  app.get("/api/plans", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const { rows } = await db.query<PlanRow>(
      "SELECT id::int AS id, wallet_address, token_address, symbol, pay_mint, plan, start_price_usd::text, orders, covered, status, call_id::int AS call_id, created_at FROM trade_plans WHERE user_id = $1 AND status = 'active' ORDER BY id DESC LIMIT 50", [uid]);
    const t = ctx.trigger;
    const live = new Map<string, Map<string, TriggerOrder>>();
    for (const w of new Set(rows.map((r) => r.wallet_address))) {
      if (!t?.signedIn(w)) continue;
      try { live.set(w, new Map((await t.orders(w)).map((o) => [o.id, o]))); } catch { /* shown as unknown */ }
    }
    const plans = rows.map(fix).map((r) => {
      const states = live.get(r.wallet_address);
      const orders = r.orders.map((o) => ({ ...o, state: states?.get(o.id)?.orderState ?? null }));
      const covered = r.orders.filter((o) => o.kind === "dip" && o.covered).map((o) => o.step ?? 0);
      const start = Number(r.start_price_usd);
      return { id: r.id, wallet: r.wallet_address, token: r.token_address, symbol: r.symbol, plan: r.plan, text: planText(r.plan), startPriceUsd: start,
        averageUsd: averageOf(r.plan, start, covered), orders, signedIn: !!states,
        needsUpdate: orders.some((o) => o.kind === "dip" && o.state === "filled" && !o.covered), createdAt: r.created_at };
    });
    return { enabled: !!t, plans };
  });

  // ---- Sign in to Jupiter orders: the wallet signs a message, once per server session ----
  app.post("/api/plans/auth", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = triggerOr503(reply);
    if (!t) return;
    const b = z.object({ walletId: z.number().int().positive().optional() }).safeParse(req.body ?? {});
    const wallet = await walletOf(uid, b.success ? b.data.walletId : undefined);
    if (!wallet) return reply.code(404).send({ error: "Link a Solana wallet first" });
    if (t.signedIn(wallet)) return { wallet, signedIn: true };
    try { return { wallet, challenge: await t.challenge(wallet) }; } catch (e) { return fail(reply, e); }
  });
  app.post("/api/plans/auth/verify", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = triggerOr503(reply);
    if (!t) return;
    const b = z.object({ wallet: MINT, signature: z.string().min(40).max(200).regex(/^[A-Za-z0-9+/=]+$/) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Missing the signature" });
    const { rows } = await db.query("SELECT 1 FROM wallets WHERE user_id = $1 AND address = $2", [uid, b.data.wallet]);
    if (!rows.length) return reply.code(404).send({ error: "Wallet not found" });
    try { await t.verify(b.data.wallet, bs58.encode(Buffer.from(b.data.signature, "base64"))); return { ok: true }; } catch (e) { return fail(reply, e); }
  });

  // ---- Start a plan after the buy: deposits for every exit and dip order, to sign together ----
  app.post("/api/plans/prepare", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = triggerOr503(reply);
    if (!t) return;
    const b = z.object({ walletId: z.number().int().positive().optional(), token: MINT, payMint: z.enum([SOL, USDC]), plan: PlanSchema,
      coins: RAW, dipBudget: RAW.default("0"), callId: z.number().int().positive().nullable().optional() }).strict().safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Invalid plan" });
    const problem = planProblem(b.data.plan);
    if (problem) return reply.code(400).send({ error: problem });
    const wallet = await walletOf(uid, b.data.walletId);
    if (!wallet) return reply.code(404).send({ error: "Link a Solana wallet first" });
    try {
      const coin = await priceOf(b.data.token);
      const pay = await priceOf(b.data.payMint);
      if (coin.decimals == null) return reply.code(400).send({ error: "This coin's decimals are unknown, so a plan can't size its orders" });
      const plan = b.data.plan;
      const exits = exitOrders(plan, BigInt(b.data.coins), coin.price);
      const dips = plan.buys.length > 1 ? buyOrders(plan, BigInt(b.data.dipBudget), coin.price) : [];
      const small = exits.some((o) => usd(o.amount, coin.decimals!, coin.price) < MIN_ORDER_USD) || dips.some((o) => usd(o.amount, PAY[b.data.payMint]!, pay.price) < MIN_ORDER_USD);
      if (small) return reply.code(400).send({ error: `Each step must be worth at least $${MIN_ORDER_USD}. Use fewer steps or a bigger amount.` });
      return await craft(t, { uid, wallet, planId: null, token: b.data.token, symbol: coin.symbol, pay: b.data.payMint, plan, start: coin.price, callId: b.data.callId ?? null, covers: [] }, [...exits, ...dips]);
    } catch (e) { return fail(reply, e); }
  });

  // ---- Place the signed orders and save the plan (or add to it after a dip buy) ----
  app.post("/api/plans/submit", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = triggerOr503(reply);
    if (!t) return;
    const b = z.object({ key: z.string().uuid(), signed: z.array(TX).min(1).max(12) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Missing the signed orders" });
    sweep();
    const p = pending.get(b.data.key);
    if (!p || p.uid !== uid || p.orders.length !== b.data.signed.length) return reply.code(409).send({ error: "This took too long. Start the plan again." });
    pending.delete(b.data.key);
    const placed: Saved[] = [];
    let error: string | null = null;
    for (const [i, o] of p.orders.entries()) {
      const exit = o.kind === "exit";
      const body: Record<string, unknown> = { orderType: o.orderType, depositRequestId: o.requestId, depositSignedTx: b.data.signed[i],
        inputMint: exit ? p.token : p.pay, inputAmount: o.amount, outputMint: exit ? p.pay : p.token, triggerMint: p.token, expiresAt: now() + EXPIRES_MS };
      if (o.orderType === "oco") Object.assign(body, { tpPriceUsd: o.tp, slPriceUsd: o.sl, tpSlippageBps: SLIP, slSlippageBps: SLIP });
      else if (exit && o.tp != null) Object.assign(body, { triggerCondition: "above", triggerPriceUsd: o.tp, slippageBps: SLIP });
      else if (exit) Object.assign(body, { triggerCondition: "below", triggerPriceUsd: o.sl, slippageBps: SLIP });
      else Object.assign(body, { triggerCondition: o.above ? "above" : "below", triggerPriceUsd: o.price, slippageBps: SLIP });
      try {
        const r = await t.createOrder(p.wallet, body);
        const { orderType: _t, requestId: _r, ...keep } = o;
        placed.push({ id: r.id, ...keep });
      } catch (e) { error = e instanceof Error ? e.message : "Jupiter refused an order"; break; }
    }
    if (!placed.length) return reply.code(502).send({ error: error ?? "No order was placed" });
    let id = p.planId;
    if (id == null) {
      const { rows } = await db.query<{ id: number }>(
        `INSERT INTO trade_plans (user_id, wallet_address, token_address, symbol, pay_mint, plan, start_price_usd, call_id, orders, covered)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id::int AS id`,
        [uid, p.wallet, p.token, p.symbol, p.pay, JSON.stringify(p.plan), p.start, p.callId, JSON.stringify(placed), 1]);
      id = rows[0]!.id;
    } else {
      const r = await planOf(uid, id);
      if (r) {
        const orders = [...r.orders.map((o) => (p.covers.includes(o.id) ? { ...o, covered: true } : o)), ...placed];
        await db.query("UPDATE trade_plans SET orders = $1 WHERE id = $2", [JSON.stringify(orders), id]);
      }
    }
    // Some orders placed and one refused: the plan runs with what was placed, and says so.
    return { id, placed: placed.length, of: p.orders.length, error };
  });

  // ---- After a dip buy: move targets to the new average entry and protect the new coins ----
  app.post<{ Params: { id: string } }>("/api/plans/:id/update", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = triggerOr503(reply);
    if (!t) return;
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const r = id.success ? await planOf(uid, id.data) : null;
    if (!r || r.status !== "active") return reply.code(404).send({ error: "Plan not found" });
    try {
      const live = new Map((await t.orders(r.wallet_address)).map((o) => [o.id, o]));
      const filled = filledBuys(r, live);
      const fresh = filled.filter((o) => !o.covered);
      if (!fresh.length) return { updated: 0 };
      const start = Number(r.start_price_usd);
      const avg = averageOf(r.plan, start, filled.map((o) => o.step ?? 0));
      // Open exits move to the new average: same steps, new prices. Editing needs no signature.
      let updated = 0;
      const orders = r.orders.map((o) => (o.kind === "exit" ? { ...o, tp: o.tpStep != null ? tpPrice(r.plan, o.tpStep, avg) : null, sl: o.slStep != null ? slPrice(r.plan, o.slStep, avg) : null } : o));
      for (const o of orders) {
        if (o.kind !== "exit" || !["open", "pending"].includes(live.get(o.id)?.orderState ?? "")) continue;
        await t.updateOrder(r.wallet_address, o.id, o.tp != null && o.sl != null ? { orderType: "oco", tpPriceUsd: o.tp, slPriceUsd: o.sl } : { orderType: "single", triggerPriceUsd: o.tp ?? o.sl });
        updated++;
      }
      // Coins the extra buys brought in get their own exits, which the wallet signs.
      const newCoins = fresh.reduce((s2, o) => s2 + BigInt(live.get(o.id)?.outputAmount ?? "0"), 0n);
      const coin = await priceOf(r.token_address);
      const exits = newCoins > 0n ? exitOrders(r.plan, newCoins, avg).filter((o) => coin.decimals == null || usd(o.amount, coin.decimals, coin.price) >= MIN_ORDER_USD) : [];
      const covers = fresh.map((o) => o.id);
      if (!exits.length) {
        await db.query("UPDATE trade_plans SET orders = $1 WHERE id = $2", [JSON.stringify(orders.map((o) => (covers.includes(o.id) ? { ...o, covered: true } : o))), r.id]);
        return { updated, note: newCoins > 0n ? `The new coins are worth less than $${MIN_ORDER_USD} per step, so they stay in your wallet.` : undefined };
      }
      await db.query("UPDATE trade_plans SET orders = $1 WHERE id = $2", [JSON.stringify(orders), r.id]);
      const c = await craft(t, { uid, wallet: r.wallet_address, planId: r.id, token: r.token_address, symbol: r.symbol, pay: r.pay_mint, plan: r.plan, start, callId: r.call_id, covers }, exits);
      return { updated, ...c };
    } catch (e) { return fail(reply, e); }
  });

  // ---- DCA into a coin: spread a buy over equal rounds. Jupiter swaps each round; coins land in the wallet ----
  const dcaPending = new Map<string, { uid: number; wallet: string; at: number; body: Record<string, unknown> }>();
  const dcaCancels = new Map<string, { uid: number; wallet: string; requestId: string }>();
  app.post("/api/dca/prepare", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = triggerOr503(reply);
    if (!t) return;
    const b = z.object({ walletId: z.number().int().positive().optional(), token: MINT, payMint: z.enum([SOL, USDC]), amount: RAW,
      rounds: z.number().int().min(2).max(100), intervalSeconds: z.number().int().min(60).max(31_536_000) }).strict().safeParse(req.body);
    if (!b.success || b.data.token === b.data.payMint) return reply.code(400).send({ error: "Pick a coin, an amount, how many parts and how often" });
    const wallet = await walletOf(uid, b.data.walletId);
    if (!wallet) return reply.code(404).send({ error: "Link a Solana wallet first" });
    try {
      const pay = await priceOf(b.data.payMint);
      const perRound = usd(BigInt(b.data.amount), PAY[b.data.payMint]!, pay.price) / b.data.rounds;
      if (perRound < MIN_ORDER_USD) return reply.code(400).send({ error: `Each part must be worth at least $${MIN_ORDER_USD}. Use fewer parts or a bigger amount.` });
      await t.ensureVault(wallet);
      const d = await t.craftDcaDeposit(wallet, { inputMint: b.data.payMint, outputMint: b.data.token, amount: b.data.amount });
      const key = randomUUID();
      dcaPending.set(key, { uid, wallet, at: now(), body: { depositRequestId: d.requestId, inputMint: b.data.payMint, outputMint: b.data.token, inputAmount: b.data.amount, orderCount: b.data.rounds, intervalSeconds: b.data.intervalSeconds } });
      return { key, transaction: d.transaction, wallet };
    } catch (e) { return fail(reply, e); }
  });
  app.post("/api/dca/submit", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = triggerOr503(reply);
    if (!t) return;
    const b = z.object({ key: z.string().uuid(), signed: TX }).safeParse(req.body);
    const p = b.success ? dcaPending.get(b.data.key) : undefined;
    if (!b.success || !p || p.uid !== uid || now() - p.at > PENDING_MS) return reply.code(409).send({ error: "This took too long. Start again." });
    dcaPending.delete(b.data.key);
    try { const r = await t.createDca(p.wallet, { ...p.body, depositSignedTx: b.data.signed }); return { id: r.id, signature: r.txSignature }; } catch (e) { return fail(reply, e); }
  });
  // Your running DCA orders, straight from Jupiter (Maces stores nothing about them).
  app.get<{ Querystring: { token?: string } }>("/api/dca", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = ctx.trigger;
    if (!t) return { enabled: false, orders: [] };
    const { rows } = await db.query<{ address: string }>("SELECT address FROM wallets WHERE user_id = $1 AND network = 'solana'", [uid]);
    const orders = [];
    for (const { address } of rows) {
      if (!t.signedIn(address)) continue;
      try { orders.push(...(await t.dcaOrders(address, "active")).map((o) => ({ ...o, wallet: address }))); } catch { /* skip this wallet */ }
    }
    const token = req.query.token;
    return { enabled: true, signedIn: rows.some((r) => t.signedIn(r.address)), orders: token ? orders.filter((o) => o.outputMint === token) : orders };
  });
  app.post<{ Params: { id: string } }>("/api/dca/:id/cancel", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = triggerOr503(reply);
    if (!t) return;
    const b = z.object({ wallet: MINT }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Missing the wallet" });
    const { rows } = await db.query("SELECT 1 FROM wallets WHERE user_id = $1 AND address = $2", [uid, b.data.wallet]);
    if (!rows.length) return reply.code(404).send({ error: "Wallet not found" });
    try {
      const c = await t.cancelDca(b.data.wallet, req.params.id);
      dcaCancels.set(req.params.id, { uid, wallet: b.data.wallet, requestId: c.requestId });
      return { transaction: c.transaction, refundAmount: c.refundAmount };
    } catch (e) { return fail(reply, e); }
  });
  app.post<{ Params: { id: string } }>("/api/dca/:id/cancel/confirm", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = triggerOr503(reply);
    if (!t) return;
    const b = z.object({ signed: TX }).safeParse(req.body);
    const c = dcaCancels.get(req.params.id);
    if (!b.success || !c || c.uid !== uid) return reply.code(409).send({ error: "Start the cancel again" });
    dcaCancels.delete(req.params.id);
    try { await t.confirmCancelDca(c.wallet, req.params.id, b.data.signed, c.requestId); return { ok: true }; } catch (e) { return fail(reply, e); }
  });

  // ---- Stop a plan: cancel every open order (the wallet signs the withdrawals) ----
  app.post<{ Params: { id: string } }>("/api/plans/:id/cancel", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = triggerOr503(reply);
    if (!t) return;
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const r = id.success ? await planOf(uid, id.data) : null;
    if (!r || r.status !== "active") return reply.code(404).send({ error: "Plan not found" });
    try {
      const live = new Map((await t.orders(r.wallet_address)).map((o) => [o.id, o]));
      const open = r.orders.filter((o) => ["open", "pending"].includes(live.get(o.id)?.orderState ?? ""));
      if (!open.length) { await db.query("UPDATE trade_plans SET status = 'closed' WHERE id = $1", [r.id]); return { closed: true, transactions: [] }; }
      const items: { id: string; requestId: string }[] = [];
      const transactions: string[] = [];
      for (const o of open) { const c = await t.cancel(r.wallet_address, o.id); items.push({ id: o.id, requestId: c.requestId }); transactions.push(c.transaction); }
      cancels.set(r.id, { uid, items });
      return { closed: false, transactions };
    } catch (e) { return fail(reply, e); }
  });
  app.post<{ Params: { id: string } }>("/api/plans/:id/cancel/confirm", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const t = triggerOr503(reply);
    if (!t) return;
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const b = z.object({ signed: z.array(TX).min(1).max(12) }).safeParse(req.body);
    const c = id.success ? cancels.get(id.data) : undefined;
    const r = id.success ? await planOf(uid, id.data) : null;
    if (!b.success || !c || !r || c.uid !== uid || c.items.length !== b.data.signed.length) return reply.code(409).send({ error: "Start the cancel again" });
    cancels.delete(r.id);
    let failed = 0;
    for (const [i, o] of c.items.entries()) {
      try { await t.confirmCancel(r.wallet_address, o.id, b.data.signed[i]!, o.requestId); } catch { failed++; }
    }
    if (!failed) await db.query("UPDATE trade_plans SET status = 'closed' WHERE id = $1", [r.id]);
    return { closed: !failed, failed };
  });
}
