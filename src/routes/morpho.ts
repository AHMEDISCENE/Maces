import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { call, ChainError, CHAINS, NATIVE, units, type Chains } from "../evm/chain.js";
import {
  apy, closeSell, coinUsd, encodeApprove, encodeAuthorize, encodeClose, encodeLever, liquidationUsd, maxLeverage, morphoLink,
  MORPHO, MorphoError, planOpen, borrowFor, TOKENS, zeroExQuote, type Market, type MorphoMarkets,
} from "../perps/morpho.js";

const PER_MINUTE = 30;
const ID = z.string().transform((s) => s.toLowerCase()).pipe(z.string().regex(/^0x[0-9a-f]{64}$/));
const AMOUNT = z.string().regex(/^\d{1,18}(\.\d{1,18})?$/);

/** Base units from a decimal string, refusing more decimals than the coin has. */
export function toUnits(v: string, decimals: number): bigint {
  const [w, f = ""] = v.split(".");
  if (f.length > decimals) throw new MorphoError(`Use at most ${decimals} decimal places.`);
  return BigInt(w! + f.padEnd(decimals, "0"));
}

const shown = (m: Market) => ({
  id: m.id, coin: m.coin, side: m.side, link: morphoLink(m.id),
  collateral: { symbol: m.collateral.symbol, address: m.collateral.address, decimals: m.collateral.decimals },
  loan: { symbol: m.loan.symbol, address: m.loan.address, decimals: m.loan.decimals },
  lltv: Number(m.params.lltv) / 1e18, maxLeverage: maxLeverage(m.params.lltv), borrowApy: apy(m.ratePerSecond), priceUsd: coinUsd(m),
  spare: units(m.totalSupplyAssets - m.totalBorrowAssets, m.loan.decimals),
});

/**
 * Leverage on Ethereum through Morpho. Every route here only reads the chain and builds transactions:
 * the person's own wallet signs and sends each one, and the server never holds a key.
 */
export async function registerMorphoRoutes(app: FastifyInstance, ctx: {
  db: Db; markets: MorphoMarkets | null; chains: Chains | null; zeroExKey: string;
  requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null; mayTrade: (req: FastifyRequest, uid: number) => Promise<boolean>;
}) {
  const { db, markets, chains } = ctx, asked = new Map<number, number[]>();
  async function user(req: FastifyRequest, reply: FastifyReply): Promise<number | null> {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return null;
    if (!markets || !chains) { void reply.code(503).send({ error: "Morpho leverage is not set up on this server" }); return null; }
    if (!(await ctx.mayTrade(req, uid))) { void reply.code(403).send({ error: "Morpho leverage isn't open for this account yet" }); return null; }
    const recent = (asked.get(uid) ?? []).filter((t) => t > Date.now() - 60_000);
    if (recent.length >= PER_MINUTE) { void reply.code(429).send({ error: "Too many requests, wait a few seconds" }); return null; }
    recent.push(Date.now()); asked.set(uid, recent);
    return uid;
  }
  const own = async (uid: number, id: number) =>
    (await db.query<{ address: string }>("SELECT lower(address) AS address FROM wallets WHERE id = $1 AND user_id = $2 AND network = 'evm'", [id, uid])).rows[0]?.address ?? null;
  const refuse = (reply: FastifyReply, e: unknown) => {
    if (e instanceof MorphoError) return reply.code(e.status).send({ error: e.message });
    if (e instanceof ChainError) return reply.code(502).send({ error: (e.reverted ? "Ethereum says this would fail: " : "") + e.message + ". Try again in a moment." });
    throw e;
  };
  const tx = (to: string, data: string, value = 0n) => ({ to, data, value: "0x" + value.toString(16) });

  app.get("/api/morpho/markets", async (req, reply) => {
    if ((await user(req, reply)) == null) return;
    try { return { markets: (await markets!.markets()).map(shown), contract: MORPHO.bundle, swaps: !!ctx.zeroExKey }; }
    catch (e) { return refuse(reply, e); }
  });

  app.get("/api/morpho/positions", async (req, reply) => {
    const uid = await user(req, reply);
    if (uid == null) return;
    const q = z.object({ walletId: z.coerce.number().int().positive() }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "Pick a wallet" });
    const owner = await own(uid, q.data.walletId);
    if (!owner) return reply.code(404).send({ error: "Link this wallet first" });
    try {
      const ms = await markets!.markets(), out = [];
      for (const m of ms) {
        const p = await markets!.position(m, owner);
        if (!p.collateral && !p.debt) continue;
        const value = Number(p.collateral) * Number(m.price) / 1e36, ltv = value ? Number(p.debt) / value : 0;
        out.push({ market: shown(m), collateral: units(p.collateral, m.collateral.decimals), debt: units(p.debt, m.loan.decimals),
          ltv, health: ltv ? (Number(m.params.lltv) / 1e18) / ltv : null, liquidationUsd: liquidationUsd(m, p.collateral, p.debt) });
      }
      return { positions: out, authorized: await markets!.authorized(owner) };
    } catch (e) { return refuse(reply, e); }
  });

  const OPEN = z.object({ walletId: z.number().int().positive(), market: ID, amount: AMOUNT, leverage: z.number().min(1.1).max(10), pay: z.enum(["token", "eth"]).default("token") }).strict();

  // What a new position would look like, from a real swap price. Builds nothing.
  app.post("/api/morpho/preview", async (req, reply) => {
    const uid = await user(req, reply);
    if (uid == null) return;
    const b = OPEN.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Enter an amount and a leverage" });
    try {
      const m = await markets!.market(b.data.market), margin = toUnits(b.data.amount, m.collateral.decimals);
      if (margin <= 0n) throw new MorphoError("Enter an amount above zero.");
      const q = await zeroExQuote(ctx.zeroExKey, m.loan.address, m.collateral.address, borrowFor(m, margin, b.data.leverage));
      const p = planOpen(m, margin, b.data.leverage, q);
      return { market: shown(m), margin: b.data.amount, borrow: units(p.borrow, m.loan.decimals), expectedBuy:units(q.buyAmount,m.collateral.decimals), buysAtLeast: units(p.minReceived, m.collateral.decimals),
        ltv: p.ltv, liquidationUsd: p.liquidationUsd, sizeUsd: p.sizeUsd, marginUsd: p.marginUsd, borrowApy: apy(m.ratePerSecond) };
    } catch (e) { return refuse(reply, e); }
  });

  // The next transaction for the wallet to sign, worked out from the chain each time, so a step done elsewhere is skipped.
  app.post("/api/morpho/next", async (req, reply) => {
    const uid = await user(req, reply);
    if (uid == null) return;
    const action = z.object({ action: z.enum(["open", "close", "revoke"]) }).passthrough().safeParse(req.body);
    if (!action.success) return reply.code(400).send({ error: "Pick open or close" });
    const { action: what, ...rest } = action.data as { action: "open" | "close" | "revoke" } & Record<string, unknown>;
    try {
      if (what === "revoke") {
        const r = z.object({ walletId: z.number().int().positive() }).strict().safeParse(rest);
        if (!r.success) return reply.code(400).send({ error: "Pick a wallet" });
        const owner = await own(uid, r.data.walletId);
        if (!owner) return reply.code(404).send({ error: "Link this wallet first" });
        return (await markets!.authorized(owner)) ? { step: "revoke", tx: tx(MORPHO.blue, encodeAuthorize(false)) } : { step: "done" };
      }
      if (what === "close") {
        const c = z.object({ walletId: z.number().int().positive(), market: ID }).strict().safeParse(rest);
        if (!c.success) return reply.code(400).send({ error: "Pick a position" });
        const owner = await own(uid, c.data.walletId);
        if (!owner) return reply.code(404).send({ error: "Link this wallet first" });
        const m = await markets!.market(c.data.market), p = await markets!.position(m, owner);
        if (!p.collateral && !p.debt) return { step: "done" };
        if (!(await markets!.authorized(owner))) return { step: "authorize", tx: tx(MORPHO.blue, encodeAuthorize(true)) };
        let s = closeSell(m, p.collateral, p.debt), q = await zeroExQuote(ctx.zeroExKey, m.collateral.address, m.loan.address, s.sell);
        if (q.minBuyAmount < s.minReceived && s.sell < p.collateral) { s = closeSell(m, p.collateral, p.debt, 800n); q = await zeroExQuote(ctx.zeroExKey, m.collateral.address, m.loan.address, s.sell); }
        if (q.minBuyAmount < s.minReceived) throw new MorphoError("The swap wouldn't cover what this position owes right now. Try again in a minute.", 409);
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 180);
        return { step: "close", sells: units(s.sell, m.collateral.decimals), repays: units(p.debt, m.loan.decimals),
          tx: tx(MORPHO.bundle, encodeClose({ params: m.params, maxSpent: s.sell, minReceived: s.minReceived, swapData: q.data, deadline })) };
      }
      const b = OPEN.safeParse(rest);
      if (!b.success) return reply.code(400).send({ error: "Enter an amount and a leverage" });
      const owner = await own(uid, b.data.walletId);
      if (!owner) return reply.code(404).send({ error: "Link this wallet first" });
      const m = await markets!.market(b.data.market), margin = toUnits(b.data.amount, m.collateral.decimals);
      if (margin <= 0n) throw new MorphoError("Enter an amount above zero.");
      const native = b.data.pay === "eth";
      if (native && m.collateral.address !== TOKENS.WETH.address) throw new MorphoError("Only ETH trades can be paid in ETH.");
      const [held, allowed] = await chains!.read("ethereum", [{ to: m.collateral.address, data: call.balanceOf(owner) }, { to: m.collateral.address, data: call.allowance(owner, MORPHO.bundle) }]);
      if (held == null || allowed == null) throw new ChainError("Couldn't read your balance");
      const have = native ? await chains!.balance("ethereum", NATIVE, owner) : held;
      if (have < margin) throw new MorphoError(`Your wallet has ${units(have, m.collateral.decimals)} ${native ? CHAINS.ethereum.coin : m.collateral.symbol}. Lower the amount.`, 409);
      // The bundle pulls the coin with transferFrom, also when paying in ETH: it wraps it, hands back WETH, then pulls that.
      if (allowed < margin) return { step: "allow", amount: b.data.amount, symbol: m.collateral.symbol, tx: tx(m.collateral.address, encodeApprove(MORPHO.bundle, margin)) };
      if (!(await markets!.authorized(owner))) return { step: "authorize", tx: tx(MORPHO.blue, encodeAuthorize(true)) };
      const q = await zeroExQuote(ctx.zeroExKey, m.loan.address, m.collateral.address, borrowFor(m, margin, b.data.leverage));
      const p = planOpen(m, margin, b.data.leverage, q), deadline = BigInt(Math.floor(Date.now() / 1000) + 180);
      return { step: "open", borrow: units(p.borrow, m.loan.decimals), expectedBuy:units(q.buyAmount,m.collateral.decimals), buysAtLeast: units(p.minReceived, m.collateral.decimals), liquidationUsd: p.liquidationUsd,
        tx: tx(MORPHO.bundle, encodeLever({ params: m.params, collateralAssets: margin, loanAssets: 0n, minReceived: p.minReceived, maxBorrowAssets: p.borrow,
          swapData: q.data, maxLtv: p.maxLtv, deadline, wrappedNative: TOKENS.WETH.address }), native ? margin : 0n) };
    } catch (e) { return refuse(reply, e); }
  });
}
