import { expect, it } from "vitest";
import bs58 from "bs58";
import { trace, parseEvidence, fundingPath } from "./trace.js";
const [a,b,c,d,mint] = [1,2,3,4,5].map(n => bs58.encode(Buffer.alloc(32,n)));
const signature = "A".repeat(88);
function transfer(source:string, destination:string,slot=4) {
  return { blockTime: 100, slot, meta:{err:null},transaction:{signatures:[signature],message:{
    accountKeys:[{pubkey:source,signer:true}],instructions:[{programId:"1".repeat(32),parsed:{
      type:"transfer",info:{source,destination,lamports:100000000}}}]}}};
}
it("only follows successful signed standalone transfers", () => {
  const tx = transfer(a,b);
  expect(parseEvidence(tx,b,mint)[0]).toMatchObject({kind:"in",other:a});
  expect(parseEvidence({...tx,meta:{err:"failed"}},b,mint)).toEqual([]);
  tx.transaction.message.accountKeys[0].signer = false;
  expect(parseEvidence(tx,b,mint)).toEqual([]);
});
it("uses the launch instruction creator rather than the payer", () => {
  const tx = transfer(a,b);
  tx.transaction.message.instructions = [{programId:"6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",accounts:[mint],
    data:bs58.encode(Buffer.concat([Buffer.from("181ec828051c0777","hex"),Buffer.alloc(12),bs58.decode(b)]))}] as any;
  expect(parseEvidence(tx,a,d)).toEqual([]);
  expect(parseEvidence(tx,b,d)[0]).toMatchObject({kind:"launch",mint});
  expect(parseEvidence(tx,b,mint)).toEqual([]);
});
it("stops on partial history and never claims a verified link",async()=>{
  const report=await trace(mint,b,async method=>method==="getTransaction"?transfer(a,b):[{signature,err:null,slot:4}]);
  expect(report.events).toHaveLength(1);
  expect((await trace(mint,c,async()=>{throw Error()})).limited).toBe(true);
});

it("follows only earlier funding and stops after three wallets", async () => {
  const calls: string[] = [];
  const chain = [b,a,c,d];
  const report = await trace(mint,b,async (method, args) => {
    if (method === "getSignaturesForAddress") {
      calls.push(String(args[0]));
      return [{signature,err:null,slot:10-calls.length}];
    }
    return transfer(chain[calls.length],chain[calls.length-1],10-calls.length);
  });
  expect(calls).toEqual([b,a,c]);
  expect(report.events).toHaveLength(3);
});

it("identifies signed Pump sells and Raydium CPMM withdrawals", () => {
  const tx = transfer(a,b);
  tx.transaction.message.instructions = [
    {programId:"6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",accounts:[b,b,mint,b,b,b,a],data:bs58.encode(Buffer.from("33e685a4017f83ad","hex"))},
    {programId:"CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",accounts:[a,b,c],data:bs58.encode(Buffer.from("b712469c946da122","hex"))}
  ] as any;
  expect(parseEvidence(tx,a,mint).map(e => e.kind)).toEqual(["sale","withdraw"]);
  expect(parseEvidence(tx,b,mint)).toEqual([]);
});

it("stops before following a busy intermediary and keeps incomplete evidence", async () => {
  let calls=0;
  const result=await trace(mint,b,async method=>{
    calls++;
    if (method==="getTransaction") return transfer(a,b);
    return Array.from({length:calls===1?1:1000},()=>({signature,slot:calls===1?4:2,err:null}));
  });
  expect(result.limited).toBe(true);
  expect(result.reviewed).toBe(1);
  expect(calls).toBe(3);
});

it("uses a shared saved trace without contacting RPC", async () => {
  const {TraceCache}=await import("./trace.js");
  const cache=new TraceCache();
  let queries=0;
  const db={query:async()=>{queries++;return {rows:[{evidence:{reviewed:4}}]}}} as any;
  const results=await Promise.all([cache.get(db,"sample",mint,a),cache.get(db,"sample",mint,a)]);
  expect(queries).toBe(1);
  expect(results.map(r=>r.reviewed)).toEqual([4,4]);
});

it("shows earlier launches and return payments without mixing later launches into funding", () => {
  const base = {at: 1, signature, slot: 5, wallet:b, lamports:20000000};
  const path = fundingPath({developer:b,checkedAt:1,reviewed:6,limited:false,sources:[signature],events:[
    {...base,kind:"in",other:a},
    {...base,kind:"in",other:a,slot:6,signature:"second"},
    {...base,kind:"out",other:a,slot:7,signature:"return"},
    {...base,kind:"launch",wallet:a,mint,slot:4,signature:"prior"},
    {...base,kind:"launch",wallet:a,mint:d,slot:9,signature:"future"},
    {...base,kind:"launch",wallet:c,mint:d,slot:3,signature:"other"},
  ]});
  expect(path).toHaveLength(1);
  expect(path[0]).toMatchObject({sender:a,recipient:b,payments:2,returnSignature:"return"});
  expect(path[0]?.launches).toEqual([{mint,signature:"prior"}]);
});

it("ignores dust and follows the earliest qualifying sampled transfer", async () => {
  const sigs = ["A","B","C"].map(x=>x.repeat(88));
  const result = await trace(mint,b,async(method,args)=>{
    if (method==="getSignaturesForAddress") return args[0]===b ?
      sigs.map((signature,i)=>({signature,slot:10-i,err:null})) : [];
    const index=sigs.indexOf(String(args[0]));
    const tx=transfer(index===1?a:c,b,10-index);
    tx.transaction.signatures[0]=sigs[index]!;
    if(index===2) tx.transaction.message.instructions[0]!.parsed.info.lamports=1;
    return tx;
  });
  expect(fundingPath(result).map(step=>step.sender)).toEqual([a]);
});

it("keeps a middle funding transfer when a different lookup fails and rejects a mismatched slot",async()=>{
  const rows=Array.from({length:11},(_,i)=>({signature:"ABCDEFGHJKL"[i]!.repeat(88),slot:11-i,err:null}));
  const result=await trace(mint,b,async(method,args)=>{
    if(method==="getSignaturesForAddress")return args[0]===b?rows:[];
    const i=rows.findIndex(r=>r.signature===args[0]);
    if(i===10)throw Error("missing");
    if(i!==9 && i!==5)return null;
    const tx=transfer(i===5?a:c,b,i===5?6:1);
    tx.transaction.signatures[0]=rows[i]!.signature;
    return tx;
  });
  expect(result.limited).toBe(true);
  expect(fundingPath(result).map(x=>x.sender)).toEqual([a]);
});
