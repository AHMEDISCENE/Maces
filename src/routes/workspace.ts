import { credit } from "../market/credit.js";
import { chains, chainOn, feed, pinOn, security, unpinOn } from "../calls/evm.js";
import { EVM_KEY, parseNetworks, type EvmChain, type Network } from "../market/networks.js";
import { createHash } from "node:crypto";
import { toVoiceNote } from "../whatsapp/audio.js";
import { Giphy } from "../gifs/giphy.js";
import { CALL_DIRECTIONS } from "../calls/service.js";
import { Decimal } from "decimal.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { reactionBody } from "../chats/reactions.js";
import { PlanSchema, planProblem } from "../plans/plan.js";
import { DEFAULT_MOVE_PCT, distancePct, MAX_ACTIVE_TARGETS, TargetLimitError, type AlertService } from "../alerts/service.js";
import type { CallService } from "../calls/service.js";
import type { CgTokenInfo } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { EXPLORE_TABS, EXPLORE_WINDOWS, MarketService, RateLimited, type ExploreTab, type ExploreWindow, type Timeframe } from "../market/service.js";
import { PnlHistory, type PnlRange, type Span } from "../portfolio/history.js";
import { combine, cleanTokenText, KNOWN_TOKENS, NATIVE_SOL, type RiskResult } from "../risk/rules.js";
import { coinChecks, isMajor, riskInfo } from "../risk/coins.js";
import { CHAINS, splitKey } from "../evm/chain.js";
import { hiddenFor, visibility } from "../sharing/permissions.js";
import type { SharingService } from "../sharing/service.js";
import type { WhatsAppManager } from "../whatsapp/manager.js";
import type { TelegramManager } from "../telegram/manager.js";
import { linkFor, platformName, type ChatLink } from "../chats/link.js";
import { platformOf } from "../chats/store.js";

/** Routes behind the main workspace screen: market drawer, chat activity, pinned calls, price alerts, sending. */

interface Ctx {
  db: Db;
  sharing: SharingService;
  wa: WhatsAppManager | null;
  tg?: TelegramManager | null;
  calls: CallService | null;
  alerts: AlertService | null;
  market: MarketService | null;
  gifs?: Giphy | null;
  requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null;
}

const SOLANA_KEY = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const idParam = z.object({ id: z.coerce.number().int().positive() });
/** How far back the chat's trade feed goes. */
const ACTIVITY_DAYS = 14;
/** Amber "getting close" when the price is within this % of a level. */
const CLOSE_PCT = 5;

export async function registerWorkspaceRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, sharing, requireUser } = ctx;

  app.get("/api/chains",async(req,reply)=>{
    const uid=requireUser(req,reply); if(uid==null)return;
    if(!chainOn())return {enabled:false,networks:["solana"]};
    const settings=await db.query("SELECT networks FROM chain_preferences WHERE user_id=$1",[uid]);
    return {enabled:true,networks:settings.rows[0]?.networks??["solana",...chains]};
  });
  app.post("/api/chains",async(req,reply)=>{
    const uid=requireUser(req,reply); if(uid==null)return;
    const b=z.object({networks:z.array(z.enum(["solana",...chains])).min(1).max(5)}).safeParse(req.body);
    if(!chainOn()||!b.success)return reply.code(400).send({error:"Select at least one chain"});
    await db.query("INSERT INTO chain_preferences VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET networks=excluded.networks",[uid,[...new Set(b.data.networks)]]);
    return {saved:true};
  });
  app.get("/api/chains/calls",async(req,reply)=>{
    const uid=requireUser(req,reply); if(uid==null)return;
    const q=z.object({chat:z.coerce.number().int().positive().optional()}).safeParse(req.query);
    if(!q.success)return reply.code(400).send({error:"Invalid chat"});
    return {calls:chainOn()?await feed(db,uid,q.data.chat??null):[]};
  });
  app.post("/api/chains/action",async(req,reply)=>{
    const uid=requireUser(req,reply); if(uid==null)return;
    const b=z.object({id:z.number().int().positive(),chat:z.number().int().positive().nullable(),threshold:z.number().int().min(0).max(500).optional()}).safeParse(req.body);
    if(!b.success||!chainOn())return reply.code(400).send({error:"Invalid request"});
    const c=(await feed(db,uid,b.data.chat)).find(c=>c.id===b.data.id);
    if(!c?.network)return reply.code(404).send({error:"Call unavailable"});
    const t=b.data.threshold;
    if(t===undefined)return {checks:await security(c.network,c.address)};
    if(!t)await db.query("DELETE FROM evm_watches WHERE user_id=$1 AND call_id=$2",[uid,c.id]);
    else if(c.price)await db.query("INSERT INTO evm_watches VALUES($1,$2,$3,$4) ON CONFLICT(user_id,call_id) DO UPDATE SET threshold=excluded.threshold,baseline=excluded.baseline",[uid,c.id,t,c.price]);
    else return reply.code(409).send({error:"Wait for a fresh price"});
    return {saved:true};
  });

  async function followedOr404(userId: number, conversationId: number, reply: FastifyReply): Promise<boolean> {
    const { rows } = await db.query("SELECT 1 FROM follows WHERE user_id = $1 AND conversation_id = $2", [userId, conversationId]);
    if (!rows.length) {
      void reply.code(404).send({ error: "Chat not found" });
      return false;
    }
    return true;
  }
  const history = ctx.market ? new PnlHistory(db, ctx.market) : null;

  // P&L over a range, day streaks and coin stats, under the same sharing rules as the portfolio.
  // A quick range, or from/to days (YYYY-MM-DD, the end day included, at most a year back).
  const pnlQuery = z.object({ range: z.enum(["24h", "7d", "30d", "90d", "all"]).default("30d"),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
  function spanOf(q: z.infer<typeof pnlQuery>): PnlRange | Span | null {
    if (!q.from) return q.range;
    const from = Date.parse(q.from + "T00:00:00Z"), now = Date.now();
    const to = Math.min(now, q.to ? Date.parse(q.to + "T23:59:59Z") : now);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to || from < now - 366 * 86400_000) return null;
    return { from, to };
  }
  app.get<{ Querystring: { range?: string; from?: string; to?: string } }>("/api/me/pnl", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const q = pnlQuery.safeParse(req.query);
    const span = q.success ? spanOf(q.data) : null;
    if (!span) return reply.code(400).send({ error: "Pick dates within the last year, the start before the end" });
    if (!history) return reply.code(503).send({ error: "Market data is not available on this server" });
    const wallets = await sharing.activeWallets(uid);
    const portfolio = wallets.length ? await sharing.myPortfolio(uid) : null;
    if (!portfolio) return reply.code(404).send({ error: "No portfolio yet" });
    const stats = await sharing.pnlStats(wallets, new Set());
    return { ...(await history.forWallet(wallets.map((w) => w.id), span, portfolio, stats, new Set())), attribution: credit() };
  });
  app.get<{ Params: { id: string; userId: string }; Querystring: { range?: string; from?: string; to?: string } }>("/api/conversations/:id/members/:userId/pnl", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = z.object({ id: z.coerce.number().int().positive(), userId: z.coerce.number().int().positive() }).safeParse(req.params);
    const q = pnlQuery.safeParse(req.query);
    const span = q.success ? spanOf(q.data) : null;
    if (!p.success || !span) return reply.code(400).send({ error: "Pick dates within the last year, the start before the end" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    if (!history) return reply.code(503).send({ error: "Market data is not available on this server" });
    const { vis, portfolio, wallets, exclude } = await sharing.portfolioFor(uid, p.data.userId, p.data.id);
    if (!vis.visible) return reply.code(403).send({ error: "Not shared with this chat" });
    if (!portfolio || !wallets?.length) return reply.code(404).send({ error: "No portfolio yet" });
    const ex = exclude ?? new Set<string>();
    const stats = await sharing.pnlStats(wallets, ex);
    return { ...(await history.forWallet(wallets.map((w) => w.id), span, portfolio, stats, ex)), attribution: credit() };
  });

  function marketOr503(reply: FastifyReply): MarketService | null {
    if (!ctx.market) void reply.code(503).send({ error: "Market data is not available on this server" });
    return ctx.market;
  }

  /** A contract on Ethereum, Base or BNB Chain, when the request names one of them. */
  function evmOf(address: string, net?: string): { network: EvmChain; address: string } | null {
    const network = chains.find((n) => n === net), a = address.toLowerCase();
    return chainOn() && network && EVM_KEY.test(a) ? { network, address: a } : null;
  }

  // ---- Market drawer ----
  app.get<{ Querystring: { q?: string; chains?: string } }>("/api/market/search", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const m = marketOr503(reply);
    if (!m) return;
    try {
      // Swap, pay and pin pickers leave `chains` out and stay on Solana, where Maces can trade.
      if (req.query.chains) return { ...(await m.searchAll(uid, String(req.query.q ?? ""), parseNetworks(req.query.chains, chainOn()))), attribution: credit() };
      return { results: await m.search(uid, String(req.query.q ?? "")), attribution: credit() };
    } catch (e) {
      if (e instanceof RateLimited) return reply.code(429).send({ error: e.message });
      throw e;
    }
  });

  // Explore: browse without searching. tab, window (w) and chains are the only knobs.
  app.get<{ Querystring: { tab?: string; w?: string; chains?: string } }>("/api/market/explore", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const m = marketOr503(reply);
    if (!m) return;
    const tab = (EXPLORE_TABS as readonly string[]).includes(req.query.tab ?? "") ? (req.query.tab as ExploreTab) : "trending";
    const w = tab === "new" || tab === "volume" ? "24h" : (EXPLORE_WINDOWS as readonly string[]).includes(req.query.w ?? "") ? (req.query.w as ExploreWindow) : "1h";
    const nets = parseNetworks(req.query.chains, chainOn());
    const rows = await m.exploreRisk(await m.explore(tab, w, nets));
    return { rows, missing: m.exploreMissing(tab, w, nets), tab, w, attribution: credit() };
  });

  // Watchlist: live rows for the tokens you starred, up to 30 at a time.
  app.get<{ Querystring: { a?: string; explore?: string } }>("/api/market/watch", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const m = marketOr503(reply);
    if (!m) return;
    const list = String(req.query.a ?? "").split(",").filter(Boolean);
    if (list.length > 30) return reply.code(400).send({ error: "Up to 30 coins at a time" });
    const explore = req.query.explore === "1";
    // Solana coins are saved by address alone, others as "chain:address".
    const on = new Map<Network, string[]>();
    for (const x of list) {
      const [a, b] = x.split(":") as [string, string?];
      const network = b ? parseNetworks(a, chainOn())[0]! : "solana";
      if (b && network === "solana") continue;
      on.set(network, [...(on.get(network) ?? []), b ? b.toLowerCase() : a]);
    }
    const rows = (await Promise.all([...on].map(([n, a]) => m.watch(a, explore, n)))).flat();
    return { rows: explore ? await m.exploreRisk(rows) : rows, attribution: credit() };
  });

  // New pools radar: the newest Solana pools, not yet risk checked (opening one runs the checks).
  // Coin pictures for rows that only know the contract: calls, trades, alerts. A chain that can't answer is left out, so the app may ask again.
  app.get<{ Querystring: { a?: string } }>("/api/market/pictures", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const m = marketOr503(reply);
    if (!m) return;
    const list = String(req.query.a ?? "").split(",").filter(Boolean);
    if (list.length > 30) return reply.code(400).send({ error: "Up to 30 coins at a time" });
    const on = new Map<Network, string[]>();
    for (const x of list) {
      const [a, b] = x.split(":") as [string, string?];
      const network = b ? parseNetworks(a, chainOn())[0]! : "solana";
      if (b && network !== a) continue;
      on.set(network, [...(on.get(network) ?? []), b ? b.toLowerCase() : a]);
    }
    const pictures: Record<string, string | null> = {};
    await Promise.all([...on].map(async ([n, a]) => {
      const got = await m.pictures(a, n).catch(() => ({}));
      for (const [k, url] of Object.entries(got)) pictures[n === "solana" ? k : n + ":" + k] = url as string | null;
    }));
    return { pictures };
  });

  app.get("/api/market/new-pools", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const m = marketOr503(reply);
    if (!m) return;
    return { pools: await m.newPools(), attribution: credit() };
  });

  app.get<{ Params: { address: string }; Querystring: { net?: string } }>("/api/market/tokens/:address", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const m = marketOr503(reply);
    if (!m) return;
    const evm = evmOf(req.params.address, req.query.net);
    const a = SOLANA_KEY.safeParse(req.params.address);
    if (!evm && !a.success) return reply.code(400).send({ error: "Not a token address" });
    try {
      return { token: evm ? await m.tokenOn(evm.network, evm.address) : await m.token(a.data!), attribution: credit() };
    } catch (e) {
      if ((e as { status?: number }).status === 404) return reply.code(404).send({ error: "No market data for this token" });
      throw e;
    }
  });

  app.get<{ Params: { address: string }; Querystring: { net?: string } }>("/api/market/tokens/:address/sales", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const market = marketOr503(reply);
    if (!market) return;
    try {
      if (req.query.net) {
        const asset = evmOf(req.params.address,req.query.net);
        if (!asset) return reply.code(400).send({error:"Check the chain and token address"});
        return await market.networkSales(uid,asset.network,asset.address);
      }
      const mint = SOLANA_KEY.safeParse(req.params.address);
      if (!mint.success) return reply.code(400).send({ error: "Not a Solana token address" });
      return await market.sales(uid, mint.data);
    } catch (e) {
      if (e instanceof RateLimited) return reply.code(429).send({ error: e.message });
      return reply.code(502).send({ error: "Recent sales are unavailable. Try again later." });
    }
  });

  app.get<{ Params: { address: string }; Querystring:{net?:string} }>("/api/market/tokens/:address/trace", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const market = marketOr503(reply);
    if (!market) return;
    try {
      if(req.query.net){
        const asset=evmOf(req.params.address,req.query.net);
        if(!asset)return reply.code(400).send({error:"Check the chain and token address"});
        return await market.creatorTrace(uid,asset.network,asset.address);
      }
      const mint = SOLANA_KEY.safeParse(req.params.address);
      if (!mint.success) return reply.code(400).send({ error: "Not a Solana token address" });
      return await market.investigate(uid, mint.data);
    } catch (e) {
      if (e instanceof RateLimited) return reply.code(429).send({ error: e.message });
      return reply.code(502).send({ error: "Wallet records are unavailable. Try again later." });
    }
  });

  app.get<{ Params: { address: string } }>("/api/market/tokens/:address/socials", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const market = marketOr503(reply);
    if (!market) return;
    const mint = SOLANA_KEY.safeParse(req.params.address);
    if (!mint.success) return reply.code(400).send({ error: "Not a Solana token address" });
    try {
      return await market.publicProfiles(uid, mint.data);
    } catch (e) {
      if (e instanceof RateLimited) return reply.code(429).send({ error: e.message });
      return reply.code(502).send({ error: "Public links are unavailable. Try again later." });
    }
  });

  app.get<{ Params: { address: string } }>("/api/market/explore/:address/trade-pools", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const market = marketOr503(reply);
    if (!market) return;
    const mint = SOLANA_KEY.safeParse(req.params.address);
    if (!mint.success) return reply.code(400).send({ error: "Not a Solana token address" });
    try {
      return { pools: await market.tradePools(mint.data), attribution: credit() };
    } catch (e) {
      if ((e as { status?: number }).status === 404) return { pools: [], attribution: credit() };
      return reply.code(502).send({ error: "Pool data is unavailable" });
    }
  });

  app.get<{ Params: { address: string }; Querystring: { pool?: string; frame?: string; net?: string } }>("/api/market/tokens/:address/candles", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const m = marketOr503(reply);
    if (!m) return;
    const evm = evmOf(req.params.address, req.query.net);
    // Uniswap v4 pools are 32-byte ids, not addresses.
    const q = z.object({ address: evm ? z.string() : SOLANA_KEY, pool: evm ? z.string().regex(/^0x([0-9a-f]{40}|[0-9a-f]{64})$/i) : SOLANA_KEY, frame: z.enum(["1h", "4h", "1d", "1w", "1m", "1y"]).default("1d") })
      .safeParse({ address: req.params.address, pool: req.query.pool, frame: req.query.frame });
    if (!q.success) return reply.code(400).send({ error: "Bad request" });
    return { candles: evm ? await m.candles(evm.address, q.data.pool, q.data.frame as Timeframe, evm.network) : await m.candles(q.data.address, q.data.pool, q.data.frame as Timeframe), attribution: credit() };
  });

  // A small price line for a pinned call, from `since` (ISO time) to now.
  app.get<{ Params: { address: string }; Querystring: { since?: string; card?: string } }>("/api/market/tokens/:address/spark", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const m = marketOr503(reply);
    if (!m) return;
    const a = SOLANA_KEY.safeParse(req.params.address);
    const since = Date.parse(String(req.query.since ?? ""));
    if (!a.success || !Number.isFinite(since)) return reply.code(400).send({ error: "Bad request" });
    try {
      if (req.query.card === "1") return { ...(await m.sinceCall(a.data, since)), attribution: credit() };
      return { closes: await m.spark(a.data, since), attribution: credit() };
    } catch (e) {
      if ((e as { status?: number }).status === 404) return { closes: [] };
      throw e;
    }
  });

  // ---- Chat activity: members' recent buys and sells, with the token's risk ----
  // ---- Private notes: a dated list per person per chat, read and written only by that person ----
  const NOTE_TAGS = ["idea", "entry", "exit", "watch"] as const;
  const noteFields = {
    body: z.string().max(4000),
    tag: z.enum(NOTE_TAGS).nullable(),
    tokenAddress: SOLANA_KEY.nullable(),
    tokenSymbol: z.string().trim().max(24).nullable(),
    quote: z.string().max(600).nullable(),
  };
  type NoteRow = { id: string; conversation_id: string; chat_title: string | null; body: string; tag: string | null; token_address: string | null; token_symbol: string | null; price_at_usd: string | null; quote: string | null; created_at: Date; updated_at: Date };
  const NOTE_SELECT = `SELECT n.id, n.conversation_id, c.title AS chat_title, n.body, n.tag, n.token_address, n.token_symbol, n.price_at_usd, n.quote, n.created_at, n.updated_at
    FROM notes n JOIN conversations c ON c.id = n.conversation_id`;
  async function shapeNotes(rows: NoteRow[]) {
    const addrs = [...new Set(rows.map((r) => r.token_address).filter((a): a is string => !!a))];
    const now = addrs.length && ctx.calls ? await ctx.calls.currentPrices(addrs).catch(() => new Map<string, string | null>()) : new Map<string, string | null>();
    return rows.map((r) => ({
      id: Number(r.id), conversationId: Number(r.conversation_id), chatTitle: r.chat_title, body: r.body, tag: r.tag,
      token: r.token_address ? { address: r.token_address, symbol: r.token_symbol, priceAtUsd: r.price_at_usd, priceNowUsd: now.get(r.token_address) ?? null } : null,
      quote: r.quote, createdAt: r.created_at, updatedAt: r.updated_at,
    }));
  }
  async function priceNow(address: string | null | undefined): Promise<string | null> {
    if (!address || !ctx.calls) return null;
    return (await ctx.calls.currentPrices([address]).catch(() => new Map<string, string | null>())).get(address) ?? null;
  }
  // One chat's notes, or with no chat every note you wrote, newest first. q searches the text.
  app.get<{ Querystring: { conversationId?: string; q?: string } }>("/api/notes", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const q = z.object({ conversationId: z.coerce.number().int().positive().optional(), q: z.string().trim().max(100).optional() }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "Bad query" });
    const args: unknown[] = [uid];
    let where = "n.user_id = $1";
    if (q.data.conversationId) { args.push(q.data.conversationId); where += ` AND n.conversation_id = $${args.length}`; }
    if (q.data.q) { args.push("%" + q.data.q.replace(/[\\%_]/g, (m) => "\\" + m) + "%"); where += ` AND (n.body ILIKE $${args.length} OR n.token_symbol ILIKE $${args.length} OR n.quote ILIKE $${args.length})`; }
    const { rows } = await db.query<NoteRow>(`${NOTE_SELECT} WHERE ${where} ORDER BY n.created_at DESC LIMIT 300`, args);
    return { notes: await shapeNotes(rows), tags: NOTE_TAGS };
  });
  app.post<{ Params: { id: string } }>("/api/conversations/:id/notes", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    const b = z.object(noteFields).partial().strict().safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send({ error: "Notes can be up to 4000 characters" });
    const d = b.data;
    if (!d.body?.trim() && !d.tokenAddress && !d.quote?.trim()) return reply.code(400).send({ error: "Write something, or link a token or a quote" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO notes (user_id, conversation_id, body, tag, token_address, token_symbol, price_at_usd, quote) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [uid, p.data.id, d.body ?? "", d.tag ?? null, d.tokenAddress ?? null, d.tokenAddress ? d.tokenSymbol ?? null : null, await priceNow(d.tokenAddress), d.quote?.trim() || null]);
    const out = await db.query<NoteRow>(`${NOTE_SELECT} WHERE n.id = $1`, [rows[0]!.id]);
    return { note: (await shapeNotes(out.rows))[0] };
  });
  app.put<{ Params: { id: string } }>("/api/notes/:id", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    const b = z.object(noteFields).partial().strict().safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send({ error: "Notes can be up to 4000 characters" });
    const cur = await db.query<{ token_address: string | null }>("SELECT token_address FROM notes WHERE id = $1 AND user_id = $2", [p.data.id, uid]);
    if (!cur.rows.length) return reply.code(404).send({ error: "Note not found" });
    const d = b.data; const sets: string[] = []; const args: unknown[] = [p.data.id, uid];
    const set = (col: string, v: unknown) => { args.push(v); sets.push(`${col} = $${args.length}`); };
    if (d.body !== undefined) set("body", d.body);
    if (d.tag !== undefined) set("tag", d.tag);
    if (d.quote !== undefined) set("quote", d.quote?.trim() || null);
    if (d.tokenAddress !== undefined && d.tokenAddress !== cur.rows[0]!.token_address) {
      set("token_address", d.tokenAddress); set("token_symbol", d.tokenAddress ? d.tokenSymbol ?? null : null); set("price_at_usd", await priceNow(d.tokenAddress));
    }
    if (sets.length) await db.query(`UPDATE notes SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 AND user_id = $2`, args);
    const out = await db.query<NoteRow>(`${NOTE_SELECT} WHERE n.id = $1`, [p.data.id]);
    return { note: (await shapeNotes(out.rows))[0] };
  });
  app.delete<{ Params: { id: string } }>("/api/notes/:id", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    const r = await db.query("DELETE FROM notes WHERE id = $1 AND user_id = $2", [p.data.id, uid]);
    if (!r.rowCount) return reply.code(404).send({ error: "Note not found" });
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/api/conversations/:id/activity", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const convo = (await sharing.conversation(p.data.id))!;
    const members = await sharing.members(p.data.id, uid);
    const viewerIsMember = members.some((m) => m.userId === uid);

    // Only people whose portfolio this viewer may see here; their hidden tokens are left out.
    const visible = new Map<number, { name: string | null; hidden: Set<string> }>();
    for (const m of members) {
      if (m.userId == null || visible.has(m.userId)) continue;
      if (m.userId !== uid) {
        const facts = await sharing.ownerFacts(m.userId, convo.id, members);
        if (!visibility(facts, uid, viewerIsMember, { id: convo.id, memberCount: convo.memberCount }).visible) continue;
      }
      visible.set(m.userId, { name: m.displayName, hidden: hiddenFor(await sharing.hiddenTokens(m.userId), convo.id) });
    }
    return shapeActivity(uid, visible);
  });

  // General Overview: your own trades, from every wallet you switched on.
  // Your own trades. Without dates: the last two weeks. With from/to days: up to 200 trades in that span.
  app.get<{ Querystring: { from?: string; to?: string } }>("/api/me/activity", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const q = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "Bad dates" });
    const span = q.data.from ? { from: new Date(q.data.from + "T00:00:00Z"), to: new Date((q.data.to ?? new Date().toISOString().slice(0, 10)) + "T23:59:59Z") } : null;
    return shapeActivity(uid, new Map([[uid, { name: null, hidden: new Set<string>() }]]), span);
  });

  /** Recent trades of the people in `visible`, newest first, each with the token's risk at the time. */
  async function shapeActivity(uid: number, visible: Map<number, { name: string | null; hidden: Set<string> }>, span: { from: Date; to: Date } | null = null) {
    if (!visible.size) return { activity: [], attribution: credit() };

    const { rows } = await db.query(
      `SELECT t.id, w.user_id::int AS user_id, t.block_time, t.kind, t.from_token, t.to_token, t.from_amount::text AS from_amount,
              t.to_amount::text AS to_amount, t.volume_usd::text AS volume_usd
       FROM trades t JOIN wallets w ON w.id = t.wallet_id
       WHERE w.user_id = ANY($1) AND ${span ? "t.block_time BETWEEN $2 AND $3" : "t.block_time > now() - ($2 || ' days')::interval"}
       ORDER BY t.block_time DESC LIMIT ${span ? 240 : 40}`,
      span ? [[...visible.keys()], span.from, span.to] : [[...visible.keys()], String(ACTIVITY_DAYS)],
    );
    const items = rows
      .map((r) => {
        const sell = r.kind === "sell";
        let token = sell ? r.from_token : r.to_token;
        // A swap between SOL and a stablecoin: the token that matters is the non-SOL one.
        if (isMajor(token) && !isMajor(sell ? r.to_token : r.from_token)) token = sell ? r.to_token : r.from_token;
        return { r, token, amount: token === r.to_token ? r.to_amount : r.from_amount, side: token === r.to_token ? "bought" : "sold" };
      })
      .filter((x) => !visible.get(x.r.user_id)!.hidden.has(x.token))
      .slice(0, span ? 200 : 20);

    const tokens = [...new Set(items.map((i) => i.token))];
    const info = await riskInfo(db, tokens);
    const reserves = await reservesFor(tokens);
    const now = new Date();
    const risks = new Map<string, RiskResult>();
    for (const t of tokens) {
      const i = info.get(t) ?? null;
      // Price age is about live prices, not about a past trade, so it is left out here.
      const checks = coinChecks(t, { symbol: i?.symbol ?? null, name: i?.name ?? null, info: i, totalReserveUsd: reserves.get(t) ?? null,
        priceUsd: null, priceFetchedAt: null, now }).filter((c) => c.id !== "price_age");
      risks.set(t, combine(checks));
    }
    return {
      activity: items.map((x) => {
        const risk = risks.get(x.token)!;
        return {
          id: x.r.id,
          who: x.r.user_id === uid ? null : visible.get(x.r.user_id)!.name,
          isYou: x.r.user_id === uid,
          side: x.side,
          token: { ...(splitKey(x.token) ?? { address: x.token }), symbol: symbolOf(x.token, info.get(x.token)) },
          amount: x.amount,
          valueUsd: x.r.volume_usd,
          at: x.r.block_time,
          // SOL and the main stablecoins: the card says so instead of running a coin risk check on them.
          major: isMajor(x.token),
          risk: { level: risk.level, reasons: risk.reasons, liquidityUsd: reserves.get(x.token) ?? null,
            passed: risk.checks.filter((c) => c.level === "ok").length, checked: risk.checks.filter((c) => c.level !== "not_checked").length },
        };
      }),
      attribution: credit(),
    };
  }

  /** Liquidity from stored balance snapshots first (free), then one cached price call for the rest. */
  async function reservesFor(addresses: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!addresses.length) return out;
    const { rows } = await db.query<{ address: string; reserve: string }>(
      `SELECT DISTINCT ON (b->>'address') b->>'address' AS address, b->>'total_reserve_in_usd' AS reserve
       FROM wallet_snapshots ws, jsonb_array_elements(ws.payload->'data'->'attributes'->'balances') b
       WHERE ws.kind = 'balances' AND ws.fetched_at > now() - interval '1 day' AND b->>'address' = ANY($1)
       ORDER BY b->>'address', ws.fetched_at DESC`,
      [addresses],
    );
    for (const r of rows) if (r.reserve != null) out.set(r.address, r.reserve);
    const missing = addresses.filter((a) => !out.has(a) && a !== NATIVE_SOL && !splitKey(a));
    if (missing.length && ctx.calls) {
      const res = await ctx.calls.currentReserves(missing).catch(() => new Map<string, string | null>());
      for (const [a, v] of res) if (v != null) out.set(a, v);
    }
    return out;
  }
  function symbolOf(address: string, i: CgTokenInfo | undefined): string {
    const evm = splitKey(address);
    if (evm && CHAINS[evm.network].wrapped === evm.address) return CHAINS[evm.network].coin;
    const known = Object.entries(KNOWN_TOKENS).find(([, a]) => a === address)?.[0];
    if (address === NATIVE_SOL) return "SOL";
    return cleanTokenText(i?.symbol ?? null, 16) || known || (evm?.address ?? address).slice(0, evm ? 6 : 4) + "…" + address.slice(-4);
  }

  // ---- Pin a call from the market drawer ----
  app.post<{ Params: { id: string } }>("/api/conversations/:id/calls", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    const side = { direction: z.enum(CALL_DIRECTIONS), note: z.string().trim().max(140).optional(), expiresInHours: z.union([z.literal(24), z.literal(72), z.literal(168)]).nullable().optional(), plan: PlanSchema.nullable().optional() };
    const body = z.union([z.object({ tokenAddress: SOLANA_KEY, network: z.literal("solana").optional(), ...side }).strict(),
      z.object({ tokenAddress: z.string().regex(/^0x[0-9a-f]{40}$/i).transform((a) => a.toLowerCase()), network: z.enum(chains), ...side }).strict()]).safeParse(req.body);
    if (body.success && body.data.plan && planProblem(body.data.plan)) return reply.code(400).send({ error: planProblem(body.data.plan) });
    if (!p.success || !body.success) return reply.code(400).send({ error: "Invalid call" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    if (!ctx.calls) return reply.code(503).send({ error: "Calls are not running on this server" });
    const recent = await db.query("SELECT (SELECT count(*) FROM calls WHERE pinned_by = $1 AND called_at > now() - interval '1 hour')::int + (SELECT count(*) FROM evm_calls WHERE pinned_by = $1 AND posted_at > now() - interval '1 hour')::int AS n", [uid]);
    if (recent.rows[0].n >= 10) return reply.code(429).send({ error: "You pinned 10 calls in the last hour. Wait a bit." });
    const d = body.data;
    if (d.network && d.network !== "solana") {
      if (!chainOn()) return reply.code(400).send({ error: "That chain is off" });
      const look = await ctx.market?.tokenOn(d.network, d.tokenAddress).catch(() => null);
      const made = await pinOn(db, { conversationId: p.data.id, userId: uid, network: d.network, address: d.tokenAddress, direction: d.direction, note: d.note || null, expiresInHours: d.expiresInHours ?? null, plan: d.plan ?? null }, look);
      return made ? { call: { id: made.id } } : reply.code(404).send({ error: "No price for this coin right now, so a call on it couldn't be scored. Try again in a minute." });
    }
    const call = await ctx.calls.pin({ conversationId: p.data.id, userId: uid, tokenAddress: body.data.tokenAddress, direction: body.data.direction, note: body.data.note || null, expiresInHours: body.data.expiresInHours ?? null, plan: body.data.plan ?? null });
    if (!call) return reply.code(404).send({ error: "No market data for this token" });
    return { call: { id: call.id } };
  });

  // ---- Unpin your own call (silent: nothing is sent to WhatsApp) ----
  app.delete<{ Params: { id: string; callId: string } }>("/api/conversations/:id/calls/:callId", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = z.object({ id: z.coerce.number().int().positive(), callId: z.coerce.number().int().positive() }).safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    if (!ctx.calls) return reply.code(503).send({ error: "Calls are not running on this server" });
    if (!(await ctx.calls.unpin(p.data.id, p.data.callId, uid))) return reply.code(404).send({ error: "You can only unpin your own calls" });
    return { ok: true };
  });

  // The same for a call on Ethereum, Base, BNB Chain or HyperEVM.
  app.delete<{ Params: { id: string } }>("/api/chains/calls/:id", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = z.object({ id: z.coerce.number().int().positive().max(2147483647) }).safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    return (await unpinOn(db, uid, { id: p.data.id })) ? { ok: true } : reply.code(404).send({ error: "You can only unpin your own calls" });
  });

  // ---- Unpin all of your calls, in one chat or everywhere (silent) ----
  app.post("/api/calls/unpin-mine", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const body = z.object({ conversationId: z.number().int().positive().nullable() }).strict().safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid request" });
    if (body.data.conversationId != null && !(await followedOr404(uid, body.data.conversationId, reply))) return;
    if (!ctx.calls) return reply.code(503).send({ error: "Calls are not running on this server" });
    return { unpinned: await ctx.calls.unpinAll(uid, body.data.conversationId) };
  });

  // ---- Price alerts as a list of coins: pinned coins (automatic), coins you added, and History ----
  const pctBody = z.number().min(1).max(500);
  // Your default from Settings for a new coin alert (10% until you change it).
  async function userMovePct(uid: number): Promise<number> {
    const { rows } = await db.query<{ p: string }>("SELECT alert_move_pct::text AS p FROM users WHERE id = $1", [uid]);
    return Number(rows[0]?.p ?? DEFAULT_MOVE_PCT);
  }
  app.get<{ Querystring: { conversationId?: string } }>("/api/coin-alerts", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.alerts) return reply.code(503).send({ error: "Alerts are not running on this server" });
    const c = req.query.conversationId ? Number(req.query.conversationId) : null;
    if (c != null && !(Number.isInteger(c) && c > 0)) return reply.code(400).send({ error: "Bad id" });
    if (c != null && !(await followedOr404(uid, c, reply))) return;
    const [list, history, levels] = await Promise.all([
      ctx.alerts.coinList(uid, c), c != null ? ctx.alerts.history(uid, c) : Promise.resolve([]),
      ctx.alerts.targetsFor(uid, null).then((t) => t.filter((x) => x.isYours && !x.crossedAt)),
    ]);
    const tokens = [...new Set([...list.pins, ...list.own, ...history, ...levels].map((x) => x.tokenAddress))];
    const prices = new Map(ctx.calls ? await ctx.calls.currentPrices(tokens.filter((t) => !splitKey(t))).catch(() => new Map<string, string | null>()) : []);
    for (const [k, v] of Object.entries(await ctx.alerts.chainPrices(tokens))) prices.set(k, v);
    const withMove = <T extends { tokenAddress: string; baseUsd: string }>(x: T) => {
      const now = prices.get(x.tokenAddress) ?? null;
      return { ...x, priceNowUsd: now, changePct: now != null ? new Decimal(now).div(x.baseUsd).minus(1).mul(100).toFixed(1) : null };
    };
    return {
      pins: list.pins.map(withMove),
      own: list.own.map(withMove),
      levels: levels.map((t) => ({ id: t.id, tokenAddress: t.tokenAddress, symbol: t.symbol, direction: t.direction, targetUsd: t.targetUsd, priceNowUsd: prices.get(t.tokenAddress) ?? null })),
      history: history.map((h) => {
        const end = h.unpinned && h.endPriceUsd ? h.endPriceUsd : prices.get(h.tokenAddress) ?? null;
        const move = end != null ? new Decimal(end).div(h.baseUsd).minus(1).mul(100) : null;
        return { ...h, endPriceUsd: end, resultPct: move ? (h.direction === "short" || h.direction === "sell" ? move.neg() : move).toFixed(1) : null };
      }),
      defaultMovePct: await userMovePct(uid), ownLimit: MAX_ACTIVE_TARGETS,
      attribution: credit(),
    };
  });
  app.put<{ Params: { callId: string } }>("/api/coin-alerts/pins/:callId", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.alerts) return reply.code(503).send({ error: "Alerts are not running on this server" });
    const p = z.object({ callId: z.coerce.number().int().positive() }).safeParse(req.params);
    const b = z.object({ movePct: pctBody.optional(), muted: z.boolean().optional(), removed: z.boolean().optional() }).strict().safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send({ error: "Pick a move between 1% and 500%" });
    if (!(await ctx.alerts.setPinPref(uid, p.data.callId, b.data))) return reply.code(404).send({ error: "Not found" });
    return { ok: true };
  });
  app.post("/api/coin-alerts", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.alerts) return reply.code(503).send({ error: "Alerts are not running on this server" });
    const b = z.object({ tokenAddress: SOLANA_KEY, network: z.string().max(20).optional(), movePct: pctBody.optional() }).strict().or(z.object({ tokenAddress: z.string().max(42), network: z.enum(chains), movePct: pctBody.optional() }).strict()).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Pick a move between 1% and 500%" });
    const evm = b.data.network && b.data.network !== "solana" ? evmOf(b.data.tokenAddress, b.data.network) : null;
    if (b.data.network && b.data.network !== "solana" && !evm) return reply.code(400).send({ error: "Not a contract address" });
    const key = evm ? `${evm.network}:${evm.address}` : b.data.tokenAddress;
    const t = !ctx.market ? null : await (evm ? ctx.market.tokenOn(evm.network, evm.address) : ctx.market.token(key)).catch(() => null);
    if (!t?.priceUsd || !(Number(t.priceUsd) > 0)) return reply.code(404).send({ error: "No price for this token yet" });
    try {
      return { id: await ctx.alerts.addCoin(uid, { tokenAddress: key, symbol: t.symbol ?? null, priceNowUsd: t.priceUsd, movePct: b.data.movePct ?? (await userMovePct(uid)) }) };
    } catch (e) {
      if (e instanceof TargetLimitError) return reply.code(409).send({ error: e.message });
      throw e;
    }
  });
  app.put<{ Params: { id: string } }>("/api/coin-alerts/:id", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.alerts) return reply.code(503).send({ error: "Alerts are not running on this server" });
    const p = idParam.safeParse(req.params);
    const b = z.object({ movePct: pctBody }).strict().safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send({ error: "Pick a move between 1% and 500%" });
    if (!(await ctx.alerts.updateCoin(uid, p.data.id, b.data.movePct))) return reply.code(404).send({ error: "Not found" });
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>("/api/coin-alerts/:id", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.alerts) return reply.code(503).send({ error: "Alerts are not running on this server" });
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    if (!(await ctx.alerts.removeCoin(uid, p.data.id))) return reply.code(404).send({ error: "Not found" });
    return { ok: true };
  });
  app.post("/api/coin-alerts/history/hide", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.alerts) return reply.code(503).send({ error: "Alerts are not running on this server" });
    const b = z.object({ conversationId: z.number().int().positive(), callId: z.number().int().positive().nullable().default(null) }).strict().safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Invalid request" });
    if (!(await followedOr404(uid, b.data.conversationId, reply))) return;
    return { hidden: await ctx.alerts.hideHistory(uid, b.data.conversationId, b.data.callId) };
  });

  // ---- Price alerts on a level ----
  app.get<{ Querystring: { conversationId?: string } }>("/api/price-alerts", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.alerts) return reply.code(503).send({ error: "Alerts are not running on this server" });
    const c = req.query.conversationId ? Number(req.query.conversationId) : null;
    if (c != null && !(Number.isInteger(c) && c > 0)) return reply.code(400).send({ error: "Bad id" });
    if (c != null && !(await followedOr404(uid, c, reply))) return;
    const list = (await ctx.alerts.targetsFor(uid, c)).filter((t) => c == null || !t.shared || t.conversationId === c);
    const keys = [...new Set(list.map(t => t.tokenAddress))];
    const prices = ctx.calls ? await ctx.calls.currentPrices(keys.filter(k => !splitKey(k))) : new Map<string, string | null>();
    for (const [k,v] of Object.entries(await ctx.alerts.chainPrices(keys))) prices.set(k,v);
    return {
      alerts: list.map((t) => {
        const now = prices.get(t.tokenAddress) ?? null;
        const away = now != null ? distancePct(t.direction, t.targetUsd, now) : null;
        const state = t.crossedAt ? "crossed" : away == null ? "watching" : Number(away) <= 0 ? "crossed" : Number(away) <= CLOSE_PCT ? "close" : "watching";
        return { ...t, priceNowUsd: now, awayPct: away, state };
      }),
      attribution: credit(),
    };
  });

  app.post("/api/price-alerts", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.alerts) return reply.code(503).send({ error: "Alerts are not running on this server" });
    const body = z.object({
      tokenAddress: SOLANA_KEY.or(z.string().regex(/^(ethereum|base|bsc):0x[a-f0-9]{40}$/)),
      direction: z.enum(["below", "above"]),
      targetUsd: z.string().regex(/^\d+(\.\d+)?$/).refine((v) => new Decimal(v).gt(0), "must be above 0"),
      conversationId: z.number().int().positive().nullable().default(null),
    }).strict().safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid price alert" });
    if (body.data.conversationId != null && !(await followedOr404(uid, body.data.conversationId, reply))) return;
    const m = ctx.market;
    const chain = splitKey(body.data.tokenAddress);
    if (chain && (!chainOn() || body.data.conversationId != null)) return reply.code(400).send({error:"Choose a private alert on an enabled network"});
    const t = m ? await (chain ? m.tokenOn(chain.network, chain.address) : m.token(body.data.tokenAddress)).catch(() => null) : null;
    try {
      const id = await ctx.alerts.addTarget(uid, { ...body.data, symbol: t?.symbol ?? null, priceNowUsd: t?.priceUsd ?? null });
      return { id };
    } catch (e) {
      if (e instanceof TargetLimitError) return reply.code(409).send({ error: e.message });
      throw e;
    }
  });

  app.delete<{ Params: { id: string } }>("/api/price-alerts/:id", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    if (!ctx.alerts || !(await ctx.alerts.clearTarget(uid, p.data.id))) return reply.code(404).send({ error: "Alert not found" });
    return { ok: true };
  });

  // ---- Send a message you typed into a followed chat ----
  // Press a Telegram bot's button under one of its messages (row r, column c), as Telegram would.
  const presses = new Map<number, number[]>();
  app.post<{ Params: { id: string; msgId: string } }>("/api/conversations/:id/messages/:msgId/press", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = z.object({ id: z.coerce.number().int().positive(), msgId: z.coerce.number().int().positive() }).safeParse(req.params);
    const b = z.object({ r: z.number().int().min(0).max(20), c: z.number().int().min(0).max(20) }).strict().safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send({ error: "Bad button" });
    const t = Date.now(), recent = (presses.get(uid) ?? []).filter((x) => x > t - 60_000);
    if (recent.length >= 30) return reply.code(429).send({ error: "Slow down a little, then try again." });
    recent.push(t); presses.set(uid, recent);
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const { rows } = await db.query<MsgRefRow & { markup: { inline?: { k: string; d?: string }[][] } | null }>(
      `SELECT ${MSG_REF}, markup FROM visible_messages($3) WHERE id = $1 AND conversation_id = $2`, [p.data.msgId, p.data.id, uid]);
    const m = rows[0];
    const btn = m?.markup?.inline?.[b.data.r]?.[b.data.c];
    if (!m || !btn || btn.k !== "cb" || !btn.d) return reply.code(404).send({ error: "That button isn't there any more" });
    const convo = await sharing.conversation(p.data.id);
    if (platformOf(convo?.externalId) !== "telegram" || !ctx.tg) return reply.code(400).send({ error: "Only Telegram bots have buttons" });
    const link = await linkOr409(uid, p.data.id, reply);
    if (!link) return;
    const to = await sendTarget(uid, p.data.id);
    if (!to) return reply.code(404).send({ error: "Chat not found" });
    try {
      return await ctx.tg.pressButton(uid, to, msgRef(m), btn.d);
    } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
  });

  const sentAt = new Map<number, number[]>();
  app.post<{ Params: { id: string } }>("/api/conversations/:id/messages", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    const body = z.object({ body: z.string().trim().min(1).max(2000), replyTo: z.number().int().positive().optional() }).strict().safeParse(req.body);
    if (!p.success || !body.success) return reply.code(400).send({ error: "Type a message first" });
    // Spam guard: at most 20 messages a minute from one person, so Maces can't be used to flood a group.
    const t = Date.now(), recent = (sentAt.get(uid) ?? []).filter((x) => x > t - 60_000);
    if (recent.length >= 20) return reply.code(429).send({ error: "You're sending messages very fast. Wait a moment." });
    recent.push(t); sentAt.set(uid, recent);
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const link = await linkOr409(uid, p.data.id, reply);
    if (!link) return;
    const convo = await sharing.conversation(p.data.id);
    if (!convo?.externalId) return reply.code(404).send({ error: "Chat not found" });
    let to = convo.externalId;
    if (convo.kind === "direct") {
      // A direct chat is stored under both people's numbers; send to the other person.
      const me = link.status(uid).me;
      const other = convo.externalId.split("|").find((pn) => pn !== me?.pn);
      if (!other) return reply.code(404).send({ error: "Chat not found" });
      to = other;
    }
    // Telegram: a real reply to a message (bots like BONKbot read the amount from a reply to their question).
    if (body.data.replyTo && ctx.tg && platformOf(convo.externalId) === "telegram") {
      const { rows } = await db.query<MsgRefRow>(`SELECT ${MSG_REF} FROM visible_messages($3) WHERE id = $1 AND conversation_id = $2`, [body.data.replyTo, p.data.id, uid]);
      if (rows[0]) return { sent: await ctx.tg.sendText(uid, to, body.data.body, "chat", msgRef(rows[0])) };
    }
    const sent = await link.sendText(uid, to, body.data.body, "chat");
    return { sent };
  });

  // A Telegram bot's command menu (/start, /buy...), for the buttons over the message box in a bot chat.
  app.get<{ Params: { id: string } }>("/api/conversations/:id/bot", async (req, reply) => {
    const uid = requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const convo = await sharing.conversation(p.data.id);
    if (!ctx.tg || convo?.kind !== "direct" || platformOf(convo.externalId) !== "telegram" || ctx.tg.status(uid).status !== "connected") return { isBot: false, commands: [] };
    const to = await sendTarget(uid, p.data.id);
    if (!to) return { isBot: false, commands: [] };
    try { return await ctx.tg.botCommands(uid, to); } catch { return { isBot: false, commands: [] }; }
  });

  /** The linked app (WhatsApp or Telegram) for a followed chat, or a 409 saying which one to link. */
  async function linkOr409(uid: number, conversationId: number, reply: FastifyReply): Promise<ChatLink | null> {
    const convo = await sharing.conversation(conversationId);
    const link = linkFor(ctx.wa, ctx.tg, convo?.externalId);
    if (link && link.status(uid).status === "connected") return link;
    void reply.code(409).send({ error: `${platformName(platformOf(convo?.externalId))} is not linked. Reconnect it first.` });
    return null;
  }

  /** Where to send in a followed chat: the group, or the other person in a direct chat. */
  async function sendTarget(uid: number, conversationId: number): Promise<string | null> {
    const convo = await sharing.conversation(conversationId);
    const link = linkFor(ctx.wa, ctx.tg, convo?.externalId);
    if (!convo?.externalId || !link) return null;
    if (convo.kind !== "direct") return convo.externalId;
    const me = link.status(uid).me;
    return convo.externalId.split("|").find((pn) => pn !== me?.pn) ?? null;
  }

  // ---- Stickers: the ones sent in your chats in the last few days, to send again ----
  app.get("/api/stickers/recent", async (req, reply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    // Newest first; the same sticker sent many times shows once.
    const { rows } = await db.query<{ id: number }>(
      `SELECT id FROM (
         SELECT DISTINCT ON (md5(wm.data)) wm.message_id::int AS id, msg.sent_at
         FROM wa_media wm JOIN visible_messages($1) msg ON msg.id = wm.message_id
         JOIN follows f ON f.conversation_id = msg.conversation_id AND f.user_id = $1
         WHERE wm.data IS NOT NULL AND wm.mime = 'image/webp' AND wm.expires_at > now() AND msg.body LIKE '[sticker]%'
         ORDER BY md5(wm.data), msg.sent_at DESC
       ) t ORDER BY sent_at DESC LIMIT 48`, [uid]);
    return { stickers: rows.map((r) => ({ id: r.id, url: `/api/media/${r.id}` })) };
  });

  // ---- Saved stickers: kept until removed, up to 120 per person ----
  app.get("/api/stickers/saved", async (req, reply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    const { rows } = await db.query<{ id: number }>("SELECT id::int AS id FROM saved_stickers WHERE user_id = $1 ORDER BY created_at DESC LIMIT 120", [uid]);
    return { stickers: rows.map((r) => ({ id: r.id, url: `/api/stickers/saved/${r.id}` })) };
  });
  app.post("/api/stickers/saved", async (req, reply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    const body = z.object({ messageId: z.number().int().positive() }).strict().safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "Pick a sticker" });
    // Only a sticker Maces still has from a chat this person follows.
    const { rows } = await db.query<{ data: Buffer; mime: string }>(
      `SELECT wm.data, wm.mime FROM wa_media wm JOIN visible_messages($2) msg ON msg.id = wm.message_id
       JOIN follows f ON f.conversation_id = msg.conversation_id AND f.user_id = $2
       WHERE wm.message_id = $1 AND wm.data IS NOT NULL AND wm.mime = 'image/webp' AND msg.body LIKE '[sticker]%'`, [body.data.messageId, uid]);
    if (!rows[0]) return reply.code(404).send({ error: "That sticker is no longer available" });
    const n = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM saved_stickers WHERE user_id = $1", [uid]);
    const hash = createHash("sha256").update(rows[0].data).digest("hex");
    const had = await db.query<{ id: number }>("SELECT id::int AS id FROM saved_stickers WHERE user_id = $1 AND hash = $2", [uid, hash]);
    if (had.rows[0]) return { id: had.rows[0].id, already: true };
    if (n.rows[0]!.n >= 120) return reply.code(409).send({ error: "You have 120 saved stickers. Remove one to save another." });
    const ins = await db.query<{ id: number }>(
      "INSERT INTO saved_stickers (user_id, data, mime, hash) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, hash) DO UPDATE SET hash = EXCLUDED.hash RETURNING id::int AS id",
      [uid, rows[0].data, rows[0].mime, hash]);
    return { id: ins.rows[0]!.id, already: false };
  });
  app.get<{ Params: { id: string } }>("/api/stickers/saved/:id", async (req, reply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    const { rows } = await db.query<{ data: Buffer; mime: string }>("SELECT data, mime FROM saved_stickers WHERE id = $1 AND user_id = $2", [p.data.id, uid]);
    if (!rows[0]) return reply.code(404).send({ error: "Not found" });
    return reply.header("content-type", rows[0].mime).header("x-content-type-options", "nosniff")
      .header("cache-control", "private, max-age=604800, immutable").header("content-security-policy", "default-src 'none'").send(rows[0].data);
  });
  app.delete<{ Params: { id: string } }>("/api/stickers/saved/:id", async (req, reply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    await db.query("DELETE FROM saved_stickers WHERE id = $1 AND user_id = $2", [p.data.id, uid]);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/conversations/:id/sticker", async (req, reply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    const body = z.union([z.object({ messageId: z.number().int().positive() }).strict(), z.object({ savedId: z.number().int().positive() }).strict()]).safeParse(req.body);
    if (!p.success || !body.success) return reply.code(400).send({ error: "Pick a sticker" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const link = await linkOr409(uid, p.data.id, reply);
    if (!link) return;
    if ("savedId" in body.data) {
      // One of this person's saved stickers.
      const saved = await db.query<{ data: Buffer }>("SELECT data FROM saved_stickers WHERE id = $1 AND user_id = $2", [body.data.savedId, uid]);
      if (!saved.rows[0]) return reply.code(404).send({ error: "That sticker is no longer saved" });
      const to = await sendTarget(uid, p.data.id);
      if (!to) return reply.code(404).send({ error: "Chat not found" });
      try { return { sent: await link.sendSticker(uid, to, saved.rows[0].data, 0) }; }
      catch (e) { req.log.warn({ macesEvent: "sticker send refused" }); return reply.code(502).send({ error: (e as Error).message || "Could not send that sticker" }); }
    }
    // The sticker must come from a chat this person follows.
    const { rows } = await db.query<{ data: Buffer }>(
      `SELECT wm.data FROM wa_media wm JOIN visible_messages($2) msg ON msg.id = wm.message_id
       JOIN follows f ON f.conversation_id = msg.conversation_id AND f.user_id = $2
       WHERE wm.message_id = $1 AND wm.data IS NOT NULL AND wm.mime = 'image/webp' AND wm.expires_at > now()`, [body.data.messageId, uid]);
    if (!rows[0]) return reply.code(404).send({ error: "That sticker is no longer available" });
    const to = await sendTarget(uid, p.data.id);
    if (!to) return reply.code(404).send({ error: "Chat not found" });
    try {
      return { sent: await link.sendSticker(uid, to, rows[0].data, body.data.messageId) };
    } catch (e) {
      req.log.warn({ macesEvent: "sticker send refused" });
      return reply.code(502).send({ error: (e as Error).message || "Could not send that sticker" });
    }
  });

  // ---- Voice note: the browser's recording (WebM, MP4 or OGG), up to a minute, sent as a WhatsApp voice note ----
  app.addContentTypeParser(/^audio\//, { parseAs: "buffer", bodyLimit: 2_000_000 }, (_req, body, done) => done(null, body));
  app.post<{ Params: { id: string } }>("/api/conversations/:id/voice", async (req, reply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: "Bad id" });
    const audio = req.body;
    if (!Buffer.isBuffer(audio) || audio.length < 200) return reply.code(400).send({ error: "That recording is empty. Hold the mic a little longer." });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const link = await linkOr409(uid, p.data.id, reply);
    if (!link) return;
    const to = await sendTarget(uid, p.data.id);
    if (!to) return reply.code(404).send({ error: "Chat not found" });
    let voice;
    try { voice = await toVoiceNote(audio); }
    catch (e) { req.log.warn({ macesEvent: "voice note convert failed" }); return reply.code(400).send({ error: "Maces couldn't read that recording. Try again." }); }
    try {
      return { sent: await link.sendVoice(uid, to, voice), seconds: voice.seconds };
    } catch (e) {
      req.log.warn({ macesEvent: "voice note send refused" });
      return reply.code(502).send({ error: (e as Error).message || "Could not send that voice note" });
    }
  });

  // ---- Pin a message: in the real WhatsApp chat too, for 24 hours, 7 days or 30 days ----
  const PIN_SECONDS: Record<number, number> = { 1: 86400, 7: 604800, 30: 2592000 };
  app.post<{ Params: { id: string; mid: string } }>("/api/conversations/:id/messages/:mid/pin", async (req, reply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    const mid = idParam.safeParse({ id: req.params.mid });
    const body = z.object({ days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(0)]) }).strict().safeParse(req.body);
    if (!p.success || !mid.success || !body.success) return reply.code(400).send({ error: "Pick 24 hours, 7 days or 30 days" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const { rows } = await db.query<{ wa_id: string; sender_pn: string | null; sender_lid: string | null }>(
      "SELECT wa_id, sender_pn, sender_lid FROM visible_messages($3) WHERE id = $1 AND conversation_id = $2", [mid.data.id, p.data.id, uid]);
    const msg = rows[0];
    if (!msg) return reply.code(404).send({ error: "Message not found" });
    const link = await linkOr409(uid, p.data.id, reply);
    if (!link) return;
    const to = await sendTarget(uid, p.data.id);
    if (!to) return reply.code(404).send({ error: "Chat not found" });
    try {
      await link.pinMessage(uid, to, p.data.id, { waId: msg.wa_id, senderPn: msg.sender_pn, senderLid: msg.sender_lid }, PIN_SECONDS[body.data.days] ?? 0);
      return { ok: true };
    } catch (e) {
      req.log.warn({ macesEvent: "pin failed" });
      return reply.code(502).send({ error: `WhatsApp did not take the ${body.data.days ? "pin" : "unpin"}: ${(e as Error).message || "unknown reason"}` });
    }
  });

  // ---- React to a message with an emoji, in the real chat too. An empty emoji takes yours back. ----
  app.post<{ Params: { id: string; mid: string } }>("/api/conversations/:id/messages/:mid/react", async (req, reply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    const mid = idParam.safeParse({ id: req.params.mid });
    const body = reactionBody.safeParse(req.body);
    if (!p.success || !mid.success || !body.success) return reply.code(400).send({ error: "Pick an emoji" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const { rows } = await db.query<{ wa_id: string; sender_pn: string | null; sender_lid: string | null }>(
      "SELECT wa_id, sender_pn, sender_lid FROM visible_messages($3) WHERE id = $1 AND conversation_id = $2", [mid.data.id, p.data.id, uid]);
    const msg = rows[0];
    if (!msg) return reply.code(404).send({ error: "Message not found" });
    const link = await linkOr409(uid, p.data.id, reply);
    if (!link) return;
    const to = await sendTarget(uid, p.data.id);
    if (!to) return reply.code(404).send({ error: "Chat not found" });
    try {
      await link.reactMessage(uid, to, p.data.id, { waId: msg.wa_id, senderPn: msg.sender_pn, senderLid: msg.sender_lid }, body.data.emoji);
      return { ok: true };
    } catch (e) {
      req.log.warn({ macesEvent: "react failed" });
      return reply.code(502).send({ error: `The chat app did not take the reaction: ${(e as Error).message || "unknown reason"}` });
    }
  });

  // ---- GIFs: search Giphy (the key stays here), then send one into a followed chat ----
  const gifTimes = new Map<number, number[]>();
  const gifLimit = (uid: number, max: number) => {
    const now = Date.now(), t = (gifTimes.get(uid) ?? []).filter((x) => now - x < 60_000);
    if (t.length >= max) return false;
    t.push(now); gifTimes.set(uid, t); return true;
  };
  app.get<{ Querystring: { q?: string } }>("/api/gifs", async (req, reply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    if (!ctx.gifs) return reply.code(503).send({ error: "GIFs are off on this server" });
    if (!gifLimit(uid, 40)) return reply.code(429).send({ error: "Too many GIF searches. Try again in a minute." });
    try {
      const gifs = await ctx.gifs.search(String(req.query.q ?? ""));
      return { gifs: gifs.map(({ id, title, preview, width, height }) => ({ id, title, preview, width, height })) };
    } catch {
      return reply.code(502).send({ error: "Giphy is not answering right now" });
    }
  });

  app.post<{ Params: { id: string } }>("/api/conversations/:id/gif", async (req, reply) => {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return;
    const p = idParam.safeParse(req.params);
    const body = z.object({ gifId: z.string().regex(/^[A-Za-z0-9]{4,40}$/) }).strict().safeParse(req.body);
    if (!p.success || !body.success) return reply.code(400).send({ error: "Pick a GIF" });
    if (!ctx.gifs) return reply.code(503).send({ error: "GIFs are off on this server" });
    if (!(await followedOr404(uid, p.data.id, reply))) return;
    const link = await linkOr409(uid, p.data.id, reply);
    if (!link) return;
    if (!gifLimit(-uid, 10)) return reply.code(429).send({ error: "Slow down a little before sending another GIF" });
    const convo = await sharing.conversation(p.data.id);
    if (!convo?.externalId) return reply.code(404).send({ error: "Chat not found" });
    let to = convo.externalId;
    if (convo.kind === "direct") {
      const me = link.status(uid).me;
      const other = convo.externalId.split("|").find((pn) => pn !== me?.pn);
      if (!other) return reply.code(404).send({ error: "Chat not found" });
      to = other;
    }
    const gif = await ctx.gifs.byId(body.data.gifId).catch(() => null);
    if (!gif?.mp4) return reply.code(404).send({ error: "That GIF is not available" });
    try {
      return { sent: await link.sendGif(uid, to, { id: gif.id, mp4: gif.mp4, preview: gif.preview }) };
    } catch (e) {
      req.log.warn({ macesEvent: "GIF send refused" });
      return reply.code(502).send({ error: (e as Error).message || "Could not send that GIF" });
    }
  });
}

/** The columns that let Telegram find its own copy of a stored message. */
const MSG_REF = "wa_id, ext_owner, ext_msg_id, sent_at, sender_pn";
type MsgRefRow = { wa_id: string; ext_owner: string | null; ext_msg_id: string | null; sent_at: Date; sender_pn: string | null };
const msgRef = (r: MsgRefRow) => ({ waId: r.wa_id, extOwner: r.ext_owner == null ? null : Number(r.ext_owner), extMsgId: r.ext_msg_id == null ? null : Number(r.ext_msg_id), sentAt: r.sent_at, senderPn: r.sender_pn });
