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

it("uses the stronger sell warning and ignores simulations on a different chain",async()=>{
 const {contractChecks}=await import("./evm.js");
 const real=global.fetch;
 try{
   for(const [i,level] of ["danger","not_checked","caution","ok"].entries()){
     const address="0x"+String(i+2).repeat(40);
     global.fetch=async url=>Response.json(String(url).includes("goplus")?
       {result:{[address]:i===0?{is_honeypot:"0"}:i===2?{cannot_sell_all:"1"}:{}}}:
       {chain:{id:i===1?1:8453},token:{address},simulationSuccess:true,honeypotResult:{isHoneypot:i===0},simulationResult:{sellTax:8}});
     const checks=await contractChecks("base",address);
     expect(checks[0]!.level).toBe(level);
     expect(checks[1]!.level).toBe(i===1?"not_checked":"caution");
   }
 }finally{global.fetch=real}
});

it("matches only recent sales of the requested asset and skips tagged or contract holders",async()=>{
 const {matchSales}=await import("./evm.js");
 const now=Date.now(),hash="0x"+"a".repeat(64);
 const sale={kind:"sell",tx_from_address:b,from_token_address:a,from_token_amount:"1",tx_hash:hash,block_timestamp:new Date(now).toISOString()};
 const rows=[sale,sale,{...sale,kind:"buy"},{...sale,from_token_address:b},{...sale,block_timestamp:new Date(1).toISOString()}].map(attributes=>({attributes}));
 expect(matchSales({creator_address:b},rows,a,now)).toMatchObject({sales:1,matches:[{developer:true,hash}]});
 for(const h of [{is_contract:"1"},{is_contract:"0",tag:"Router"},{is_contract:"0"}]){
   expect(matchSales({holders:[{address:b,...h}]},rows,a,now).matches).toHaveLength(h.is_contract==="0"&&!h.tag?1:0);
 }
});

it("keeps only successful direct funding in time order",async()=>{
  const {earlyFunding}=await import("./evm.js");
  const tx={from:a,to:b,input:"0x",hash:"0x"+"f".repeat(64),timeStamp:"100",isError:"0",txreceipt_status:"1",value:"1"};
  expect(earlyFunding([{...tx,timeStamp:"101"},tx],b)?.at).toBe(100);
  expect(earlyFunding([tx],b,100)).toBeNull();
  expect(earlyFunding([{...tx,isError:"1"},{...tx,input:"0xab"},{...tx,value:"0"},{...tx,from:b},{...tx,to:a}],b)).toBeNull();
});
