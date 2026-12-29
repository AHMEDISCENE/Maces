import { call, word, type Chains } from "./chain.js";
import { z } from "zod";

// https://docs.gains.trade/what-is-gains-network/contract-addresses/base-mainnet
const diamond="0x6cd5ac19a07518a8092eeffda4f1174c72704eeb", usdc="0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const backend="https://backend-base.gains.trade";
const pair=z.enum(["BTC","ETH"]);
const base={walletId:z.number().int().positive(),coin:pair};
const close=z.object({...base,action:z.literal("close"),index:z.number().int().nonnegative().max(4294967295),entry:z.string().regex(/^[1-9]\d{0,19}$/)}).strict();
export const gainsRequest=z.union([
  z.object({action:z.literal("positions"),walletId:base.walletId}).strict(),close,
  z.object({...base,action:z.literal("open"),long:z.boolean(),lev:z.number().int().min(2).max(10),amount:z.string().regex(/^[1-9]\d{0,14}$/),eligible:z.literal(true)}).strict()
]);
async function load(url:string){
  const r=await fetch(url,{signal:AbortSignal.timeout(7000),redirect:"error"});
  if(!r.ok)throw Error();
  return await r.json() as any;
}
let cache:{until:number;data:Promise<any>}|undefined;
async function market(coin:string){
  if(!cache||cache.until<Date.now())cache={until:Date.now()+15000,data:load(backend+"/trading-variables")};
  const [config,prices]=await Promise.all([cache.data,load("https://backend-pricing.eu.gains.trade/charts")]);
  const id=coin==="BTC"?0:1, p=config.pairs[id], c=config.collaterals.find((x:any)=>x.collateralIndex===1);
  const price=Number(prices.closes[id]);
  if(p.from!==coin||p.to!=="USD"||c.collateral.toLowerCase()!==usdc||!(price>0&&price<10000000)||
    !Number.isSafeInteger(prices.time)||Math.abs(Date.now()-prices.time)>15000)throw Error();
  return {price,id,config,c,p};
}
export function gainsOpenData(owner:string,id:number,amount:bigint,long:boolean,lev:number,price:number){
  // openTrade(Trade,uint16,address). Market order, 0.5% tolerance, no referrer.
  return "0x5bfcc4f8"+[owner,0,id,lev*1000,+long,1,1,0,amount,BigInt(Math.round(price*1e10)),0,0,0,0,0,500,0].map(word).join("");
}
export async function gains(chains:Chains,who:string,d:z.infer<typeof gainsRequest>){
  if(d.action==="positions"){
    const list=await load(backend+"/open-trades/"+who);
    if(!Array.isArray(list))throw Error();
    return {positions:list.map(x=>x.trade).filter(t=>t?.user?.toLowerCase()===who && t.isOpen===true && t.tradeType==="0" && t.collateralIndex==="1" && ["0","1"].includes(t.pairIndex))
      .map(t=>({index:Number(t.index),coin:t.pairIndex==="0"?"BTC":"ETH",long:t.long,entry:t.openPrice,lev:Number(t.leverage)/1000,amount:Number(t.collateralAmount)/1e6}))};
  }
  const {price,id,config,c,p}=await market(d.coin);
  let step:string,to=diamond,data:string;
  if(d.action==="open"){
    const group=config.groups[p.groupIndex], max=Number(config.pairInfos.maxLeverages[id])||Number(group.maxLeverage)/1000;
    if(config.tradingState!==0||c.isActive!==true||!(d.lev>=Number(group.minLeverage)/1000&&d.lev<=max)||
      !(Math.abs(Date.now()-Date.parse(config.lastRefreshed))<120000))throw Error();
    const amount=BigInt(d.amount);
    const [bal,allowed]=await chains.read("base",[{to:usdc,data:call.balanceOf(who)},{to:usdc,data:call.allowance(who,diamond)}]);
    if(bal==null||allowed==null||bal<amount)throw Error();
    if(allowed<amount){
      step="approve";to=usdc;data=call.approve(diamond,amount);
    }else{step="open";data=gainsOpenData(who,id,amount,d.long,d.lev,price);}
  }else{
    const row=await chains.rpc("base","eth_call",[{to,data:"0x15878e07"+word(who)+word(d.index)},"latest"]);
    if(typeof row!=="string"||!/^0x[0-9a-f]{960}$/i.test(row))throw Error();
    const values=row.slice(2).match(/.{64}/g)!.map((x:string)=>BigInt("0x"+x));
    if(values[0]!==BigInt(who)||values[1]!==BigInt(d.index)||values[2]!==BigInt(id)||values[5]!==1n||
      values[6]!==1n||values[7]!==0n||values[9]!==BigInt(d.entry))throw Error();
    step="close";data="0x36ce736b"+word(d.index)+word(BigInt(Math.round(price*1e10)));
  }
  const tx={to,data,value:"0x0"};
  const gas=await chains.rpc("base","eth_estimateGas",[{from:who,...tx}]);
  if(typeof gas!=="string"||!/^0x[0-9a-f]+$/i.test(gas)||BigInt(gas)<=0n)throw Error();
  return {step,tx,price,at:Date.now()};
}
