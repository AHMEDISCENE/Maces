// Orbs advanced orders. One exact ERC-20 allowance and one signed order at a time.
import { createClient, calculateOrder, TimeUnit } from "@orbs-network/spot-ui";
import * as AbiFunction from "ox/AbiFunction";
import * as Signature from "ox/Signature";
import * as TypedData from "ox/TypedData";
import * as Secp256k1 from "ox/Secp256k1";
import Decimal from "decimal.js";
const D=Decimal.clone({precision:90});
export const spender="0x00002a9c4d9497df5bd31768ec5d30eef5405000";
const reactor="0x000000b33fe4fb9d999dd684f79b110731c3d000";
const adapter="0xada00982e8a888a6aa9bfb270591cb54ce7190d0";
const executor="0x000642a0966d9bd49870d9519f76b5cf823f3000";
const check=(v,msg="Order details changed. Review again.")=>{if(!v)throw Error(msg);};
const lower=x=>x.toLowerCase();
export const cash={
  ethereum:"0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  base:"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
  bsc:"0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d",
  hyperevm:"0xb88339cb7199b77e23db6e890353e22632ba630f"
};
export async function connect(chain){
  check([1,56,8453,999].includes(chain));
  const c=await createClient("external",chain,{disableAnalytics:true});
  check(lower(c.spenderAddress)===spender && lower(c.exchangeAddress)===adapter && c.apiUrl==="https://order-sink-v2.orbs.network");
  return c;
}
export function raw(amount,decimals){
  check(/^\d{1,18}(\.\d{1,36})?$/.test(amount)&&new D(amount).gt(0)&&new D(amount).dp()<=decimals,"Check the token amount.");
  return new D(amount).mul(new D(10).pow(decimals)).toFixed(0);
}
export function terms({kind,amount,target,count,input,output,quote,balance}){
  const spread=kind==="TWAP",limit=kind==="LIMIT";
  check(["STOP_LOSS","TAKE_PROFIT","LIMIT","TWAP"].includes(kind));
  check(quote.amountIn===raw(amount,input.decimals) && BigInt(quote.amountOut)>0n);
  check(BigInt(balance)>=BigInt(quote.amountIn),"Not enough in this wallet.");
  if(spread)check(Number.isInteger(count)&&count>=2&&count<=30,"Choose 2 to 30 days.");
  else {
    raw(target,output.decimals);
    const rate=new D(quote.amountOut).div(new D(10).pow(output.decimals)).div(amount);
    check(kind==="STOP_LOSS"?rate.gt(target):rate.lt(target),kind==="STOP_LOSS"?"Set the stop below the current quote.":"Set a price above the current quote.");
  }
  check(Number(quote.inUsd)>0,"No current dollar price.");
  const f=calculateOrder({orderType:kind,inputTokenDecimals:input.decimals,outputTokenDecimals:output.decimals,
    quotedOutputAmountRaw:quote.amountOut,inputAmountUsd:String(quote.inUsd),inputBalanceRaw:balance,
    minTradeSizeUsd:1,priceProtectionPercent:1,displayFeePercent:.25,
    userInput:{inputAmountUi:amount,isMarketOrder:!limit,tradeCount:spread?count:1,
      tradeInterval:{unit:TimeUnit.Days,value:1},orderDuration:{unit:TimeUnit.Days,value:spread?count+1:7},
      limitPriceUi:limit?target:undefined,triggerPriceUi:spread||limit?undefined:target}});
  check(f.canSubmit,"Check the price and allow at least $1 per trade.");
  return f;
}
export function validate(p,{chain,owner,input,output,quote,kind,count,target}){
  const o=p.order,w=o.witness,i=w.input,y=w.output,a=p.signingRequest.typedData;
  check(a.domain.chainId===chain && a.domain.name==="RePermit" && a.domain.version==="1" && lower(a.domain.verifyingContract)===spender);
  check(a.primaryType==="RePermitWitnessTransferFrom" && a.message===o && lower(p.signingRequest.signerAddress)===owner);
  check(w.chainid===chain && lower(w.swapper)===owner && lower(y.recipient)===owner && lower(w.exchange.adapter)===adapter &&
    lower(o.spender)===reactor && lower(w.reactor)===reactor && lower(w.executor)===executor && w.exchange.share===0 && w.exchange.data==="0x");
  check(lower(o.permitted.token)===input.address && lower(i.token)===input.address && lower(y.token)===output.address);
  check(i.maxAmount===quote.amountIn && o.permitted.amount===quote.amountIn && w.slippage===100 && w.deadline===o.deadline);
  const spread=kind==="TWAP",now=Math.floor(Date.now()/1000);
  check(Math.abs(Number(w.start)-now)<90 && Math.abs(Number(w.deadline)-Number(w.start)-60-(spread?count+1:7)*86400)<3);
  check(w.epoch===(spread?86400:0) && BigInt(i.amount)===BigInt(i.maxAmount)/BigInt(spread?count:1));
  const at=spread?0n:BigInt(raw(target,output.decimals))*BigInt(i.amount)/10n**BigInt(input.decimals);
  check(spread||at>0n,"Price too small.");
  check(BigInt(y.triggerLower)===(kind==="STOP_LOSS"?at:0n) && BigInt(y.triggerUpper)===(kind==="TAKE_PROFIT"?at:0n) &&
    BigInt(y.limit)===(kind==="LIMIT"?at:0n));
}
export async function openOrders(c,owner,chain){
  const {orders}=await c.getOrders({account:owner,legacyOrders:false,getv1orders:false,rejectInvalidOrders:true,signal:AbortSignal.timeout(15000)});
  check(Array.isArray(orders)&&orders.every(o=>lower(o.maker)===owner&&o.chainId===chain),"Could not check orders.");
  return orders.filter(o=>o.version===2&&o.status==="OPEN");
}
export function approval(token,amount){
  return {to:token,value:"0x0",data:AbiFunction.encodeData(AbiFunction.from("function approve(address,uint256)"),[spender,BigInt(amount)])};
}
export function cancel(o,owner,chain){
  check(o.version===2&&o.status==="OPEN"&&o.chainId===chain&&lower(o.maker)===owner&&/^0x[0-9a-f]{64}$/i.test(o.repermitDigest));
  return {to:spender,value:"0x0",data:AbiFunction.encodeData(AbiFunction.from("function cancel(bytes32[])"),[[o.repermitDigest]])};
}
export async function submit(c,p,d,w,active){
  validate(p,d);
  const typed=p.signingRequest.typedData;
  const data={...typed,types:{...typed.types,EIP712Domain:TypedData.extractEip712DomainTypes(typed.domain)}};
  const signature=await w.ask("eth_signTypedData_v4",[d.owner,JSON.stringify(data)]);
  check(Secp256k1.recoverAddress({payload:TypedData.getSignPayload(data),signature:Signature.fromHex(signature)}).toLowerCase()===d.owner);
  await active();
  validate(p,d);
  return c.submitOrder(p.order,signature);
}
