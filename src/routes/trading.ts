import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { SOL_MINT, TransferError, type Transfers } from "../pay/transfer.js";
import { PolyError } from "../predictions/polymarket.js";
import type { Predictions } from "../predictions/service.js";
import { ALSO_CLOSED, ASSET_KEYS, ASSETS, type AssetKey, maySign, NOTICE, polyWallets, type PolyTrading, sign, transferData } from "../predictions/trading.js";
import { toBaseUnits } from "./pay.js";

const EVM = z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform((v) => v.toLowerCase()), TOKEN = z.string().regex(/^\d{1,90}$/), MARKET = z.string().regex(/^\d{1,12}$/), ID = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const AMOUNT = z.string().trim().regex(/^\d{1,12}(\.\d{1,18})?$/, "Type an amount like 20 or 0.5"), ASSET = z.enum(ASSET_KEYS), COUNTRY = z.string().regex(/^[A-Z]{2}$/);
/** Polymarket pays the network costs, within a daily number for all of Maces. Nobody can use it up alone. */
const SENDS_A_DAY = 30, SENDS_A_MINUTE = 6, PER_MINUTE = 90, HOLD_MS = 2 * 60_000, DAY = 86_400_000;
/** What stays behind when someone sends SOL: the network fee, and the little a Solana account must hold. */
const KEEP_LAMPORTS = 2_000_000n;

interface Prefs { trade: boolean; trade_country: string | null; trade_notice: number | null; trade_signer: string | null; trade_wallet: string | null }
/** Buying and selling predictions. Nothing here places an order: that happens between the person's browser and Polymarket. */
export async function registerTradingRoutes(app: FastifyInstance, ctx: { db: Db; predictions: Predictions | null; trading: PolyTrading | null; transfers: Transfers | null; requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null; judge: (req: FastifyRequest) => boolean }) {
  const { db, trading } = ctx, asked = new Map<number, number[]>(), sent = new Map<number, number[]>();
  const held = new Map<string, { uid: number; from: string; moves: string[]; lastValid: number; slot: number; at: number }>();
  const now = () => trading?.now() ?? Date.now();
  const allow = (m: Map<number, number[]>, uid: number, span: number, max: number) => { const t = now(), r = (m.get(uid) ?? []).filter((x) => x > t - span); m.set(uid, r); return r.length < max && !!r.push(t); };
  const route = (work: (uid: number, t: PolyTrading, req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => async (req: FastifyRequest, reply: FastifyReply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    if (!trading || !ctx.predictions || ctx.judge(req)) return reply.code(503).send({ error: "Trading predictions isn't switched on for this server yet" });
    reply.header("Cache-Control", "no-store");
    if (!allow(asked, uid, 60_000, PER_MINUTE)) return reply.code(429).send({ error: "Too many requests, wait a few seconds" });
    try { return await work(uid, trading, req, reply); }
    catch (e) { if (e instanceof PolyError || e instanceof TransferError) return reply.code(e.status).send({ error: e.message }); throw e; }
  };
  const bad = (reply: FastifyReply, error = "Bad request", status = 400) => reply.code(status).send({ error });
  const prefs = async (uid: number): Promise<Prefs> => (await db.query<Prefs>("SELECT trade, trade_country, trade_notice, trade_signer, trade_wallet FROM prediction_prefs WHERE user_id = $1", [uid])).rows[0] ?? { trade: false, trade_country: null, trade_notice: null, trade_signer: null, trade_wallet: null };
  const signers = async (uid: number) => (await db.query<{ address: string }>("SELECT address FROM wallets WHERE user_id = $1 AND network = 'evm'", [uid])).rows.map((r) => r.address.toLowerCase());
  /** Their Polymarket wallet, only while the wallet behind it is still linked. */
  const mine = async (uid: number) => { const p = await prefs(uid); return p.trade_wallet && p.trade_signer && (await signers(uid)).includes(p.trade_signer) ? { ...p, trade_signer: p.trade_signer, trade_wallet: p.trade_wallet } : null; };
  const show = (p: Prefs, m: boolean) => ({ on: p.trade && p.trade_notice === NOTICE, /** Refused where they were last, rather than switched off by themselves. */ closed: !p.trade && p.trade_country != null, agreed: p.trade_notice != null, notice: NOTICE, country: p.trade_country, signer: m ? p.trade_signer : null, wallet: m ? p.trade_wallet : null, code: trading!.builder.code || null });

  app.get("/api/predictions/trade", route(async (uid) => { const p = await prefs(uid); return { trade: show(p, !!(await mine(uid))) }; }));

  /**
   * On: only with a fresh answer from Polymarket about where this person is, asked by their own browser,
   * and the risks accepted. A closed country switches it off again, but selling and taking money out keep working.
   */
  app.put("/api/predictions/trade", route(async (uid, _t, req, reply) => {
    const b = z.union([z.object({ on: z.literal(false) }), z.object({ on: z.literal(true), country: COUNTRY, blocked: z.boolean(), notice: z.number().int().optional() })]).safeParse(req.body);
    if (!b.success) return bad(reply);
    if (!b.data.on) { await db.query("UPDATE prediction_prefs SET trade = false, trade_country = NULL WHERE user_id = $1", [uid]); return { trade: show(await prefs(uid), !!(await mine(uid))) }; }
    const { country, blocked, notice } = b.data;
    if (blocked || ALSO_CLOSED.has(country)) {
      await db.query("INSERT INTO prediction_prefs (user_id, trade_country) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET trade = false, trade_country = excluded.trade_country", [uid, country]);
      return reply.code(403).send({ error: "Polymarket doesn't allow trading where you are", closed: true, country });
    }
    const p = await prefs(uid);
    if (notice !== NOTICE && p.trade_notice !== NOTICE) return bad(reply, "Read and accept the risks first");
    if (notice !== NOTICE && !p.trade) return bad(reply, "Turn on prediction trading in Settings first", 409);
    await db.query("INSERT INTO prediction_prefs (user_id, trade, trade_country, trade_notice, trade_agreed) VALUES ($1,true,$2,$3,now()) ON CONFLICT (user_id) DO UPDATE SET trade = true, trade_country = excluded.trade_country, trade_agreed = CASE WHEN prediction_prefs.trade_notice IS DISTINCT FROM excluded.trade_notice THEN now() ELSE prediction_prefs.trade_agreed END, trade_notice = excluded.trade_notice", [uid, country, NOTICE]);
    return { trade: show(await prefs(uid), !!(await mine(uid))) };
  }));

  // The Polymarket wallet follows from the linked wallet, so a wrong one can't be saved.
  app.put("/api/predictions/trade/wallet", route(async (uid, _t, req, reply) => {
    const b = z.object({ signer: EVM, wallet: EVM }).safeParse(req.body);
    if (!b.success) return bad(reply);
    if (!(await signers(uid)).includes(b.data.signer)) return bad(reply, "Add that wallet to Maces first", 403);
    if (!polyWallets(b.data.signer).includes(b.data.wallet)) return bad(reply, "That isn't the Polymarket wallet for this wallet");
    const done = await db.query("UPDATE prediction_prefs SET trade_signer = $2, trade_wallet = $3 WHERE user_id = $1 AND trade_notice IS NOT NULL", [uid, b.data.signer, b.data.wallet]);
    return done.rowCount ? { trade: show(await prefs(uid), true) } : bad(reply, "Turn on prediction trading in Settings first", 409);
  }));

  app.post("/api/predictions/trade/sign", { bodyLimit: 128 * 1024 }, route(async (uid, t, req, reply) => {
    const b = z.object({ method: z.enum(["GET", "POST"]), path: z.string().max(200), body: z.string().max(100_000).optional() }).safeParse(req.body);
    if (!b.success) return bad(reply);
    if ((await prefs(uid)).trade_notice == null) return bad(reply, "Turn on prediction trading in Settings first", 403);
    const kind = maySign(b.data, b.data.method === "POST" ? await signers(uid) : []);
    if (!kind) return bad(reply, "Maces doesn't approve that request", 403);
    if (kind === "send" && ((sent.get(uid) ?? []).filter((x) => x > now() - 60_000).length >= SENDS_A_MINUTE || !allow(sent, uid, DAY, SENDS_A_DAY))) return bad(reply, "That's a lot of transactions. Try again later.", 429);
    return sign(t.builder, b.data, Math.floor(now() / 1000));
  }));

  app.get("/api/predictions/trade/account", route(async (uid, t) => {
    const m = await mine(uid);
    if (!m) return { balance: null, trades: [] };
    const [balance, trades] = await Promise.all([t.balance(m.trade_wallet).catch(() => null), t.trades(m.trade_wallet).catch(() => null)]);
    return { balance, trades };
  }));

  app.get("/api/predictions/trade/quote", route(async (uid, t, req, reply) => {
    const b = z.object({ event: MARKET, market: MARKET, side: z.enum(["a", "b"]), usd: z.coerce.number().min(1).max(1_000_000) }).safeParse(req.query);
    if (!b.success) return bad(reply, "The smallest trade is $1");
    const c = (await ctx.predictions!.poly.event(b.data.event))?.choices.find((x) => x.id === b.data.market);
    if (!c?.tokenB || c.status !== "open") return bad(reply, "Polymarket isn't taking trades on this one right now", 409);
    const q = await t.quote(c, b.data.side === "a" ? c.token : c.tokenB, "buy", b.data.usd);
    return q ? { quote: q } : bad(reply, "There isn't that much on offer. Try a smaller amount.", 409);
  }));
  app.get("/api/predictions/trade/quote-sell", route(async (uid, t, req, reply) => {
    const b = z.object({ token: TOKEN }).safeParse(req.query), m = await mine(uid);
    if (!b.success || !m) return bad(reply);
    const p = (await t.trades(m.trade_wallet)).find((x) => x.token === b.data.token);
    if (!p) return bad(reply, "You don't hold that any more", 404);
    const q = await t.quote(p, p.token, "sell", Math.floor(p.shares * 100) / 100);
    return q ? { quote: q } : bad(reply, "Nobody is buying that many right now. Try again later.", 409);
  }));

  // ---- Adding money ----
  app.get("/api/predictions/trade/ways", route(async (uid, t) => { const m = await mine(uid), [mins, into] = await Promise.all([t.mins(), m ? t.into(m.trade_wallet) : null]); return { mins, into }; }));
  app.post("/api/predictions/trade/deposit", route(async (uid, t, req, reply) => {
    const b = z.object({ walletId: ID, asset: ASSET, amount: AMOUNT }).safeParse(req.body);
    if (!b.success) return bad(reply, b.error.issues[0]?.path[0] === "amount" ? b.error.issues[0].message : undefined);
    const p = await mine(uid), key: AssetKey = b.data.asset, a = ASSETS[key], [net] = key.split(":") as [string];
    if (!p) return bad(reply, "Set up your Polymarket wallet first", 409);
    if (!(await prefs(uid)).trade) return bad(reply, "Turn on prediction trading in Settings first", 409);
    const from = (await db.query<{ address: string }>("SELECT address FROM wallets WHERE id = $1 AND user_id = $2 AND network = $3", [b.data.walletId, uid, net === "solana" ? "solana" : "evm"])).rows[0];
    if (!from) return bad(reply, "Wallet not found", 404);
    const amount = toBaseUnits(b.data.amount, a.decimals);
    if (!amount || amount >= 2n ** (net === "solana" ? 64n : 128n)) return bad(reply, "Type an amount like 20 or 0.5");
    const known = await t.asset(key);
    if (!known) return bad(reply, "Polymarket isn't taking that coin right now", 409);
    const [q, into] = await Promise.all([t.arrives(key, known.token, amount, p.trade_wallet), t.into(p.trade_wallet)]);
    // Below the bridge's own smallest amount, money can get stuck. The margin covers the price moving on the way.
    if (q.sent < known.min * 1.02) return bad(reply, `Send at least $${(known.min * 1.05).toFixed(2)}. Polymarket can lose track of less than that.`);
    if (net !== "solana") {
      const native = a.address == null;
      return { gets: q.gets, seconds: q.seconds, network: net, tx: { to: native ? into.evm : a.address, data: native ? "0x" : transferData(into.evm, amount), value: "0x" + (native ? amount : 0n).toString(16) }, watch: into.evm };
    }
    const tr = ctx.transfers;
    if (!tr) return bad(reply, "Payments are off on this server", 503);
    const mint = key === "solana:SOL" ? SOL_MINT : a.address!, have = await tr.balance(from.address, mint).catch(() => { throw new TransferError("Couldn't read that wallet's balance. Try again.", 502); });
    if (have < amount + (mint === SOL_MINT ? KEEP_LAMPORTS : 0n)) return bad(reply, mint === SOL_MINT ? "Not enough SOL. Leave about 0.002 SOL for the network." : `Not enough ${a.symbol} in that wallet`, 409);
    const built = await tr.build({ from: from.address, to: into.solana, mint, amount }), hold = randomUUID();
    for (const [k, h] of held) if (now() - h.at > HOLD_MS) held.delete(k);
    held.set(hold, { uid, from: from.address, moves: built.moves, lastValid: built.lastValidBlockHeight, slot: built.minContextSlot, at: now() });
    return { gets: q.gets, seconds: q.seconds, network: net, hold, tx: built.tx, wallet: from.address, watch: into.solana };
  }));
  // Sent only if it is the exact transaction Maces built for this person, once.
  app.post("/api/predictions/trade/deposit/send", route(async (uid, _t, req, reply) => {
    const b = z.object({ hold: z.string().uuid(), signedTransaction: z.string().min(40).max(4000).regex(/^[A-Za-z0-9+/=]+$/) }).safeParse(req.body), tr = ctx.transfers;
    if (!b.success || !tr) return bad(reply, "Missing the signed payment");
    const h = held.get(b.data.hold);
    if (!h || h.uid !== uid || now() - h.at > HOLD_MS) return bad(reply, "This expired. Try again.", 409);
    held.delete(b.data.hold);
    const ok = await tr.checkSigned(b.data.signedTransaction, h.from, h.moves);
    if (!ok.ok) return bad(reply, `That is not the payment Maces built (${ok.why}). Nothing was sent.`);
    return { signature: await tr.send(b.data.signedTransaction, h.slot) };
  }));
  /** How money on its way in is doing. Only for this person's own addresses. */
  app.get("/api/predictions/trade/moves", route(async (uid, t) => {
    const m = await mine(uid); if (!m) return { moves: [] };
    const a = await t.into(m.trade_wallet), l = (await Promise.all([t.moves(a.solana), t.moves(a.evm)])).flat();
    return { moves: l.sort((x, y) => (y.at ?? Infinity) - (x.at ?? Infinity)).slice(0, 5) };
  }));

  // ---- Taking money out: only ever to a wallet this person has linked ----
  app.post("/api/predictions/trade/withdraw", route(async (uid, t, req, reply) => {
    const b = z.object({ walletId: ID, asset: z.enum(["solana:USDC", "base:USDC", "ethereum:USDC"]), usd: z.number().positive().max(10_000_000) }).safeParse(req.body), m = await mine(uid);
    if (!b.success || !m) return bad(reply);
    const w = (await db.query<{ address: string }>("SELECT address FROM wallets WHERE id = $1 AND user_id = $2 AND network = $3", [b.data.walletId, uid, b.data.asset.startsWith("solana") ? "solana" : "evm"])).rows[0], a = await t.asset(b.data.asset);
    if (!w) return bad(reply, "Wallet not found", 404);
    if (!a) return bad(reply, "Polymarket can't send there right now", 409);
    if (b.data.usd < a.min) return bad(reply, `The smallest amount is $${a.min.toFixed(2)}`);
    const have = await t.balance(m.trade_wallet);
    if (b.data.usd > have + 1e-6) return bad(reply, `You have $${(Math.floor(have * 100) / 100).toFixed(2)} to take out`, 409);
    return { to: await t.out(m.trade_wallet, b.data.asset, w.address), amount: String(Math.round(b.data.usd * 1e6)), wallet: w.address };
  }));
}
