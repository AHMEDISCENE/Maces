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

it("leaves unavailable security data unknown and drops cross-chain results",async()=>{
 const {security,discover}=await import("./evm.js");
 const real=global.fetch;
 try{
  global.fetch=async()=>Response.json({pairs:[{chainId:"base",baseToken:{address:a},priceUsd:12}]});
  expect(await discover("ethereum","TEST")).toEqual([]);
  global.fetch=async()=>new Response("",{status:429});
  expect(Object.values(await security("bsc",a)).every(v=>v==="Unknown")).toBe(true);
 }finally{global.fetch=real}
});
