import type { FastifyInstance, FastifyRequest } from "fastify";
import {z} from "zod";
import type {Db} from "./db/pool.js";
import type {installDevices} from "./auth/devices.js";

const names = ["site","explore","trends","copy","evm","perps","predictions","nft","phoenix","alerts"] as const;
type Service = typeof names[number];
type State = {revision:number;paused:Service[];changed_at:Date|null};
const change=z.object({service:z.enum(names),pause:z.boolean(),revision:z.number().int().nonnegative()}).strict();
const adminWallet = "((network='solana' AND address=ANY($1)) OR (network='evm' AND lower(address)=ANY($1)))";

export class Controls {
  private state:State={revision:0,paused:[],changed_at:null};
  private listeners=new Set<()=>void>();
  constructor(private db:Db,readonly addresses:string[]){}
  onChange(fn:()=>void){this.listeners.add(fn);}
  paused(service:Service){return this.state.paused.includes(service);}
  private apply(next:State){
    if(next.revision<=this.state.revision)return;
    this.state=next;
    for(const fn of this.listeners)fn();
  }
  async refresh(){
    const result=await this.db.query<State>("SELECT * FROM site_controls");
    this.apply(result.rows[0]!);
  }
  async owner(uid:number|null){
    if(!uid||!this.addresses.length)return false;
    return !!(await this.db.query("SELECT 1 FROM wallets WHERE "+adminWallet+" AND user_id=$2",[this.addresses,uid])).rowCount;
  }
  routes(app:FastifyInstance,d:ReturnType<typeof installDevices>,demo:number,origin:string){
    const allowed=async(req:FastifyRequest)=>d.judgeId(req)==null && this.owner(d.userId(req));
    const recovery=new Set(["/api/auth/nonce","/api/auth/verify","/api/auth/evm/nonce","/api/auth/evm/verify","/api/auth/logout"]);
    app.addHook("preHandler",async(req,reply)=>{
      if(!this.paused("site"))return;
      const path=req.routeOptions.url||"";
      if(path==="/"||path==="/judge"||path==="/setup"){
        return reply.code(503).header("cache-control","no-store").type("text/html").send('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Maces</title><main style="font:1rem system-ui;margin:15vh auto;max-width:28rem;padding:1rem"><h1>Maces</h1><p>We are taking a short break. Please check back later.</p></main>');
      }
      if(!path.startsWith("/api/")||recovery.has(path)||path.startsWith("/api/auth/mobile/"))return;
      if(await allowed(req)){
        if(req.method==="DELETE"&&(path==="/api/me"||path==="/api/wallets/:id"))
          return reply.code(409).send({error:"Reopen the site before removing your owner access."});
        return;
      }
      return reply.code(503).header("cache-control","no-store").send({maintenance:true,error:"Maces is temporarily paused."});
    });
    app.get("/api/management",async(req,reply)=>{
      if(!await allowed(req))return reply.code(403).send({error:"Owner access required."});
      await this.refresh();
      const {rows}=await this.db.query(`SELECT count(*)::int AS accounts,
        count(*) FILTER(WHERE created_at>=now()-interval '24 hours')::int AS new_day,
        count(*) FILTER(WHERE created_at>=now()-interval '7 days')::int AS new_week,
        count(*) FILTER(WHERE last_app_visit>=now()-interval '15 minutes')::int AS recent,
        count(*) FILTER(WHERE last_app_visit>=now()-interval '24 hours')::int AS day,
        count(*) FILTER(WHERE last_app_visit>=now()-interval '7 days')::int AS week,
        max(last_app_visit) AS latest FROM users
        WHERE id<>$2 AND id NOT IN (SELECT user_id FROM wallets WHERE ${adminWallet})`,[this.addresses,demo]);
      return {...this.state,stats:rows[0],verified:d.recent(req)&&this.addresses.includes(d.signer(req)??"")};
    });
    app.put("/api/management",async(req,reply)=>{
      if(req.headers.origin!==origin||!await allowed(req)||!d.recent(req)||!this.addresses.includes(d.signer(req)??""))
        return reply.code(403).send({error:"Sign in with the owner wallet again."});
      const parsed=change.safeParse(req.body);
      if(!parsed.success)return reply.code(400).send({error:"Check the service."});
      const {service,pause,revision}=parsed.data;
      const {rows}=await this.db.query<State>(`UPDATE site_controls SET
        paused=CASE WHEN $2 THEN array_append(array_remove(paused,$1),$1) ELSE array_remove(paused,$1) END,
        revision=revision+1,changed_at=now() WHERE revision=$3 RETURNING *`,[service,pause,revision]);
      if(!rows[0])return reply.code(409).send({error:"Settings changed. Refresh and try again."});
      this.apply(rows[0]);
      return this.state;
    });
  }
}
