import {expect,it} from "vitest";
import {mentions} from "./evm.js";
import {findTokenMentions} from "./detect.js";
const a="0x"+"a".repeat(40), b="0x"+"1".repeat(40);
it("reads explicit networks and keeps contracts independent",()=>{
 expect(mentions("BNB "+a+"\n"+b+" on Base").map(x=>x.network)).toEqual(["bsc","base"]);
 expect(mentions("ETH "+a)[0]?.network).toBe("ethereum");
 expect(mentions(a)[0]?.network).toBeNull();
 expect(mentions("ETH or Base "+b)[0]?.network).toBeNull();
 expect(mentions("https://dexscreener.com/base/"+a)[0]).toMatchObject({network:"base",pair:true});
 expect(mentions("https://bscscan.com/token/"+a)[0]?.network).toBe("bsc");
 expect(mentions("https://evil.example/base/"+a)).toEqual([]);
 expect(mentions("> "+a+"\n"+b+"f".repeat(24))).toEqual([]);
 expect(findTokenMentions("$BONK BNB "+b)).toEqual([]);
});

it("leaves unavailable security data unknown, never safe",async()=>{
 const {security,contractChecks}=await import("./evm.js");
 const real=global.fetch;
 try{
  global.fetch=async()=>new Response("",{status:429});
  expect(Object.values(await security("bsc",a)).every(v=>v==="Unknown")).toBe(true);
  expect((await contractChecks("bsc",a)).every(c=>c.level==="not_checked")).toBe(true);
  global.fetch=async()=>Response.json({result:{[b]:{is_honeypot:"1",sell_tax:"0.4",is_mintable:"0"}}});
  expect((await contractChecks("bsc",b)).map(c=>c.level)).toEqual(["danger","danger","ok","not_checked","not_checked"]);
 }finally{global.fetch=real}
});

it("keeps the sender's chosen network when the ticker is also a chain name",()=>{
 for(const [ticker,label,net] of [["ETH","Base","base"],["BASE","Ethereum","ethereum"],["BNB","HyperEVM","hyperevm"],["GME","BNB Chain","bsc"]]){
   const text=`$${ticker} ${label} ${a}`;
   expect(mentions(text)).toEqual([{network:net,address:a,pair:false}]);
   expect(findTokenMentions(text)).toEqual([]);
 }
 expect(mentions("$ETH "+a)[0]?.network).toBeNull();
 expect(mentions("$ETH Base or Ethereum "+a)[0]?.network).toBeNull();
});
