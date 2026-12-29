import {expect,it} from "vitest";
import {approval, cancel, raw, spender, terms, openOrders} from "./web/scheduled.js";
import {gainsRequest, gainsOpenData} from "./evm/gains.js";

const owner="0x"+"a".repeat(40),token="0x"+"b".repeat(40);
const trade={kind:"STOP_LOSS",target:"45",amount:"1",input:{decimals:18},output:{decimals:6},balance:"1000000000000000000",quote:{amountIn:"1000000000000000000",amountOut:"50000000",inUsd:50}};
it("requires the correct trigger direction, exact amounts and available balance",()=>{
  expect(terms(trade).canSubmit).toBe(true);
  expect(()=>terms({...trade,target:"55"})).toThrow();
  expect(()=>terms({...trade,kind:"LIMIT"})).toThrow();
  expect(()=>terms({...trade,kind:"TWAP",count:1})).toThrow();
  expect(()=>terms({...trade,balance:"1"})).toThrow();
  expect(()=>raw("0.0000001",6)).toThrow();
  expect(raw("0.01",18)).toBe("10000000000000000");
  expect(approval(token,"123").data).toBe("0x095ea7b3"+spender.slice(2).padStart(64,"0")+"7b".padStart(64,"0"));
});
it("only cancels open orders for this network and wallet",async()=>{
  const o={version:2,status:"OPEN",maker:owner,chainId:999,repermitDigest:"0x"+"c".repeat(64)};
  expect(cancel(o,owner,999).to).toBe(spender);
  expect(()=>cancel(o,token,999)).toThrow();
  expect(()=>cancel(o,owner,1)).toThrow();
  expect(()=>cancel({...o,status:"FILLED"},owner,999)).toThrow();
  await expect(openOrders({getOrders:async()=>({orders:[o]})},owner,1)).rejects.toThrow();
});
it("restricts Base leverage to supported markets with explicit consent and bounded leverage",()=>{
  const d={action:"open",walletId:1,coin:"ETH",long:true,lev:2,amount:"50000000",eligible:true};
  expect(gainsRequest.safeParse(d).success).toBe(true);
  for(const change of [{coin:"BNB"},{eligible:false},{amount:"0"},{lev:11},{referrer:owner}])
    expect(gainsRequest.safeParse({...d,...change}).success).toBe(false);
  const words=gainsOpenData(owner,1,50000000n,true,2,1500).slice(10).match(/.{64}/g)!.map(x=>BigInt("0x"+x));
  expect(words).toEqual([BigInt(owner),0n,1n,2000n,1n,1n,1n,0n,50000000n,15000000000000n,0n,0n,0n,0n,0n,500n,0n]);
});
