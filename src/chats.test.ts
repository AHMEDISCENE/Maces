import { Api } from "telegram";
import bigInt from "big-integer";
import { removeChannelMessages } from "./telegram/manager.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as store from "./chats/store.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { Sealer } from "./lib/crypto.js";
import { WalletSync } from "./trades/sync.js";
import { WhatsAppManager } from "./whatsapp/manager.js";

// Privacy and chat behaviour end to end, with a real Postgres and no real WhatsApp.
const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;

const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const KUNLE = { pn: "2340001@s.whatsapp.net", lid: "9001@lid" };
const ADA = { pn: "2340002@s.whatsapp.net", lid: "9002@lid" };
const TOBI = { pn: "2340003@s.whatsapp.net", lid: "9003@lid" };
const SEYI = { pn: "2340004@s.whatsapp.net", lid: null };
const GROUP = "120363000000000001@g.us";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

const balancesPayload = (address: string, extra: object[] = []) => ({
  data: { id: address, type: "wallet_balance", attributes: { wallet_address: address, total_value_usd: "0", total_holdings: 0, networks: [], balances: [
    { network: "solana", address: "11111111111111111111111111111111", token_type: "native", name: "Solana", symbol: "SOL", decimals: 9, coingecko_coin_id: "solana", balance_raw: "0", balance: "10", price_usd: "80", value_usd: "800", h24_price_change_percentage: "0", total_reserve_in_usd: null },
    ...extra,
  ] } },
});

run("chats and sharing end to end", () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let wa: WhatsAppManager;
  const cookies: Record<string, string> = {};
  const uids: Record<string, number> = {};
  let convoId = 0;

  async function signIn(name: string) {
    const kp = nacl.sign.keyPair();
    const address = bs58.encode(kp.publicKey);
    const n = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address } })).json();
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(n.message), kp.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address, nonce: n.nonce, signature } });
    cookies[name] = String(v.headers["set-cookie"]).split(";")[0]!;
    uids[name] = v.json().userId;
    return address;
  }
  const get = (who: string, u: string) => app.inject({ method: "GET", url: u, headers: { cookie: cookies[who]! } });
  const post = (who: string, u: string, payload: object) => app.inject({ method: "POST", url: u, headers: { cookie: cookies[who]! }, payload });
  const patch = (who: string, u: string, payload: object) => app.inject({ method: "PATCH", url: u, headers: { cookie: cookies[who]! }, payload });
  const memberRow = async (viewer: string, name: string) =>
    (await get(viewer, `/api/conversations/${convoId}`)).json().members.find((m: any) => m.name === name);

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
    const config = loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" });
    const cg = new CoinGecko({ apiKey: "test", fetchImpl: (async () => new Response("{}", { status: 500 })) as typeof fetch, sleep: async () => {} });
    const sync = new WalletSync(db, cg, quiet, async () => {});
    wa = new WhatsAppManager(db, new Sealer("ab".repeat(32)), quiet);
    app = await buildApp({ config, db, sync, wa });

    const addr: Record<string, string> = {};
    for (const n of ["Kunle", "Ada", "Tobi"]) addr[n] = await signIn(n);
    await store.saveIdentity(db, uids.Kunle!, KUNLE, "Kunle");
    await store.saveIdentity(db, uids.Ada!, ADA, "Ada");
    await store.saveIdentity(db, uids.Tobi!, TOBI, "Tobi");

    // Ada holds SOL ($800) and WIF ($200). Prices are test values.
    const adaWallet = (await db.query("SELECT id FROM wallets WHERE user_id = $1", [uids.Ada])).rows[0].id;
    await db.query("INSERT INTO wallet_snapshots (wallet_id, kind, payload) VALUES ($1, 'balances', $2)", [
      adaWallet,
      JSON.stringify(balancesPayload(addr.Ada!, [
        { network: "solana", address: WIF, token_type: "spl", name: "dogwifhat", symbol: "WIF", decimals: 6, coingecko_coin_id: null, balance_raw: "0", balance: "100", price_usd: "2", value_usd: "200", h24_price_change_percentage: "0", total_reserve_in_usd: "50000000" },
      ])),
    ]);
    const kunleWallet = (await db.query("SELECT id FROM wallets WHERE user_id = $1", [uids.Kunle])).rows[0].id;
    await db.query("INSERT INTO wallet_snapshots (wallet_id, kind, payload) VALUES ($1, 'balances', $2)", [kunleWallet, JSON.stringify(balancesPayload(addr.Kunle!))]);

    // The group as WhatsApp reports it: Ada appears only by her private LID; Seyi is not on Maces.
    convoId = await store.upsertConversation(db, { externalId: GROUP, kind: "group", title: "Lagos Degens", memberCount: 4 });
    await store.replaceMembers(db, convoId, [
      { ids: KUNLE, key: KUNLE.pn, name: "Kunle", isAdmin: true },
      { ids: { pn: null, lid: ADA.lid }, key: ADA.lid, name: "Ada", isAdmin: false },
      { ids: TOBI, key: TOBI.pn, name: "Tobi", isAdmin: false },
      { ids: SEYI, key: SEYI.pn, name: "Seyi", isAdmin: false },
    ]);
    for (const n of ["Kunle", "Ada"]) await store.follow(db, uids[n]!, convoId);
  });
  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  it("shares nothing until approved, and asks each member once", async () => {
    const ada = await memberRow("Kunle", "Ada");
    expect(ada).toMatchObject({ onMaces: true, visible: false, why: "not_approved", summary: null });
    const list = (await get("Ada", "/api/conversations")).json().conversations;
    expect(list[0]).toMatchObject({ title: "Lagos Degens", needsSharingDecision: true });
  });

  it("a friend can ask: a Not now asks again, once a day, and your own row says whether you share", async () => {
    expect((await memberRow("Ada", "Ada")).sharedHere).toBe(false);
    await post("Ada", "/api/sharing/decision", { conversationId: convoId, status: "not_now" });
    expect((await get("Ada", "/api/conversations")).json().conversations[0].needsSharingDecision).toBe(false);
    expect((await post("Kunle", `/api/conversations/${convoId}/members/${uids.Ada}/ask-share`, {})).statusCode).toBe(200);
    expect((await get("Ada", "/api/conversations")).json().conversations[0].needsSharingDecision).toBe(true);
    expect((await post("Kunle", `/api/conversations/${convoId}/members/${uids.Ada}/ask-share`, {})).statusCode).toBe(429);
  });

  it("matches a member known only by private LID, and shows people not on Maces as invites", async () => {
    expect((await memberRow("Kunle", "Ada")).userId).toBe(uids.Ada);
    expect(await memberRow("Kunle", "Seyi")).toMatchObject({ onMaces: false, why: "not_on_maces" });
  });

  it("after approval, members see the total and never the wallet address", async () => {
    expect((await post("Ada", "/api/sharing/decision", { conversationId: convoId, status: "approved" })).statusCode).toBe(200);
    const ada = await memberRow("Kunle", "Ada");
    expect(ada.visible).toBe(true);
    expect(ada.summary.totalValueUsd).toBe("1000.00");
    const full = (await get("Kunle", `/api/conversations/${convoId}/members/${uids.Ada}/portfolio`)).json();
    expect(full.walletAddress).toBe("");
    expect(full.attribution).toBe("Data by Jupiter, DEX Screener and others");
  });

  it("hidden tokens leave the friend's view and its totals, but not the owner's", async () => {
    await post("Ada", "/api/sharing/hidden", { tokenAddress: WIF });
    const seen = (await get("Kunle", `/api/conversations/${convoId}/members/${uids.Ada}/portfolio`)).json();
    expect(seen.totalValueUsd).toBe("800.00");
    expect(seen.holdings.map((h: any) => h.symbol)).toEqual(["SOL"]);
    const own = (await get("Ada", `/api/conversations/${convoId}/members/${uids.Ada}/portfolio`)).json();
    expect(own.totalValueUsd).toBe("1000.00");
  });

  it("pause hides Ada everywhere until she resumes", async () => {
    await patch("Ada", "/api/sharing/settings", { paused: true });
    expect((await memberRow("Kunle", "Ada"))).toMatchObject({ visible: false, why: "paused" });
    expect((await get("Kunle", `/api/conversations/${convoId}/members/${uids.Ada}/portfolio`)).statusCode).toBe(403);
    await patch("Ada", "/api/sharing/settings", { paused: false });
    expect((await memberRow("Kunle", "Ada")).visible).toBe(true);
  });

  it("share with all still asks first in groups over the limit", async () => {
    await patch("Kunle", "/api/sharing/settings", { shareWithAll: true });
    expect((await memberRow("Ada", "Kunle")).visible).toBe(true);
    await patch("Kunle", "/api/sharing/settings", { largeGroupLimit: 3 });
    expect(await memberRow("Ada", "Kunle")).toMatchObject({ visible: false, why: "large_group" });
    await patch("Kunle", "/api/sharing/settings", { shareWithAll: false, largeGroupLimit: 50 });
  });

  it("people who do not follow a chat cannot open it", async () => {
    expect((await get("Tobi", `/api/conversations/${convoId}`)).statusCode).toBe(404);
    expect((await get("Tobi", `/api/conversations/${convoId}/members/${uids.Ada}/portfolio`)).statusCode).toBe(404);
  });

  it("pins up to 3 chats at the top, and folders hold only chats you follow", async () => {
    const extra: number[] = [];
    for (let i = 0; i < 3; i++) {
      const id = await store.upsertConversation(db, { externalId: `12036300000000${i}77@g.us`, kind: "group", title: `Sample ${i}`, memberCount: 3 });
      await store.follow(db, uids.Kunle!, id); extra.push(id);
    }
    for (const id of [extra[0]!, extra[1]!, convoId]) expect((await post("Kunle", `/api/conversations/${id}/pin`, { pinned: true })).statusCode).toBe(200);
    expect((await post("Kunle", `/api/conversations/${extra[2]}/pin`, { pinned: true })).statusCode).toBe(409);
    const list = (await get("Kunle", "/api/conversations")).json().conversations;
    expect(list.slice(0, 3).map((c: any) => c.id)).toEqual([extra[0], extra[1], convoId]);
    expect(list.slice(0, 3).every((c: any) => c.pinned)).toBe(true);
    expect((await post("Kunle", `/api/conversations/${extra[0]}/pin`, { pinned: false })).statusCode).toBe(200);
    expect((await post("Kunle", `/api/conversations/${extra[2]}/pin`, { pinned: true })).statusCode).toBe(200);

    // Ada does not follow extra[0]: it is dropped from her folder.
    const f = (await post("Ada", "/api/folders", { name: "Degens", chatIds: [convoId, extra[0]] })).json();
    expect(f.folders).toEqual([{ id: f.id, name: "Degens", platform: "whatsapp", chatIds: [convoId] }]);
    expect((await get("Kunle", "/api/folders")).json().folders).toEqual([]);
    expect((await app.inject({ method: "DELETE", url: `/api/folders/${f.id}`, headers: { cookie: cookies.Kunle! } })).json().folders).toEqual([]);
    expect((await get("Ada", "/api/folders")).json().folders).toHaveLength(1);
  });

  it("rejects unknown settings", async () => {
    expect((await patch("Ada", "/api/sharing/settings", { isAdmin: true })).statusCode).toBe(400);
  });

  it("matches Telegram ids per viewer and scopes equal channel numbers to their channel", async () => {
    const a = uids.Ada!, b = uids.Kunle!;
    const group = async (externalId: string) => {
      const cid = await store.upsertConversation(db, { externalId, title: "Sample", kind: "group", memberCount: 2 });
      await store.follow(db,a,cid);
      await store.follow(db,b,cid);
      return cid;
    };
    const c = await group("-71@tgg"), one = await group("-100701@tgg"), two = await group("-100702@tgg");
    const base = { sender: ADA, senderName: "Sample", body: "sample", kind: "text" as const, sentAt: new Date() };
    await store.saveMessage(db,{ ...base, conversationId:c, waId:"d:sample", account:"1@tg", extOwner:a, extMsgId:9 });
    await store.saveMessage(db,{ ...base, conversationId:c, waId:"d:sample", account:"2@tg", extOwner:b, extMsgId:10 });
    for (const cid of [one,two]) await store.saveMessage(db,{ ...base, conversationId:cid, waId:"10", extOwner:b, extMsgId:10 });
    const count = async (uid: number, cid: number) => (await db.query("SELECT id FROM visible_messages($1) WHERE conversation_id=$2",[uid,cid])).rowCount;
    await store.removeTelegramMessages(db,b,"wrong@tg",[10]);
    expect(await count(b,c)).toBe(1);
    await store.removeTelegramMessages(db,b,"2@tg",[10]);
    expect(await count(b,c)).toBe(0);
    expect(await count(a,c)).toBe(1);
    expect(await count(b,one)).toBe(1);
    await removeChannelMessages(db,b,new Api.UpdateDeleteChannelMessages({ channelId:bigInt(701),messages:[10],pts:1,ptsCount:1 }));
    expect(await count(a,one)).toBe(0);
    expect(await count(a,two)).toBe(1);
    await db.query("DELETE FROM conversations WHERE id=ANY($1::bigint[])",[[c,one,two]]);
  });

  it("stores text from followed chats only, with media as placeholders", async () => {
    const s = wa._testSession(uids.Kunle!, KUNLE);
    const now = Math.floor(Date.now() / 1000) + 5;
    await wa.handleMessage(uids.Kunle!, s, { key: { remoteJid: GROUP, id: "m1", participant: ADA.lid, fromMe: false }, message: { conversation: "just aped something new" }, pushName: "Ada", messageTimestamp: now });
    await wa.handleMessage(uids.Kunle!, s, { key: { remoteJid: GROUP, id: "m2", fromMe: true }, message: { audioMessage: {} }, messageTimestamp: now + 1 });
    // the same message arriving through Ada's own session is stored once
    await wa.handleMessage(uids.Kunle!, s, { key: { remoteJid: GROUP, id: "m1", participant: ADA.lid }, message: { conversation: "just aped something new" }, messageTimestamp: now });
    // a chat nobody follows is ignored
    await wa.handleMessage(uids.Kunle!, s, { key: { remoteJid: "999@g.us", id: "m3", participant: ADA.lid }, message: { conversation: "private" }, messageTimestamp: now });
    const msgs = (await get("Kunle", `/api/conversations/${convoId}/messages`)).json().messages;
    expect(msgs).toMatchObject([
      { body: "just aped something new", senderName: "Ada", isYou: false },
      { body: "[voice note]", kind: "placeholder", isYou: true },
    ]);
    expect((await db.query("SELECT count(*)::int AS n FROM messages")).rows[0].n).toBe(2);
    // search finds text in this chat, any case; % is matched as a plain character
    const found = (await get("Kunle", `/api/conversations/${convoId}/search?q=APED`)).json().results;
    expect(found).toMatchObject([{ body: "just aped something new", senderName: "Ada", isYou: false }]);
    expect((await get("Kunle", `/api/conversations/${convoId}/search?q=%25%25`)).json().results).toEqual([]);
    expect((await get("Kunle", `/api/conversations/${convoId}/search?q=private`)).json().results).toEqual([]);
  });
  it("scopes local WhatsApp removals, then prevents a revoked message returning", async () => {
    const s = wa._testSession(uids.Kunle!, KUNLE);
    const msg = { key: { remoteJid: GROUP, id: "removal", participant: ADA.lid }, message: { conversation: "sample-removal" }, messageTimestamp: Date.now()/1000 + 20 };
    const visible = async (viewer: string) => (await get(viewer, `/api/conversations/${convoId}/messages`)).body.includes("sample-removal");
    await wa.handleMessage(uids.Kunle!, s, msg);
    expect(await visible("Kunle")).toBe(true);
    await wa.handleMessage(uids.Kunle!, s, msg, "me");
    expect(await visible("Kunle")).toBe(false);
    for (const path of ["/api/conversations", "/api/conversations/" + convoId + "/search?q=sample-removal"]) {
      const mine = await get("Kunle", path);
      expect(mine.statusCode).toBe(200);
      expect(mine.body).not.toContain("sample-removal");
      expect((await get("Ada",path)).body).toContain("sample-removal");
    }
    expect(await visible("Ada")).toBe(true);
    await wa.handleMessage(uids.Kunle!, s, msg, "everyone");
    await wa.handleMessage(uids.Kunle!, s, msg);
    expect(await visible("Ada")).toBe(false);
    expect((await db.query("SELECT id FROM messages WHERE wa_id='removal'")).rowCount).toBe(0);
  });


  it("keeps both sides of a one-on-one chat when WhatsApp uses private ids", async () => {
    const s = wa._testSession(uids.Kunle!, KUNLE);
    const direct = await store.upsertConversation(db, { externalId: [KUNLE.pn, ADA.pn].sort().join("|"), kind: "direct", title: null, memberCount: 2 });
    await store.replaceMembers(db, direct, [
      { ids: KUNLE, key: KUNLE.pn, name: null, isAdmin: false },
      { ids: ADA, key: ADA.pn, name: "Ada", isAdmin: false },
    ]);
    await store.follow(db, uids.Kunle!, direct);
    const now = Math.floor(Date.now() / 1000) + 10;
    // Ada writes from her private id; WhatsApp adds her number as the alt id.
    await wa.handleMessage(uids.Kunle!, s, { key: { remoteJid: ADA.lid, remoteJidAlt: ADA.pn, id: "d1", fromMe: false }, message: { conversation: "Oh nice" }, pushName: "Ada", messageTimestamp: now });
    // Kunle replies from his phone: the alt id on his own message is HIS number, not Ada's.
    await wa.handleMessage(uids.Kunle!, s, { key: { remoteJid: ADA.lid, remoteJidAlt: KUNLE.pn, id: "d2", fromMe: true }, message: { conversation: "Thank you Chief" }, messageTimestamp: now + 1 });
    const msgs = (await get("Kunle", `/api/conversations/${direct}/messages`)).json().messages;
    expect(msgs.map((m: { body: string; isYou: boolean }) => [m.body, m.isYou])).toEqual([["Oh nice", false], ["Thank you Chief", true]]);
    await db.query("DELETE FROM messages WHERE wa_id IN ('d1','d2')");
  });

  it("says why someone in a one-on-one chat can't be paid yet", async () => {
    const direct = (await db.query("SELECT id::int AS id FROM conversations WHERE external_id = $1", [[KUNLE.pn, ADA.pn].sort().join("|")])).rows[0].id;
    for (const [who, ids] of [["Kunle", KUNLE], ["Ada", ADA]] as const) {
      await db.query("INSERT INTO chat_identities (user_id, platform, pn_jid, lid_jid) VALUES ($1, 'whatsapp', $2, $3) ON CONFLICT DO NOTHING", [uids[who], ids.pn, ids.lid]);
    }
    const people = async () => (await get("Kunle", `/api/pay/people?conversationId=${direct}`)).json();
    // Ada uses Maces but doesn't follow this chat
    expect(await people()).toMatchObject({ people: [], missing: [{ why: "not_following" }] });
    // Ada follows another copy of the same chat
    const copy = await store.upsertConversation(db, { externalId: "copy-of-direct", kind: "direct", title: null, memberCount: 2 });
    await store.replaceMembers(db, copy, [{ ids: KUNLE, key: KUNLE.pn, name: null, isAdmin: false }, { ids: ADA, key: ADA.pn, name: null, isAdmin: false }]);
    await store.follow(db, uids.Ada!, copy);
    expect((await people()).missing).toMatchObject([{ why: "other_copy" }]);
    // Following the same chat: Ada is listed, no addresses
    await store.follow(db, uids.Ada!, direct);
    const r = await people();
    expect(r.people.map((x: { userId: number }) => x.userId)).toEqual([uids.Ada]);
    expect(r.missing).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/@s\.whatsapp|@lid/);
    await db.query("DELETE FROM conversations WHERE id = $1", [copy]);
  });

  it("invites show no member names or numbers, expire, and are single use", async () => {
    const inv = (await post("Kunle", "/api/invites", { conversationId: convoId })).json();
    expect(inv.link).toBe(`https://maces.test/invite/${inv.token}`);
    const info = await app.inject({ method: "GET", url: `/api/invites/${inv.token}` });
    expect(info.json()).toMatchObject({ chatTitle: "Lagos Degens", memberCount: 4 });
    expect(JSON.stringify(info.json())).not.toMatch(/2340|Ada|Tobi|Seyi/);
    expect((await post("Tobi", `/api/invites/${inv.token}/accept`, {})).statusCode).toBe(200);
    expect((await post("Tobi", `/api/invites/${inv.token}/accept`, {})).statusCode).toBe(410);
    await db.query("UPDATE invites SET expires_at = now() - interval '1 minute'");
    expect((await app.inject({ method: "GET", url: `/api/invites/${inv.token}` })).statusCode).toBe(410);
  });

  it("stores WhatsApp logins encrypted", async () => {
    const { usePostgresAuthState } = await import("./whatsapp/auth-state.js");
    const { saveCreds, state } = await usePostgresAuthState(db, new Sealer("ab".repeat(32)), uids.Kunle!);
    await saveCreds();
    const raw = (await db.query("SELECT value FROM wa_auth WHERE user_id = $1 AND key = 'creds'", [uids.Kunle])).rows[0].value as Buffer;
    expect(raw.toString("utf8")).not.toContain("noiseKey");
    const again = await usePostgresAuthState(db, new Sealer("ab".repeat(32)), uids.Kunle!);
    expect(again.state.creds.registrationId).toBe(state.creds.registrationId);
  });
});
