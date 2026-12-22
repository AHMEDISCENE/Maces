import { expect, it } from "vitest";
import bs58 from "bs58";
import { trace, parseEvidence } from "./trace.js";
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
