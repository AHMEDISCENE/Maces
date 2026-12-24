import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as store from "./chats/store.js";
import { CallService } from "./calls/service.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { ChainError, checksum } from "./evm/chain.js";
import { artPath, fetchArt, isPrivate, openArt, pictureType, square } from "./nfts/art.js";
import { nftLink } from "./nfts/links.js";
import { checkAddress, NftSends } from "./nfts/send.js";
import { Nfts } from "./nfts/service.js";
import { looksLikeSpam, NftSources } from "./nfts/sources.js";
import { WalletSync } from "./trades/sync.js";

const SUI = "0x" + "ab".repeat(32), OTHER = "0x" + "11".repeat(20), CONTRACT = "0x" + "c1".repeat(20), OWNER = "0x" + "77".repeat(20), MINT = "9AhKqLR67hwapvG8SA2JFXaCshXc9nALJjpKaHZrsbkw";

describe("nft links and pictures", () => {
  it("reads marketplace links, and only real ones", () => {
    expect(nftLink("look magiceden.io/marketplace/bent_rulers now")).toEqual({ network: "solana", key: "bent_rulers" });
    expect(nftLink("https://opensea.io/collection/night-buses?tab=items")).toEqual({ slug: "night-buses" });
    expect(nftLink(`https://opensea.io/item/base/${CONTRACT}/12`)).toEqual({ network: "base", key: CONTRACT });
    expect(nftLink(`https://magiceden.io/item-details/${MINT}`)).toEqual({ mint: MINT });
    for (const t of ["https://evil-opensea.io/collection/night-buses", "https://opensea.io.evil.com/collection/a", "https://x.com/?u=a@opensea.io/collection/a", "gm", null]) expect(nftLink(t)).toBeNull();
  });
  it("signs picture addresses, so nobody can point Maces at anything else", async () => {
    const p = new URL(artPath("k", "https://pics.example/a.png")!, "https://m.test").searchParams;
    expect(openArt("k", p.get("m")!, p.get("u")!)).toBe("https://pics.example/a.png");
    expect(openArt("k", p.get("m")!, Buffer.from("https://pics.example/b.png").toString("base64url"))).toBeNull();
    expect(openArt("other", p.get("m")!, p.get("u")!)).toBeNull();
    for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.0.1", "::1", "fd00::1", "::ffff:10.0.0.1"]) expect(isPrivate(ip)).toBe(true);
    expect(isPrivate("93.184.216.34")).toBe(false);
    for (const u of ["https://127.0.0.1/a.png", "https://169.254.169.254/latest", "https://localhost/a.png", "http://10.0.0.1/a"]) expect(await fetchArt(u)).toBeNull();
    expect(pictureType(Buffer.from("<svg onload=alert(1)>"))).toBeNull();
  });
  it("spots the usual spam", () => {
    expect(looksLikeSpam("Claim 5000 USDC at jup-drop.com")).toBe(true);
    expect(looksLikeSpam("Bent Ruler #4437")).toBe(false);
  });
});
describe("where an NFT may go", () => {
  const good = checksum("0x" + "a1b2c3d4e5".repeat(4));
  it("takes a wallet on the right chain, and says what's wrong otherwise", () => {
    expect(checkAddress("solana", " " + MINT + " ")).toBe(MINT);
    expect(checkAddress("ethereum", good)).toBe(good.toLowerCase());
    expect(checkAddress("sui", SUI.toUpperCase().replace("0X", "0x"))).toBe(SUI);
    expect(() => checkAddress("solana", good)).toThrow(/0x/);
    expect(() => checkAddress("sui", good)).toThrow(/Ethereum/);
    expect(() => checkAddress("base", SUI)).toThrow(/Sui/);
    const typo = good.slice(0, -1) + (good.endsWith("5") ? "6" : "5");
    expect(() => checkAddress("ethereum", typo)).toThrow(/typing/);
    expect(() => checkAddress("ethereum", "0x" + "0".repeat(40))).toThrow(/Nobody/);
    expect(() => checkAddress("ethereum", "0x000000000000000000000000000000000000dEaD")).toThrow(/Nobody/);
    expect(() => checkAddress("solana", "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL".slice(0, 30))).toThrow();
  });
});

const url = process.env.TEST_DATABASE_URL;
(url ? describe : describe.skip)("nfts", () => {
  let db: Db, app: Awaited<ReturnType<typeof buildApp>>, nfts: Nfts, src: NftSources, sends: NftSends, chat = 0, clock = Date.now(), n = 0, floor = 10, down = false, vol = 70, owner = OWNER, revert = false, code = "0x";
  const cookies: Record<string, string> = {}, uid: Record<string, number> = {}, told: { u: number; body: string }[] = [];
  const who = (k: string) => ({ pn: `23400${k}@s.whatsapp.net`, lid: `900${k}@lid` }), ids: Record<string, any> = { Ada: who("1"), Tobi: who("2"), Kunle: who("3") }, quiet = { info() {}, warn() {}, error() {} };
  const fetchImpl = (async (u: string) => {
    if (down) return new Response("", { status: 503 });
    const x = new URL(u), m = /^\/v2\/collections\/([\w-]+)(\/\w+)?/.exec(x.pathname);
    if (m?.[1] === "none") return Response.json({}, { status: 404 });
    if (m?.[2] === "/stats") return Response.json({ symbol: m[1], floorPrice: floor * 1e9, listedCount: 211, volume7d: vol * 1e9 });
    if (m?.[2] === "/listings") return Response.json([{ tokenMint: MINT, price: floor, token: { image: "https://pics.example/a.png", collectionName: "Bent Rulers" } }]);
    if (m) return Response.json({ symbol: m[1], name: m[1] === "copy_rulers" ? "Bent-Rulers" : "Bent Rulers", image: "https://pics.example/a.png", isBadged: m[1] !== "copy_rulers" });
    if (x.hostname === "graphql.mainnet.sui.io") return Response.json({ data: { address: { objects: { nodes: [], pageInfo: {} } } } });
    return Response.json({}, { status: 404 });
  }) as unknown as typeof fetch;
  const req = (name: string, method: "GET" | "PUT" | "POST" | "DELETE", path: string, payload?: object) => app.inject({ method, url: "/api/nfts" + path, headers: cookies[name] ? { cookie: cookies[name]! } : {}, ...(payload ? { payload } : {}) });
  const says = async (body: string, x: object = {}, name = "Ada") => {
    const id = (await db.query("INSERT INTO messages (conversation_id, wa_id, sender_pn, sender_lid, sender_name, body, kind, sent_at) VALUES ($1,$2,$3,$4,$5,$6,'text',$7) RETURNING id::int AS id", [chat, "n" + ++n, ids[name].pn, ids[name].lid, name, body, new Date(clock)])).rows[0].id;
    return { id, card: await nfts.onMessage({ id, conversationId: chat, sender: ids[name], body, sentAt: new Date(clock), ...x }) };
  };
  const later = async (ms: number) => { clock += ms; (src as any).kept.clear(); await nfts.tick(async (u, _k, body) => { told.push({ u, body }); }); };
  const pin = (name = "Ada", b: object = {}) => req(name, "POST", "/calls", { chat, network: "solana", key: "bent_rulers", ...b });

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await migrate(db, () => {});
    const cg = { background: () => cg } as any, sync = new WalletSync(db, cg, quiet, async () => {}), calls = new CallService(db, cg, quiet, () => clock);
    src = new NftSources({ fetchImpl, now: () => clock, sleep: async () => {}, coinUsd: async () => 100 }); nfts = new Nfts(db, src, () => clock); (nfts as any).topAt = Infinity;
    const evm = { rpc: async (_n: string, method: string, p: any[]) => { if (method === "eth_estimateGas" && revert) throw new ChainError("no", 409, true); return method === "eth_getCode" ? code : method === "eth_estimateGas" ? "0x10000" : p[0].data.startsWith("0x6352211e") ? "0x" + owner.slice(2).padStart(64, "0") : "0x"; }, receipt: async () => ({ ok: true, from: OWNER, to: CONTRACT }) } as any;
    sends = new NftSends(db, src, null, evm, () => clock);
    app = await buildApp({ config: loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" }), db, sync, wa: null, calls, market: { mintRpc: null } as any, nfts });
    for (const name of ["Ada", "Tobi", "Kunle"]) {
      const kp = nacl.sign.keyPair(), address = bs58.encode(kp.publicKey), x = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address } })).json();
      const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address, nonce: x.nonce, signature: bs58.encode(nacl.sign.detached(new TextEncoder().encode(x.message), kp.secretKey)) } });
      cookies[name] = String(v.headers["set-cookie"]).split(";")[0]!; uid[name] = v.json().userId;
      await store.saveIdentity(db, uid[name]!, ids[name], name); await db.query("UPDATE users SET display_name = $2 WHERE id = $1", [uid[name], name]);
    }
    chat = await store.upsertConversation(db, { externalId: "9@g.us", kind: "group", title: "Sample chat", memberCount: 3 });
    for (const p of ["Ada", "Tobi"]) await store.follow(db, uid[p]!, chat);
    await db.query("UPDATE follows SET created_at = now() - interval '1 day'");
  });
  beforeEach(async () => {
    clock = Math.max(clock, Date.now()) + 60_000; floor = 10; down = revert = false; vol = 70; owner = OWNER; code = "0x"; told.length = 0; (src as any).kept.clear(); (src as any).next = { me: 0, os: 0, cg: 0, das: 0, sui: 0 }; (nfts as any).made.clear();
    await db.query("DELETE FROM nft_calls; DELETE FROM nft_links; DELETE FROM nft_dismissed; DELETE FROM nft_watches; DELETE FROM nft_floors; DELETE FROM nft_collections; DELETE FROM nft_sends; DELETE FROM nft_addresses; DELETE FROM messages");
  });
  afterAll(async () => { await app?.close(); await db?.end(); });

  it("puts a card under a link, once a day, and never makes a call of it", async () => {
    expect((await says("magiceden.io/marketplace/bent_rulers")).card).toBe(true);
    expect((await says("again magiceden.io/marketplace/bent_rulers")).card).toBe(false);
    expect((await says("magiceden.io/marketplace/none")).card).toBe(false);
    expect((await says("magiceden.io/marketplace/other", { fromBot: true })).card).toBe(false);
    const d = (await req("Tobi", "GET", "/chat/" + chat)).json();
    expect(d.cards).toHaveLength(1); expect(d.calls).toHaveLength(0);
    expect(d.cards[0]).toMatchObject({ name: "Bent Rulers", floor: 10, coin: "SOL", floorUsd: 1000, verified: true });
    expect(d.cards[0].image).toMatch(/^\/api\/nft-art\?m=/); expect(JSON.stringify(d)).not.toContain("pics.example");
    expect((await req("Kunle", "GET", "/chat/" + chat)).statusCode).toBe(404);
    expect((await req("Kunle", "POST", "/dismiss", { message: d.cards[0].mid })).statusCode).toBe(404);
    expect((await req("Tobi", "POST", "/dismiss", { message: d.cards[0].mid })).statusCode).toBe(200);
    expect((await req("Tobi", "GET", "/chat/" + chat)).json().cards).toHaveLength(0);
    expect((await req("Ada", "GET", "/chat/" + chat)).json().cards).toHaveLength(1);
  });
  it("makes a call only from a tap, scores it by the floor, and keeps it", async () => {
    expect((await pin("Kunle")).statusCode).toBe(404);
    expect((await pin()).statusCode).toBe(200); expect((await pin()).statusCode).toBe(409);
    floor = 12; await later(3600_000);
    const [c] = (await req("Tobi", "GET", "/chat/" + chat)).json().calls;
    expect(c).toMatchObject({ who: "Ada", calledAt: 10, floor: 12, isYou: false }); expect(c.pct).toBeCloseTo(20);
    expect((await req("Tobi", "GET", "/board/" + chat)).json().people[0]).toMatchObject({ who: "Ada", calls: 1, up: 1 });
    expect((await req("Kunle", "GET", "/board/" + chat)).statusCode).toBe(404);
    expect((await req("Kunle", "GET", "/c/solana/bent_rulers")).json().calls).toHaveLength(0);
    expect((await req("Ada", "GET", "/calls")).json().calls).toHaveLength(1);
    expect((await req("Ada", "GET", "/list?sort=mine")).json().rows[0]).toMatchObject({ key: "bent_rulers", calls: 1 });
    expect((await req("Kunle", "GET", "/list?sort=mine")).json().rows).toHaveLength(0);
    expect((await app.inject({ method: "DELETE", url: "/api/nfts/calls/" + c.id, headers: { cookie: cookies.Ada! } })).statusCode).toBe(404);
  });
  it("shows the last numbers when a source is down, and won't start a call from them", async () => {
    await req("Ada", "GET", "/c/solana/bent_rulers"); clock += 3600_000; (src as any).kept.clear(); down = true;
    const d = (await req("Ada", "GET", "/c/solana/bent_rulers")).json();
    expect(d.collection).toMatchObject({ floor: 10, fresh: false });
    expect((await pin()).statusCode).toBe(409);
    expect((await req("Ada", "GET", "/c/solana/unseen")).statusCode).toBeGreaterThanOrEqual(500);
  });
  it("points out a copy, and never calls the unknown good", async () => {
    await req("Ada", "GET", "/c/solana/bent_rulers");
    const d = (await req("Ada", "GET", "/c/solana/copy_rulers")).json(), by = Object.fromEntries(d.checks.map((c: any) => [c.id, c.state]));
    expect(d.twin).toMatchObject({ key: "bent_rulers" }); expect(by).toMatchObject({ verified: "care", name: "bad", owners: "none", holder: "none", age: "none" });
  });
  it("tells only the person tracking, once", async () => {
    expect((await req("Ada", "PUT", "/c/solana/bent_rulers/watch", { above: 9 })).statusCode).toBe(400);
    expect((await req("Ada", "PUT", "/c/solana/bent_rulers/watch", { moves: true, above: 12, below: 5 })).json().watch).toMatchObject({ moves: true, above: 12, below: 5 });
    floor = 13; await later(24 * 3600_000); expect(told).toHaveLength(2); expect(told.every((t) => t.u === uid.Ada)).toBe(true);
    expect(told.map((t) => t.body).join()).toMatch(/past your alert.*up 30%/s); expect(told[0]!.body).toContain("not what yours is worth");
    await later(3600_000); expect(told).toHaveLength(2);
    expect((await req("Ada", "GET", "/c/solana/bent_rulers")).json().watch).toMatchObject({ above: null, below: 5 });
    expect((await req("Tobi", "GET", "/c/solana/bent_rulers")).json().watch).toMatchObject({ moves: false, above: null, below: null });
  });
  it("keeps Sui addresses and wallets private to their owner", async () => {
    expect((await req("Ada", "POST", "/sui", { address: "0x123" })).statusCode).toBe(400);
    expect((await req("Ada", "POST", "/sui", { address: SUI })).statusCode).toBe(200);
    const w = (await req("Ada", "GET", "/mine")).json().wallets.find((x: any) => x.network === "sui");
    expect((await req("Ada", "GET", "/sui")).json()).toEqual({ wallets: [{ id: w.id, address: SUI }] }); expect((await req("Tobi", "GET", "/sui")).json()).toEqual({ wallets: [] });
    expect(w.address).toBe(SUI); expect((await req("Tobi", "GET", "/mine")).json().wallets.some((x: any) => x.network === "sui")).toBe(false);
    expect((await req("Tobi", "GET", `/receive?network=sui&wallet=${w.id}`)).statusCode).toBe(404);
    expect((await req("Ada", "GET", `/receive?network=sui&wallet=${w.id}`)).json()).toMatchObject({ address: SUI, qr: expect.stringMatching(/^data:image\/png/) });
    expect((await req("Tobi", "DELETE", "/sui/" + w.id)).statusCode).toBe(404); expect((await req("Ada", "DELETE", "/sui/" + w.id)).statusCode).toBe(200);
    expect((await req("Ada", "POST", "/send", { network: "ethereum", id: `${CONTRACT}:5`, to: OTHER })).statusCode).toBe(404);
    expect((await app.inject({ url: "/api/nfts/mine" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/nft-art?m=" + "a".repeat(22) + "&u=abc", headers: { cookie: cookies.Ada! } })).statusCode).toBe(404);
  });
  it("uses an NFT you hold as your picture, and drops it once it has left", async () => {
    const real = src.wallet.bind(src), png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const piece = { id: MINT, network: "solana", wallet: "w", name: "Bent Ruler #1", image: "https://pics.example/a.png", group: null, groupName: null, known: true, kind: "", quantity: 1, stuck: null, spam: false };
    let held = true, broken = false; src.wallet = (async () => { if (broken) throw new Error("down"); return { pieces: held ? [piece] : [], more: false }; }) as any;
    const me = async () => (await app.inject({ url: "/api/me", headers: { cookie: cookies.Ada! } })).json();
    try {
      expect((await square(png))!.subarray(0, 3).toString("hex")).toBe("ffd8ff");
      await expect(nfts.picture(uid.Ada!, "solana", MINT, async () => null)).rejects.toThrow(/picture/);
      const a = await nfts.picture(uid.Ada!, "solana", MINT, async () => png); expect(a).toMatch(/^nft-[\w-]{22}$/);
      const pic = (await me()).pic; expect(pic).toBe(`/assets/av/${a}.jpg`); expect(pic).not.toContain(MINT);
      expect((await app.inject({ url: pic })).headers["content-type"]).toBe("image/jpeg");
      expect((await app.inject({ url: "/assets/av/nft-" + "A".repeat(22) + ".jpg" })).statusCode).toBe(404);
      expect((await app.inject({ method: "PUT", url: "/api/me/avatar", headers: { cookie: cookies.Tobi! }, payload: { avatar: a } })).statusCode).toBe(400);
      broken = true; await later(13 * 3600_000); await later(13 * 3600_000); expect((await me()).avatar).toBe(a);
      broken = false; held = false; await later(13 * 3600_000); expect((await me()).avatar).toBe(a);
      await later(13 * 3600_000); expect((await me()).avatar).toBeNull(); expect((await app.inject({ url: pic })).statusCode).toBe(404);
      expect((await req("Ada", "PUT", "/picture", { network: "solana", id: MINT })).statusCode).toBe(404);
      held = true; await nfts.picture(uid.Ada!, "solana", MINT, async () => png);
      await app.inject({ method: "PUT", url: "/api/me/avatar", headers: { cookie: cookies.Ada! }, payload: { avatar: null } });
      expect((await db.query("SELECT 1 FROM nft_pictures")).rows).toHaveLength(0);
    } finally { src.wallet = real; }
  });
  it("prepares one exact transfer, and settles it from the chain", async () => {
    const p = { id: `${CONTRACT}:5`, network: "ethereum", wallet: OWNER, name: "Night Bus #5", image: null, group: null, groupName: null, known: true, kind: "erc721", quantity: 1, stuck: null, spam: false } as const;
    const r = await sends.prepare(uid.Ada!, { ...p }, OTHER);
    expect(r).toMatchObject({ to: OTHER, warn: null, before: "new", step: { chainId: 1, tx: { to: CONTRACT, value: "0x0", data: "0x42842e0e" + OWNER.slice(2).padStart(64, "0") + OTHER.slice(2).padStart(64, "0") + "5".padStart(64, "0") } } });
    await expect(sends.sent(uid.Tobi!, r.id, { hash: "0x" + "a".repeat(64) })).rejects.toThrow(/too long/);
    await sends.sent(uid.Ada!, r.id, { hash: "0x" + "a".repeat(64) });
    await expect(sends.sent(uid.Ada!, r.id, { hash: "0x" + "b".repeat(64) })).rejects.toThrow();
    expect(await sends.status(uid.Tobi!, r.id)).toBeNull(); expect(await sends.status(uid.Ada!, r.id)).toMatchObject({ status: "success" });
    expect((await sends.prepare(uid.Ada!, { ...p }, OTHER)).before).toBe("sent");
    await expect(sends.prepare(uid.Ada!, { ...p }, OWNER)).rejects.toThrow(/already in/);
    await expect(sends.prepare(uid.Ada!, { ...p }, CONTRACT)).rejects.toThrow(/contract/);
    await expect(sends.prepare(uid.Ada!, { ...p, stuck: "Locked" }, OTHER)).rejects.toThrow("Locked");
    code = "0x6001"; expect((await sends.prepare(uid.Ada!, { ...p }, OTHER)).warn).toMatch(/smart wallet/);
    revert = true; await expect(sends.prepare(uid.Ada!, { ...p }, OTHER)).rejects.toThrow(/test run/);
    owner = OTHER; await expect(sends.prepare(uid.Ada!, { ...p }, "0x" + "22".repeat(20))).rejects.toThrow(/any more/);
  });
});
