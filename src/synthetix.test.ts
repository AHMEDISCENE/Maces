import { expect, it } from "vitest";
import { bookTop } from "./perps/synthetix.js";
it("shows only recent two-sided Synthetix books", () => {
  const response = { bids: [["10","2"]], asks: [["11","1"]] };
  const data = { status: "ok", timestamp: 50000, response };
  expect(bookTop(data, 51000)).toEqual({bid:10,ask:11,at:50000});
  expect(bookTop(data, 66000)).toBeNull();
  for (const bids of [[], [["0","1"]], [["12","1"]], [["10","0"]]]) {
    expect(bookTop({...data,response:{...response,bids}},51000)).toBeNull();
  }
});

import Fastify from "fastify";
import { registerSynthetix, signedRequest } from "./routes/synthetix.js";
import type { Db } from "./db/pool.js";
import { vi } from "vitest";

it("checks ownership, access and expiry before sending a single signed limit order",async()=>{
  const app=Fastify();
  const db={query:async()=>({rows:[{address:"0x"+"a".repeat(40)}]})} as unknown as Db;
  registerSynthetix(app,db,()=>1);
  const clientOrderId="0x"+"a".repeat(32);
  const order={symbol:"ETH-USDT",side:"buy",quantity:"0.01",price:"1500",orderType:"limitIoc",triggerPrice:"",reduceOnly:false,isTriggerMarket:false,closePosition:false,clientOrderId};
  const params={action:"placeOrders",orders:[order],grouping:"na",subAccountId:"123"};
  const request={params,nonce:Date.now(),expiresAfter:Date.now()+60000,signature:{v:27,r:"0x"+"1".repeat(64),s:"0x"+"2".repeat(64)}};
  const send=()=>app.inject({method:"POST",url:"/api/synthetix/wallet",payload:{walletId:1,request}});
  let trades=0,allowed=false;
  vi.stubGlobal("fetch",async(url:string,init:RequestInit)=>{
    const action=JSON.parse(String(init.body)).params.action;
    if(url.endsWith("/trade"))trades++;
    return Response.json({status:"ok",response:action==="getIsWhitelisted"?allowed:action==="getSubAccountIds"?["123"]:{statuses:[{filled:{order:{clientId:trades===1?clientOrderId:"wrong"},totalSize:"0.005",avgPrice:"1499"}}]}});
  });
  try{
    expect((await send()).statusCode).toBe(403);
    allowed=true;
    params.subAccountId="456";
    expect((await send()).statusCode).toBe(403);
    params.subAccountId="123";
    request.expiresAfter=1;
    expect((await send()).statusCode).toBe(400);
    request.expiresAfter=Date.now()+60000;
    expect(trades).toBe(0);
    expect((await send()).json()).toEqual({filled:"0.005",price:"1499"});
    request.nonce++;
    expect((await send()).json().error).toContain("unknown");
    expect(trades).toBe(2);
    expect(signedRequest.safeParse({...request,params:{...params,action:"withdraw"}}).success).toBe(false);
  }finally{vi.unstubAllGlobals();await app.close()}
});
