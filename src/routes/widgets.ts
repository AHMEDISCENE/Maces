import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import type { MarketService, ExploreRow } from "../market/service.js";
import type { CallService } from "../calls/service.js";
import type { SharingService } from "../sharing/service.js";
import { PnlHistory } from "../portfolio/history.js";
import { cleanTokenText } from "../risk/rules.js";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const preferences = z.object({
  balance: z.boolean(), chat: z.number().int().positive().nullable(),
  watch: z.array(z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)).max(3),
  frame: z.enum(["1h","4h","1d","1w","1m"]).default("1d"),
  theme: z.enum(["blue", "pistachio", "night"]),
}).strict();
type Selection = z.input<typeof preferences> & { uid: number };
interface Services {
  db: Db; market: MarketService | null; calls: CallService | null; sharing: SharingService;
  sessionId(req: FastifyRequest): string | undefined;
  userId(req: FastifyRequest): number | null;
}
function formatted(raw: string | null, percent = false) {
  if (!raw?.trim() || !Number.isFinite(Number(raw))) return "—";
  const n = Number(raw);
  if (percent) return (n > 0 ? "+" : "") + n.toFixed(2) + "%";
  if (n > 0 && n < 1) return "$" + n.toPrecision(3);
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function coin(r: ExploreRow) {
  return { address: r.address, symbol: cleanTokenText(r.symbol, 10) || "?", price: formatted(r.priceUsd), change: formatted(r.ch24h, true) };
}
export async function snapshot(s: Selection, ctx: Services, history: PnlHistory | null) {
  const { market, calls, sharing } = ctx;
  async function portfolio() {
    if (!s.balance) return null;
    const p = await sharing.myPortfolio(s.uid);
    if (!p) return null;
    const wallets = await sharing.activeWallets(s.uid);
    const h = history && wallets.length ? await history.widgetDay(wallets.map(w => w.id), p).catch(() => null) : null;
    return { total: formatted(p.totalValueUsd), change: formatted(h ? h.changePct : null, true),
      amount: h ? formatted(h.changeUsd) : "—", at: new Date(p.fetchedAt).getTime() };
  }
  async function watch() {
    if (!s.watch.length) return [];
    if (!market) return null;
    const rows = await market.watch(s.watch, true);
    return Promise.all(s.watch.map(async address => {
      const r = rows.find(x => x.address === address);
      if (!r) return {symbol:"?", price:"—", change:"—", line:[]};
      const points = r.pool ? await market.candles(address, r.pool, s.frame ?? "1d").catch(() => []) : [];
      const sorted = points.filter(c => Number(c.c) > 0 && Number.isFinite(Number(c.c))).sort((a,b) => a.t-b.t);
      const line = sorted.map(c => Number(c.c)).slice(-96);
      const start = Number(sorted[0]?.o ?? sorted[0]?.c);
      const last = line.at(-1);
      const period = start > 0 && last && line.length > 1 ? formatted(String(100 * (last / start - 1)), true) : "—";
      return { ...coin(r), line, period };
    }));
  }
  const [account, coins, trending, pins] = await Promise.all([
    portfolio().catch(() => null), watch().catch(() => null),
    market?.explore("trending","24h").then(rows => rows.slice(0,2).map(coin)).catch(() => null) ?? null,
    s.chat && calls ? calls.forConversation(s.chat,2).then(rows => rows.map(r => ({
      symbol: cleanTokenText(r.symbol,10) || "?", action: r.direction || "call", at: r.calledAt.getTime()
    }))).catch(() => null) : null,
  ]);
  return { at: Date.now(), frame:s.frame ?? "1d", theme:s.theme, balance:s.balance, group:!!s.chat, account, coins, trending, pins };
}

export function registerWidgets(app: FastifyInstance, ctx: Services) {
  const { db } = ctx;
  const history = ctx.market ? new PnlHistory(db,ctx.market) : null;
  const cache = new Map<string,{ until:number; value:ReturnType<typeof snapshot> }>();
  app.get("/api/widgets", async (req, reply) => {
    const sid = ctx.sessionId(req);
    if (!sid) return reply.code(401).send();
    const {rows} = await db.query(`SELECT show_balance AS balance, f.conversation_id::int AS chat,
      watch, theme, chart_frame AS frame, reader_hash IS NOT NULL AS connected,
      pair_hash IS NOT NULL AND pair_until > now() AS pending
      FROM home_widgets w JOIN device_sessions d ON w.session_id=d.id
      LEFT JOIN follows f ON f.user_id=d.user_id AND f.conversation_id=w.chat_id
      WHERE w.session_id=$1 AND NOT d.judge`, [sid]);
    return rows[0] ?? {balance:false, chat:null, watch:[], frame:"1d", connected:false, pending:false};
  });
  app.patch("/api/widgets/theme", async (req,reply) => {
    const sid = ctx.sessionId(req);
    if (!sid) return reply.code(401).send();
    const theme = preferences.pick({theme:true}).safeParse(req.body);
    if (!theme.success) return reply.code(400).send();
    await db.query("UPDATE home_widgets SET theme=$2 WHERE session_id=$1", [sid,theme.data.theme]);
    return {ok:true};
  });
  // Saving preferences never issues or rotates a pairing code.
  app.route({method:["PUT","POST"], url:"/api/widgets", handler: async (req,reply) => {
    const sid = ctx.sessionId(req), uid = ctx.userId(req);
    if (!sid || !uid) return reply.code(401).send();
    const data = preferences.safeParse(req.body);
    if (!data.success) return reply.code(400).send();
    const { balance, chat, watch, theme, frame } = data.data;
    if (chat && !(await db.query("SELECT 1 FROM follows JOIN conversations ON id=conversation_id WHERE user_id=$1 AND conversation_id=$2 AND kind='group'",[uid,chat])).rowCount)
      return reply.code(400).send();
    const code = req.method === "POST" ? randomBytes(12).toString("hex") : null;
    await db.query(`INSERT INTO home_widgets AS w(session_id,pair_hash,pair_until,show_balance,chat_id,watch,theme,chart_frame)
      VALUES($1,$2,now()+interval '5 minutes',$3,$4,$5,$6,$7)
      ON CONFLICT(session_id) DO UPDATE SET pair_hash=COALESCE(excluded.pair_hash,w.pair_hash),
      pair_until=CASE WHEN excluded.pair_hash IS NULL THEN w.pair_until ELSE excluded.pair_until END,
      show_balance=excluded.show_balance,chat_id=excluded.chat_id,watch=excluded.watch,
      theme=excluded.theme,chart_frame=excluded.chart_frame`,
      [sid,code ? digest(code) : null,balance,chat,[...new Set(watch)],theme,frame]);
    return code ? {code} : {ok:true};
  }});
  app.delete("/api/widgets", async (req,reply) => {
    const sid = ctx.sessionId(req);
    if (!sid) return reply.code(401).send();
    await db.query("UPDATE home_widgets SET reader_hash=NULL,pair_hash=NULL WHERE session_id=$1",[sid]);
    return {ok:true};
  });
  app.post("/api/widgets/pair", async (req,reply) => {
    const b = z.object({code:z.string().regex(/^[a-f0-9]{24}$/)}).safeParse(req.body);
    if (!b.success) return reply.code(400).send();
    const key = randomBytes(32).toString("hex");
    const result = await db.query(`UPDATE home_widgets w SET reader_hash=$1,pair_hash=NULL FROM device_sessions d
      WHERE w.session_id=d.id AND NOT d.judge AND d.expires_at>now() AND pair_hash=$2 AND pair_until>now()`,[digest(key),digest(b.data.code)]);
    if (!result.rowCount) return reply.code(401).send();
    return {key};
  });
  app.get("/api/widgets/snapshot", async (req,reply) => {
    const key = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!key) return reply.code(401).send();
    const hash = digest(key);
    const {rows:[s]} = await db.query<Selection>(`SELECT d.user_id::int AS uid,w.show_balance AS balance,
      f.conversation_id::int AS chat,w.watch,w.theme,w.chart_frame AS frame FROM home_widgets w JOIN device_sessions d ON w.session_id=d.id
      LEFT JOIN follows f ON f.user_id=d.user_id AND f.conversation_id=w.chat_id
      WHERE w.reader_hash=$1 AND NOT d.judge AND d.expires_at>now()`,[hash]);
    if (!s) return reply.code(401).send();
    // Include every content preference so a privacy change takes effect on the very next read.
    const id = hash + JSON.stringify([s.chat,s.balance,s.watch,s.frame]);
    const hit = cache.get(id);
    if (hit && hit.until>Date.now()) return {...await hit.value,theme:s.theme};
    for (const [k,v] of cache) if (v.until<=Date.now()) cache.delete(k);
    if (cache.size>=500) cache.delete(cache.keys().next().value!);
    const value = snapshot(s,ctx,history);
    cache.set(id,{until:Date.now()+15*60000,value});
    return value;
  });
}
