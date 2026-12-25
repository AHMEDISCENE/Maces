import {it, expect, vi, afterEach} from "vitest";
import {Secp256k1, TypedData, Signature, Address} from "ox";
// @ts-expect-error Exercise the same module as the browser.
import * as C from "./web/cow.js";

const privateKey=Secp256k1.randomPrivateKey();
const owner=Address.fromPublicKey(Secp256k1.getPublicKey({privateKey})).toLowerCase();
const token={symbol:"Sample",address:"0x"+"2".repeat(40),decimals:18};
const expires=Math.floor(Date.now()/1000)+86400;
const ticket=(net="base",side="sell",qty="0.05",price="3000")=>C.terms(net,owner,token,side,qty,price,expires);
const active=()=>true;
const wallet=(allowed=10n**18n,balance=10n**18n)=>({
  funds:async()=>({owner,allowed,balance,relayer:C.spender}),
  send:vi.fn(),
  ask:vi.fn(async(method:string,args:string[])=>{
    if(method==="eth_accounts")return [owner];
    if(method==="eth_chainId")return "0x2105";
    if(method!=="eth_signTypedData_v4" || args[0]!==owner)throw Error("Unexpected request");
    return Signature.toHex(Secp256k1.sign({privateKey,payload:TypedData.getSignPayload(JSON.parse(args[1]!))}));
  })
});
afterEach(()=>vi.unstubAllGlobals());
it("fixes the receiver, chain, minimum, expiry and entire fill for each limit",()=>{
  const ids=new Set();
  for(const [net,id,dec] of [["base",8453,6],["ethereum",1,6],["bsc",56,18]] as const){
    const t=ticket(net);
    expect(t.data.domain.chainId).toBe(id);
    expect(t.data.message).toMatchObject({receiver:owner,sellAmount:"50000000000000000",buyAmount:String(150n*10n**BigInt(dec)),validTo:expires,partiallyFillable:false,kind:"sell"});
    expect(t.uid.slice(66,106)).toBe(owner.slice(2));
    expect(t.uid).toHaveLength(114);
    ids.add(t.uid);
  }
  expect(ids.size).toBe(3);
});
it("rounds minimum receipts up and rejects unsupported chains and dust",()=>{
  expect(ticket("base","buy","1","3").data.message.buyAmount).toBe("333333333333333334");
  expect(()=>ticket("hyperevm")).toThrow();
  expect(()=>ticket("base","buy","0.0000001")).toThrow();
  expect(()=>ticket("base","sell","1","0")).toThrow();
});
it("keeps stops and upward buys as alerts",()=>{
  const rows=C.steps({buys:[{at:0,part:50},{at:-10,part:30},{at:10,part:20}],sells:[{up:20,part:50}],stops:[{down:25,part:100}]},"2500","0.1","50",18,"base");
  expect(rows.map((r:any)=>r.side)).toEqual(["now","buy","above","sell","below"]);
  expect(rows[3]).toMatchObject({qty:"0.05",target:"3000"});
  expect(rows[4].target).toBe("1875");
});
it("sends the reviewed order once and saves its ID before a lost response",async()=>{
  const t=ticket(), w=wallet(), remember=vi.fn();
  const f=vi.fn(async(_url:string,init:RequestInit)=>{
    if(init.method==="GET")return Response.json([]);
    expect(remember).toHaveBeenCalledWith(t.uid);
    expect(JSON.parse(String(init.body))).toMatchObject({from:owner,appDataHash:C.tag,signingScheme:"eip712",sellAmount:t.data.message.sellAmount});
    throw Error("lost");
  });
  vi.stubGlobal("fetch",f);
  await expect(C.submit(w,t,active,remember,await C.inspect(w,t,active))).rejects.toThrow("lost");
  expect(f.mock.calls.filter(x=>x[1].method==="POST")).toHaveLength(1);
  expect(w.send).not.toHaveBeenCalled();
});
it("counts open sales, fails on duplicates or changed allowance and never signs on another chain",async()=>{
  const t=ticket(),w=wallet(),o={...t.data.message,owner,uid:t.uid,status:"open",buyAmount:"160000000"};
  vi.stubGlobal("fetch",async()=>Response.json([o]));
  expect((await C.inspect(w,t,active)).required).toBe(10n**17n);
  await expect(C.inspect(wallet(0n,6n*10n**16n),t,active)).rejects.toThrow(/balance|enough/);
  await expect(C.inspect(w,ticket("ethereum"),active)).rejects.toThrow(/changed/);
  await expect(C.submit(w,t,active,vi.fn(),await C.inspect(wallet(0n),t,active))).rejects.toThrow(/changed/);
  o.buyAmount=t.data.message.buyAmount;
  await expect(C.inspect(w,t,active)).rejects.toThrow(/open order/);
  expect(w.send).not.toHaveBeenCalled();
});
it("approves only the required amount without placing an order",async()=>{
  const t=ticket(), w=wallet(0n),remember=vi.fn();
  vi.stubGlobal("fetch",async()=>Response.json([]));
  await C.submit(w,t,active,remember,await C.inspect(w,t,active));
  expect(w.send).toHaveBeenCalledWith({to:token.address,data:"0x095ea7b3"+C.spender.slice(2).padStart(64,"0")+(5n*10n**16n).toString(16).padStart(64,"0"),value:"0x0"});
  expect(remember).not.toHaveBeenCalled();
});
it("checks for a fill racing a signed cancellation",async()=>{
  const t=ticket(),w=wallet();
  let sent=false;
  vi.stubGlobal("fetch",async(_url:string,init:RequestInit)=>{
    if(init.method==="DELETE"){
      expect(JSON.parse(String(init.body)).orderUids).toEqual([t.uid]);sent=true;return Response.json({});
    }
    return Response.json({owner,uid:t.uid,appData:C.tag,status:sent?"fulfilled":"open"});
  });
  expect((await C.cancel(w,"base",owner,t.uid,active)).status).toBe("fulfilled");
});
const history=()=>Array.from({length:1000},(_,i)=>({owner,status:"expired",uid:"0x"+i.toString(16).padStart(112,"0")}));
it("checks exact page boundaries and reserves older orders even outside Maces",async()=>{
  const t=ticket(),rows=history(),w=wallet();
  const old={...t.data.message,owner,uid:t.uid,status:"open",buyAmount:"160000000",appData:C.tag};
  const data=[...rows] as any[];
  vi.stubGlobal("fetch",async(url:string)=>{
    const q=new URL(url).searchParams,start=Number(q.get("offset"));
    return Response.json(data.slice(start,start+Number(q.get("limit"))));
  });
  expect((await C.inspect(w,t,active)).required).toBe(5n*10n**16n);
  data.push(old);
  expect(await C.recent("base",owner,token.address)).toEqual([old]);
  old.appData="external";
  expect((await C.inspect(w,t,active)).required).toBe(10n**17n);
  old.buyAmount=t.data.message.buyAmount;
  await expect(C.inspect(w,t,active)).rejects.toThrow(/open order/);
});
it("blocks incomplete, repeated or shifted pages",async()=>{
  const rows=history();
  for(const next of [[rows[0]],null,[{...rows[1],owner:"wrong"}],[]]){
    const fetch=vi.fn().mockResolvedValueOnce(Response.json(rows)).mockResolvedValueOnce(Response.json(next)).mockResolvedValueOnce(Response.json([rows[1]]));
    vi.stubGlobal("fetch",fetch);
    await expect(C.inspect(wallet(),ticket(),active)).rejects.toThrow(/check all/);
  }
});
it("reviews, submits and confirms cancellation with a simulated order book",async()=>{
  const t=ticket(),w=wallet();
  let status="new";
  vi.stubGlobal("fetch",async(url:string,init:RequestInit)=>{
    if(url.includes("/account/"))return Response.json([]);
    if(init.method==="POST"){status="open";return Response.json(t.uid);}
    if(init.method==="DELETE"){status="cancelled";return Response.json({});}
    return Response.json({uid:t.uid,owner,appData:C.tag,status});
  });
  expect(await C.submit(w,t,active,vi.fn(),await C.inspect(w,t,active))).toBe(t.uid);
  expect((await C.cancel(w,"base",owner,t.uid,active)).status).toBe("cancelled");
  status="expired";
  await expect(C.cancel(w,"base",owner,t.uid,active)).rejects.toThrow(/Refresh/);
});
