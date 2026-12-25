import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AlertService } from "./alerts/service.js";
import { buildApp } from "./app.js";
import { CallService } from "./calls/service.js";
import * as store from "./chats/store.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { MarketService } from "./market/service.js";
import { WalletSync } from "./trades/sync.js";

// Workspace routes end to end: market drawer, price levels, pinned calls, chat activity.
// Real Postgres, fake CoinGecko, no WhatsApp. All names, prices and amounts are test values.
const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
const quiet = { info: () => {}, warn: () => {}, error: () => {} };

const SOL = "So11111111111111111111111111111111111111112";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const FAKE_BONK = "FakeBonk1111111111111111111111111111111111";
const REAL_WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const COPY_WIF = "CopyWif111111111111111111111111111111111111";
const FAKE_SOL = "EPPiFakeSo1111111111111111111111111111SEnj";
const SOL_SWAP = "HDa3SwapSo1111111111111111111111111111114gnF";
const POOL = "5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9";
const GROUP = "120363000000000009@g.us";
const ADA = { pn: "2340002@s.whatsapp.net", lid: "9002@lid" };
const TOBI = { pn: "2340003@s.whatsapp.net", lid: "9003@lid" };

run("workspace", () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let alerts: AlertService;
  let bonkPrice = "0.00002";
  const hits: string[] = [];
  const cookies: Record<string, string> = {};
  const uids: Record<string, number> = {};
  const wallets: Record<string, number> = {};
  let convoId = 0;

  const fakeCg = (async (input: URL | string) => {
    const u = new URL(String(input));
    hits.push(u.pathname);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    const p = u.pathname;
    if (p.endsWith("/search/pools") && String(input).includes("query=solana")) {
      // Real SOL's pools are named by ticker, so a name search returns look-alikes only.
      const pool = (addr: string, base: string, reserve: string) =>
        ({ attributes: { address: addr, name: "x", reserve_in_usd: reserve, volume_usd: { h24: "1" } }, relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${REAL_WIF}` } } } });
      return json({
        data: [pool("S1", FAKE_SOL, "2574995996"), pool("S2", SOL_SWAP, "114253")],
        included: [
          { id: `solana_${FAKE_SOL}`, type: "token", attributes: { address: FAKE_SOL, name: "Solana", symbol: "SOL", coingecko_coin_id: null } },
          { id: `solana_${SOL_SWAP}`, type: "token", attributes: { address: SOL_SWAP, name: "Solana Swap", symbol: "SOS", coingecko_coin_id: "solana-swap" } },
        ],
      });
    }
    if (p.endsWith(`/tokens/${SOL}/info`)) return json({ data: { attributes: { address: SOL, name: "Wrapped SOL", symbol: "SOL", mint_authority: "no", freeze_authority: "no" } } });
    if (p.endsWith(`/tokens/${SOL}`)) return json({ data: { attributes: { address: SOL, name: "Wrapped SOL", symbol: "SOL", price_usd: "140", total_reserve_in_usd: "900000000", coingecko_coin_id: "solana" } }, included: [] });
    if (p.endsWith("/search/pools") && String(input).includes("query=wif")) {
      // A deep copy with no CoinGecko listing, and the real (listed) token with less liquidity.
      const pool = (addr: string, base: string, reserve: string) =>
        ({ attributes: { address: addr, name: "x", reserve_in_usd: reserve, volume_usd: { h24: "1" } }, relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${SOL}` } } } });
      return json({
        data: [pool("W1", COPY_WIF, "5000000"), pool("W2", REAL_WIF, "20000")],
        included: [
          { id: `solana_${COPY_WIF}`, type: "token", attributes: { address: COPY_WIF, name: "dogwifhat", symbol: "WIF", coingecko_coin_id: null } },
          { id: `solana_${REAL_WIF}`, type: "token", attributes: { address: REAL_WIF, name: "dogwifhat", symbol: "WIF", coingecko_coin_id: "dogwifcoin" } },
          { id: `solana_${SOL}`, type: "token", attributes: { address: SOL, name: "Wrapped SOL", symbol: "SOL" } },
        ],
      });
    }
    if (p.includes("/tokens/multi/")) {
      // Watchlist: BONK is the base of its top pool; SOL is the quote side, so its pool numbers aren't its own.
      return json({ data: [
        { attributes: { address: BONK, name: "Bonk", symbol: "BONK", price_usd: "0.00002", total_reserve_in_usd: "1225640.4", volume_usd: { h24: "5000000" }, fdv_usd: "1500000000" }, relationships: { top_pools: { data: [{ id: "solana_WP1" }] } } },
        { attributes: { address: SOL, name: "Wrapped SOL", symbol: "SOL", price_usd: "140", total_reserve_in_usd: "900000000" }, relationships: { top_pools: { data: [{ id: "solana_WP2" }] } } },
      ], included: [
        { id: "solana_WP1", type: "pool", attributes: { address: "WP1", pool_created_at: "2023-01-01T00:00:00Z", price_change_percentage: { m5: "0.1", h1: "1.5", h6: "-2", h24: "4.2" }, transactions: { h24: { buys: 900, sells: 700 } } }, relationships: { base_token: { data: { id: `solana_${BONK}` } } } },
        { id: "solana_WP2", type: "pool", attributes: { address: "WP2", price_change_percentage: { h24: "9" } }, relationships: { base_token: { data: { id: "solana_OTHER" } } } },
      ] });
    }
    if (p.endsWith("/pools/megafilter")) {
      const q = new URL(String(input)).searchParams;
      const mp = (addr: string, base: string, quote: string, reserve: string) => ({ attributes: { address: addr, pool_created_at: new Date().toISOString(), reserve_in_usd: reserve,
        base_token_price_usd: "0.002", price_change_percentage: { h1: "8.1" }, volume_usd: { h1: "500", h24: "9000" }, transactions: { h1: { buys: 5, sells: 3 } } },
        relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${quote}` } } } });
      const data = [mp("MF1", BONK, SOL, "90000"), mp("MF2", FAKE_BONK, SOL, "800")];
      return json({ data, included: [] , sortSeen: q.get("sort") });
    }
    if (p.endsWith("/new_pools")) {
      // One new token paired with SOL, written quote-first, and one SOL/USDC pool that isn't a new token.
      const np = (addr: string, base: string, quote: string) => ({ attributes: { address: addr, pool_created_at: new Date().toISOString(), reserve_in_usd: "4200.5",
        volume_usd: { h1: "900" }, price_change_percentage: { h1: "12.5" }, transactions: { h1: { buys: 7, sells: 2 } } },
        relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${quote}` } } } });
      return json({ data: [np("NP1", SOL, FAKE_BONK), np("NP2", SOL, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")],
        included: [{ id: `solana_${FAKE_BONK}`, type: "token", attributes: { address: FAKE_BONK, name: "Sample New", symbol: "NEWT" } }] });
    }
    if (p.endsWith("/search/pools")) {
      const pool = (addr: string, base: string, quote: string, reserve: string) =>
        ({ attributes: { address: addr, name: "x", reserve_in_usd: reserve, volume_usd: { h24: "100" } }, relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${quote}` } } } });
      return json({
        data: [pool(POOL, BONK, SOL, "1000000"), pool("P2", FAKE_BONK, SOL, "900"), pool("P3", BONK, SOL, "50000")],
        included: [
          { id: `solana_${BONK}`, type: "token", attributes: { address: BONK, name: "Bonk", symbol: "Bonk" } },
          { id: `solana_${FAKE_BONK}`, type: "token", attributes: { address: FAKE_BONK, name: "Bonk Inu", symbol: "BONK" } },
          { id: `solana_${SOL}`, type: "token", attributes: { address: SOL, name: "Wrapped SOL", symbol: "SOL" } },
        ],
      });
    }
    if (p.endsWith(`/tokens/${BONK}/info`)) {
      return json({ data: { attributes: { address: BONK, name: "Bonk", symbol: "Bonk", twitter_handle:"samplecoin", gt_score: 88, holders: { count: 900000, distribution_percentage: { top_10: "30" } }, mint_authority: "no", freeze_authority: "no", is_honeypot: "no" } } });
    }
    if (p.endsWith(`/tokens/${BONK}`)) {
      return json({
        data: { attributes: { address: BONK, name: "Bonk", symbol: "Bonk", price_usd: bonkPrice, total_reserve_in_usd: "1225640.4", volume_usd: { h24: "1319512.7" } } },
        included: [{ type: "pool", attributes: { address: POOL, reserve_in_usd: "1000000", price_change_percentage: { h24: "-16.87" } }, relationships: { base_token: { data: { id: `solana_${BONK}` } } } }],
      });
    }
    if (p.includes("/eth/token_price/")) return json({ data: { attributes: { token_prices: { ["0x"+"a".repeat(40)]: "1" } } } });
    if (p.includes("/token_price/")) return json({ data: { attributes: { token_prices: { [BONK]: bonkPrice }, total_reserve_in_usd: { [BONK]: "1225640" } } } });
    if (p.endsWith("/ohlcv/day")) return json({ data: { attributes: { ohlcv_list: [[1800000000, 1, 2, 1, Number(u.searchParams.get("limit")), 10]] } } });
    if (p.includes(`/pools/${POOL}/ohlcv/minute`)) return json({ data: { attributes: { ohlcv_list: [[1800000060, 2, 3, 1, 2.5, 10], [1800000000, 1, 2, 1, 2, 10]] } } });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  async function signIn(name: string) {
    const kp = nacl.sign.keyPair();
    const address = bs58.encode(kp.publicKey);
    const n = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address } })).json();
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(n.message), kp.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address, nonce: n.nonce, signature } });
    cookies[name] = String(v.headers["set-cookie"]).split(";")[0]!;
    uids[name] = v.json().userId;
    wallets[name] = (await db.query("SELECT id::int AS id FROM wallets WHERE address = $1", [address])).rows[0].id;
  }
  const req = (who: string, method: "GET" | "POST" | "DELETE", u: string, payload?: object) =>
    app.inject({ method, url: u, headers: { cookie: cookies[who]! }, payload });

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
    const config = loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" });
    const cg = new CoinGecko({ apiKey: "test", fetchImpl: fakeCg, sleep: async () => {} });
    const sync = new WalletSync(db, cg, quiet, async () => {});
    const calls = new CallService(db, cg, quiet);
    alerts = new AlertService(db, cg, sync, null, quiet);
    app = await buildApp({ config, db, sync, calls, alerts, market: new MarketService(db, cg, sync) });
    await signIn("Ada");
    await signIn("Tobi");
    await store.saveIdentity(db, uids.Ada!, ADA, "Ada");
    await store.saveIdentity(db, uids.Tobi!, TOBI, "Tobi");
    convoId = await store.upsertConversation(db, { externalId: GROUP, kind: "group", title: "Workspace test", memberCount: 2 });
    await store.replaceMembers(db, convoId, [
      { ids: ADA, key: ADA.pn, name: "Ada", isAdmin: true },
      { ids: TOBI, key: TOBI.pn, name: "Tobi", isAdmin: false },
    ]);
    await store.follow(db, uids.Ada!, convoId);
    await store.follow(db, uids.Tobi!, convoId);
  });
  it("draws a called coin from the call only, with the price now, and only when signed in", async () => {
    const path = (since: number, extra = "&card=1") => `/api/market/tokens/${BONK}/spark?since=${encodeURIComponent(new Date(since).toISOString())}${extra}`;
    const now = Date.now(), fresh = await req("Ada", "GET", path(now - 60_000));
    expect(fresh.statusCode).toBe(200);
    expect(Number(fresh.json().price)).toBeGreaterThan(0);
    // The sample candles are not from after the call, or are whole and in order: never padded from before it.
    const all = (await req("Ada", "GET", path(now - 60_000, ""))).json().closes;
    expect(fresh.json().closes.length).toBeLessThanOrEqual(all.length);
    expect((await req("Ada", "GET", `/api/market/tokens/${BONK}/spark?card=1&since=never`)).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: path(now) })).statusCode).toBe(401);
  });
  it("restricts confirmation, separates prices and settings, never backdates or sends EVM calls to Solana",async()=>{
    const {ingest,refreshEvm}=await import("./calls/evm.js");
    const a="0x"+"a".repeat(40);
    const m={conversationId:convoId,waId:"chain-test",sender:ADA,senderName:"Ada",sentAt:new Date(),body:a,kind:"text" as const};
    const prior={...m,waId:"chain-old",sentAt:new Date(Date.now()-3600000)};
    await ingest(db,{...prior,id:(await store.saveMessage(db,prior))!});
    const id=(await store.saveMessage(db,m))!;
    const url="/api/chains/calls?chat="+convoId;
    const read=async(who:string)=>(await req(who,"GET",url)).json().calls;
    const real=global.fetch;
    let value=2;
    global.fetch=async input=>Response.json(["base","bsc"].map(chainId=>({chainId,baseToken:{address:a,symbol:"TEST"},priceUsd:chainId==="base"?value:7,liquidity:{usd:100000}})));
    try{
      await ingest(db,{...m,id});
      expect(await read("Tobi")).toHaveLength(1);
      expect((await read("Tobi"))[0].reference).toBeNull();
      const reference=(await read("Ada"))[0].reference;
      expect(reference).toBeTruthy();
      const r={...m,id,body:"Base · Maces "+reference};
      await ingest(db,{...r,sender:TOBI});
      expect((await read("Ada"))[0].network).toBeNull();
      await ingest(db,{...r,body:"Base",replyKey:m.waId});
      await ingest(db,{...r,body:"BNB · Maces "+reference});
      const c=(await read("Ada"))[0];
      expect(c).toMatchObject({entry:2,network:"base"});
      expect(Date.parse(c.priced_at)).toBeGreaterThan(m.sentAt.getTime());
      const b={...m,waId:"chain-2",body:"BNB "+a};
      const mid=(await store.saveMessage(db,b))!;
      await ingest(db,{...b,id:mid});await ingest(db,{...b,id:mid});
      expect((await read("Ada")).map((v:any)=>v.entry).sort()).toEqual([2,7]);
      expect((await db.query("SELECT * FROM calls WHERE token_address=$1",[a])).rowCount).toBe(0);
      // One ranking: a Solana call and calls on two other chains by the same person make one score.
      await db.query(`INSERT INTO calls (conversation_id,caller_pn,caller_name,token_address,symbol,called_at,price_at_call_usd,price_at_unpin_usd,unpinned_at,risk_level_at_call,risk_reasons_at_call)
        VALUES ($1,$2,'Ada','mixed-test','MIX',now(),1,1.3,now(),'ok','[]')`,[convoId,ADA.pn]);
      await db.query("UPDATE evm_quotes SET price=price*1.6");
      const board=async(who:string,qs="")=>(await req(who,"GET","/api/conversations/"+convoId+"/scoreboard"+qs)).json().callers;
      const mixed=await board("Tobi");
      expect(mixed).toHaveLength(1);
      expect(mixed[0]).toMatchObject({calls:3,avgPct:"50.0"});
      expect((await board("Tobi","?network=bsc"))[0]).toMatchObject({calls:1,avgPct:"60.0"});
      // What a viewer switches off for themselves never changes the score.
      await req("Tobi","POST","/api/chains",{networks:["solana"]});
      expect((await board("Tobi"))[0].avgPct).toBe("50.0");
      await db.query("DELETE FROM chain_preferences");
      const past=(await req("Ada","GET","/api/me/call-history?who=mine")).json().calls;
      expect(past.map((x:any)=>x.network??"solana").sort()).toEqual(["base","bsc","solana"]);
      await db.query("DELETE FROM calls WHERE token_address='mixed-test';UPDATE evm_quotes SET price=price/1.6");
      const action={id:c.id,chat:convoId,threshold:10};
      expect((await req("Ada","POST","/api/chains/action",action)).statusCode).toBe(200);
      await req("Ada","POST","/api/chains",{networks:["solana"]});
      expect(await read("Ada")).toEqual([]);
      expect(await read("Tobi")).toHaveLength(2);
      value=4;
      await db.query("UPDATE evm_quotes SET observed=now()-interval '2 minutes'");
      const got:string[]=[];
      await refreshEvm(db,async(_,token)=>{got.push(token)});
      expect(got).toEqual(["base:"+a]);
      expect((await read("Tobi")).find((x:any)=>x.id===c.id).entry).toBe(2);
    }finally{
      global.fetch=real;
      await db.query("DELETE FROM chain_preferences;DELETE FROM evm_calls;DELETE FROM evm_quotes;DELETE FROM messages WHERE wa_id IN ('chain-test','chain-2','chain-old')");
    }
  });
  it("pins a call on another chain like on Solana: side, note, end and plan kept, silent, only yours to unpin", async () => {
    const { evmCalls } = await import("./calls/evm.js");
    const a = "0x" + "d".repeat(40), path = `/api/conversations/${convoId}/calls`, real = global.fetch, heard: any[] = [];
    const hear = (c: any) => heard.push(c);
    let value: number | null = 2;
    global.fetch = async () => Response.json(value == null ? [] : [{ chainId: "base", baseToken: { address: a, symbol: "PINME" }, priceUsd: value, liquidity: { usd: 100000 } }]);
    const read = async (who: string, all = false) => (await req(who, "GET", "/api/chains/calls" + (all ? "" : "?chat=" + convoId))).json().calls;
    const said = async () => (await db.query("SELECT count(*)::int AS n FROM messages")).rows[0].n;
    const body = { tokenAddress: a.toUpperCase().replace("0X", "0x"), network: "base", direction: "short", note: "Too fast", expiresInHours: 24, plan: { buys: [{ at: 0, part: 100 }], sells: [{ up: 50, part: 100 }], stops: [] } };
    evmCalls.on("call", hear);
    try {
      const before = await said();
      expect((await req("Ada", "POST", path, { ...body, network: "solana" })).statusCode).toBe(400);
      expect((await req("Ada", "POST", path, { ...body, tokenAddress: BONK })).statusCode).toBe(400);
      expect((await req("Ada", "POST", "/api/conversations/999999/calls", body)).statusCode).toBe(404);
      const made = await req("Ada", "POST", path, body);
      expect(made.statusCode).toBe(200);
      const id = made.json().call.id;
      expect(await said()).toBe(before);
      expect(heard).toHaveLength(1);
      expect(heard[0]).toMatchObject({ direction: "short", network: "base" });
      const c = (await read("Tobi")).find((x: any) => x.id === id);
      expect(c).toMatchObject({ address: a, entry: 2, direction: "short", note: "Too fast", mine: false, mid: null, plan: { sells: [{ up: 50, part: 100 }] } });
      expect(c.caller).not.toBe("You");
      expect(Math.round((Date.parse(c.expires_at) - Date.parse(c.posted_at)) / 3600_000)).toBe(24);
      expect((await read("Ada", true)).find((x: any) => x.id === id)).toMatchObject({ mine: true, caller: "You", chat: convoId });
      // A short gains when the price falls.
      await db.query("UPDATE evm_quotes SET price = 1, observed = now() WHERE address = $1", [a]);
      const board = (await req("Tobi", "GET", `/api/conversations/${convoId}/scoreboard?network=base`)).json().callers;
      expect(board[0]).toMatchObject({ calls: 1, avgPct: "50.0" });
      expect((await req("Tobi", "DELETE", "/api/chains/calls/" + id)).statusCode).toBe(404);
      expect((await req("Ada", "DELETE", "/api/chains/calls/" + id)).statusCode).toBe(200);
      expect((await read("Tobi")).some((x: any) => x.id === id)).toBe(false);
      // The result stays as it was when the call ended.
      await db.query("UPDATE evm_quotes SET price = 50 WHERE address = $1", [a]);
      expect((await req("Ada", "GET", "/api/me/call-history?who=mine")).json().calls.find((x: any) => x.id === "evm-" + id)).toMatchObject({ direction: "short", priceNowUsd: "1", endedAt: expect.any(String) });
      const next = (await req("Ada", "POST", path, { tokenAddress: a, network: "base", direction: "buy" })).json().call.id;
      await db.query("UPDATE evm_calls SET expires_at = now() - interval '1 minute' WHERE id = $1", [next]);
      expect((await read("Ada")).some((x: any) => x.id === next)).toBe(false);
      await req("Ada", "POST", path, { tokenAddress: a, network: "base", direction: "buy" });
      expect((await req("Ada", "POST", "/api/calls/unpin-mine", { conversationId: convoId })).json().unpinned).toBeGreaterThan(0);
      expect((await read("Ada")).some((x: any) => x.address === a)).toBe(false);
      value = null;
      expect((await req("Ada", "POST", path, { ...body, tokenAddress: "0x" + "e".repeat(40) })).statusCode).toBe(404);
      await db.query("UPDATE evm_calls SET posted_at = now() WHERE address = $1", [a]);
      await db.query("INSERT INTO evm_calls (conversation_id, address, network, reference, posted_at, pinned_by) SELECT $1, $2, 'base', 'limit-' || g, now(), $3 FROM generate_series(1, 10) g", [convoId, a, uids.Ada]);
      expect((await req("Ada", "POST", path, body)).statusCode).toBe(429);
    } finally {
      global.fetch = real; evmCalls.off("call", hear);
      await db.query("DELETE FROM evm_calls; DELETE FROM evm_quotes");
    }
  });
  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  it("shares paid card reactions only with payment participants and lets them replace or remove theirs", async () => {
    await signIn("Mira");
    await store.follow(db, uids.Mira!, convoId);
    const { rows } = await db.query<{ id: number; status: string }>(
      `INSERT INTO payments (kind, conversation_id, from_user_id, to_user_id, mint, decimals, amount, status)
       VALUES ('request', $1, $2, $3, $4, 9, '10000000', 'paid'),
              ('send', $1, $2, $3, $4, 9, '10000000', 'cancelled') RETURNING id::int, status`,
      [convoId, uids.Ada, uids.Tobi, SOL],
    );
    const paid = rows.find((row) => row.status === "paid")!.id;
    const cancelled = rows.find((row) => row.status === "cancelled")!.id;
    const reaction = (who: string, emoji: string, id = paid) => req(who, "POST", `/api/pay/${id}/react`, { emoji });
    const read = async (who: string) =>
      (await req(who, "GET", `/api/pay?conversationId=${convoId}`)).json().payments.find((p: { id: number }) => p.id === paid).reactions;

    expect((await reaction("Ada", "👍", cancelled)).statusCode).toBe(404);
    expect((await reaction("Mira", "👍")).statusCode).toBe(404);
    expect((await reaction("Ada", "👍")).statusCode).toBe(200);
    expect((await reaction("Tobi", "👍")).statusCode).toBe(200);
    expect(await read("Ada")).toMatchObject([{ e: "👍", n: 2, mine: true }]);
    expect(await read("Mira")).toEqual([]);
    expect((await reaction("Ada", "🔥")).statusCode).toBe(200);
    expect(await read("Tobi")).toEqual(expect.arrayContaining([
      expect.objectContaining({ e: "👍", n: 1, mine: true }),
      expect.objectContaining({ e: "🔥", n: 1, mine: false }),
    ]));
    expect((await reaction("Ada", "")).statusCode).toBe(200);
    expect(await read("Ada")).toMatchObject([{ e: "👍", n: 1, mine: false }]);

    await db.query("DELETE FROM payments WHERE id = ANY($1)", [[paid, cancelled]]);
    await db.query("DELETE FROM users WHERE id = $1", [uids.Mira]);
  });

  it("serves the workspace page with a strict script policy", async () => {
    const r = await app.inject({ method: "GET", url: "/" });
    expect(r.statusCode).toBe(200);
    // app.js carries a content stamp, so phones keep it until a deploy changes it
    const v = /src="\/assets\/app\.js\?v=([0-9a-f]{12})"/.exec(r.body)?.[1];
    expect(v).toBeTruthy();
    const js = await app.inject({ method: "GET", url: "/assets/app.js?v=" + v });
    expect(js.headers["cache-control"]).toContain("immutable");
    expect((await app.inject({ method: "GET", url: "/sw.js" })).body).toContain("/assets/app.js?v=" + v);
    expect(String(r.headers["content-security-policy"])).toContain("script-src 'self';");
    expect((await app.inject({ method: "GET", url: "/assets/app.js" })).headers["content-type"]).toContain("javascript");
    expect((await app.inject({ method: "GET", url: "/setup" })).statusCode).toBe(302);
  });

  it("can be installed as an app: manifest, service worker and icons", async () => {
    const m = await app.inject({ method: "GET", url: "/manifest.webmanifest" });
    expect(m.statusCode).toBe(200);
    expect(m.json().display).toBe("standalone");
    const sw = await app.inject({ method: "GET", url: "/sw.js" });
    expect(sw.headers["content-type"]).toContain("javascript");
    expect((await app.inject({ method: "GET", url: "/assets/img/icon-512.png" })).headers["content-type"]).toBe("image/png");
  });

  it("search shows verified (CoinGecko-listed) tokens first, even with less liquidity", async () => {
    const ex = (await req("Ada", "GET", "/api/market/explore?tab=gainers&w=1h")).json();
    expect(ex).toMatchObject({ tab: "gainers", w: "1h" });
    expect(ex.rows.map((r: { address: string }) => r.address)).toEqual([BONK, FAKE_BONK]);
    expect(ex.rows[0]).toMatchObject({ changePct: "8.1", liquidityUsd: "90000", buys: 5, sells: 3, volumeUsd: "500" });
    expect(hits.some((h) => h.endsWith("/pools/megafilter"))).toBe(true);
    const watch = (await req("Ada", "GET", `/api/market/watch?a=${BONK},${SOL},not-an-address`)).json().rows;
    expect(watch).toHaveLength(2);
    expect(watch.find((r: { address: string }) => r.address === BONK)).toMatchObject({ pool: "WP1", ch5m: "0.1", ch1h: "1.5", ch6h: "-2", ch24h: "4.2", liquidityUsd: "1225640", vol24hUsd: "5000000", buys24h: 900, sells24h: 700 });
    expect(watch.find((r: { address: string }) => r.address === SOL)).toMatchObject({ ch24h: null, buys24h: null });
    expect((await req("Ada", "GET", "/api/market/watch?a=" + Array(31).fill(BONK).join(","))).statusCode).toBe(400);
    const pics = (await req("Ada", "GET", `/api/market/pictures?a=${BONK},not-an-address,evil:0x1`)).json().pictures;
    expect(Object.keys(pics)).toEqual([BONK]);
    expect((await req("Ada", "GET", "/api/market/pictures?a=" + Array(31).fill(BONK).join(","))).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/market/pictures?a=" + BONK })).statusCode).toBe(401);
    const radar = (await req("Ada", "GET", "/api/market/new-pools")).json().pools;
    expect(radar).toHaveLength(1);
    expect(radar[0]).toMatchObject({ address: FAKE_BONK, symbol: "NEWT", liquidityUsd: "4201", buys1h: 7, sells1h: 2 });
    const r = (await req("Ada", "GET", "/api/market/search?q=wif")).json();
    expect(r.results.map((x: any) => [x.address, x.verified, x.possibleCopy])).toEqual([[REAL_WIF, true, false], [COPY_WIF, false, true]]);
  });

  it("a name search for a major coin puts the real contract first and flags the look-alike", async () => {
    const r = (await req("Ada", "GET", "/api/market/search?q=solana")).json().results;
    expect(r[0]).toMatchObject({ address: SOL, verified: true, possibleCopy: false });
    expect(r.find((x: { address: string }) => x.address === FAKE_SOL)).toMatchObject({ verified: false, possibleCopy: true });
    expect(r.findIndex((x: { address: string }) => x.address === SOL_SWAP)).toBeGreaterThan(0);
  });

  it("search groups pools by token, ranks by liquidity and flags a copied ticker", async () => {
    const r = (await req("Ada", "GET", "/api/market/search?q=bonk")).json();
    expect(r.results.map((x: any) => x.address)).toEqual([BONK, FAKE_BONK]);
    expect(r.results[0]).toMatchObject({ liquidityUsd: "1050000", possibleCopy: false });
    expect(r.results[1].possibleCopy).toBe(true);
    const before = hits.length;
    await req("Tobi", "GET", "/api/market/search?q=BONK"); // same query from someone else: cached
    expect(hits.length).toBe(before);
  });

  it("token detail has price, 24h change, liquidity and every risk check", async () => {
    const t = (await req("Ada", "GET", `/api/market/tokens/${BONK}`)).json().token;
    expect(t).toMatchObject({ symbol: "Bonk", priceUsd: "0.00002", change24hPct: "-16.87", liquidityUsd: "1225640", holders: 900000, gtScore: 88, chartPool: POOL });
    expect(t.risk.checks.length).toBeGreaterThan(3);
    const c = (await req("Ada", "GET", `/api/market/tokens/${BONK}/candles?pool=${POOL}&frame=1h`)).json().candles;
    expect(c.map((x: any) => x.t)).toEqual([1800000000, 1800000060]); // oldest first
    for (const [frame, limit] of [["1m", 31], ["1y", 365]]) {
      const url = "/api/market/tokens/" + BONK + "/candles?pool=" + POOL + "&frame=" + frame;
      expect((await req("Ada", "GET", url)).json().candles[0].c).toBe(limit);
    }
    expect((await req("Ada", "GET", "/api/market/tokens/not-an-address")).statusCode).toBe(400);
  });

  it("keeps project links separate from wallet data and preserves the trace endpoint", async () => {
    const root = "/api/market/tokens/" + BONK;
    expect((await app.inject({method:"GET",url:root+"/socials"})).statusCode).toBe(401);
    await req("Ada","GET",root);
    const result = await req("Ada","GET",root+"/socials");
    expect(result.json()).toMatchObject({profile:null,source:"CoinGecko",project:[{url:"https://x.com/samplecoin"}]});
    expect((await req("Ada","GET","/api/market/tokens/bad/trace")).statusCode).toBe(400);
  });

  it("keeps plan alerts private and separates identical addresses by chain", async () => {
    const set = (net:string, chat:number|null=null) => req("Ada","POST","/api/price-alerts",{tokenAddress:net+":0x"+"a".repeat(40),targetUsd:"2",direction:"below",conversationId:chat});
    expect((await set("ethereum",convoId)).statusCode).toBe(400);
    expect((await set("unknown")).statusCode).toBe(400);
    for(const n of ["ethereum","base","bsc"]) expect((await set(n)).statusCode).toBe(200);
    expect(await alerts.runOnce()).toBe(1);
    expect(await alerts.runOnce()).toBe(0);
    const list = (await req("Ada","GET","/api/price-alerts")).json().alerts;
    expect(list.filter((x:any)=>x.crossedAt).map((x:any)=>x.tokenAddress)).toEqual(["ethereum:0x"+"a".repeat(40)]);
    expect((await req("Tobi","GET","/api/price-alerts")).json().alerts).toEqual([]);
    for (const t of list) await req("Ada","DELETE","/api/price-alerts/"+t.id);
    await db.query("DELETE FROM alerts WHERE user_id=$1 AND token_address=$2",[uids.Ada,"ethereum:0x"+"a".repeat(40)]);
  });

  it("a price level shows as getting close, then fires once when crossed", async () => {
    const add = await req("Ada", "POST", "/api/price-alerts", { tokenAddress: BONK, direction: "below", targetUsd: "0.000019", conversationId: convoId });
    expect(add.statusCode).toBe(200);
    let list = (await req("Tobi", "GET", `/api/price-alerts?conversationId=${convoId}`)).json().alerts;
    expect(list[0]).toMatchObject({ isYours: false, setBy: "Ada", shared: true, state: "close", awayPct: "5" });

    bonkPrice = "0.000018";
    expect(await alerts.runOnce()).toBe(1);
    expect(await alerts.runOnce()).toBe(0); // only once
    const sent = (await db.query("SELECT kind, delivery, body FROM alerts WHERE user_id = $1", [uids.Ada])).rows;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: "price_target", delivery: "not_linked" });
    expect(sent[0].body).toContain("below your level of $0.000019");
    list = (await req("Ada", "GET", `/api/price-alerts?conversationId=${convoId}`)).json().alerts;
    expect(list[0].state).toBe("crossed");
    // Only the person who set it can remove it.
    expect((await req("Tobi", "DELETE", `/api/price-alerts/${list[0].id}`)).statusCode).toBe(404);
    expect((await req("Ada", "DELETE", `/api/price-alerts/${list[0].id}`)).statusCode).toBe(200);
  });

  it("a pinned call keeps its direction, note, price and risk", async () => {
    const r = await req("Tobi", "POST", `/api/conversations/${convoId}/calls`, { tokenAddress: BONK, direction: "short", note: "test note" });
    expect(r.statusCode).toBe(200);
    const calls = (await req("Ada", "GET", `/api/conversations/${convoId}/calls`)).json().calls;
    expect(calls[0]).toMatchObject({ direction: "short", note: "test note", caller: { name: "Tobi", isYou: false }, priceAtCallUsd: "0.000018", riskAtCall: { level: "ok" } });
  });

  it("chat activity shows a member's trade only once they share with the chat", async () => {
    await db.query(
      `INSERT INTO trades (id, wallet_id, network, tx_hash, block_number, block_time, pool_address, pool_dex, kind, from_token, to_token,
         from_amount, to_amount, price_from_usd, price_to_usd, volume_usd, is_anomalous)
       VALUES ('w1', $1, 'solana', 'tx-w1', 1, now() - interval '1 hour', $2, 'raydium', 'buy', $3, $4, '1', '5000000', '90', '0.000018', '90', false)`,
      [wallets.Tobi, POOL, SOL, BONK],
    );
    expect((await req("Ada", "GET", `/api/conversations/${convoId}/activity`)).json().activity).toEqual([]);
    const own = (await req("Tobi", "GET", `/api/conversations/${convoId}/activity`)).json().activity;
    expect(own[0]).toMatchObject({ isYou: true, side: "bought", token: { address: BONK, symbol: "Bonk" }, amount: "5000000", risk: { level: "ok" } });
    await req("Tobi", "POST", "/api/sharing/decision", { conversationId: convoId, status: "approved" });
    const seen = (await req("Ada", "GET", `/api/conversations/${convoId}/activity`)).json().activity;
    expect(seen[0]).toMatchObject({ who: "Tobi", isYou: false, side: "bought" });
  });

  it("sending a message needs a linked WhatsApp, and only in followed chats", async () => {
    expect((await req("Ada", "POST", `/api/conversations/${convoId}/messages`, { body: "hi" })).statusCode).toBe(409);
    expect((await req("Ada", "POST", "/api/conversations/999999/messages", { body: "hi" })).statusCode).toBe(404);
  });
  it("tells an open tab the moment a followed chat gets a message, and stays quiet for other chats", async () => {
    const base = await app.listen({ port: 0, host: "127.0.0.1" });
    const ctl = new AbortController();
    const res = await fetch(base + "/api/live", { headers: { cookie: cookies.Ada! }, signal: ctl.signal });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const other = await store.upsertConversation(db, { externalId: "120363000000000077@g.us", kind: "group", title: "Not followed", memberCount: 2 });
    await store.saveMessage(db, { conversationId: other, waId: "live-0", sender: TOBI, senderName: "Tobi", body: "elsewhere", kind: "text", sentAt: new Date() });
    await store.saveMessage(db, { conversationId: convoId, waId: "live-1", sender: TOBI, senderName: "Tobi", body: "test message", kind: "text", sentAt: new Date() });
    let text = "";
    while (!text.includes("data:")) text += new TextDecoder().decode((await reader.read()).value);
    ctl.abort();
    expect(text).toContain(`{"c":${convoId},"k":"messages"}`);
    expect(text).not.toContain(`"c":${other}`);
  });
  it("keeps each person's notes private to them", async () => {
    const made = await req("Ada", "POST", `/api/conversations/${convoId}/notes`, { body: "[ ] sell half at 2x", tag: "exit", tokenAddress: BONK, tokenSymbol: "BONK" });
    expect(made.statusCode).toBe(200);
    const id = made.json().note.id;
    expect(made.json().note).toMatchObject({ body: "[ ] sell half at 2x", tag: "exit", token: { address: BONK, symbol: "BONK" } });
    expect((await req("Ada", "GET", `/api/notes?conversationId=${convoId}`)).json().notes).toHaveLength(1);
    expect((await req("Ada", "GET", "/api/notes?q=half")).json().notes).toHaveLength(1);
    expect((await req("Tobi", "GET", "/api/notes")).json().notes).toHaveLength(0);
    expect((await req("Tobi", "PUT", `/api/notes/${id}`, { body: "x" })).statusCode).toBe(404);
    expect((await req("Tobi", "DELETE", `/api/notes/${id}`)).statusCode).toBe(404);
    expect((await req("Ada", "POST", "/api/conversations/999999/notes", { body: "x" })).statusCode).toBe(404);
    expect((await req("Ada", "POST", `/api/conversations/${convoId}/notes`, { body: "  " })).statusCode).toBe(400);
    expect((await req("Ada", "PUT", `/api/notes/${id}`, { body: "[x] sell half at 2x", tag: null })).json().note).toMatchObject({ body: "[x] sell half at 2x", tag: null });
    expect((await req("Ada", "DELETE", `/api/notes/${id}`)).statusCode).toBe(200);
  });
  it("scores callers in a chat, only for people who follow it", async () => {
    const r = await req("Ada", "GET", `/api/conversations/${convoId}/scoreboard`);
    expect(r.statusCode).toBe(200);
    const { callers } = r.json();
    expect(Array.isArray(callers)).toBe(true);
    for (const c of callers) { expect(c.calls).toBeGreaterThan(0); expect(c.winRatePct).toBeGreaterThanOrEqual(0); expect(c.winRatePct).toBeLessThanOrEqual(100); }
    expect((await req("Ada", "GET", "/api/conversations/999999/scoreboard")).statusCode).toBe(404);
    expect(Array.isArray(r.json().months)).toBe(true);
    const month = new Date().toISOString().slice(0, 7);
    const m = await req("Ada", "GET", `/api/conversations/${convoId}/scoreboard?month=${month}`);
    expect(m.statusCode).toBe(200);
    expect(m.json().month).toBe(month);
    expect((await req("Ada", "GET", `/api/conversations/${convoId}/scoreboard?month=2026-13`)).statusCode).toBe(400);
  });
});
