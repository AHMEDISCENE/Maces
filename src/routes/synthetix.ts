import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { checksum } from "../evm/chain.js";

const decimal = z.string().regex(/^(0|[1-9]\d{0,9})(\.\d{1,10})?$/).refine(v => Number(v)>0);
const id = z.string().regex(/^[1-9]\d{0,76}$/);
const hex = z.string().regex(/^0x[\da-f]{64}$/i);
const order = z.object({
  symbol:z.enum(["BTC-USDT","ETH-USDT"]), side:z.enum(["buy","sell"]),
  orderType:z.literal("limitIoc"), price:decimal, quantity:decimal, triggerPrice:z.literal(""),
  reduceOnly:z.boolean(), isTriggerMarket:z.literal(false), closePosition:z.literal(false),
  clientOrderId:z.string().regex(/^0x[a-f0-9]{32}$/),
}).strict();
const exit = order.extend({
  orderType:z.enum(["triggerSl","triggerTp"]), price:z.literal(""), triggerPrice:decimal,
  reduceOnly:z.literal(true),isTriggerMarket:z.literal(true)
});
const cash=z.string().regex(/^(0|[1-9]\d{0,9})(\.\d{1,6})?$/).refine(v=>Number(v)>0);
export const signedRequest = z.object({
  params:z.union([
    z.object({action:z.literal("getSubAccount"), subAccountId:id}).strict(),
    z.object({action:z.literal("updateLeverage"),subAccountId:id,symbol:order.shape.symbol,leverage:z.string().regex(/^([1-9]|[1-9][0-9]|100)$/)}).strict(),
    z.object({action:z.literal("withdrawCollateral"),subAccountId:id,symbol:z.literal("USDT"),amount:cash,destination:z.string().regex(/^0x[0-9a-f]{40}$/)}).strict(),
    z.object({action:z.literal("getPositions"), subAccountId:id, status:z.literal("open")}).strict(),
    z.object({action:z.literal("placeOrders"), subAccountId:id, orders:z.tuple([z.union([order,exit])]), grouping:z.literal("na")}).strict(),
  ]),
  signature:z.object({v:z.union([z.literal(27),z.literal(28)]),r:hex,s:hex}).strict(),
  expiresAfter:z.number().int().positive(), nonce:z.number().int().positive().optional(),
}).strict().refine(x => (["placeOrders","updateLeverage","withdrawCollateral"].includes(x.params.action)) === (x.nonce!==undefined));

async function post(path:"info"|"trade", data:unknown) {
  const r=await fetch("https://papi.synthetix.io/v1/"+path,{
    method:"POST",headers:{"content-type":"application/json","user-agent":"Maces/1.0"},
    body:JSON.stringify(data),signal:AbortSignal.timeout(10000),redirect:"error"
  });
  const j=await r.json() as any;
  if(!r.ok || j?.status!=="ok") throw Error("Exchange unavailable");
  return j.response;
}
export async function accounts(address:string) {
  const walletAddress=checksum(address);
  const info=(action:string)=>post("info",{params:{action,walletAddress}});
  const [allowed, list]=await Promise.all([info("getIsWhitelisted"),info("getSubAccountIds")]);
  return {allowed:allowed===true,ids:z.array(id).parse(list)};
}

export function registerSynthetix(app:FastifyInstance,db:Db,user:(req:FastifyRequest,reply:FastifyReply)=>number|null) {
  app.get("/api/synthetix/withdrawal-fee",async(req,reply)=>{
    if(user(req,reply)==null)return;
    try {
      const list=await post("info",{params:{action:"getCollaterals"}});
      const fee=list.find((x:any)=>x.collateral==="USDT")?.withdrawFee;
      if(typeof fee!=="string"||!/^\d+(\.\d+)?$/.test(fee))throw Error();
      return {fee};
    }catch{return reply.code(502).send({error:"Withdrawal fee unavailable."});}
  });
  const recent=new Map<number,number[]>();
  app.post("/api/synthetix/wallet",{bodyLimit:4096},async(req,reply)=>{
    const uid=user(req,reply);
    if(uid==null)return;
    const times=(recent.get(uid)??[]).filter(t=>Date.now()-t<60000);
    if(times.length>=24)return reply.code(429).send({error:"Wait a minute before trying again."});
    recent.set(uid,[...times,Date.now()]);
    const parsed=z.object({walletId:z.number().int().positive(),request:signedRequest.optional()}).strict().safeParse(req.body);
    if(!parsed.success)return reply.code(400).send({error:"Invalid Synthetix request."});
    const {walletId,request}=parsed.data;
    const address=(await db.query("SELECT address FROM wallets WHERE user_id=$1 AND id=$2 AND network='evm'",[uid,walletId])).rows[0]?.address;
    if(!address)return reply.code(403).send({error:"Select a linked Ethereum wallet."});
    reply.header("cache-control","no-store");
    try {
      const access=await accounts(address);
      if(!request)return access;
      const p=request.params;
      if(p.action==="withdrawCollateral" && p.destination!==address.toLowerCase())return reply.code(403).send({error:"Use your linked wallet."});
      if(p.action==="updateLeverage" && !access.allowed)return reply.code(403).send({error:"Leverage unavailable."});
      if(!access.ids.includes(p.subAccountId) || (p.action==="placeOrders" && !access.allowed && !p.orders[0].reduceOnly))
        return reply.code(403).send({error:"Synthetix access unavailable."});
      const expiry=request.expiresAfter*1000;
      if(expiry<=Date.now()||expiry>Date.now()+90000)
        return reply.code(400).send({error:"Signature expired. Start again."});
      const result=await post("trade",request);
      if(p.action==="updateLeverage"){
        if(result?.symbol!==p.symbol || Number(result.newLeverage)!==Number(p.leverage))throw Error();
        return {leverage:p.leverage};
      }
      if(p.action==="withdrawCollateral"){
        if(result?.symbol!=="USDT" || result.destination?.toLowerCase()!==p.destination || Number(result.amount)!==Number(p.amount) || !result.requestId)throw Error();
        return {requested:true};
      }
      if(p.action==="placeOrders"){
        const status=result?.statuses?.[0];
        if(status?.error)return {rejected:true};
        if(p.orders[0].orderType!=="limitIoc" && status?.resting?.order?.clientId===p.orders[0].clientOrderId)return {resting:true};
        const fill=status?.filled;
        if(!fill || fill.order?.clientId!==p.orders[0].clientOrderId || !decimal.safeParse(fill.totalSize).success || !decimal.safeParse(fill.avgPrice).success)throw Error();
        return {filled:fill.totalSize,price:fill.avgPrice};
      }
      if(p.action==="getPositions")return {positions:z.array(z.object({symbol:z.string(),side:z.enum(["long","short"]),quantity:z.string(),unrealizedPnl:z.string().nullish(),status:z.literal("open")})).parse(result)};
      if(result?.subAccountId!==p.subAccountId || !Number.isFinite(Number(result.crossMarginSummary?.availableMargin)))throw Error();
      return {margin:result.crossMarginSummary.availableMargin,leverage:result.marketPreferences?.leverages??{}};
    }catch{
      return reply.code(502).send({error:request?.nonce?"Request outcome unknown. Check Synthetix before placing another order.":"Could not verify the Synthetix account."});
    }
  });
}
