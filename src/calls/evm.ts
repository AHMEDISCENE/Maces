import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import type { Db } from "../db/pool.js";
import { changed } from "../lib/live.js";
import type { Check, Level } from "../risk/rules.js";
import type { StoredMessage } from "./service.js";

/** Whether call `e` was made by user $1: pinned here, or sent from an account they linked. */
const MINE = `(COALESCE(e.pinned_by=$1,false) OR EXISTS(SELECT FROM chat_identities x WHERE x.user_id=$1
  AND ((x.pn_jid IS NOT NULL AND x.pn_jid=e.caller_pn) OR (x.lid_jid IS NOT NULL AND x.lid_jid=e.caller_lid))))`;

export const chains = ["ethereum","base","bsc","hyperevm"] as const;
export type Chain = typeof chains[number];
export const chainOn = () => process.env.MACES_MULTICHAIN !== "0";
const address = /\b0x[0-9a-f]{40}\b/gi;
const name = /\b(?:hyper ?evm|bnb(?: chain)?|bsc|ethereum|eth|base)\b/gi;
function network(s:string):Chain {
  return /^hyper/i.test(s) ? "hyperevm" : /^base$/i.test(s) ? "base" : /^eth/i.test(s) ? "ethereum" : "bsc";
}
const reply = /^(?:on )?(hyper ?evm|bnb(?: chain)?|bsc|ethereum|eth|base)(?: · Maces ([0-9a-f]{16}))?[.!]?$/i;
export function mentions(text:string) {
  const result = new Map<string,{address:string,network:Chain|null,pair:boolean}>();
  for(const line of text.split(/\n|;/)){
    if(/^\s*>/.test(line)) continue;
    const matches=[...line.matchAll(address)];
    const hints=new Set((line.replace(/\$[A-Za-z0-9_]+/g," ").match(name)??[]).map(network));
    for(const m of matches){
      const a=m[0].toLowerCase();
      const prefix=line.slice(0,m.index);
      const link=prefix.match(/(?:^|\s)https:\/\/(?:www\.)?(dexscreener\.com|etherscan\.io|basescan\.org|hyperevmscan\.io|bscscan\.com|geckoterminal\.com)\/(ethereum|eth|base|bsc|hyperevm|token)(?:\/(?:pools|tokens))?\/$/i);
      if(/https?:\/\/\S*$/i.test(prefix)&&!link) continue;
      let n:Chain|null=null;
      if(link){
        if(link[2]!.toLowerCase()==="token"&&/dexscreener|geckoterminal/i.test(link[1]!))continue;
        const host=link[1]!.toLowerCase();
        n=host==="etherscan.io"?"ethereum":host==="basescan.org"?"base":host==="bscscan.com"?"bsc":host==="hyperevmscan.io"?"hyperevm":network(link[2]!);
        if([...hints].some(h=>h!==n)) n=null;
      }else if(hints.size===1&&matches.length===1&&!/\b(?:not|except|versus|vs|or)\b|\?/i.test(line)){
        n=[...hints][0]!;
      }
      const pair=!!link&&/dexscreener\.com|\/pools\//i.test(link[0]);
      result.set(a+":"+n,{address:a,network:n,pair});
      if(result.size===3)return [...result.values()];
    }
  }
  return [...result.values()];
}

// Only send public addresses to market providers. Bound traffic and collapse simultaneous requests.
const flying=new Map<string,Promise<any>>();
let windowStart=0, used=0;
async function read(url:string) {
  if(flying.has(url))return flying.get(url);
  if(Date.now()-windowStart>60000){windowStart=Date.now(); used=0}
  if(++used>120||flying.size>=10)return null;
  const task=fetch(url,{signal:AbortSignal.timeout(4500),redirect:"error"}).then(r=>r.ok?r.json():null).catch(()=>null);
  flying.set(url,task);
  try{return await task}finally{flying.delete(url)}
}
const dex="https://api.dexscreener.com/";
export async function quote(db:Db,n:Chain,a:string){
  const old=(await db.query("SELECT * FROM evm_quotes WHERE network=$1 AND address=$2 AND observed>now()-interval '60 seconds'",[n,a])).rows[0];
  if(old)return old;
  const rows=await read(dex+"tokens/v1/"+n+"/"+a);
  const best=Array.isArray(rows)&&rows.filter(p=>p?.chainId===n&&p.baseToken?.address?.toLowerCase()===a&&Number.isFinite(+p.priceUsd)&&+p.priceUsd>0&&+p.liquidity?.usd>0)
    .sort((a,b)=>b.liquidity.usd-a.liquidity.usd)[0];
  if(!best)return null;
  const symbol=String(best.baseToken.symbol??"").replace(/[^a-z0-9.$_-]/ig,"").slice(0,16)||a.slice(0,8);
  const q=(await db.query(`INSERT INTO evm_quotes AS q(network,address,price,liquidity,symbol,history) VALUES($1,$2,$3,$4,$5,jsonb_build_array($3::float8))
    ON CONFLICT(network,address) DO UPDATE SET price=excluded.price,liquidity=excluded.liquidity,symbol=excluded.symbol,observed=date_trunc('milliseconds',clock_timestamp()),
    history=(CASE WHEN jsonb_array_length(q.history)>=72 THEN q.history-0 ELSE q.history END)||excluded.history
    WHERE q.observed<now()-interval '60 seconds' RETURNING *`,[n,a,+best.priceUsd,+best.liquidity.usd,symbol])).rows[0];
  return q??(await db.query("SELECT * FROM evm_quotes WHERE network=$1 AND address=$2",[n,a])).rows[0];
}
/** "call": someone's call has its chain, so it counts from now on. */
export const evmCalls=new EventEmitter();
export async function priceEntry(db:Db,c:any){
  const q=await quote(db,c.network,c.address);
  if(q)await db.query("UPDATE evm_calls SET entry=$2,symbol=$3,priced_at=$5 WHERE id=$1 AND entry IS NULL AND network=$4 AND confirmed_at<=$5",[c.id,q.price,q.symbol,c.network,q.observed]);
}
/**
 * A call pinned on purpose from a coin's page, the same as on Solana: the price and the risk are kept
 * at this moment, and nothing is sent to the chat. Null when nobody has a price for the coin.
 */
export async function pinOn(db:Db,p:{conversationId:number,userId:number,network:Chain,address:string,direction:string,note:string|null,expiresInHours:number|null,plan:unknown|null},
  look?:{priceUsd:string|null,symbol:string|null,risk:{level:Level,reasons:string[]}}|null){
  const q=await quote(db,p.network,p.address),entry=q?.price??(Number(look?.priceUsd)>0?Number(look!.priceUsd):null);
  if(!entry)return null;
  const {rows}=await db.query(`INSERT INTO evm_calls(conversation_id,address,network,reference,posted_at,confirmed_at,priced_at,entry,symbol,caller_pn,caller_lid,caller_name,pinned_by,direction,note,plan,expires_at,risk,risk_reasons)
    SELECT $1,$2,$3,$4,t.at,t.at,t.at,$5,$6,i.pn_jid,i.lid_jid,u.display_name,u.id,$8,$9,$10,t.at+make_interval(hours=>$11::int),$12,$13
    FROM users u CROSS JOIN (SELECT date_trunc('milliseconds',clock_timestamp()) AS at) t
    LEFT JOIN LATERAL (SELECT pn_jid,lid_jid FROM chat_identities WHERE user_id=u.id AND platform=(SELECT platform FROM conversations WHERE id=$1) LIMIT 1) i ON true
    WHERE u.id=$7 RETURNING *`,
    [p.conversationId,p.address,p.network,randomBytes(8).toString("hex"),entry,q?.symbol??look?.symbol??null,p.userId,p.direction,p.note,p.plan?JSON.stringify(p.plan):null,p.expiresInHours,
      look?.risk.level??"not_checked",JSON.stringify(look?.risk.reasons??[])]);
  if(!rows[0])return null;
  evmCalls.emit("call",rows[0]);
  changed(p.conversationId,"calls");
  return rows[0] as {id:number};
}
/** End your own calls: one (`id`), all in a chat, or all everywhere. The price now is kept. Silent, like on Solana. */
export async function unpinOn(db:Db,user:number,o:{id?:number,chat?:number|null}):Promise<number>{
  const {rows}=await db.query<{chat:number}>(`UPDATE evm_calls e SET unpinned_at=now(),
      end_price=(SELECT price FROM evm_quotes q WHERE q.network=e.network AND q.address=e.address AND q.observed>now()-interval '1 hour')
    WHERE e.network IS NOT NULL AND e.unpinned_at IS NULL AND ($2::int IS NULL OR e.id=$2) AND ($3::bigint IS NULL OR e.conversation_id=$3) AND ${MINE}
      AND EXISTS(SELECT FROM follows WHERE user_id=$1 AND conversation_id=e.conversation_id)
    RETURNING e.id,e.conversation_id::int AS chat`,[user,o.id??null,o.chat??null]);
  if(rows.length)await db.query("DELETE FROM evm_watches WHERE call_id=ANY($1::int[])",[rows.map((r:any)=>r.id)]);
  for(const c of new Set(rows.map(r=>r.chat)))changed(c,"calls");
  return rows.length;
}
type Incoming=StoredMessage & { replyKey?:string; replyMid?:number; forwarded?:boolean };
export async function ingest(db:Db,m:Incoming){
  if(!chainOn()||m.fromBot||m.forwarded||!(m.sender.pn||m.sender.lid))return;
  const r=m.body.trim().match(reply);
  if(r&&(r[2]||m.replyKey||m.replyMid)){
    const {rows}=await db.query(`UPDATE evm_calls e SET network=$1,confirmed_at=date_trunc('milliseconds',clock_timestamp()) FROM messages x
      WHERE e.message_id=x.id AND e.conversation_id=$2 AND e.network IS NULL
      AND (x.sender_pn=$3 OR x.sender_lid=$4)
      AND (CASE WHEN $5::text IS NOT NULL THEN e.reference=$5 ELSE (x.wa_id=$6 OR x.id=$7) END)
      AND NOT EXISTS (SELECT FROM evm_calls other WHERE other.message_id=e.message_id AND other.address=e.address AND other.network=$1)
      AND ($5 IS NOT NULL OR (SELECT count(*) FROM evm_calls WHERE message_id=x.id)=1)
      RETURNING e.*`,[network(r[1]!),m.conversationId,m.sender.pn,m.sender.lid,r[2]?.toLowerCase()??null,m.replyKey??null,m.replyMid??null]);
    for(const c of rows){await priceEntry(db,c);evmCalls.emit("call",c)}
    if(rows.length)changed(m.conversationId,"messages");
    return;
  }
  for(const item of mentions(m.body)){
    let a=item.address;
    const n=item.network;
    if(item.pair){
      if(!n)continue;
      const data=await read(dex+"latest/dex/pairs/"+n+"/"+a);
      const token=data?.pairs?.find((p:any)=>p.chainId===n&&p.pairAddress?.toLowerCase()===a)?.baseToken?.address;
      if(!/^0x[a-f0-9]{40}$/i.test(token))continue;
      a=token.toLowerCase();
    }
    const {rows}=await db.query(`INSERT INTO evm_calls(message_id,conversation_id,caller_pn,caller_lid,caller_name,address,network,posted_at,confirmed_at,reference)
      SELECT id,conversation_id,sender_pn,sender_lid,sender_name,$3,$4,sent_at,CASE WHEN $4::text IS NULL THEN NULL ELSE date_trunc('milliseconds',clock_timestamp()) END,$5 FROM messages
      WHERE id=$1 AND conversation_id=$2 AND body=$6 AND NOT EXISTS(SELECT FROM evm_calls WHERE message_id=$1 AND address=$3 AND network IS NOT DISTINCT FROM $4)
      ON CONFLICT DO NOTHING RETURNING *`,[m.id,m.conversationId,a,n,randomBytes(8).toString("hex"),m.body]);
    if(n&&rows[0]){await priceEntry(db,rows[0]);evmCalls.emit("call",rows[0])}
    if(rows.length)changed(m.conversationId,"messages");
  }
}

const ids={ethereum:1,base:8453,bsc:56,hyperevm:0};
const wallets=/^0x[0-9a-f]{40}$/;
async function goPlus(n:Chain,a:string){
  const r=await read("https://api.gopluslabs.io/api/v1/token_security/"+ids[n]+"?contract_addresses="+a);
  return r?.result?.[a];
}
// Use only explicit successful native transfers. Funding is not proof of identity.
export function earlyFunding(rows:unknown,recipient:string,before=Number.MAX_SAFE_INTEGER){
  if(!Array.isArray(rows))return null;
  const clean=rows.slice(0,20).filter(t=>t?.isError==="0" && t.txreceipt_status==="1" &&
    t.to?.toLowerCase?.()===recipient && typeof t.from==="string" && wallets.test(t.from.toLowerCase()) &&
    t.from.toLowerCase()!==recipient && !/^0x0{36}/i.test(t.from) &&
    /^0x[0-9a-f]{64}$/i.test(t.hash) && t.input==="0x" && /^[1-9]\d*$/.test(t.value) &&
    Number.isSafeInteger(Number(t.timeStamp)) && Number(t.timeStamp)>0 && Number(t.timeStamp)<before);
  const first=clean.sort((a,b)=>Number(a.timeStamp)-Number(b.timeStamp))[0];
  return first?{from:first.from.toLowerCase() as string,to:recipient,hash:String(first.hash),at:Number(first.timeStamp)}:null;
}

export async function creatorHistory(n:Chain,token:string){
  if(!chainOn()||!chains.includes(n)||!ids[n]||!wallets.test(token))return null;
  const info=await goPlus(n,token);
  const creator=info?.creator_address?.toLowerCase?.();
  if(!creator || !wallets.test(creator) || /^0x0{36}/.test(creator))return null;
  const count=(v:unknown)=>typeof v==="string" && /^\d{1,8}$/.test(v)?Number(v):null;
  const record=await read("https://api.gopluslabs.io/api/v1/address_security/"+creator+"?chain_id="+ids[n]);
  const flags=record?.code===1?count(record.result?.number_of_malicious_contracts_created):null;
  const path=[];
  if(n==="ethereum" && record?.result?.contract_address==="0"){
    let to=creator, before=Math.floor(Date.now()/1000)+1;
    const seen=new Set([creator]);
    for(let hop=0;hop<2;hop++){
      const page=await read("https://api.routescan.io/v2/network/mainnet/evm/1/etherscan/api?module=account&action=txlist&address="+to+"&page=1&offset=20&sort=asc");
      const step=page?.status==="1"?earlyFunding(page.result,to,before):null;
      if(!step||seen.has(step.from))break;
      path.push(step);seen.add(step.from);to=step.from;before=step.at;
    }
  }
  return {creator,flags,sameCreator:count(info.honeypot_with_same_creator),path};
}
export async function security(n:Chain,a:string){
  if(!chains.includes(n)||!ids[n]||!wallets.test(a))return unknownFlags();
  const id=ids[n];
  const [t,h]=await Promise.all([goPlus(n,a),read("https://api.honeypot.is/v2/IsHoneypot?address="+a+"&chainID="+id)]);
  const hp=Number(h?.chain?.id)===id&&h?.token?.address?.toLowerCase?.()===a?h:null;
  const blocked=hp?.honeypotResult?.isHoneypot===true||t?.is_honeypot==="1";
  const simulated=hp?.simulationSuccess===true&&hp.honeypotResult?.isHoneypot===false;
  const tax=hp?.simulationSuccess===true?hp.simulationResult?.sellTax:null;
  const taxes:number[]=[];
  if(typeof tax==="number"&&Number.isFinite(tax)&&tax>=0)taxes.push(tax);
  if(typeof t?.sell_tax==="string"&&/^\d+(\.\d+)?$/.test(t.sell_tax))taxes.push(Number(t.sell_tax)*100);
  return flags(t,blocked?"Yes":t?.cannot_sell_all==="1"?"Partial":simulated?"Simulated":t?.is_honeypot==="0"?"No":"Unknown",taxes);
}
function unknownFlags(){return flags(null,"Unknown",[])}
function flags(t:any,sell:string,taxes:number[]){
  const flag=(x:unknown)=>x==="1"?"Yes":x==="0"?"No":"Unknown";
  return {"Honeypot detected":sell,"Sell tax":taxes.length?+Math.max(...taxes).toFixed(3)+"%":"Unknown",
    "Blacklisted":flag(t?.is_blacklisted),"Mint function":flag(t?.is_mintable),"Proxy contract":flag(t?.is_proxy)};
}

const scans=new Map<string,{until:number,checks:Check[]}>();
/** The same contract facts as graded checks, for the token page. Missing answers stay "not checked". */
export async function contractChecks(n:Chain,a:string):Promise<Check[]>{
  const key=n+":"+a, hit=scans.get(key);
  if(hit&&hit.until>Date.now())return hit.checks;
  const f=await security(n,a);
  const flag=(id:Check["id"],v:string|undefined,level:Level,yes:string,no:string,what:string):Check=>
    v==="Yes"?{id,level,reason:yes}:v==="No"?{id,level:"ok",reason:no}:{id,level:"not_checked",reason:what+" not checked"};
  const tax=f["Sell tax"]==="Unknown"?null:Number.parseFloat(f["Sell tax"]!);
  const checks:Check[]=[
    f["Honeypot detected"]==="Partial"?{id:"honeypot",level:"caution",reason:"Selling the full balance may be restricted"}:
    f["Honeypot detected"]==="Simulated"?{id:"honeypot",level:"ok",reason:"Sample sale passed on Honeypot.is"}:
    flag("honeypot",f["Honeypot detected"],"danger","Honeypot: you may not be able to sell","GoPlus did not flag a honeypot","Honeypot"),
    tax==null?{id:"sell_tax",level:"not_checked",reason:"Sell tax not checked"}:{id:"sell_tax",level:tax>=30?"danger":tax>5?"caution":"ok",reason:tax?`Selling costs ${tax}% in tax`:"No sell tax"},
    flag("mint_authority",f["Mint function"],"caution","Creator can create more tokens","No mint function","Mint function"),
    flag("blacklist",f["Blacklisted"],"caution","Contract can block wallets from trading","No blacklist","Blacklist"),
    flag("proxy",f["Proxy contract"],"caution","The contract's rules can be changed later","Contract can't be swapped out","Proxy contract")];
  // Only a real answer is worth keeping; a failed lookup is asked again next time.
  if(checks.some(c=>c.level!=="not_checked")){
    if(scans.size>=300)scans.delete(scans.keys().next().value!);
    scans.set(key,{until:Date.now()+600_000,checks});
  }
  return checks;
}

export async function feed(db:Db,user:number,chat:number|null){
  const {rows}=await db.query(`SELECT e.id,e.message_id::int AS mid,e.network,e.address,e.entry,e.priced_at,e.confirmed_at,e.posted_at,
    COALESCE(e.symbol,q.symbol) symbol,q.history,q.observed,q.liquidity,
    CASE WHEN q.observed>now()-interval '10 minutes' THEN q.price END price,
    CASE WHEN o.mine THEN 'You' ELSE COALESCE(contact_name($1,COALESCE(m.sender_pn,e.caller_pn),COALESCE(m.sender_lid,e.caller_lid)),NULLIF(COALESCE(m.sender_name,e.caller_name),''),'Member') END AS caller,
    o.mine,e.direction,e.note,e.plan,e.expires_at,e.risk,e.risk_reasons,e.conversation_id::int AS chat,c.title AS chat_title,
    CASE WHEN o.mine AND e.network IS NULL THEN e.reference END AS reference,
    w.threshold,
    dense_rank() OVER(ORDER BY COALESCE(m.sender_pn,m.sender_lid,e.caller_pn,e.caller_lid,e.pinned_by::text)) AS author
    FROM evm_calls e JOIN follows f ON f.conversation_id=e.conversation_id AND f.user_id=$1
    LEFT JOIN visible_messages($1) m ON m.id=e.message_id JOIN conversations c ON c.id=e.conversation_id
    CROSS JOIN LATERAL (SELECT ${MINE} AS mine) o
    LEFT JOIN evm_quotes q ON q.network=e.network AND q.address=e.address
    LEFT JOIN evm_watches w ON w.user_id=$1 AND w.call_id=e.id
    -- A call read from a message needs that message to still be visible to you; a pinned call has none.
    WHERE (m.sent_at>=f.created_at OR (e.message_id IS NULL AND e.pinned_by IS NOT NULL)) AND (e.conversation_id=$2 OR ($2 IS NULL AND o.mine))
    AND e.unpinned_at IS NULL AND (e.expires_at IS NULL OR e.expires_at>now())
    AND (e.network IS NULL OR e.network=ANY(COALESCE((SELECT networks FROM chain_preferences WHERE user_id=$1),ARRAY['base','bsc','ethereum','hyperevm'])))
    ORDER BY e.posted_at DESC,e.id DESC LIMIT 100`,[user,chat]);
  return rows;
}

let busy=false;
export async function refreshEvm(db:Db,notify:(u:number,token:string,body:string)=>Promise<void>){
  if(busy||!chainOn())return;
  busy=true;
  try{
    const {rows}=await db.query(`SELECT DISTINCT e.network,e.address FROM evm_calls e
      WHERE network IS NOT NULL AND e.unpinned_at IS NULL AND ((e.confirmed_at>now()-interval '30 days' AND (entry IS NOT NULL OR confirmed_at>now()-interval '30 minutes')) OR EXISTS(SELECT FROM evm_watches WHERE call_id=e.id))
      AND EXISTS(SELECT FROM follows WHERE conversation_id=e.conversation_id)
      ORDER BY 1,2`);
    const offset=rows.length?Math.floor(Date.now()/60000)*30%rows.length:0;
    const batch=rows.slice(offset).concat(rows.slice(0,offset)).slice(0,30);
    while(batch.length)await Promise.all(batch.splice(0,4).map(async r=>{
      const q=await quote(db,r.network,r.address);
      if(!q)return;
      await db.query("UPDATE evm_calls SET entry=$3,symbol=$4,priced_at=$5 WHERE network=$1 AND address=$2 AND entry IS NULL AND confirmed_at<=$5 AND confirmed_at>now()-interval '30 minutes'",[r.network,r.address,q.price,q.symbol,q.observed]);
      const hits=await db.query(`DELETE FROM evm_watches w USING evm_calls e,follows f
        WHERE e.id=w.call_id AND e.network=$1 AND e.address=$2 AND f.user_id=w.user_id AND f.conversation_id=e.conversation_id AND e.posted_at>=f.created_at
        AND abs($3::float8/w.baseline-1)*100>=w.threshold RETURNING w.user_id::int,w.baseline`,[r.network,r.address,q.price]);
      for(const h of hits.rows)await notify(h.user_id,r.network+":"+r.address,
        "Maces alert · "+q.symbol+" on "+r.network+" moved "+((q.price/h.baseline-1)*100).toFixed(1)+"% to $"+q.price+". Data by DEX Screener.");
    }));
  }finally{busy=false}
}

// Sample the deepest base-token pool. A transaction sender can be a relayer.
const samples=new Map<string,{until:number,value:Promise<ReturnType<typeof matchSales>|null>}>();
export function matchSales(token:any,rows:any[],address:string,now:number){
  const valid=(v:any)=>typeof v==="string"&&wallets.test(v.toLowerCase())&&!/^0x0{36}/i.test(v)?v.toLowerCase():null;
  const creator=valid(token?.creator_address);
  const ranks=new Map<string,number>();
  if(Array.isArray(token?.holders))token.holders.slice(0,10).forEach((h:any,i:number)=>{
    const key=valid(h?.address);
    if(key&&(h.is_contract===0||h.is_contract==="0")&&!h.tag&&!Number(h.is_locked)&&!ranks.has(key))ranks.set(key,i+1);
  });
  const seen=new Set<string>();
  const matches=[];
  for(const row of rows){
    const t=row?.attributes, sender=valid(t?.tx_from_address), hash=t?.tx_hash;
    const at=Date.parse(t?.block_timestamp);
    if(!sender||!Number.isFinite(at)||at>now||at<=now-86400000||t.kind!=="sell"||
      valid(t.from_token_address)!==address||!(Number(t.from_token_amount)>0)||
      typeof hash!=="string"||!/^0x[a-f0-9]{64}$/.test(hash)||seen.has(hash))continue;
    seen.add(hash);
    const rank=ranks.get(sender),developer=sender===creator;
    if(rank||developer)matches.push({at,hash,rank,developer});
  }
  return {creator,holders:ranks.size,sales:seen.size,matches:matches.sort((a,b)=>b.at-a.at),checkedAt:now};
}
export async function evmSales(n:Chain,a:string){
  if(!chainOn()||!chains.includes(n)||!ids[n]||!wallets.test(a))return null;
  const key=n+":"+a,hit=samples.get(key);
  if(hit&&hit.until>Date.now())return hit.value;
  const value=(async()=>{
    const [token,pools]=await Promise.all([goPlus(n,a),read(dex+"tokens/v1/"+n+"/"+a)]);
    if(!token||!Array.isArray(pools))return null;
    const pool=pools.filter(p=>p?.chainId===n&&p.baseToken?.address?.toLowerCase?.()===a&&
      typeof p.pairAddress==="string"&&wallets.test(p.pairAddress.toLowerCase())&&Number(p.liquidity?.usd)>0)
      .sort((x,y)=>y.liquidity.usd-x.liquidity.usd)[0];
    if(!pool)return null;
    const result=await read("https://api.geckoterminal.com/api/v2/networks/"+(n==="ethereum"?"eth":n)+"/pools/"+pool.pairAddress+"/trades");
    return Array.isArray(result?.data)?matchSales(token,result.data,a,Date.now()):null;
  })().catch(()=>null);
  if(samples.size>=200)samples.delete(samples.keys().next().value!);
  samples.set(key,{until:Date.now()+60000,value});
  return value;
}
