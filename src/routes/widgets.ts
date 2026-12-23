import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import type { MarketService, ExploreRow } from "../market/service.js";
import { picFor } from "../lib/pics.js";
import type { AlertService } from "../alerts/service.js";
import { ringFor, callResults } from "./rings.js";
import { type CallService, unpriced } from "../calls/service.js";
import type { SharingService } from "../sharing/service.js";
import { PnlHistory } from "../portfolio/history.js";
import { splitKey } from "../evm/chain.js";
import type { Network } from "../market/networks.js";
import { cleanTokenText } from "../risk/rules.js";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const preferences = z.object({
  chats:z.array(z.number().int().positive()).max(3).optional(),
  shortcuts:z.array(z.number().int().positive()).max(5).optional(), alerts:z.boolean().optional(),
  balance: z.boolean(), chat: z.number().int().positive().nullable(),
  watch: z.array(z.string().regex(/^([1-9A-HJ-NP-Za-km-z]{32,44}|(ethereum|base|bsc|hyperevm):0x[0-9a-f]{40})$/)).max(3),
  frame: z.enum(["1h","4h","1d","1w","1m"]).default("1d"),
  theme: z.enum(["blue", "pistachio", "night"]),
}).strict();
type Selection = z.input<typeof preferences> & { uid: number };
interface Services {
  alerts: AlertService | null; db: Db; market: MarketService | null; calls: CallService | null; sharing: SharingService;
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
  return { image:r.imageUrl??"", address: r.address, symbol: cleanTokenText(r.symbol, 10) || "?", price: formatted(r.priceUsd), change: formatted(r.ch24h, true) };
}
const selected = (field:string) => `ARRAY(SELECT x::int FROM unnest(w.${field}) WITH ORDINALITY a(x,n)
  JOIN follows ff ON ff.user_id=d.user_id AND ff.conversation_id=x ORDER BY n)`;
const extras = `${selected("call_chats")} AS chats, ${selected("shortcuts")} AS shortcuts, w.show_alerts AS alerts`;

async function social(s:Selection, ctx:Services,history:PnlHistory|null,override?:"calls"|"portfolio") {
  const chats=s.chats??[], shortcuts=s.shortcuts??[];
  const ids=[...new Set([...chats,...shortcuts])];
  const owners=new Map<number,{id:number|null;mode:"calls"|"portfolio"|"smart"}>();
  const contacts=new Map<number,{symbol:string,image:string,address:string}>();
  if(ids.length){
    const {rows}=await ctx.db.query(`SELECT c.id::int, c.kind, c.title, person.name, person.avatar,person.owner,
      CASE WHEN c.kind='group' THEN 'calls' ELSE COALESCE(f.ring_view,viewer.ring_view) END AS ring_mode,
      CASE WHEN octet_length(p.image)<=65536 THEN p.image END AS photo
      FROM conversations c JOIN follows f ON f.conversation_id=c.id AND f.user_id=$1
      JOIN users viewer ON viewer.id=f.user_id
      LEFT JOIN chat_identities me ON me.user_id=$1 AND me.platform=c.platform
      LEFT JOIN LATERAL (SELECT COALESCE(contact_name($1,m.pn_jid,m.lid_jid),m.display_name) AS name,
        maces_avatar(m.pn_jid,m.lid_jid) AS avatar, COALESCE(m.pn_jid,m.lid_jid) AS jid,
        u.id::int AS owner
        FROM conversation_members m LEFT JOIN chat_identities ci ON ci.platform=c.platform
          AND (m.pn_jid=ci.pn_jid OR m.lid_jid=ci.lid_jid)
        LEFT JOIN users u ON u.id=ci.user_id WHERE m.conversation_id=c.id AND c.kind='direct'
        AND ci.user_id IS DISTINCT FROM $1 AND (m.pn_jid IS NULL OR m.pn_jid IS DISTINCT FROM me.pn_jid) LIMIT 1) person ON true
      LEFT JOIN wa_photos p ON p.user_id=$1 AND p.jid=CASE WHEN c.kind='group' THEN c.external_id ELSE person.jid END
      WHERE c.id=ANY($2::bigint[])`,[s.uid,ids]);
    for(const r of rows) owners.set(r.id,{id:r.owner??null,mode:r.ring_mode??"smart"});
    for(const r of rows) contacts.set(r.id,{
      symbol:String((r.kind==="direct"?r.name:r.title)||"Chat").slice(0,48),
      image:picFor(r.avatar,null) || (r.photo?"data:image/jpeg;base64,"+r.photo.toString("base64"):""),
      address:String(r.id)
    });
  }

  const groups=await Promise.all(ids.filter(id=>contacts.has(id)).map(async id=>({
    id,contact:contacts.get(id)!, rows:await ctx.calls?.liveCalls(id,50)??[]
  })));
  const targets=[];
  if(s.alerts && ctx.alerts){
    const [levels,list]=await Promise.all([ctx.alerts.targetsFor(s.uid,null),ctx.alerts.coinList(s.uid,null)]);
    for(const t of levels.filter(t=>t.isYours&&!t.crossedAt))
      targets.push({address:t.tokenAddress,symbol:t.symbol,change:(t.direction==="above"?"↑ ":"↓ ")+formatted(t.targetUsd)});
    for(const t of [...list.own,...(list.pins??[]).filter(p=>!p.muted)])
      targets.push({address:t.tokenAddress,symbol:t.symbol,change:"±"+Number(t.movePct)+"%"});
  }
  const top=targets;
  const tokens=[...new Set([...groups.flatMap(g=>unpriced(g.rows)),...top.map(t=>t.address)])];
  const near=tokens.filter(a=>!splitKey(a)), far=tokens.filter(a=>splitKey(a));
  const prices=near.length?await ctx.calls?.currentPrices(near).catch(()=>null)??new Map<string,string|null>():tokens.length?new Map<string,string|null>():null;
  if(far.length&&ctx.alerts)for(const [k,v] of Object.entries(await ctx.alerts.chainPrices(far)))prices?.set(k,v);
  const visible=[...new Set([...top.map(t=>t.address)])].filter(a=>!splitKey(a));
  const logos=visible.length?await ctx.market?.watch(visible,true).catch(()=>[]):[];
  const logo=(a:string)=>logos?.find(x=>x.address===a)?.imageUrl||"";
  const alerts=top.map(t=>({...t,symbol:cleanTokenText(t.symbol,10)||"?",price:formatted(prices?.get(t.address)??null),image:logo(t.address)}));
  const summaries=await Promise.all(groups.map(async ({id,contact,rows})=>{
    const owner=owners.get(id)!;
    const available=await ringFor(s.uid,id,owner.id,"smart",rows,prices,ctx.sharing,history);
    const source=override??(owner.mode==="smart"?available?.source:owner.mode);
    const pct=source&&available?available[source]:null;
    const ring=available&&source&&pct!=null?{...available,pct,source,line:source==="portfolio"?available.portfolioLine:available.callLine}:null;
    const rotation=callResults(rows.slice(0,10),prices).map(x=>({symbol:x.symbol,move:formatted(x.pct==null?null:String(x.pct),true)}));
    return {...contact,rotation,ring,available,price:rotation[0]?.symbol??"No active calls",line:ring?.line??[],
      change:formatted(ring?String(ring.pct):null,true)};
  }));
  const ordered=(list:number[])=>list.flatMap(id=>summaries.find(x=>x.address===String(id))??[]);
  const conversations=ordered(shortcuts),chatCalls=ordered(chats);
  return {conversations,chatCalls,alerts};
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
    const by = new Map<Network, string[]>();
    for (const key of s.watch) { const e = splitKey(key), n = e?.network ?? "solana"; by.set(n, [...(by.get(n) ?? []), e?.address ?? key]); }
    const rows = (await Promise.all([...by].map(([n, list]) => market.watch(list, true, n)))).flat();
    return Promise.all(s.watch.map(async key => {
      const e = splitKey(key), address = e?.address ?? key;
      const r = rows.find(x => x.address === address && (x.network ?? "solana") === (e?.network ?? "solana"));
      if (!r) return {symbol:"?", price:"—", change:"—", line:[]};
      const points = r.pool ? await market.candles(address, r.pool, s.frame ?? "1d", e?.network).catch(() => []) : [];
      const sorted = points.filter(c => Number(c.c) > 0 && Number.isFinite(Number(c.c))).sort((a,b) => a.t-b.t);
      const line = sorted.map(c => Number(c.c)).slice(-96);
      const start = Number(sorted[0]?.o ?? sorted[0]?.c);
      const last = line.at(-1);
      const period = start > 0 && last && line.length > 1 ? formatted(String(100 * (last / start - 1)), true) : "—";
      return { ...coin(r), address: key, line, period };
    }));
  }
  const [extra, account, coins, trending, pins] = await Promise.all([
    social(s,ctx,history).catch(()=>({conversations:[],chatCalls:[],alerts:[],unavailable:true})),
    portfolio().catch(() => null), watch().catch(() => null),
    market?.explore("trending","24h").then(rows => rows.slice(0,2).map(coin)).catch(() => null) ?? null,
    s.chat && calls ? calls.liveCalls(s.chat,2).then(rows => rows.map(r => ({
      symbol: cleanTokenText(r.symbol,10) || "?", action: r.direction || "call", at: r.calledAt.getTime()
    }))).catch(() => null) : null,
  ]);
  return { ...extra, alertsEnabled:!!s.alerts, at: Date.now(), frame:s.frame ?? "1d", theme:s.theme, balance:s.balance, group:!!s.chat, account, coins, trending, pins };
}

export function registerWidgets(app: FastifyInstance, ctx: Services) {
  const { db } = ctx;
  const history = ctx.market ? new PnlHistory(db,ctx.market) : null;
  const cache = new Map<string,{ until:number; value:ReturnType<typeof snapshot> }>();
  app.get("/api/profile-rings",async(req,reply)=>{
    const uid=ctx.userId(req);
    if(!uid)return reply.code(401).send();
    reply.header("Cache-Control","private, no-store");
    const q=z.object({source:z.enum(["calls","portfolio"]).optional(),ids:z.string().regex(/^\d+(,\d+){0,7}$/).max(130),member:z.coerce.number().int().positive().optional()}).safeParse(req.query);
    if(!q.success)return reply.code(400).send();
    const ids=[...new Set(q.data.ids.split(",").map(Number))];
    if(ids.some(x=>!Number.isSafeInteger(x)||x<=0))return reply.code(400).send();
    if(q.data.member){
      const cid=ids[0]!,owner=q.data.member;
      const {rows}=await db.query(`SELECT COALESCE(f.ring_view,viewer.ring_view) AS ring_mode FROM follows f JOIN users viewer ON viewer.id=f.user_id JOIN conversations c ON c.id=f.conversation_id
        JOIN conversation_members m ON m.conversation_id=c.id JOIN chat_identities ci ON ci.platform=c.platform
        AND (ci.pn_jid=m.pn_jid OR ci.lid_jid=m.lid_jid) JOIN users u ON u.id=ci.user_id
        WHERE f.user_id=$1 AND c.id=$2 AND u.id=$3`,[uid,cid,owner]);
      if(!rows.length)return reply.code(404).send();
      const calls=await ctx.calls?.liveCalls(cid,50)??[];
      const prices=await ctx.calls?.currentPrices(unpriced(calls)).catch(()=>null);
      return {ring:await ringFor(uid,cid,owner,rows[0].ring_mode,calls,prices,ctx.sharing,history)};
    }
    const data=await social({uid,chats:ids,chat:null,watch:[],balance:false,theme:"blue"},ctx,history,q.data.source);
    return Object.fromEntries(data.chatCalls.map(x=>[x.address,x.ring]));
  });
  app.get("/api/widgets", async (req, reply) => {
    const sid = ctx.sessionId(req);
    if (!sid) return reply.code(401).send();
    const {rows} = await db.query(`SELECT show_balance AS balance, f.conversation_id::int AS chat, ${extras},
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
    const {chats=[],shortcuts=[],alerts=false}=data.data;
    const ids=[...new Set([...chats,...shortcuts])];
    if(new Set(chats).size!==chats.length || new Set(shortcuts).size!==shortcuts.length ||
      (ids.length && (await db.query("SELECT 1 FROM follows WHERE user_id=$1 AND conversation_id=ANY($2::bigint[])",[uid,ids])).rowCount!==ids.length))
      return reply.code(400).send();
    const code = req.method === "POST" ? randomBytes(12).toString("hex") : null;
    await db.query(`INSERT INTO home_widgets AS w(session_id,pair_hash,pair_until,show_balance,chat_id,watch,theme,chart_frame,call_chats,shortcuts,show_alerts)
      VALUES($1,$2,now()+interval '5 minutes',$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT(session_id) DO UPDATE SET pair_hash=COALESCE(excluded.pair_hash,w.pair_hash),
      pair_until=CASE WHEN excluded.pair_hash IS NULL THEN w.pair_until ELSE excluded.pair_until END,
      show_balance=excluded.show_balance,chat_id=excluded.chat_id,watch=excluded.watch,
      theme=excluded.theme,chart_frame=excluded.chart_frame,call_chats=excluded.call_chats,shortcuts=excluded.shortcuts,show_alerts=excluded.show_alerts`,
      [sid,code ? digest(code) : null,balance,chat,[...new Set(watch)],theme,frame,chats,shortcuts,alerts]);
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
      f.conversation_id::int AS chat,${extras},w.watch,w.theme,w.chart_frame AS frame FROM home_widgets w JOIN device_sessions d ON w.session_id=d.id
      LEFT JOIN follows f ON f.user_id=d.user_id AND f.conversation_id=w.chat_id
      WHERE w.reader_hash=$1 AND NOT d.judge AND d.expires_at>now()`,[hash]);
    if (!s) return reply.code(401).send();
    reply.header("Cache-Control","private, no-store");
    // Recheck recipients, hidden holdings, live calls and alerts on each social refresh.
    if(s.chats?.length||s.shortcuts?.length||s.alerts){
      const data=await snapshot(s,ctx,history);
      const layout=(req.query as {layout?:string}).layout;
      const modern=layout==="13"||layout==="14";
      // The photo opens the authenticated app. Only display fields go to the reader.
      const summary=({ring,available, ...entry}: (typeof data.chatCalls)[number])=>{
        if(layout!=="14"||!available)return entry;
        const show=(n:number|null)=>n==null?"":formatted(String(n),true);
        return {...entry,source:ring?.source??"",calls:show(available.calls),portfolio:show(available.portfolio),
          callLine:available.callLine,portfolioLine:available.portfolioLine};
      };
      return {...data,conversations:data.conversations.map(summary),chatCalls:data.chatCalls.map(summary),
        alerts:modern?data.alerts:data.alerts.slice(0,3)};
    }
    // Include every content preference so a privacy change takes effect on the very next read.
    const id = hash + JSON.stringify([s.chat,s.balance,s.watch,s.frame,s.chats,s.shortcuts,s.alerts]);
    const hit = cache.get(id);
    if (hit && hit.until>Date.now()) return {...await hit.value,theme:s.theme};
    for (const [k,v] of cache) if (v.until<=Date.now()) cache.delete(k);
    if (cache.size>=500) cache.delete(cache.keys().next().value!);
    const value = snapshot(s,ctx,history);
    cache.set(id,{until:Date.now()+15*60000,value});
    return value;
  });
}
