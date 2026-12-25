// Loaded only on demand. Order terms come from the review, never from a remote transaction.
import * as TypedData from "ox/TypedData";
import * as Signature from "ox/Signature";
import * as Secp256k1 from "ox/Secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex } from "@noble/hashes/utils";
import Decimal from "decimal.js";

const D = Decimal.clone({ precision: 100 });
const chains = {
  ethereum: [1,"mainnet","0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",6,"USDC"],
  base: [8453,"base","0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",6,"USDC"],
  bsc: [56,"bnb","0x55d398326f99059ff775485246999027b3197955",18,"USDT"]
};
const settlement = "0x9008d19f58aabd9ed0d60971565aa8510560ab41";
export const spender = "0xc92e8bdf79f0507f65a392b0ab4667716bfe0110";
const documentText = JSON.stringify({version:"1.3.0",appCode:"Maces",metadata:{orderClass:{orderClass:"limit"}}});
export const tag = "0x"+bytesToHex(keccak_256(new TextEncoder().encode(documentText)));
const fields = s => s.split(" ").map(x => { const [name,type]=x.split(":"); return {name,type}; });
const types = {
  EIP712Domain: fields("name:string version:string chainId:uint256 verifyingContract:address"),
  Order: fields("sellToken:address buyToken:address receiver:address sellAmount:uint256 buyAmount:uint256 validTo:uint32 appData:bytes32 feeAmount:uint256 kind:string partiallyFillable:bool sellTokenBalance:string buyTokenBalance:string"),
  OrderCancellations: fields("orderUids:bytes[]")
};
const address = a => /^0x[0-9a-f]{40}$/.test(a) && !/^0x(0{40}|e{40})$/.test(a);
const check = (ok,msg) => { if (!ok) throw new Error(msg); };
const pad = s => s.slice(2).padStart(64,"0");
export const pretty = (v,d) => new D(String(v)).div(new D(10).pow(d)).toFixed();
const amount = (v,d,up=false) => {
  const x = new D(v).mul(new D(10).pow(d)), y = up ? x.ceil() : x.floor();
  check(y.gt(0) && y.lt(new D(2).pow(256)), "Change the amount. This order is too small or too large.");
  return y.toFixed();
};
export function terms(net,owner,coin,side,qty,target,expiry) {
  check(Object.hasOwn(chains,net) && address(owner) && address(coin.address),"Check the network and wallet.");
  const [,,cash,cd,sym]=chains[net], d=coin.decimals;
  check(coin.address!==cash && Number.isInteger(d) && d>=0 && d<=36 && ["buy","sell"].includes(side),"Choose a supported token.");
  check([qty,target].every(x=>/^\d{1,40}(\.\d{1,36})?$/.test(x)&&new D(x).gt(0)), "Enter a positive amount and price.");
  const buy=side==="buy", sd=buy?cd:d, bd=buy?d:cd;
  const sellAmount=amount(qty,sd);
  check(new D(pretty(sellAmount,sd)).eq(qty),"Use fewer decimal places for this amount.");
  const buyAmount=amount(buy?new D(qty).div(target):new D(qty).mul(target),bd,true);
  const message={sellToken:buy?cash:coin.address,buyToken:buy?coin.address:cash,receiver:owner,sellAmount,buyAmount,
    validTo:expiry,appData:tag,feeAmount:"0",kind:"sell",partiallyFillable:false,sellTokenBalance:"erc20",buyTokenBalance:"erc20"};
  const data=typed(net,"Order",message);
  const uid=TypedData.getSignPayload(data)+owner.slice(2)+expiry.toString(16).padStart(8,"0");
  return {net,owner,data,uid,sd,symbol:buy?sym:coin.symbol,spend:pretty(sellAmount,sd)+" "+(buy?sym:coin.symbol),receive:pretty(buyAmount,bd)+" "+(buy?coin.symbol:sym)};
}
function typed(net,primaryType,message){
  return {domain:{name:"Gnosis Protocol",version:"v2",chainId:chains[net][0],verifyingContract:settlement},
    types:{EIP712Domain:types.EIP712Domain,[primaryType]:types[primaryType]},primaryType,message};
}
export function steps(plan,base,quantity,budget,decimals,net){
  check(new D(base).gt(0),"Enter your reference price.");
  const level = pct => new D(base).times(new D(pct).plus(100)).div(100).toFixed();
  const share = (v,p,d) => new D(v).times(p).div(100).toDecimalPlaces(d,D.ROUND_DOWN).toFixed();
  return [
    ...plan.buys.map(b=>({side:b.at===0?"now":b.at>0?"above":"buy",target:level(b.at),qty:share(budget,b.part,chains[net][3])})),
    ...plan.sells.map(s=>({side:"sell",target:level(s.up),qty:share(quantity,s.part,decimals)})),
    ...plan.stops.map(s=>({side:"below",target:level(-s.down)}))
  ];
}
async function request(net,path,method="GET",body){
  const res=await fetch("https://api.cow.fi/"+chains[net][1]+"/api/v1/"+path,{method,credentials:"omit",redirect:"error",
    cache:"no-store",signal:AbortSignal.timeout(20000),...(body?{headers:{"content-type":"application/json"},body:JSON.stringify(body)}:{})});
  const json=await res.json().catch(()=>null);
  check(res.ok,res.status===429?"CoW is busy. Wait before refreshing.":json?.errorType||"Could not confirm the order on CoW.");
  return json;
}
async function same(w,net,a,active){
  check(Number(await w.ask("eth_chainId",[]))===chains[net][0] &&
    (await w.ask("eth_accounts",[]))[0]?.toLowerCase()===a && active(),"Wallet or network changed. Review again.");
}
async function sign(w,net,a,data,active){
  await same(w,net,a,active);
  const sig=Signature.fromHex(await w.ask("eth_signTypedData_v4",[a,JSON.stringify(data)]));
  check(Secp256k1.recoverAddress({payload:TypedData.getSignPayload(data),signature:sig}).toLowerCase()===a,"The signature did not match this wallet.");
  await same(w,net,a,active);
  return Signature.toHex(sig);
}
export async function inspect(w,t,active) {
  const {net,owner,data:{message:m}}=t;
  await same(w,net,owner,active);
  const orders=await accountOrders(net,owner,o=>
    o.sellToken===m.sellToken && ["open","presignaturePending"].includes(o.status),active);
  // A long history can take several seconds. Read current funds last.
  await same(w,net,owner,active);
  const snapshot=await w.funds(m.sellToken);
  check(snapshot.owner===owner && snapshot.relayer===spender,"Review your wallet and approval.");
  const balance=BigInt(snapshot.balance), allowed=BigInt(snapshot.allowed);
  let required=BigInt(m.sellAmount);
  for(const o of orders){
    check(o.buyToken!==m.buyToken || BigInt(o.buyAmount)*BigInt(m.sellAmount)!==BigInt(m.buyAmount)*BigInt(o.sellAmount),
      "You have an open order at this price. Check Orders and alerts first.");
    // Count even a partially filled order in full rather than understate what it could spend.
    required+=BigInt(o.sellAmount)+BigInt(o.feeAmount||0);
  }
  check(balance>=required,"Not enough in this wallet after counting open CoW orders.");
  const action=allowed>=required?"sign":allowed>0n?"clear":"approve";
  return {action,required,limit:pretty(required,t.sd)+" "+t.symbol};
}
export async function submit(w,t,active,remember,reviewed) {
  const {net,owner,data,uid}=t, m=data.message;
  const current=()=>check(m.validTo>Date.now()/1000+60,"Review a new expiry.");
  current();
  const {action,required}=await inspect(w,t,active);
  await same(w,net,owner,active);
  check(action===reviewed.action && required===reviewed.required,"Approval or open orders changed. Review again.");
  if(action!=="sign"){
    const units=action==="clear"?0n:required;
    await w.send({to:m.sellToken,data:"0x095ea7b3"+pad(spender)+units.toString(16).padStart(64,"0"),value:"0x0"});
    return action;
  }
  const signature=await sign(w,net,owner,data,active);
  current();
  remember(uid);
  const result=await request(net,"orders","POST",{...m,appData:documentText,appDataHash:tag,from:owner,signature,signingScheme:"eip712"});
  check(result===uid,"Check this order on CoW before trying again.");
  return uid;
}
export async function status(net,owner,uid){
  check(/^0x[a-f0-9]{112}$/.test(uid)&&uid.slice(66,106)===owner.slice(2),"Check the order owner.");
  const o=await request(net,"orders/"+uid);
  check(o?.uid===uid && o.owner===owner && o.appData===tag,"Could not verify the order.");
  return o;
}
export async function cancel(w,net,owner,uid,active){
  const o=await status(net,owner,uid);
  check(o.status==="open","Refresh the order before making changes.");
  const orderUids=[uid],signature=await sign(w,net,owner,typed(net,"OrderCancellations",{orderUids}),active);
  await request(net,"orders","DELETE",{orderUids,signature,signingScheme:"eip712"});
  return status(net,owner,uid);
}
// CoW returns newest first. Keep only relevant rows and check the head
// again after paging so a new order cannot silently shift the offsets.
async function accountOrders(net,owner,keep,active=()=>true){
  const path="account/"+owner+"/orders?limit=", seen=new Set(), rows=[];
  const error="Could not check all CoW orders. Refresh and try again.";
  let first;
  for(let offset=0;;offset+=1000){
    check(active(),"Wallet or network changed. Review again.");
    const page=await request(net,path+"1000&offset="+offset);
    check(Array.isArray(page) && page.length<=1000,error);
    for(const o of page){
      check(o?.owner===owner && /^0x[a-f0-9]{112}$/.test(o.uid) && !seen.has(o.uid) &&
        ["open","presignaturePending","expired","cancelled","fulfilled"].includes(o.status),error);
      seen.add(o.uid);
      first??=o.uid;
      if(keep(o))rows.push(o);
    }
    if(page.length<1000){
      if(offset){
        const head=await request(net,path+"1&offset=0");
        check(Array.isArray(head) && head.length===1 && head[0]?.owner===owner && head[0].uid===first,error);
      }
      check(active(),"Wallet or network changed. Review again.");
      return rows;
    }
  }
}
export async function recent(net,owner,token){
  const stable=chains[net][2];
  return accountOrders(net,owner,o=>o.appData===tag &&
    ((o.sellToken===token && o.buyToken===stable) || (o.buyToken===token && o.sellToken===stable)));
}
