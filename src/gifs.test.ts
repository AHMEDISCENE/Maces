import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { CoinGecko } from "./coingecko/client.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { Giphy } from "./gifs/giphy.js";
import { WalletSync } from "./trades/sync.js";
import { saveReaction } from "./chats/store.js";
import { extractText, mediaOf, pinOf, reactionOf } from "./whatsapp/text.js";

// GIF search, GIF sending checks, and stickers kept from chats. Every key, id and link is test data.
const url = process.env.TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
const quiet = { info: () => {}, warn: () => {}, error: () => {} };

describe("stickers and GIFs in messages", () => {
  it("labels GIFs and finds media worth keeping", () => {
    expect(extractText({ videoMessage: { gifPlayback: true } })).toEqual({ body: "[gif]", kind: "placeholder" });
    expect(extractText({ videoMessage: {} })).toEqual({ body: "[video]", kind: "placeholder" });
    expect(mediaOf({ stickerMessage: { fileLength: 30000 } })).toEqual({ kind: "sticker", mime: "image/webp", size: 30000 });
    expect(mediaOf({ ephemeralMessage: { message: { videoMessage: { gifPlayback: true, fileLength: 900000 } } } })?.kind).toBe("gif");
    expect(mediaOf({ imageMessage: {} })?.kind).toBe("image"); // photos can now be viewed
  });
  it("reads reactions made in WhatsApp", () => {
    expect(reactionOf({ reactionMessage: { key: { id: "SAMPLER" }, text: "🔥" } })).toEqual({ waId: "SAMPLER", emoji: "🔥" });
    expect(reactionOf({ reactionMessage: { key: { id: "SAMPLER" }, text: "" } })).toEqual({ waId: "SAMPLER", emoji: "" });
    expect(reactionOf({ conversation: "gm" })).toBeNull();
  });
  it("reads pins made in WhatsApp", () => {
    expect(pinOf({ pinInChatMessage: { key: { id: "SAMPLEPIN" }, type: 1 }, messageContextInfo: { messageAddOnDurationInSecs: 86400 } })).toEqual({ waId: "SAMPLEPIN", seconds: 86400 });
    expect(pinOf({ pinInChatMessage: { key: { id: "SAMPLEPIN" }, type: 2 } })).toEqual({ waId: "SAMPLEPIN", seconds: 0 });
    expect(pinOf({ conversation: "hi" })).toBeNull();
  });
});

run("gifs", () => {
  let db: Db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const cookies: Record<string, string> = {};
  const uids: Record<string, number> = {};
  const seen: string[] = [];
  const media = (n: number) => `https://media${n}.giphy.com/media/abc/200w.webp`;
  const fake = (async (input: string | URL | Request) => {
    const u = new URL(String(input));
    seen.push(u.pathname + "?" + u.searchParams.toString());
    const gif = (id: string, preview: string) => ({ id, title: "Sample " + id, images: { fixed_width: { webp: preview, width: "200", height: "150" }, fixed_height: { mp4: "https://media1.giphy.com/media/abc/200.mp4", mp4_size: "300000" } } });
    if (u.pathname === "/v1/gifs/search") return new Response(JSON.stringify({ data: [gif("SampleA1", media(2)), gif("SampleB2", "https://evil.example/x.webp")] }));
    if (u.pathname === "/v1/gifs/trending") return new Response(JSON.stringify({ data: [gif("SampleT1", media(3))] }));
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  async function signIn(name: string) {
    const kp = nacl.sign.keyPair();
    const address = bs58.encode(kp.publicKey);
    const r = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address } })).json();
    const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(r.message), kp.secretKey));
    const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address, nonce: r.nonce, signature } });
    cookies[name] = String(v.headers["set-cookie"]).split(";")[0]!;
    uids[name] = (await app.inject({ method: "GET", url: "/api/me", headers: { cookie: cookies[name]! } })).json().userId;
  }
  const get = (who: string, u: string) => app.inject({ method: "GET", url: u, headers: { cookie: cookies[who]! } });

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await migrate(db, () => {});
    const config = loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" });
    const cg = new CoinGecko({ apiKey: "test", fetchImpl: (async () => new Response("{}", { status: 404 })) as typeof fetch, sleep: async () => {} });
    app = await buildApp({ config, db, sync: new WalletSync(db, cg, quiet, async () => {}), giphy: new Giphy({ apiKey: "test-key", baseUrl: "https://giphy.test/v1", fetchImpl: fake }) });
    await signIn("Ada");
    await signIn("Tobi");
  });
  afterAll(async () => { await app?.close(); await db?.end(); });

  it("searches through the server and passes on only Giphy links", async () => {
    expect((await get("Ada", "/api/me")).json().gifs).toBe(true);
    const r = (await get("Ada", "/api/gifs?q=moon")).json();
    expect(r.gifs).toEqual([{ id: "SampleA1", title: "Sample SampleA1", preview: media(2), width: 200, height: 150 }]);
    expect(seen.at(-1)).toContain("api_key=test-key");
    expect((await get("Ada", "/api/gifs")).json().gifs.map((g: any) => g.id)).toEqual(["SampleT1"]);
    expect((await app.inject({ method: "GET", url: "/api/gifs?q=x" })).statusCode).toBe(401);
  });

  it("refuses to send a GIF without a followed chat and linked WhatsApp", async () => {
    const conv = (await db.query("INSERT INTO conversations (external_id, kind, title) VALUES ('1203630009@g.us','group','Sample Group') RETURNING id::int AS id")).rows[0].id;
    expect((await app.inject({ method: "POST", url: `/api/conversations/${conv}/gif`, headers: { cookie: cookies.Ada! }, payload: { gifId: "SampleA1" } })).statusCode).toBe(404);
    await db.query("INSERT INTO follows (user_id, conversation_id) VALUES ($1,$2)", [uids.Ada, conv]);
    expect((await app.inject({ method: "POST", url: `/api/conversations/${conv}/gif`, headers: { cookie: cookies.Ada! }, payload: { gifId: "SampleA1" } })).statusCode).toBe(409);
    expect((await app.inject({ method: "POST", url: `/api/conversations/${conv}/gif`, headers: { cookie: cookies.Ada! }, payload: { gifId: "../x" } })).statusCode).toBe(400);
  });

  it("serves a kept sticker only to people who follow the chat", async () => {
    const conv = (await db.query("SELECT id::int AS id FROM conversations WHERE external_id = '1203630009@g.us'")).rows[0].id;
    const msg = (await db.query("INSERT INTO messages (conversation_id, wa_id, body, kind, sent_at) VALUES ($1,'SAMPLE1','[sticker]','placeholder', now()) RETURNING id::int AS id", [conv])).rows[0].id;
    await db.query("INSERT INTO wa_media (message_id, mime, data, expires_at) VALUES ($1,'image/webp',$2, now() + interval '1 day')", [msg, Buffer.from("RIFFsample")]);
    const ok = await get("Ada", `/api/media/${msg}`);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["content-type"]).toBe("image/webp");
    expect((await get("Tobi", `/api/media/${msg}`)).statusCode).toBe(404);
    const list = (await get("Ada", `/api/conversations/${conv}/messages`)).json().messages;
    expect(list.at(-1).media).toEqual({ url: `/api/media/${msg}`, mime: "image/webp" });
    await db.query("UPDATE wa_media SET expires_at = now() - interval '1 minute' WHERE message_id = $1", [msg]);
    expect((await get("Ada", `/api/media/${msg}`)).statusCode).toBe(404);
  });

  it("lists recent stickers from followed chats once each, and checks before resending", async () => {
    const conv = (await db.query("SELECT id::int AS id FROM conversations WHERE external_id = '1203630009@g.us'")).rows[0].id;
    const add = async (wa: string) => {
      const id = (await db.query("INSERT INTO messages (conversation_id, wa_id, body, kind, sent_at) VALUES ($1,$2,'[sticker]','placeholder', now()) RETURNING id::int AS id", [conv, wa])).rows[0].id;
      await db.query("INSERT INTO wa_media (message_id, mime, data, expires_at) VALUES ($1,'image/webp',$2, now() + interval '1 day')", [id, Buffer.from("RIFFsame")]);
      return id;
    };
    await add("SAMPLE2"); const newest = await add("SAMPLE3");
    expect((await get("Ada", "/api/stickers/recent")).json().stickers).toEqual([{ id: newest, url: `/api/media/${newest}` }]);
    expect((await get("Tobi", "/api/stickers/recent")).json().stickers).toEqual([]);
    const send = (who: string, messageId: number) => app.inject({ method: "POST", url: `/api/conversations/${conv}/sticker`, headers: { cookie: cookies[who]! }, payload: { messageId } });
    expect((await send("Tobi", newest)).statusCode).toBe(404); // Tobi does not follow this chat
    expect((await send("Ada", newest)).statusCode).toBe(409); // WhatsApp not linked in tests
  });

  it("shows pinned messages to followers and checks before pinning", async () => {
    const conv = (await db.query("SELECT id::int AS id FROM conversations WHERE external_id = '1203630009@g.us'")).rows[0].id;
    const msg = (await db.query("INSERT INTO messages (conversation_id, wa_id, body, kind, sent_at) VALUES ($1,'SAMPLEP1','Sample pinned text','text', now()) RETURNING id::int AS id", [conv])).rows[0].id;
    const pin = (who: string, days: number) => app.inject({ method: "POST", url: `/api/conversations/${conv}/messages/${msg}/pin`, headers: { cookie: cookies[who]! }, payload: { days } });
    expect((await pin("Tobi", 1)).statusCode).toBe(404);
    expect((await pin("Ada", 3)).statusCode).toBe(400);
    expect((await pin("Ada", 7)).statusCode).toBe(409); // WhatsApp not linked in tests
    await db.query("INSERT INTO message_pins (message_id, conversation_id, expires_at) VALUES ($1,$2, now() + interval '1 day')", [msg, conv]);
    const pins = (await get("Ada", `/api/conversations/${conv}/messages`)).json().pins;
    expect(pins.map((p: any) => [p.id, p.body])).toEqual([[msg, "Sample pinned text"]]);
    await db.query("UPDATE message_pins SET expires_at = now() - interval '1 minute' WHERE message_id = $1", [msg]);
    expect((await get("Ada", `/api/conversations/${conv}/messages`)).json().pins).toEqual([]);
  });
  it("checks filters on call history, P&L dates and trade history", async () => {
    expect((await get("Ada", "/api/me/call-history?who=taken&from=2026-01-01")).statusCode).toBe(200);
    expect((await get("Ada", "/api/me/call-history?who=everyone")).statusCode).toBe(400);
    expect((await get("Ada", "/api/me/pnl?from=2020-01-01")).statusCode).toBe(400); // over a year back
    expect((await get("Ada", "/api/me/pnl?from=2026-12-10&to=2026-12-01")).statusCode).toBe(400); // start after end
    expect((await get("Ada", "/api/me/activity?from=bad")).statusCode).toBe(400);
    expect((await get("Ada", "/api/me/activity?from=2026-11-01")).json().activity).toEqual([]);
  });
  it("shows reactions grouped by emoji, one per person, and checks before reacting", async () => {
    const conv = (await db.query("SELECT id::int AS id FROM conversations WHERE external_id = '1203630009@g.us'")).rows[0].id;
    const msg = (await db.query("INSERT INTO messages (conversation_id, wa_id, body, kind, sent_at) VALUES ($1,'SAMPLER1','Sample text to react to','text', now()) RETURNING id::int AS id", [conv])).rows[0].id;
    await db.query("INSERT INTO chat_identities (user_id, pn_jid, lid_jid) VALUES ($1,'2348000000001@s.whatsapp.net','5550001@lid') ON CONFLICT DO NOTHING", [uids.Ada]);
    await saveReaction(db, conv, "SAMPLER1", { pn: "2348000000002@s.whatsapp.net", lid: null }, "🔥");
    await saveReaction(db, conv, "SAMPLER1", { pn: null, lid: "5550003@lid" }, "🔥");
    await saveReaction(db, conv, "SAMPLER1", { pn: "2348000000001@s.whatsapp.net", lid: null }, "😂");
    await saveReaction(db, conv, "SAMPLER1", { pn: null, lid: "5550001@lid" }, "🔥"); // Ada again, by LID: replaces her 😂
    const of = async () => (await get("Ada", `/api/conversations/${conv}/messages`)).json().messages.find((m: any) => m.id === msg).reactions;
    expect((await of()).map((r: any) => [r.e, r.n, r.mine])).toEqual([["🔥", 3, true]]);
    expect((await of())[0].who[0]).toBe("You");
    await saveReaction(db, conv, "SAMPLER1", { pn: null, lid: "5550003@lid" }, "");
    expect((await of()).map((r: any) => [r.e, r.n])).toEqual([["🔥", 2]]);
    const react = (who: string, emoji: string) => app.inject({ method: "POST", url: `/api/conversations/${conv}/messages/${msg}/react`, headers: { cookie: cookies[who]! }, payload: { emoji } });
    expect((await react("Tobi", "👍")).statusCode).toBe(404);
    expect((await react("Ada", "hello")).statusCode).toBe(400);
    expect((await react("Ada", "👍")).statusCode).toBe(409); // WhatsApp not linked in tests
    expect((await react("Ada", "")).statusCode).toBe(409);
  });
});
