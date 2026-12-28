import { recentSales } from "./market/sales.js";
import { backfill, pricePair } from "./market/backfill.js";
import { observe, history } from "./market/observations.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AlertService } from "./alerts/service.js";
import { CoinGecko } from "./coingecko/client.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { WalletSync } from "./trades/sync.js";
import type { TelegramManager } from "./telegram/manager.js";
import type { WhatsAppManager } from "./whatsapp/manager.js";

// Personal alerts end to end: real Postgres, fake CoinGecko, fake WhatsApp. Test values only.
const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const WSOL = "So11111111111111111111111111111111111111112";

run("personal alerts", () => {
  let db: Db;
  let alerts: AlertService;
  let uid = 0;
  let now = new Date("2026-12-05T12:00:00Z");
  let wifPrice = "2";
  let freeze: "yes" | "no" = "no";
  const sent: { to: string; body: string }[] = [];
  let tokenInfoCalls = 0;
  let exited = false;
  let saleAt: Date | null = null;

  const fakeCg = (async (input: URL | string) => {
    const u = new URL(String(input));
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (saleAt && u.pathname.endsWith("/top_holders")) return json({ data: { attributes: { holders: exited ? [] : [{ address: WSOL, rank: 2 }] } } });
    if (saleAt && u.pathname.endsWith("/trades")) return json({ data: [{ attributes: { kind: "sell", from_token_address: WIF, to_token_address: WSOL,
      tx_from_address: WSOL, tx_hash: "sample", block_timestamp: saleAt.toISOString(), volume_in_usd: "50" } }] });
    if (u.pathname.includes("/token_price/")) {
      return json({ data: { attributes: { token_prices: { [WIF]: wifPrice, [WSOL]: "80" }, total_reserve_in_usd: { [WIF]: "5000000", [WSOL]: "900000000" } } } });
    }
    if (u.pathname.endsWith(`/tokens/${WIF}/info`)) {
      tokenInfoCalls++;
      return json({ data: { attributes: { address: WIF, name: "dogwifhat", symbol: "WIF", gt_score: 90, holders: { count: 1, distribution_percentage: { top_10: "20" } },
        mint_authority: "no", freeze_authority: freeze, is_honeypot: "no" } } });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  const fakeWa = {
    status: () => ({ status: "connected", qr: null, pairingCode: null, me: { pn: "2340001@s.whatsapp.net", lid: null } }),
    sendText: async (_u: number, to: string, body: string) => {
      sent.push({ to, body });
      return "queued" as const;
    },
  } as unknown as WhatsAppManager;

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
    uid = (await db.query("INSERT INTO users DEFAULT VALUES RETURNING id::int AS id")).rows[0].id;
    const wid = (await db.query("INSERT INTO wallets (user_id, network, address, signed_message, signature) VALUES ($1,'solana','W1111111111111111111111111111111111111111111','m','s') RETURNING id", [uid])).rows[0].id;
    await db.query("INSERT INTO wallet_snapshots (wallet_id, kind, payload) VALUES ($1,'balances',$2)", [wid, JSON.stringify({ data: { attributes: { balances: [
      { network: "solana", address: "11111111111111111111111111111111", token_type: "native", name: "Solana", symbol: "SOL", decimals: 9, balance: "1", price_usd: "80", value_usd: "80", total_reserve_in_usd: null },
      { network: "solana", address: WIF, token_type: "spl", name: "dogwifhat", symbol: "WIF", decimals: 6, balance: "40", price_usd: "2", value_usd: "80", total_reserve_in_usd: "5000000" },
    ] } } })]);
    const cg = new CoinGecko({ apiKey: "test", fetchImpl: fakeCg, sleep: async () => {} });
    const sync = new WalletSync(db, cg, quiet, async () => {});
    alerts = new AlertService(db, cg, sync, fakeWa, quiet, () => now);
  });
  afterAll(async () => {
    await db?.end();
  });

  it("does nothing until the person turns alerts on", async () => {
    expect(await alerts.runOnce()).toBe(0);
    expect(await alerts.settings(uid)).toEqual({ enabled: false, movePct: 15 });
    await alerts.updateSettings(uid, { enabled: true });
  });

  it("the first check only remembers prices and risk", async () => {
    expect(await alerts.runOnce()).toBe(0);
    expect(sent).toEqual([]);
  });

  it("a 20% drop within 24 hours sends one WhatsApp message to the person's own chat", async () => {
    now = new Date(now.getTime() + 3 * 3600_000);
    wifPrice = "1.6";
    expect(await alerts.runOnce()).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("2340001@s.whatsapp.net");
    expect(sent[0]!.body).toContain("WIF is down 20.0% in 3 h ($2.00 → $1.60)");
    expect(sent[0]!.body).not.toContain("W111111"); // never the wallet address
    // The move is measured again from the new price: no repeat alert for the same drop.
    now = new Date(now.getTime() + 5 * 60_000);
    expect(await alerts.runOnce()).toBe(0);
  });

  it("a slow drift over more than 24 hours rolls the baseline forward instead of alerting", async () => {
    now = new Date(now.getTime() + 25 * 3600_000);
    wifPrice = "1.2"; // -25% from 1.6, but the baseline is over a day old
    expect(await alerts.runOnce()).toBe(0);
  });

  it("risk getting worse sends an alert; token info is cached, not fetched every check", async () => {
    const before = tokenInfoCalls;
    freeze = "yes";
    now = new Date(now.getTime() + 31 * 60_000);
    await db.query("UPDATE risk_snapshots SET fetched_at = fetched_at - interval '31 minutes'"); // past the 30-minute risk cache
    expect(await alerts.runOnce()).toBe(1);
    expect(sent.at(-1)!.body).toContain("WIF risk went from OK to Danger");
    expect(sent.at(-1)!.body).toContain("Creator can freeze tokens");
    expect(await alerts.runOnce()).toBe(0); // same level: no repeat
    expect(tokenInfoCalls).toBe(before + 1);
    const recent = await alerts.recent(uid);
    expect(recent.map((r) => r.kind)).toEqual(["risk_worse", "price_move"]);
    expect(recent[0]!.delivery).toBe("queued");
  });
  it("price alerts work on coins from other chains, once, and a chain that doesn't answer is left alone", async () => {
    const at = "0x" + "9".repeat(40), asked: string[] = []; let hype: string | null = "0.04";
    const cg: any = { background: () => cg, tokenPrices: async (a: string[], n = "solana") => { asked.push(n); if (n === "hyperevm" && hype == null) throw new Error("down"); return { prices: Object.fromEntries(a.map((x) => [x, n === "hyperevm" ? hype : null])), reserves: {} }; } } as any;
    const s = new AlertService(db, cg, new WalletSync(db, cg, quiet, async () => {}), fakeWa, quiet, () => now), u = (await db.query("INSERT INTO users DEFAULT VALUES RETURNING id::int AS id")).rows[0].id;
    await s.addCoin(u, { tokenAddress: "hyperevm:" + at, symbol: "SMPL", priceNowUsd: "0.04", movePct: 10 });
    const got = async () => (await db.query("SELECT body FROM alerts WHERE user_id = $1", [u])).rows.map((r) => r.body as string);
    await s.runOnce(); hype = null; await s.runOnce(); expect(await got()).toEqual([]);
    hype = "0.05"; await s.runOnce(); await s.runOnce();
    expect(await got()).toEqual([expect.stringContaining("SMPL is up 25.0% since you added it")]); expect(asked).toContain("hyperevm");
    await db.query("DELETE FROM users WHERE id = $1", [u]);
  });

  it("price alert coins: every follower gets pinned coins with a % trigger, once; muted and removed stay quiet; History lists ended calls", async () => {
    const coinMsgs = async (u: number) => (await db.query("SELECT body FROM alerts WHERE user_id = $1 AND kind = 'coin_move' ORDER BY id", [u])).rows.map((r) => r.body as string);
    const u2 = (await db.query("INSERT INTO users DEFAULT VALUES RETURNING id::int AS id")).rows[0].id;
    const u3 = (await db.query("INSERT INTO users DEFAULT VALUES RETURNING id::int AS id")).rows[0].id;
    const conv = (await db.query("INSERT INTO conversations (external_id, kind, title) VALUES ('1203630001@g.us','group','Sample Degens') RETURNING id::int AS id")).rows[0].id;
    await db.query("INSERT INTO follows (user_id, conversation_id) VALUES ($1,$3),($2,$3)", [u2, u3, conv]);
    const call = (await db.query(
      `INSERT INTO calls (conversation_id, token_address, symbol, called_at, risk_level_at_call, price_at_call_usd, direction, caller_name)
       VALUES ($1,$2,'WIF',now(),'ok','1','sell','Sample Ade') RETURNING id::int AS id`, [conv, WIF])).rows[0].id;
    await alerts.addCoin(u2, { tokenAddress: WIF, symbol: "WIF", priceNowUsd: "1.5", movePct: 50 });
    await alerts.setPinPref(u3, call, { muted: true });

    wifPrice = "1.05"; // +5% from the pin, -30% from the added base: nothing yet
    await alerts.runOnce();
    expect(await coinMsgs(u2)).toEqual([]);

    wifPrice = "1.2"; // +20% from the pin
    await alerts.runOnce();
    expect(await coinMsgs(u2)).toEqual([expect.stringContaining("WIF is up 20.0% since Sample Ade's Sell call in Sample Degens")]);
    expect(await coinMsgs(u3)).toEqual([]); // muted
    await alerts.runOnce();
    expect(await coinMsgs(u2)).toHaveLength(1); // once

    wifPrice = "0.7"; // -53% from the coin added at 1.5
    await alerts.runOnce();
    expect((await coinMsgs(u2)).at(-1)).toContain("since you added it");
    const list = await alerts.coinList(u2, conv);
    expect(list.pins[0]!.firedAt).not.toBeNull();
    expect(list.own[0]!.firedAt).not.toBeNull();

    // A new % starts watching again; removing takes it off the list
    await alerts.setPinPref(u2, call, { movePct: 25 });
    expect((await alerts.coinList(u2, conv)).pins[0]!.firedAt).toBeNull();
    await alerts.setPinPref(u2, call, { removed: true });
    expect((await alerts.coinList(u2, conv)).pins).toEqual([]);

    // Unpinned: into History until cleared
    await db.query("UPDATE calls SET unpinned_at = now(), price_at_unpin_usd = '0.8' WHERE id = $1", [call]);
    expect((await alerts.history(u3, conv)).map((h) => h.callId)).toEqual([call]);
    await alerts.hideHistory(u3, conv, null);
    expect(await alerts.history(u3, conv)).toEqual([]);
  });
  it("with only Telegram linked, alerts go to the person's Telegram Saved Messages", async () => {
    const tgSent: { to: string; body: string }[] = [];
    const noWa = { status: () => ({ status: "idle", me: null }) } as unknown as WhatsAppManager;
    const fakeTg = { status: () => ({ status: "connected", me: { pn: "777@tg", lid: null } }),
      sendText: async (_u: number, to: string, body: string) => { tgSent.push({ to, body }); return "queued" as const; } } as unknown as TelegramManager;
    const sync = new WalletSync(db, new CoinGecko({ apiKey: "test", fetchImpl: fakeCg, sleep: async () => {} }), quiet, async () => {});
    const tgOnly = new AlertService(db, new CoinGecko({ apiKey: "test", fetchImpl: fakeCg, sleep: async () => {} }), sync, noWa, quiet, () => now, fakeTg);
    await (tgOnly as unknown as { deliver: (u: number, t: string, k: string, b: string) => Promise<void> }).deliver(uid, WIF, "price_move", "Sample alert");
    expect(tgSent).toEqual([{ to: "777@tg", body: "Sample alert" }]);
    const last = (await db.query("SELECT delivery FROM alerts WHERE user_id = $1 ORDER BY id DESC LIMIT 1", [uid])).rows[0];
    expect(last.delivery).toBe("queued");
  });

  it("samples held tokens, skips old sales on first scan, deduplicates and respects opt-out", async () => {
    saleAt = now;
    await alerts.runOnce();
    const count = () => sent.filter(m => m.body.includes("Current holder #2 sold")).length;
    expect(count()).toBe(0);
    now = new Date(now.getTime() + 300_000);
    saleAt = new Date(now.getTime() - 60_000);
    await alerts.runOnce();
    expect(count()).toBe(1);
    await alerts.runOnce();
    expect(count()).toBe(1);
    exited = true;
    now = new Date(now.getTime() + 7200_000);
    saleAt = new Date(now.getTime() - 60_000);
    await alerts.runOnce();
    await alerts.runOnce();
    expect(sent.filter(m => m.body.includes("Previously ranked holder #2 sold"))).toHaveLength(1);
    await alerts.updateSettings(uid, { enabled: false });
    exited = false;
    now = new Date(now.getTime() + 7200_000);
    saleAt = new Date(now.getTime() - 60_000);
    await alerts.runOnce();
    expect(count()).toBe(1);
  });

  it("ignores ranks older than 24 hours before a sale and ranks first seen after it", async () => {
    const cg = new CoinGecko({ apiKey: "", fetchImpl: fakeCg });
    const time = now.getTime() + 3 * 86400000;
    saleAt = new Date(time - 60000);
    exited = true;
    await db.query("INSERT INTO market_ranks(mint,wallet,rank,observed_at) VALUES ($1,$2,3,$3),($1,$2,2,$4)",
      [WIF, WSOL, new Date(time - 26 * 3600000), new Date(time - 30000)]);
    const report = await recentSales(cg, WIF, Promise.resolve(null), time, db);
    expect(report.sales).toBe(1);
    expect(report.matches).toEqual([]);
    exited = false;
    saleAt = null;
  });

  it("backfills exact daily closes once per related mint and excludes missing days and unrelated wallets", async () => {
    const wallet = "F".repeat(44), other = "G".repeat(44);
    const data = { developer: wallet, holders: [other], sampledAt: now.getTime(), matches: [], developerKnown: true,
      holdersKnown: true, tradeCount: 0, sales: 0, sellers: 0 };
    const tokens = ["H","J","K","L"].map(c => c.repeat(44));
    for (const mint of tokens) await observe(db, mint, data, "100");
    const start = Math.floor(now.getTime()/86400000)*86400 - 40*86400;
    let requests = 0;
    const cg = new CoinGecko({apiKey:"", fetchImpl: async input => {
      requests++;
      const path = new URL(String(input)).pathname;
      const index = tokens.findIndex(t => path.endsWith(t+"/ohlcv/day"));
      if (index < 0 || index === 3) throw Error("Unexpected mint");
      return Response.json({data:{attributes:{ohlcv_list:[
        [start + 30*86400,0,0,0,index ? 2 : 0.5,2],[start,0,0,0,1,1]
      ]}}});
    }});
    await Promise.all([1,2].map(() => backfill(db,cg,tokens[3]!,data)));
    expect(requests).toBe(3);
    expect(pricePair([[start,0,0,0,1],[start+86400,0,0,0,2],[start+31*86400,0,0,0,3]], now.getTime()))
      .toMatchObject({ initial: 2, end: 3 });
    expect((await history(db,tokens[3]!,data)).map(r=>r.score)).toEqual([67,null,67]);
    expect(pricePair([[start,0,0,0,1],[start+29*86400,0,0,0,2]], now.getTime())).toBeUndefined();
    expect(pricePair([[start,0,0,0,1],[start+30*86400,0,0,0,2]], (start+30*86400)*1000)).toBeUndefined();
  });

  it("discovers developer history from cached token info without counting missing prices", async () => {
    const dev = "B".repeat(44), mint = "C".repeat(44), other = "D".repeat(44);
    await db.query(`INSERT INTO risk_snapshots(network,token_address,payload)
      SELECT 'solana', t, $2::jsonb FROM unnest($1::text[]) t`, [[mint,other,other], JSON.stringify({developer_address:dev})]);
    const sample = await recentSales(new CoinGecko({apiKey:"", fetchImpl: async () => Response.json({data:[]})}), mint, Promise.resolve(null), now.getTime(), db);
    expect(sample).toMatchObject({developer: dev, developerSource: "CoinGecko"});
    const rows = await history(db,mint,sample);
    expect(rows[0]).toMatchObject({found:1,total:0,score:null,median:null});
    expect(rows[1]?.available).toBe(false);
  });

  it("requires measured prior tokens and separates creators, verified links and top holders", async () => {
    const data = { developer: WSOL, holders: [WIF], sampledAt: now.getTime(), matches: [], developerKnown: true,
      holdersKnown: true, tradeCount: 0, sales: 0, sellers: 0 };
    const other = "A".repeat(44);
    await db.query("INSERT INTO verified_market_links VALUES ($1,$2,'sample evidence')", [WSOL,other]);
    for (const i of [1,2,3]) {
      await observe(db, "sample" + i, data, "10");
      await observe(db, "linked" + i, { ...data, developer: other, holders: [] }, "10");
    }
    expect((await history(db, "target", data)).every(r => r.score == null)).toBe(true);
    const later = { ...data, sampledAt: now.getTime() + 30 * 86400000 };
    for (const i of [1,2,3]) {
      await observe(db, "sample" + i, later, i === 1 ? "9" : "20");
      await observe(db, "linked" + i, { ...later, developer: other, holders: [] }, "5");
    }
    expect((await history(db, "target", later)).map(r => r.score)).toEqual([67,0,67]);
    expect((await history(db, "sample1", later))[0]?.score).toBeNull();
  });

  it("monitors enabled EVM holdings once per sale without posting to a group",async()=>{
    const address="0x"+"f".repeat(40),key="base:"+address,sender="0x"+"a".repeat(40);
    const user=(await db.query("INSERT INTO users DEFAULT VALUES RETURNING id::int AS id")).rows[0].id;
    const wallet=(await db.query("INSERT INTO wallets (user_id,network,address,signed_message,signature) VALUES ($1,'evm',$2,'m','s') RETURNING id",[user,sender])).rows[0].id;
    const balances=[{address:key,token_type:"erc20",symbol:"TEST",balance:"10",value_usd:"10",price_usd:"1"}];
    await db.query("INSERT INTO wallet_snapshots(wallet_id,kind,payload) VALUES ($1,'balances',$2)",[wallet,{data:{attributes:{balances}}}]);
    const live=new AlertService(db,new CoinGecko({apiKey:"test",fetchImpl:fakeCg}),{} as WalletSync,fakeWa,quiet);
    const old=global.fetch;
    const at=Date.now()-10000;
    try{
      global.fetch=async url=>String(url).includes("goplus")?Response.json({result:{[address]:{holders:[{address:sender,is_contract:0}]}}}):
        String(url).includes("dexscreener")?Response.json([{chainId:"base",pairAddress:sender,baseToken:{address},liquidity:{usd:9000}}]):
        Response.json({data:[{attributes:{kind:"sell",from_token_address:address,from_token_amount:"2",tx_from_address:sender,tx_hash:"0x"+"5".repeat(64),block_timestamp:new Date(at).toISOString()}}]});
      await live.updateSettings(user,{enabled:true});
      await db.query("INSERT INTO sale_watch(user_id,token_address,checked_at) VALUES ($1,$2,$3)",[user,key,new Date(at-10000)]);
      const holdings=await live["watchedHoldings"]();
      const own=holdings.filter(w=>w.userId===user);
      expect(own).toHaveLength(1);
      expect(await live["checkSales"](own,{},new Date(),new Map())).toBe(1);
      expect(await live["checkSales"](own,{},new Date(),new Map())).toBe(0);
      expect((await live.recent(user))[0]).toMatchObject({kind:"holder_sale",tokenAddress:key,body:expect.stringContaining("Base")});
      await live.updateSettings(user,{enabled:false});
      expect((await live["watchedHoldings"]()).some(w=>w.userId===user)).toBe(false);
    }finally{global.fetch=old}
  });
});
