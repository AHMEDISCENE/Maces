import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { WalletSync } from "./trades/sync.js";
import {Controls} from "./management.js";
const url=process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("Owner settings",()=>{
  const origin="https://maces.test", keys=nacl.sign.keyPair(), address=bs58.encode(keys.publicKey);
  let app:Awaited<ReturnType<typeof buildApp>>,db:Db,controls:Controls,owner:string,guest:string;
  async function login(k:typeof keys){
    const address=bs58.encode(k.publicKey);
    const {nonce,message}=(await app.inject({method:"POST",url:"/api/auth/nonce",payload:{address}})).json();
    const signature=bs58.encode(nacl.sign.detached(new TextEncoder().encode(message),k.secretKey));
    return app.inject({method:"POST",url:"/api/auth/verify",payload:{address,nonce,signature}});
  }
  beforeAll(async()=>{
    db=createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await migrate(db,()=>{});
    const config=loadConfig({DATABASE_URL:url!,APP_ORIGIN:origin,NODE_ENV:"test",SESSION_SECRET:"s".repeat(40),OWNER_WALLET:address,JUDGE_USER_ID:"1",JUDGE_ACCESS_CODE:"test-judge-123456"});
    controls=new Controls(db,[address]);
    const sync=new WalletSync(db,new CoinGecko({apiKey:"test",fetchImpl:async()=>{throw Error();}}),{info(){},warn(){},error(){}},async()=>{});
    app=await buildApp({db,config,sync,controls});
    owner=String((await login(keys)).headers["set-cookie"]).split(";")[0]!;
    guest=String((await login(nacl.sign.keyPair())).headers["set-cookie"]).split(";")[0]!;
  });
  afterAll(async()=>{await app?.close();await db?.end();});
  const get=(cookie:string,url="/api/management")=>app.inject({url,headers:{cookie}});
  const change=(cookie:string,service:string,pause:boolean,revision:number,site=origin)=>app.inject({method:"PUT",url:"/api/management",headers:{cookie,origin:site},payload:{service,pause,revision}});
  it("excludes the owner and denies judges, guests and cross-site writes",async()=>{
    expect((await get(owner)).json()).toMatchObject({verified:true,stats:{accounts:1,new_week:1,recent:1,day:1,week:1}});
    expect((await get(guest)).statusCode).toBe(403);
    const judge=await app.inject({method:"POST",url:"/api/auth/judge",payload:{code:"test-judge-123456"}});
    expect((await get(String(judge.headers["set-cookie"]).split(";")[0]!)).statusCode).toBe(403);
    expect((await change(guest,"site",true,0)).statusCode).toBe(403);
    expect((await change(owner,"site",true,0,"https://other.test")).statusCode).toBe(403);
    expect((await change(owner,"bad",true,0)).statusCode).toBe(400);
  });
  it("keeps individual pauses through maintenance, restarts and stale writes",async()=>{
    expect((await change(owner,"explore",true,0)).statusCode).toBe(200);
    expect(controls.paused("explore")).toBe(true);
    expect((await get(guest,"/api/me")).statusCode).toBe(200);
    expect((await change(owner,"site",true,0)).statusCode).toBe(409);
    expect((await change(owner,"site",true,1)).statusCode).toBe(200);
    const copy=new Controls(db,[address]); await copy.refresh();
    expect(copy.paused("site")).toBe(true);
    expect((await get(guest,"/")).statusCode).toBe(503);
    expect((await app.inject({url:"/api/me",method:"DELETE",headers:{cookie:owner},payload:{confirm:"DELETE"}})).statusCode).toBe(409);
    expect((await get(guest,"/api/me")).statusCode).toBe(503);
    expect((await login(nacl.sign.keyPair())).statusCode).toBe(503);
    expect((await get("","/healthz")).statusCode).toBe(200);
    expect((await get("","/manage")).statusCode).toBe(200);
    owner=String((await login(keys)).headers["set-cookie"]).split(";")[0]!;
    expect((await change(owner,"site",false,2)).json().paused).toEqual(["explore"]);
    expect((await get(guest,"/")).statusCode).toBe(200);
    await db.query("UPDATE device_sessions SET created_at=now()-interval '6 minutes'");
    expect((await change(owner,"explore",false,3)).statusCode).toBe(403);
  });
});
