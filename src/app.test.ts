import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { WalletSync } from "./trades/sync.js";

// End-to-end through the HTTP API with a real Postgres and a fake CoinGecko.
// Runs only when TEST_DATABASE_URL points at a throwaway database.
const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;

const HELIUS_SECRET = "h".repeat(40);
const kp = nacl.sign.keyPair();
const ADDRESS = bs58.encode(kp.publicKey);
const TOKEN = "RugToken111111111111111111111111111111111111";
const TX = "5igTestSignature";

function fakeFetch(calls: string[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    const u = new URL(String(input));
    calls.push(u.pathname.replace("/api/v3", ""));
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (u.pathname.endsWith("/trades")) {
      return json({
        data: [{
          id: "solana_1_" + TX, type: "trade",
          attributes: {
            pool_address: "Pool1", pool_dex: "raydium", block_number: 1, block_timestamp: "2026-12-05T11:23:50Z",
            tx_hash: TX, tx_from_address: ADDRESS, kind: "buy",
            from_token_address: "So11111111111111111111111111111111111111112", to_token_address: TOKEN,
            from_token_amount: "1", to_token_amount: "1000000", price_from_in_usd: "80", price_to_in_usd: "0.00008",
            volume_in_usd: "80", is_anomalous: false,
          },
        }],
        meta: { next_cursor: null },
      });
    }
    if (u.pathname.endsWith("/balances")) {
      return json({ data: { id: ADDRESS, type: "wallet_balance", attributes: {
        wallet_address: ADDRESS, total_value_usd: "880", total_holdings: 2, networks: [],
        balances: [
          { network: "solana", address: "11111111111111111111111111111111", token_type: "native", name: "Solana", symbol: null, decimals: 9, coingecko_coin_id: "solana", balance_raw: "0", balance: "10", price_usd: "80", value_usd: "800", h24_price_change_percentage: "1", total_reserve_in_usd: null },
          { network: "solana", address: TOKEN, token_type: "spl", name: "Rug", symbol: "RUG", decimals: 6, coingecko_coin_id: null, balance_raw: "0", balance: "1000000", price_usd: "0.00008", value_usd: "80", h24_price_change_percentage: "0", total_reserve_in_usd: "1598" },
        ],
      } } });
    }
    if (u.pathname.endsWith("/pnl")) {
      return json({ data: { id: ADDRESS, type: "wallet_pnl", attributes: { wallet_address: ADDRESS, total_realized_pnl_usd: "0", total_unrealized_pnl_usd: "0", token_stats: [
        { network: "solana", address: TOKEN, name: "Rug", symbol: "RUG", decimals: 6, realized_pnl_usd: "0", unrealized_pnl_usd: null, average_buy_price_usd: "0.00008", average_sell_price_usd: null, total_buy_count: 1, total_sell_count: 0, total_buy_token_amount: "1000000", total_sell_token_amount: null, total_buy_usd: "80", total_sell_usd: null },
      ] } } });
    }
    if (u.pathname.endsWith("/info")) {
      return json({ data: { id: "x", type: "token", attributes: { address: TOKEN, name: "Rug", symbol: "RUG", gt_score: 10, holders: { count: 50, distribution_percentage: { top_10: "81" } }, mint_authority: "no", freeze_authority: "yes", is_honeypot: "unknown" } } });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

run("API end to end", () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const calls: string[] = [];

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
    const config = loadConfig({
      DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), HELIUS_WEBHOOK_SECRET: HELIUS_SECRET,
      APP_ORIGIN: "https://maces.test", NODE_ENV: "test",
      JUDGE_ACCESS_CODE: "LONGTAIL-test-code", JUDGE_USER_ID: "1",
    });
    const cg = new CoinGecko({ apiKey: "test", fetchImpl: fakeFetch(calls) });
    const quiet = { info: () => {}, warn: () => {}, error: () => {} };
    const sync = new WalletSync(db, cg, quiet, async () => {});
    app = await buildApp({ config, db, sync });
  });
  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  let cookie = "";
  let walletId = 0;

  it("signs in with a wallet signature", async () => {
    const n = await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address: ADDRESS } });
    expect(n.statusCode).toBe(200);
    const { nonce, message } = n.json();
    expect(message).toContain("maces.test wants you to sign in");
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address: ADDRESS, nonce, signature } });
    expect(v.statusCode).toBe(200);
    cookie = String(v.headers["set-cookie"]).split(";")[0]!;
    // the nonce is single use
    const again = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address: ADDRESS, nonce, signature } });
    expect(again.statusCode).toBe(400);
    const me = await app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
    expect(me.json().wallets[0].address).toBe(ADDRESS);
    walletId = me.json().wallets[0].id;
  });

  it("pairs a home widget once, with balances and calls disabled, then disconnects it", async () => {
    const url = "/api/widgets";
    const payload = { balance: false, chat: null, watch: [], theme: "night" };
    const start = await app.inject({ method: "POST", url, headers: { cookie }, payload });
    expect(start.statusCode).toBe(200);
    const pair = () => app.inject({ method: "POST", url: url + "/pair", payload: start.json() });
    const connected = await pair();
    expect(connected.statusCode).toBe(200);
    expect((await pair()).statusCode).toBe(401);
    const read = () => app.inject({ method: "GET", url: url + "/snapshot",
      headers: { authorization: "Bearer " + connected.json().key } });
    expect((await read()).json()).toMatchObject({ theme: "night", account: null, pins: null, coins: [] });
    const stored = () => app.inject({ method: "GET", url, headers: {cookie} }).then(r => r.json());
    expect(await stored()).toMatchObject({ ...payload, connected:true, pending:false });
    const next = { ...payload, balance:true, watch:[ADDRESS], frame:"4h" };
    expect((await app.inject({ method:"PUT", url, headers:{cookie}, payload: next })).statusCode).toBe(200);
    expect(await stored()).toMatchObject({ ...next, connected:true });
    expect((await app.inject({ method:"PATCH", url:url+"/theme", headers:{cookie}, payload:{theme:"pistachio"} })).statusCode).toBe(200);
    expect((await read()).json()).toMatchObject({ balance:true, theme:"pistachio", frame:"4h" });
    expect((await app.inject({ method:"PUT", url, headers:{cookie}, payload:{...next,watch:[ADDRESS,ADDRESS,ADDRESS,ADDRESS]} })).statusCode).toBe(400);
    const {rows: [{id}]}=await db.query("INSERT INTO conversations(kind,external_id,title) VALUES('direct','widget-test','private') RETURNING id::int");
    const update=(chats:number[],shortcuts:number[])=>app.inject({method:"PUT",url,headers:{cookie},payload:{...payload,chats,shortcuts,alerts:true}});
    expect((await update([id],[])).statusCode).toBe(400);
    await db.query("INSERT INTO follows(user_id,conversation_id) SELECT user_id,$1 FROM device_sessions LIMIT 1",[id]);
    const override=(mode:string|null)=>app.inject({method:"PATCH",url:"/api/me/chat-ring",headers:{cookie},payload:{chat:id,mode}});
    expect((await override("both")).statusCode).toBe(400);
    expect((await override("calls")).statusCode).toBe(200);
    expect((await db.query("SELECT ring_view FROM follows WHERE conversation_id=$1",[id])).rows[0].ring_view).toBe("calls");
    expect((await override(null)).statusCode).toBe(200);
    expect((await db.query("SELECT ring_view FROM follows WHERE conversation_id=$1",[id])).rows[0].ring_view).toBeNull();
    expect((await update([id,id],[])).statusCode).toBe(400);
    expect((await update([id],[id])).statusCode).toBe(200);
    expect(await stored()).toMatchObject({chats:[id],shortcuts:[id],alerts:true});
    const display=(await read()).json();
    expect(display).toMatchObject({chatCalls:[{symbol:"Chat"}],conversations:[{address:String(id)}]});
    expect(JSON.stringify(display)).not.toContain("private");
    await db.query("DELETE FROM conversations WHERE id=$1",[id]);
    expect((await override("portfolio")).statusCode).toBe(404);
    expect((await read()).json()).toMatchObject({chatCalls:[],conversations:[]});
    expect((await app.inject({ method: "DELETE", url, headers: { cookie } })).statusCode).toBe(200);
    expect((await read()).statusCode).toBe(401);
  });

  it("delivers the Android widget download only after sign-in", async () => {
    const url="/api/widgets/android";
    expect((await app.inject({ method:"GET", url })).statusCode).toBe(401);
    const file=await app.inject({method:"GET",url,headers:{cookie}});
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-disposition"]).toContain(".apk");
    expect(file.rawPayload.subarray(0,2).toString()).toBe("PK");
  });

  it("does not expose usage reports to signed-in or anonymous visitors", async () => {
    for (const token of [cookie, ""]) {
      const r = await app.inject({ method: "GET", url: "/api/usage", headers: { cookie: token } });
      expect(r.statusCode).toBe(404);
      expect(r.body).not.toMatch(/dailyBudget|totalBudget|byEndpointToday|backgroundPaused/);
    }
  });

  it("signs in from a phone browser through the Phantom app and back", async () => {
    // Play the Phantom app: its own encryption key, and a wallet the server has never seen.
    const ph = nacl.box.keyPair(), w = nacl.sign.keyPair(), addr = bs58.encode(w.publicKey);
    const start = await app.inject({ method: "POST", url: "/api/auth/mobile/start" });
    const c = new URL(start.json().phantom);
    expect(c.origin + c.pathname).toBe("https://phantom.com/ul/v1/connect");
    const shared = nacl.box.before(bs58.decode(c.searchParams.get("dapp_encryption_public_key")!), ph.secretKey);
    const seal = (v: unknown) => { const n = nacl.randomBytes(24); return { nonce: bs58.encode(n), data: bs58.encode(nacl.box.after(new TextEncoder().encode(JSON.stringify(v)), n, shared)) }; };
    const ret = new URL(c.searchParams.get("redirect_link")!);
    // Connect: the wallet returns with the account, encrypted.
    const q1 = new URLSearchParams({ ...Object.fromEntries(ret.searchParams), phantom_encryption_public_key: bs58.encode(ph.publicKey), ...seal({ public_key: addr, session: "sess-1" }) });
    const r1 = await app.inject({ method: "GET", url: ret.pathname + "?" + q1 });
    expect(r1.statusCode).toBe(302);
    const id = new URL(r1.headers.location!, "https://maces.test").searchParams.get("mw")!;
    const pend = (await app.inject({ method: "GET", url: "/api/auth/mobile/" + id })).json();
    expect(pend).toMatchObject({ wallet: "Phantom", address: addr });
    // Sign: the wallet reads the message, signs it, and returns with the signature, encrypted.
    const s = new URL(pend.signUrl);
    const payload = JSON.parse(new TextDecoder().decode(nacl.box.open.after(bs58.decode(s.searchParams.get("payload")!), bs58.decode(s.searchParams.get("nonce")!), shared)!));
    expect(payload.session).toBe("sess-1");
    const msg = bs58.decode(payload.message);
    expect(new TextDecoder().decode(msg)).toContain("maces.test wants you to sign in");
    const ret2 = new URL(s.searchParams.get("redirect_link")!);
    const q2 = new URLSearchParams({ ...Object.fromEntries(ret2.searchParams), ...seal({ signature: bs58.encode(nacl.sign.detached(msg, w.secretKey)) }) });
    const r2 = await app.inject({ method: "GET", url: ret2.pathname + "?" + q2 });
    expect(r2.statusCode).toBe(302);
    expect(r2.headers.location).toBe("/");
    const ck = String(r2.headers["set-cookie"]).split(";")[0]!;
    expect((await app.inject({ method: "GET", url: "/api/me", headers: { cookie: ck } })).json().wallets[0].address).toBe(addr);
    // Used once: the same reply again is refused.
    const again = await app.inject({ method: "GET", url: ret2.pathname + "?" + q2 });
    expect(again.headers.location).toContain("mw_err");
    // A wallet that says no comes back with a plain reason.
    const st2 = new URL((await app.inject({ method: "POST", url: "/api/auth/mobile/start" })).json().solflare);
    const back = new URL(st2.searchParams.get("redirect_link")!);
    const no = await app.inject({ method: "GET", url: back.pathname + back.search + "&errorCode=4001&errorMessage=User%20rejected" });
    expect(decodeURIComponent(no.headers.location!)).toContain("cancelled");
  });

  it("on a phone, confirms a linked wallet and adds a new one through Phantom, only for the browser that started", async () => {
    // Start signed in, let Phantom connect and sign, and come back with `finishAs`'s cookie.
    const trip = async (kp: nacl.SignKeyPair, startAs: string, finishAs = startAs) => {
      const head = (c: string) => (c ? { cookie: c } : {}), ph = nacl.box.keyPair();
      const c = new URL((await app.inject({ method: "POST", url: "/api/auth/mobile/start", headers: head(startAs) })).json().phantom);
      const shared = nacl.box.before(bs58.decode(c.searchParams.get("dapp_encryption_public_key")!), ph.secretKey);
      const seal = (v: unknown) => { const n = nacl.randomBytes(24); return { nonce: bs58.encode(n), data: bs58.encode(nacl.box.after(new TextEncoder().encode(JSON.stringify(v)), n, shared)) }; };
      const ret = new URL(c.searchParams.get("redirect_link")!);
      const q1 = new URLSearchParams({ ...Object.fromEntries(ret.searchParams), phantom_encryption_public_key: bs58.encode(ph.publicKey), ...seal({ public_key: bs58.encode(kp.publicKey), session: "s" }) });
      const r1 = await app.inject({ method: "GET", url: ret.pathname + "?" + q1, headers: head(startAs) });
      const s = new URL((await app.inject({ method: "GET", url: "/api/auth/mobile/" + new URL(r1.headers.location!, "https://maces.test").searchParams.get("mw") })).json().signUrl);
      const payload = JSON.parse(new TextDecoder().decode(nacl.box.open.after(bs58.decode(s.searchParams.get("payload")!), bs58.decode(s.searchParams.get("nonce")!), shared)!));
      const ret2 = new URL(s.searchParams.get("redirect_link")!);
      const q2 = new URLSearchParams({ ...Object.fromEntries(ret2.searchParams), ...seal({ signature: bs58.encode(nacl.sign.detached(bs58.decode(payload.message), kp.secretKey)) }) });
      const r = await app.inject({ method: "GET", url: ret2.pathname + "?" + q2, headers: head(finishAs) });
      return { to: decodeURIComponent(r.headers.location!.replaceAll("+", " ")), cookie: r.headers["set-cookie"] ? [r.headers["set-cookie"]].flat()[0]!.split(";")[0]! : "" };
    };
    const mine = nacl.sign.keyPair(), added = nacl.sign.keyPair(), stranger = nacl.sign.keyPair(), addrs = async (c: string) => (await app.inject({ method: "GET", url: "/api/me", headers: { cookie: c } })).json().wallets.map((w: { address: string }) => w.address);
    let me = (await trip(mine, "")).cookie;
    const age = () => db.query("UPDATE device_sessions SET created_at = now() - interval '10 minutes' WHERE user_id = (SELECT user_id FROM wallets WHERE address = $1)", [bs58.encode(mine.publicKey)]);
    const verified = async () => (await app.inject({ method: "GET", url: "/api/me/devices", headers: { cookie: me } })).json().verified;
    await age();
    // An old session can't take a new wallet, and trying changes nothing.
    expect((await trip(added, me)).to).toContain("isn't linked to this account yet");
    expect(await addrs(me)).toEqual([bs58.encode(mine.publicKey)]);
    // A linked wallet confirms it.
    const ok = await trip(mine, me); expect(ok.to).toBe("/?mw_ok=confirmed"); me = ok.cookie; expect(await verified()).toBe(true);
    // Someone else's attempt, finished in this browser, never adds their wallet or signs this browser in.
    for (const from of ["", (await trip(stranger, "")).cookie]) expect((await trip(nacl.sign.keyPair(), from, me)).to).toContain("different browser");
    expect(await addrs(me)).toHaveLength(1);
    expect((await trip(added, me)).to).toBe("/?mw_ok=added");
    expect(await addrs(me)).toEqual([bs58.encode(mine.publicKey), bs58.encode(added.publicKey)]);
  });

  it("adds a second wallet to the signed-in account, and keeps one wallet in the portfolio", async () => {
    const kp2 = nacl.sign.keyPair(); const addr2 = bs58.encode(kp2.publicKey);
    const n = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address: addr2 } })).json();
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(n.message), kp2.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", headers: { cookie }, payload: { address: addr2, nonce: n.nonce, signature } });
    expect(v.json()).toMatchObject({ added: true });
    const ws = (await app.inject({ method: "GET", url: "/api/me", headers: { cookie } })).json().wallets;
    expect(ws.map((w: { address: string }) => w.address)).toEqual([ADDRESS, addr2]);
    const second = ws[1].id;
    const put = (id: number, payload: object) => app.inject({ method: "PUT", url: `/api/wallets/${id}`, headers: { cookie }, payload });
    expect((await put(second, { enabled: false, label: "Degen" })).statusCode).toBe(200);
    expect((await put(walletId, { enabled: false })).statusCode).toBe(409);
    expect((await app.inject({ method: "DELETE", url: `/api/wallets/${second}`, headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `/api/wallets/${walletId}`, headers: { cookie } })).statusCode).toBe(409);
  });

  it("rejects a bad signature", async () => {
    const n = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address: ADDRESS } })).json();
    const other = nacl.sign.keyPair();
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(n.message), other.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address: ADDRESS, nonce: n.nonce, signature } });
    expect(v.statusCode).toBe(401);
  });

  it("refuses webhooks without the secret", async () => {
    const r = await app.inject({ method: "POST", url: "/webhooks/helius", payload: [] });
    expect(r.statusCode).toBe(401);
    const w = await app.inject({ method: "POST", url: "/webhooks/helius", headers: { authorization: "wrong" }, payload: [] });
    expect(w.statusCode).toBe(401);
  });

  it("turns a Helius signal into a stored trade and a graded portfolio", async () => {
    const r = await app.inject({
      method: "POST", url: "/webhooks/helius", headers: { authorization: HELIUS_SECRET },
      payload: [{ signature: TX, feePayer: ADDRESS, accountData: [{ account: ADDRESS }] }],
    });
    expect(r.statusCode).toBe(200);
    // wait for the background sync
    for (let i = 0; i < 50; i++) {
      const { rows } = await db.query("SELECT 1 FROM wallets WHERE last_synced_at IS NOT NULL");
      if (rows.length) break;
      await new Promise((res) => setTimeout(res, 20));
    }
    const trades = await app.inject({ method: "GET", url: `/api/wallets/${walletId}/trades`, headers: { cookie } });
    expect(trades.json().trades[0].tx_hash).toBe(TX);

    const p = (await app.inject({ method: "GET", url: `/api/wallets/${walletId}/portfolio`, headers: { cookie } })).json();
    expect(p.attribution).toBe("Data by Jupiter, DEX Screener and others");
    expect(p.totalValueUsd).toBe("880.00");
    const rug = p.holdings.find((h: any) => h.symbol === "RUG");
    expect(rug.risk.level).toBe("danger");
    expect(rug.risk.reasons).toEqual(expect.arrayContaining(["Creator can freeze tokens", "Top 10 wallets hold 81%", "Pool only $1,598"]));
    // token info is fetched for the real token only, never for native SOL
    expect(calls.filter((c) => c.endsWith("/info"))).toEqual([`/onchain/networks/solana/tokens/${TOKEN}/info`]);
  });

  it("keeps other people out of your wallet", async () => {
    const r = await app.inject({ method: "GET", url: `/api/wallets/${walletId}/portfolio` });
    expect(r.statusCode).toBe(401);
  });

  it("lets a judge look at the demo account but change nothing", async () => {
    expect((await app.inject({ method: "POST", url: "/api/auth/judge", payload: { code: "LONGTAIL-wrong" } })).statusCode).toBe(401);
    const ok = await app.inject({ method: "POST", url: "/api/auth/judge", payload: { code: "LONGTAIL-test-code" } });
    expect(ok.statusCode).toBe(200);
    const judge = String(ok.headers["set-cookie"]).match(/maces_judge=[^;]+/)![0];
    expect(String(ok.headers["set-cookie"])).toContain("Max-Age=7200");
    for (const url of ["/api/me/devices", "/api/telegram/chats"]) expect((await app.inject({ method: "GET", url, headers: { cookie: judge } })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/usage", headers: { cookie: judge } })).statusCode).toBe(404);
    const me = await app.inject({ method: "GET", url: "/api/me", headers: { cookie: judge } });
    expect(me.json()).toMatchObject({ userId: 1, judge: true });
    expect((await app.inject({ method: "POST", url: `/api/wallets/${walletId}/sync`, headers: { cookie: judge } })).statusCode).toBe(403);
    expect((await app.inject({ method: "PATCH", url: "/api/sharing/settings", headers: { cookie: judge }, payload: { paused: true } })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/whatsapp/chats", headers: { cookie: judge } })).statusCode).toBe(403);
    // A forged judge cookie signed with the normal key does not work.
    const owner = await app.inject({ method: "GET", url: "/api/me", headers: { cookie: cookie.replace(/^[^=]+=/, "maces_judge=") } });
    expect(owner.statusCode).toBe(401);
  });

  it("saves your defaults, and deletes your account only when you type DELETE", async () => {
    const k = nacl.sign.keyPair(); const addr = bs58.encode(k.publicKey);
    const n = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address: addr } })).json();
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(n.message), k.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address: addr, nonce: n.nonce, signature } });
    const c = String(v.headers["set-cookie"]).split(";")[0]!;
    const call = (method: "GET" | "PATCH" | "DELETE", url: string, payload?: object) => app.inject({ method, url, headers: { cookie: c }, ...(payload ? { payload } : {}) });
    expect((await call("GET", "/api/me/prefs")).json()).toEqual({ ringMode:"smart", alertMovePct: 10, perpSlippageBps: 100, hlCapUsd: null, alertToChat: true });
    expect((await call("PATCH", "/api/me/prefs", { ringMode:"portfolio", alertMovePct: 25, perpSlippageBps: 200 })).statusCode).toBe(200);
    expect((await call("GET", "/api/me/prefs")).json()).toEqual({ ringMode:"portfolio", alertMovePct: 25, perpSlippageBps: 200, hlCapUsd: null, alertToChat: true });
    expect((await call("PATCH","/api/me/prefs",{ringMode:"private"})).statusCode).toBe(400);
    expect((await call("PATCH", "/api/me/prefs", { perpSlippageBps: 5000 })).statusCode).toBe(400);
    const uid = (await call("GET", "/api/me")).json().userId;
    expect((await call("DELETE", "/api/me", { confirm: "yes" })).statusCode).toBe(400);
    expect((await call("DELETE", "/api/me", { confirm: "DELETE" })).statusCode).toBe(200);
    expect((await db.query("SELECT 1 FROM users WHERE id = $1", [uid])).rows).toHaveLength(0);
    expect((await db.query("SELECT 1 FROM wallets WHERE address = $1", [addr])).rows).toHaveLength(0);
    expect((await call("GET", "/api/me/prefs")).statusCode).toBe(401); // the old login stops working everywhere
  });

  it("revokes only owned sessions and requires a fresh linked wallet for sensitive changes", async () => {
    const login = async (k: typeof kp, current = "") => {
      const address = bs58.encode(k.publicKey);
      const headers = { cookie: current };
      const { nonce, message } = (await app.inject({ method: "POST", url: "/api/auth/nonce", headers, payload: { address } })).json();
      const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), k.secretKey));
      const res = await app.inject({ method: "POST", url: "/api/auth/verify", headers, payload: { address, nonce, signature } });
      expect(res.statusCode).toBe(200);
      return String(res.headers["set-cookie"]).split(";")[0]!;
    };
    const get = (cookie: string, url = "/api/me") => app.inject({ method: "GET", url, headers: { cookie } });
    const revoke = (cookie: string, id: string) => app.inject({ method: "DELETE", url: "/api/me/devices/" + id, headers: { cookie } });
    const k = nacl.sign.keyPair();
    const a = await login(k), b = await login(k);
    const list = (await get(a, "/api/me/devices")).json();
    expect(list.devices).toHaveLength(2);
    expect(list.devices[0].current).toBe(true);
    expect(JSON.stringify(list)).not.toContain("token");
    expect((await revoke(cookie, list.devices[1].id)).statusCode).toBe(404);
    expect((await get(b)).statusCode).toBe(200);
    expect((await revoke(a, list.devices[1].id)).statusCode).toBe(200);
    expect((await get(b)).statusCode).toBe(401);
    await db.query("UPDATE device_sessions SET created_at=now()-interval '10 minutes' WHERE id=$1", [list.devices[0].id]);
    expect((await app.inject({ method: "DELETE", url: "/api/me", headers: { cookie: a }, payload: { confirm: "DELETE" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "PUT", url: "/api/pay/receiving", headers: { cookie: a }, payload: {} })).statusCode).toBe(403);
    const c = await login(k, a);
    expect((await get(a)).statusCode).toBe(401);
    expect((await get(c, "/api/me/devices")).json().verified).toBe(true);
    const endpoint = "https://example.test/device";
    expect((await app.inject({ method: "POST", url: "/api/push/subscribe", headers: { cookie: c },
      payload: { endpoint, keys: { p256dh: "a".repeat(32), auth: "b".repeat(16) } } })).statusCode).toBe(200);
    const d = await login(k);
    expect((await revoke(c, "all")).statusCode).toBe(200);
    expect((await db.query("SELECT id FROM push_subs WHERE endpoint=$1", [endpoint])).rowCount).toBe(0);
    for (const token of [c, d]) expect((await get(token)).statusCode).toBe(401);
    const e = await login(k);
    await app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie: e } });
    expect((await get(e)).statusCode).toBe(401);
  });
});
