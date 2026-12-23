import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CallService } from "./calls/service.js";
import * as store from "./chats/store.js";
import type { CgTrade } from "./coingecko/types.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import type { PushNote } from "./lib/push.js";
import type { MarketService } from "./market/service.js";
import { SharingService } from "./sharing/service.js";
import { mentionsIn, SocialService, weekSpan } from "./social/service.js";
import { WalletSync } from "./trades/sync.js";

const W = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", B = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", SOL = "So11111111111111111111111111111111111111112", CAKE = "0x" + "c".repeat(40);
const wif = { network: "solana", address: W, symbol: "WIF" }, bonk = { network: "solana", address: B, symbol: "BONK" }, cake = { network: "bsc", address: CAKE, symbol: "CAKE" };

describe("mentions and weeks", () => {
  it("counts contracts, $tickers and capitals once a message, and nothing it can't be sure of", () => {
    const names = (t: string, coins = [wif, bonk, cake]) => mentionsIn(t, coins).map((c) => c.symbol).sort();
    expect(names(`WIF $wif ${W} again WIF`)).toEqual(["WIF"]);
    expect(names(`look ${CAKE.toUpperCase().replace("0X", "0x")} and $bonk!`)).toEqual(["BONK", "CAKE"]);
    expect(names("i like cake with my wif")).toEqual([]);
    expect(names("WIFE took BONKERS")).toEqual([]);
    // Two coins called WIF in one chat: which one is a guess, so it counts for neither.
    expect(names("WIF now", [wif, { network: "base", address: "0x" + "a".repeat(40), symbol: "WIF" }])).toEqual([]);
    expect(names("GO GO", [{ network: "solana", address: B, symbol: "GO" }])).toEqual([]);
  });
  it("runs weeks from Monday to Sunday", () => {
    const iso = (x: { from: Date; to: Date }) => [x.from.toISOString().slice(0, 10), x.to.toISOString().slice(0, 10)];
    expect(iso(weekSpan("last", new Date("2026-12-23T10:00:00Z")))).toEqual(["2026-12-14", "2026-12-21"]);
    expect(iso(weekSpan("last", new Date("2026-12-20T23:00:00Z")))).toEqual(["2026-12-07", "2026-12-14"]);
    expect(iso(weekSpan("this", new Date("2026-12-21T00:00:01Z")))[0]).toBe("2026-12-21");
  });
});

const url = process.env.TEST_DATABASE_URL;
(url ? describe : describe.skip)("social intelligence", () => {
  let db: Db, app: Awaited<ReturnType<typeof buildApp>>, social: SocialService, calls: CallService, chat = 0, other = 0, n = 0;
  const cookies: Record<string, string> = {}, uid: Record<string, number> = {}, wallet: Record<string, number> = {};
  const who = (k: string) => ({ pn: `23400${k}@s.whatsapp.net`, lid: `900${k}@lid` });
  const ids: Record<string, { pn: string; lid: string }> = { Ada: who("1"), Tobi: who("2"), Kunle: who("3"), Zed: who("4") };
  const quiet = { info() {}, warn() {}, error() {} };
  const sent: { to: number; kind: string; note: PushNote }[] = [];
  const price: Record<string, string> = { [W]: "2", [B]: "0.5" };
  let trending: string[] = [], clock = Date.now();
  const market = {
    explore: async (_t: string, _w: string, nets: string[]) => trending.filter((x) => nets.includes(x.split(" ")[0]!)).map((x) => ({ network: x.split(" ")[0], address: x.split(" ")[1] })),
    exploreMissing: () => [], watch: async (a: string[], _p: boolean, network: string) => a.map((address) => ({ network, address, symbol: "S", ch24h: "5" })), exploreRisk: async (r: unknown[]) => r,
  } as unknown as MarketService;
  const req = (name: string, method: "GET" | "PUT", path: string, payload?: object) => app.inject({ method, url: path, headers: cookies[name] ? { cookie: cookies[name]! } : {}, ...(payload ? { payload } : {}) });
  const say = async (name: string, body: string, at = new Date(clock), c = chat) =>
    (await db.query("INSERT INTO messages (conversation_id, wa_id, sender_pn, sender_lid, sender_name, body, kind, sent_at) VALUES ($1,$2,$3,$4,$5,$6,'text',$7) RETURNING id::int AS id", [c, "s" + ++n, ids[name]!.pn, ids[name]!.lid, name, body, at])).rows[0].id as number;
  const call = async (name: string, coin: typeof wif, entry: number, at = new Date(clock), extra: { risk?: string; c?: number } = {}) => {
    const c = extra.c ?? chat, mid = await say(name, coin.address, at, c);
    if (coin.network === "solana") return "s" + (await db.query(`INSERT INTO calls (conversation_id, message_id, caller_pn, caller_lid, caller_name, token_address, symbol, called_at, price_at_call_usd, risk_level_at_call)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [c, mid, ids[name]!.pn, ids[name]!.lid, name, coin.address, coin.symbol, at, entry, extra.risk ?? "ok"])).rows[0].id;
    await db.query("INSERT INTO evm_quotes (network, address, price, symbol, observed) VALUES ($1,$2,3,$3,now()) ON CONFLICT (network, address) DO UPDATE SET observed = now()", [coin.network, coin.address, coin.symbol]);
    return "e" + (await db.query(`INSERT INTO evm_calls (message_id, conversation_id, caller_pn, caller_lid, caller_name, address, network, posted_at, confirmed_at, priced_at, entry, symbol, reference)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$8,$9,$10,$11) RETURNING id`, [mid, c, ids[name]!.pn, ids[name]!.lid, name, coin.address, coin.network, at, entry, coin.symbol, "r" + n])).rows[0].id;
  };
  const news = (name: string, coin = wif, direction: string | null = null) => ({ ...ids[name]!, userId: null, conversationId: chat, network: coin.network, address: coin.address, symbol: coin.symbol, direction, callerName: name, planned: false });
  const trade = (from: string, to: string, at = clock, kind = "buy") => ({ id: "x", type: "trade", attributes: { kind, from_token_address: from, to_token_address: to, block_timestamp: new Date(at).toISOString() } }) as unknown as CgTrade;
  const board = async (name: string) => (await req(name, "GET", `/api/conversations/${chat}/scoreboard`)).json();
  const got = (name: string) => sent.filter((s) => s.to === uid[name]);

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await migrate(db, () => {});
    const cg = { background: () => cg } as any;
    const sync = new WalletSync(db, cg, quiet, async () => {});
    calls = new CallService(db, cg, quiet, () => clock);
    calls.currentPrices = async (a: string[]) => new Map(a.map((x) => [x, price[x] ?? null]));
    app = await buildApp({ config: loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" }), db, sync, wa: null, calls, market });
    social = new SocialService(db, calls, new SharingService(db, sync), market, (to, kind, note) => { for (const t of to) sent.push({ to: t, kind, note }); }, () => clock);
    for (const name of ["Ada", "Tobi", "Kunle"]) {
      const kp = nacl.sign.keyPair(), address = bs58.encode(kp.publicKey);
      const x = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address } })).json();
      const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address, nonce: x.nonce, signature: bs58.encode(nacl.sign.detached(new TextEncoder().encode(x.message), kp.secretKey)) } });
      cookies[name] = String(v.headers["set-cookie"]).split(";")[0]!; uid[name] = v.json().userId;
      wallet[name] = (await db.query("SELECT id::int AS id FROM wallets WHERE address = $1", [address])).rows[0].id;
      await store.saveIdentity(db, uid[name]!, ids[name]!, name);
    }
    const make = async (ext: string, title: string, people: string[]) => {
      const c = await store.upsertConversation(db, { externalId: ext, kind: "group", title, memberCount: people.length });
      await store.replaceMembers(db, c, people.map((p) => ({ ids: ids[p]!, key: ids[p]!.pn, name: p, isAdmin: false })));
      for (const p of people) if (uid[p]) await store.follow(db, uid[p]!, c);
      return c;
    };
    chat = await make("1@g.us", "Sample chat", ["Ada", "Tobi", "Kunle", "Zed"]);
    other = await make("2@g.us", "Other chat", ["Ada", "Tobi"]);
    await db.query("UPDATE follows SET created_at = now() - interval '60 days'");
  });
  beforeEach(async () => {
    clock = Date.now(); sent.length = 0; trending = [];
    await db.query("DELETE FROM calls; DELETE FROM evm_calls; DELETE FROM messages; DELETE FROM caller_follows; DELETE FROM caller_rules; DELETE FROM shares; DELETE FROM hidden_tokens; DELETE FROM chain_preferences; DELETE FROM trend_seen; DELETE FROM trend_runs; UPDATE users SET push_prefs = '{}'");
    for (const s of [social as any]) { s.sends.clear(); s.talk.clear(); }
  });
  afterAll(async () => { await app?.close(); await db?.end(); });

  it("follows a caller from the board without giving away who they are", async () => {
    const ref = await call("Ada", wif, 1);
    const b = await board("Tobi");
    expect(b.callers[0]).toMatchObject({ ref, name: "Ada", follow: null });
    expect(b.rules).toEqual({ top3: false, sameCoin: true });
    expect(JSON.stringify(b.callers)).not.toMatch(/"who"|"pn"|"lid"/);
    const put = (name: string, body: object, c = chat) => req(name, "PUT", `/api/conversations/${c}/caller`, body);
    const on = { ref, calls: true, trades: false, everywhere: false };
    expect((await put("Tobi", on)).json().follow).toEqual({ calls: true, trades: false, everywhere: false });
    expect((await board("Tobi")).callers[0].follow.calls).toBe(true);
    expect((await board("Kunle")).callers[0].follow).toBeNull();
    // Not yourself, not from another chat, not signed out, not trades that aren't shared with you.
    expect((await put("Ada", on)).statusCode).toBe(400);
    expect((await put("Tobi", on, other)).statusCode).toBe(404);
    expect((await put("Kunle", on, other)).statusCode).toBe(404);
    expect((await put("Nobody", on)).statusCode).toBe(401);
    expect((await put("Tobi", { ...on, ref: "s1 OR 1=1" })).statusCode).toBe(400);
    expect((await put("Tobi", { ...on, trades: true })).statusCode).toBe(403);
    expect((await put("Tobi", { ...on, calls: false })).json().follow).toBeNull();
    expect((await db.query("SELECT count(*)::int AS n FROM caller_follows")).rows[0].n).toBe(0);
  });

  it("counts every chain and Hyperliquid in the ring around a picture, but not a perp that has ended", async () => {
    await call("Ada", wif, 1); await call("Ada", { network: "bsc", address: "0x" + "c".repeat(40), symbol: "CAKE" }, 2); await call("Tobi", { network: "base", address: "0x" + "d".repeat(40), symbol: "OLD" }, 1);
    await db.query("UPDATE evm_quotes SET observed = now() - interval '2 hours' WHERE network = 'base'"); // an old price is unknown, not a result
    await db.query("INSERT INTO perp_marks (coin, price, observed) VALUES ('ETH', 90, now()) ON CONFLICT (coin) DO UPDATE SET price = 90, observed = now()");
    for (const ended of [false, true]) await db.query(`INSERT INTO perp_calls (conversation_id, caller_pn, caller_lid, caller_name, coin, direction, leverage, entry, seen, called_at, ended_at, ended_by, end_price)
      VALUES ($1,$2,$3,'Ada','ETH','short',5,100,100,now(),$4,$5,$6)`, [chat, ids.Ada!.pn, ids.Ada!.lid, ended ? new Date() : null, ended ? "target" : null, ended ? 10 : null]);
    const ring = async (q: string) => (await req("Tobi", "GET", `/api/profile-rings?ids=${chat}${q}`)).json();
    const group = (await ring(""))[chat];
    expect(group.callParts.map((x: { symbol: string; pct: number }) => [x.symbol, Math.round(x.pct)]).sort()).toEqual([["CAKE", 50], ["ETH", 10], ["WIF", 100]]);
    expect(Math.round(group.pct)).toBe(53);
    expect(Math.round((await ring(`&member=${uid.Ada}`)).ring.calls)).toBe(53); // and in Ada's own ring
    expect((await ring(`&member=${uid.Tobi}`)).ring).toBeNull();
    expect(Math.round((await calls.liveAverages([chat, other])).get(chat)!)).toBe(53); // the ring in the chat list agrees
    expect((await calls.liveAverages([other])).has(other)).toBe(false);
    await db.query("DELETE FROM perp_calls; DELETE FROM perp_marks; DELETE FROM evm_quotes");
  });

  it("sends one notification a person: the caller's to followers, the general one to the rest", async () => {
    await social.follow(uid.Tobi!, chat, { ...ids.Ada!, userId: uid.Ada! }, { calls: true, trades: false, everywhere: false });
    await social.onCall(news("Ada"));
    expect(got("Tobi")).toHaveLength(1); expect(got("Tobi")[0]).toMatchObject({ kind: "callers", note: { title: "Ada: new call, WIF" } });
    expect(got("Kunle")).toHaveLength(1); expect(got("Kunle")[0]!.kind).toBe("calls");
    expect(got("Ada")).toHaveLength(0);
    // Calls off, caller alerts on: only the followed caller gets through.
    sent.length = 0; await db.query("UPDATE users SET push_prefs = '{\"calls\":false}'");
    await social.onCall(news("Ada")); await social.onCall(news("Zed"));
    expect(sent.map((s) => [s.to, s.kind])).toEqual([[uid.Tobi, "callers"]]);
    // A chain switched off in Settings stays quiet.
    sent.length = 0; await db.query("INSERT INTO chain_preferences VALUES ($1, '{solana}')", [uid.Tobi]);
    await social.onCall(news("Ada", cake)); expect(sent).toEqual([]);
  });

  it("follows the top 3 as it changes, and says when two followed callers agree", async () => {
    await social.setRules(uid.Tobi!, chat, { top3: true });
    await call("Ada", wif, 1); await call("Zed", bonk, 0.1);
    await social.onCall(news("Zed", bonk)); expect(got("Tobi")[0]).toMatchObject({ kind: "callers", note: { body: "Top 3 caller in Sample chat" } });
    sent.length = 0; await call("Zed", wif, 2);
    await social.onCall(news("Zed", wif)); expect(got("Tobi")[0]!.note.title).toBe("2 callers picked WIF");
    // The same person repeating themselves isn't a second caller, and off means off.
    sent.length = 0; await call("Zed", wif, 2); await social.onCall(news("Zed", wif)); expect(got("Tobi")[0]!.note.title).toBe("Zed: new call, WIF");
    await social.setRules(uid.Tobi!, chat, { sameCoin: false });
    sent.length = 0; await call("Kunle", wif, 2); await social.onCall(news("Kunle", wif)); expect(got("Tobi")[0]!.note.title).toBe("Kunle: new call, WIF");
  });

  it("tells about trades only while the trader shares them, and never a hidden coin", async () => {
    const ada = { ...ids.Ada!, userId: uid.Ada! };
    await social.follow(uid.Tobi!, chat, ada, { calls: false, trades: true, everywhere: false });
    await social.onTrade(wallet.Ada!, trade(SOL, W)); expect(sent).toEqual([]);
    await db.query("INSERT INTO shares (user_id, conversation_id, status) VALUES ($1,$2,'approved')", [uid.Ada, chat]);
    await call("Ada", wif, 1);
    await social.onTrade(wallet.Ada!, trade(SOL, W)); expect(got("Tobi")[0]!.note.title).toBe("Ada bought WIF");
    expect(sent).toHaveLength(1); expect(JSON.stringify(sent)).not.toMatch(/\$|amount|wallet/i);
    sent.length = 0;
    await social.onTrade(wallet.Ada!, trade(W, SOL, clock, "sell")); expect(got("Tobi")[0]!.note.title).toBe("Ada sold WIF");
    sent.length = 0;
    await social.onTrade(wallet.Ada!, trade(SOL, W, clock - 3 * 3600_000)); // history being filled in
    await db.query("UPDATE wallets SET enabled = false WHERE id = $1", [wallet.Ada]); await social.onTrade(wallet.Ada!, trade(SOL, W));
    await db.query("UPDATE wallets SET enabled = true WHERE id = $1", [wallet.Ada]);
    await db.query("INSERT INTO hidden_tokens (user_id, token_address, conversation_id) VALUES ($1,$2,NULL)", [uid.Ada, W]); await social.onTrade(wallet.Ada!, trade(SOL, W));
    await db.query("DELETE FROM hidden_tokens"); await db.query("UPDATE shares SET status = 'stopped'"); await social.onTrade(wallet.Ada!, trade(SOL, W));
    expect(sent).toEqual([]);
  });

  it("counts what your own chats talk about, and claims early only from its own record", async () => {
    const h = 3600_000, at = (x: number) => new Date(clock - x * h);
    await call("Ada", wif, 1, at(6)); await say("Zed", "WIF looks good", at(5)); await say("Tobi", "$wif", at(4), other); await call("Tobi", wif, 1, at(4), { c: other }); await call("Ada", cake, 2, at(1));
    const rows = async (name: string) => (await req(name, "GET", "/api/market/chats?w=24h&chains=solana,bsc")).json().rows;
    trending = ["solana " + W];
    const t = await rows("Tobi");
    expect(t.map((x: any) => [x.address, x.chats, x.mentions, x.rank, x.earlyHours])).toEqual([[W, 2, 4, 1, null], [CAKE, 1, 1, null, null]]);
    expect(t.map((x: any) => x.rankKnown)).toEqual([true, false]); // no list for that chain: unknown, not "not trending"
    expect((await rows("Kunle"))[0]).toMatchObject({ chats: 1, mentions: 2 }); // not in the other chat
    // Watching before the first message, then the coin appears four hours later.
    const now = clock; trending = ["solana " + B];
    for (const x of [6.5, 3.5, 2.5, 2]) { clock = now - x * h; if (x === 2) trending = ["solana " + W]; await social.recordTrending(["solana"]); }
    clock = now; const mine = async () => (await social.chatTrends(uid.Kunle!, "24h", ["solana"])).rows[0]!;
    expect(await mine()).toMatchObject({ address: W, earlyHours: 4 });
    // Without a reading before the first message, nothing is claimed.
    await db.query("DELETE FROM trend_runs WHERE at < now() - interval '5 hours'"); expect((await mine()).earlyHours).toBeNull();
  });

  it("sums up what you missed, for you alone", async () => {
    const h = 3600_000, at = (x: number) => new Date(clock - x * h);
    await say("Ada", "old", at(10)); await say("Tobi", "mine", at(2)); await say("Zed", "hi", at(2));
    await call("Ada", wif, 1, at(3)); await call("Zed", wif, 1.6, at(2)); await call("Tobi", bonk, 1, at(2)); await call("Ada", cake, 2, at(1));
    const r = (await req("Tobi", "GET", `/api/conversations/${chat}/away?since=${at(5).toISOString()}`)).json();
    expect(r).toMatchObject({ messages: 4, plans: 0 }); expect(r.calls).toHaveLength(3);
    expect(r.coins[0]).toMatchObject({ symbol: "WIF", callers: 2, first: "Ada", pct: 100, risk: null });
    expect(r.first.sentAt).toBe(at(3).toISOString());
    expect((await req("Kunle", "GET", `/api/conversations/${other}/away?since=${at(5).toISOString()}`)).statusCode).toBe(404);
    expect((await req("Tobi", "GET", `/api/conversations/${chat}/away?since=yesterday`)).statusCode).toBe(400);
    // Opening the chat reports when you last looked, then moves it on.
    await db.query("UPDATE follows SET last_read_at = $1", [at(5)]);
    const m = (await req("Tobi", "GET", `/api/conversations/${chat}/messages`)).json(); expect(m.readAt).toBe(at(5).toISOString());
    expect(Date.parse((await req("Tobi", "GET", `/api/conversations/${chat}/messages`)).json().readAt)).toBeGreaterThan(Date.now() - 60_000);
  });

  it("writes a recap that never posts saved names or who made the worst call", async () => {
    const { from } = weekSpan("last", new Date(clock)), day = (d: number) => new Date(from.getTime() + d * 86400_000 + 1000);
    await db.query("INSERT INTO wa_contact_names (user_id, jid, name) VALUES ($1,$2,'Ada from the gym')", [uid.Tobi, ids.Ada!.pn]);
    await call("Ada", wif, 1, day(1)); await call("Zed", bonk, 1, day(2)); await call("Ada", cake, 2, day(3)); await say("Zed", "WIF WIF", day(4)); await call("Zed", wif, 1, day(8));
    const r = (await req("Tobi", "GET", `/api/conversations/${chat}/recap?week=last`)).json();
    expect(r).toMatchObject({ calls: 3, callers: 2, wonPct: 67, best: { symbol: "WIF", name: "Ada from the gym", pct: "100.0" }, worst: { symbol: "BONK", pct: "-50.0" }, talked: { symbol: "WIF", mentions: 2 }, top: { calls: 2, avgPct: "75.0" } });
    expect(r.post).toContain("Best call: WIF +100.0% (Ada)"); expect(r.post).toContain("Worst call: BONK -50.0%\n");
    expect(r.post).not.toMatch(/gym|Zed|—/);
    await db.query("DELETE FROM calls; DELETE FROM evm_calls");
    expect((await req("Tobi", "GET", `/api/conversations/${chat}/recap?week=last`)).json()).toMatchObject({ calls: 0, best: null, post: null });
  });
});
