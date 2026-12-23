import { bearish, type LiveCall } from "../calls/service.js";
import type { SharingService } from "../sharing/service.js";
import type { PnlHistory } from "../portfolio/history.js";
import { cleanTokenText } from "../risk/rules.js";

type Mode="calls"|"portfolio"|"smart";
export type Slice={symbol:string; pct:number};
const mean=(xs:number[])=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
export function split(parts:Slice[]){
  if(parts.length<=8)return parts;
  const rest=parts.slice(7);
  return [...parts.slice(0,7),{symbol:"Others",pct:mean(rest.map(x=>x.pct))!,count:rest.length}];
}
export function callResults(rows:LiveCall[],prices:Map<string,string|null>|null|undefined){
  return rows.map(r=>{
    const start=Number(r.priceAtCallUsd),now=Number(r.now===undefined?prices?.get(r.tokenAddress):r.now);
    const move=(now/start-1)*(bearish(r.direction)?-100:100);
    return {symbol:cleanTokenText(r.symbol,10)||"Token",pct:start>0&&now>0&&Number.isFinite(move)?move:null};
  });
}
export function combine(mode:Mode,calls:Slice[],portfolio:{pct:number;parts:Slice[];trend:number[]}|null){
  const c=mean(calls.map(x=>x.pct)),p=portfolio?.pct??null;
  const usePortfolio=mode==="portfolio"||(mode==="smart"&&p!==null);
  const pct=usePortfolio?p:c;
  if(pct===null)return null;
  const callLine=calls.map(x=>x.pct).reverse(), portfolioLine=portfolio?.trend??[];
  return {pct,source:usePortfolio?"portfolio" as const:"calls" as const,calls:c,portfolio:p,callParts:split(calls),
    holdings:portfolio?split(portfolio.parts):[],callLine,portfolioLine,
    line:usePortfolio?portfolioLine:callLine};
}
export async function ringFor(viewer:number,cid:number,owner:number|null,mode:Mode,rows:LiveCall[],
  prices:Map<string,string|null>|null|undefined,sharing:SharingService,history:PnlHistory|null){
  const calls=callResults(owner?rows.filter(r=>r.callerUserId===owner):rows,prices)
    .filter((x):x is Slice=>x.pct!==null);
  if(!owner||!history)return combine(mode,calls,null);
  try{
    const {vis,portfolio,wallets,exclude}=await sharing.portfolioFor(viewer,owner,cid);
    if(vis.visible&&portfolio&&wallets?.length){
      const day=await history.widgetDay(wallets.map(w=>w.id),portfolio,exclude);
      if(day?.changePct!=null&&Number.isFinite(Number(day.changePct))){
        const parts=portfolio.holdings.filter(h=>!h.likelySpam&&h.change24hPct!=null&&Number.isFinite(Number(h.change24hPct)))
          .sort((a,b)=>Number(b.valueUsd)-Number(a.valueUsd))
          .map(h=>({symbol:cleanTokenText(h.symbol,10)||"Token",pct:Number(h.change24hPct)}));
        return combine(mode,calls,{pct:Number(day.changePct),parts,trend:day.trend});
      }
    }
  }catch{ /* Unavailable portfolio data must never substitute an unfiltered portfolio. */ }
  return combine(mode,calls,null);
}
