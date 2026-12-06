import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CallService } from "./calls/service.js";
import * as store from "./chats/store.js";
import { CoinGecko } from "./coingecko/client.js";
import type { CgTrade } from "./coingecko/types.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { Sealer } from "./lib/crypto.js";
import { WalletSync } from "./trades/sync.js";
import { WhatsAppManager } from "./whatsapp/manager.js";

// Calls end to end with a real Postgres, a fake CoinGecko and no real WhatsApp. Prices are test values.
const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;

const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const KUNLE = { pn: "2340001@s.whatsapp.net", lid: "9001@lid" };
const ADA = { pn: "2340002@s.whatsapp.net", lid: "9002@lid" };
const TOBI = { pn: "2340003@s.whatsapp.net", lid: "9003@lid" };
const GROUP = "120363000000000002@g.us";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const POOL = "EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx";
const SOL_MINT = "So11111111111111111111111111111111111111112";

run("calls end to end", () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let wa: WhatsAppManager;
  let calls: CallService;
  let price = "2";
  let clock = Date.parse("2026-12-05T12:00:00Z");
  const cgHits: string[] = [];
  const cookies: Record<string, string> = {};
  const uids: Record<string, number> = {};
  const wallet: Record<string, number> = {};
  let convoId = 0;

  // Fake CoinGecko: WIF is a token, POOL is a WIF pool, anything else (e.g. a wallet) is a 404.
  const fakeFetch = (async (input: URL | string) => {
    const u = new URL(String(input));
    cgHits.push(u.pathname);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (u.pathname.endsWith(`/tokens/${WIF}/info`)) {
      return json({ data: { id: WIF, type: "token", attributes: { address: WIF, name: "dogwifhat", symbol: "WIF", gt_score: 90,
        holders: { count: 1, distribution_percentage: { top_10: "20" } }, mint_authority: "no", freeze_authority: "no", is_honeypot: "no" } } });
    }
    if (u.pathname.endsWith(`/pools/${POOL}`)) return json({ data: { relationships: { base_token: { data: { id: `solana_${WIF}` } } } } });
    if (u.pathname.includes("/token_price/")) {
      return json({ data: { attributes: { token_prices: { [WIF]: price }, total_reserve_in_usd: { [WIF]: "5000000" } } } });
    }
    return new Response('{"status":{"error_message":"not found"}}', { status: 404 });
  }) as typeof fetch;

  async function signIn(name: string) {
    const kp = nacl.sign.keyPair();
    const address = bs58.encode(kp.publicKey);
    const n = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address } })).json();
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(n.message), kp.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address, nonce: n.nonce, signature } });
    cookies[name] = String(v.headers["set-cookie"]).split(";")[0]!;
    uids[name] = v.json().userId;
    wallet[name] = (await db.query("SELECT id::int AS id FROM wallets WHERE address = $1", [address])).rows[0].id;
  }
  const get = (who: string, u: string) => app.inject({ method: "GET", url: u, headers: { cookie: cookies[who]! } });
  const post = (who: string, u: string, payload: object) => app.inject({ method: "POST", url: u, headers: { cookie: cookies[who]! }, payload });
  const listCalls = async (who: string) => (await get(who, `/api/conversations/${convoId}/calls`)).json().calls;

  let n = 0;
  async function say(who: { pn: string; lid: string }, body: string, at: number) {
    await wa.handleMessage(uids.Tobi!, wa._testSession(uids.Tobi!, TOBI), {
      key: { remoteJid: GROUP, id: `m${++n}`, participant: who.lid, participantAlt: who.pn, fromMe: false },
      message: { conversation: body },
      pushName: null,
      messageTimestamp: Math.floor(at / 1000),
    });
  }
  async function buy(who: string, at: number, entry = "2.10"): Promise<void> {
    const trade = {
      id: `t${++n}`,
      type: "trade",
      attributes: { block_number: n, block_timestamp: new Date(at).toISOString(), tx_hash: `tx${n}`, pool_address: POOL, pool_dex: "raydium",
        kind: "buy", from_token_address: SOL_MINT, to_token_address: WIF, from_token_amount: "1", to_token_amount: "40",
        price_from_in_usd: "84", price_to_in_usd: entry, volume_in_usd: "84", is_anomalous: false },
    } as unknown as CgTrade;
    const a = trade.attributes;
    await db.query(
      `INSERT INTO trades (id, wallet_id, network, tx_hash, block_number, block_time, pool_address, pool_dex, kind, from_token, to_token,
         from_amount, to_amount, price_from_usd, price_to_usd, volume_usd, is_anomalous)
       VALUES ($1,$2,'solana',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,false)`,
      [trade.id, wallet[who], a.tx_hash, a.block_number, a.block_timestamp, a.pool_address, a.pool_dex, a.kind, a.from_token_address,
       a.to_token_address, a.from_token_amount, a.to_token_amount, a.price_from_in_usd, a.price_to_in_usd, a.volume_in_usd],
    );
    await calls.onTrade(wallet[who]!, trade);
  }

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
    const config = loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" });
    const cg = new CoinGecko({ apiKey: "test", fetchImpl: fakeFetch, sleep: async () => {} });
    const sync = new WalletSync(db, cg, quiet, async () => {});
    wa = new WhatsAppManager(db, new Sealer("ab".repeat(32)), quiet);
    calls = new CallService(db, cg, quiet, () => clock);
    wa.on("message", (_c: number, msg) => void calls.onMessage(msg));
    app = await buildApp({ config, db, sync, wa, calls });

    for (const name of ["Kunle", "Ada", "Tobi"]) await signIn(name);
    await store.saveIdentity(db, uids.Kunle!, KUNLE, "Kunle");
    await store.saveIdentity(db, uids.Ada!, ADA, "Ada");
    await store.saveIdentity(db, uids.Tobi!, TOBI, "Tobi");
    convoId = await store.upsertConversation(db, { externalId: GROUP, kind: "group", title: "Calls test", memberCount: 3 });
    await store.replaceMembers(db, convoId, [
      { ids: KUNLE, key: KUNLE.pn, name: "Kunle", isAdmin: true },
      { ids: ADA, key: ADA.pn, name: "Ada", isAdmin: false },
      { ids: TOBI, key: TOBI.pn, name: "Tobi", isAdmin: false },
    ]);
    for (const name of ["Kunle", "Ada", "Tobi"]) await store.follow(db, uids[name]!, convoId);
  });
  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  it("records a call from a pool link, once, with its price and risk at that moment", async () => {
    await say(KUNLE, `new play https://dexscreener.com/solana/${POOL} also $WIF`, clock);
    await new Promise((r) => setTimeout(r, 50)); // the message event runs the detector asynchronously
    const list = await listCalls("Tobi");
    expect(list).toHaveLength(1); // the pool link and $WIF are the same token in the same message
    expect(list[0]).toMatchObject({
      token: { address: WIF, symbol: "WIF", name: "dogwifhat" },
      caller: { name: "Kunle", isYou: false },
      priceAtCallUsd: "2",
      riskAtCall: { level: "ok" },
      followers: [],
    });
  });

  it("does not treat a wallet address as a call", async () => {
    const before = (await listCalls("Tobi")).length;
    await say(KUNLE, "send it to 2juQGKF8N9nZN5tEsTGiPGujdYxadyTPVWDy9SpkZhGM", clock + 1000);
    await new Promise((r) => setTimeout(r, 50));
    expect(await listCalls("Tobi")).toHaveLength(before);
  });

  it("links a later buy to the call, but hides it until the buyer shares with the chat", async () => {
    clock += 60 * 60_000;
    await buy("Ada", clock);
    expect((await listCalls("Tobi"))[0].followers).toEqual([]); // Ada has not approved sharing here
    const own = (await listCalls("Ada"))[0].followers;
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ isYou: true, entryPriceUsd: "2.10" });

    await post("Ada", "/api/sharing/decision", { conversationId: convoId, status: "approved" });
    price = "3.15";
    clock += 2 * 60_000; // past the one-minute price cache
    const call = (await listCalls("Tobi"))[0];
    expect(call.changeSinceCallPct).toBe("57.5");
    expect(call.followers).toEqual([expect.objectContaining({ name: "Ada", isYou: false, entryPriceUsd: "2.10", pnlPct: "50" })]);
  });

  it("hides the follow when the buyer hides that token, and never counts the caller's own buy", async () => {
    await buy("Kunle", clock);
    expect((await listCalls("Tobi"))[0].followers.map((f: any) => f.name)).toEqual(["Ada"]);
    await post("Ada", "/api/sharing/hidden", { tokenAddress: WIF });
    expect((await listCalls("Tobi"))[0].followers).toEqual([]);
  });

  it("ignores buys before the call or more than 7 days after", async () => {
    const callAt = Date.parse("2026-12-05T12:00:00Z");
    const tobiBefore = await calls.onTrade(wallet.Tobi!, { id: "early", attributes: { block_timestamp: new Date(callAt - 60_000).toISOString(), to_token_address: WIF, price_to_in_usd: "1", to_token_amount: "1" } } as any);
    expect(tobiBefore).toEqual([]);
    const tobiLate = await calls.onTrade(wallet.Tobi!, { id: "late", attributes: { block_timestamp: new Date(callAt + 8 * 86_400_000).toISOString(), to_token_address: WIF, price_to_in_usd: "1", to_token_amount: "1" } } as any);
    expect(tobiLate).toEqual([]);
  });

  it("General overview: your own calls and record from every chat, and nobody else's", async () => {
    const mine = (await get("Kunle", "/api/me/calls")).json();
    expect(mine.calls.length).toBeGreaterThan(0);
    expect(mine.calls[0]).toMatchObject({ caller: { isYou: true }, chat: { id: convoId, title: "Calls test" } });
    expect((await get("Ada", "/api/me/calls")).json().calls).toHaveLength(0);
    const rec = (await get("Kunle", "/api/me/record")).json();
    expect(rec.total.calls).toBeGreaterThan(0);
    expect(rec.byChat[0]).toMatchObject({ conversationId: convoId, title: "Calls test" });
    expect((await get("Ada", "/api/me/activity")).json()).toHaveProperty("activity");
  });

  it("people who do not follow the chat cannot read its calls", async () => {
    await app.inject({ method: "DELETE", url: `/api/conversations/${convoId}/follow`, headers: { cookie: cookies.Tobi! } });
    expect((await get("Tobi", `/api/conversations/${convoId}/calls`)).statusCode).toBe(404);
  });
});
