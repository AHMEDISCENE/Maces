import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as store from "./chats/store.js";
import { CallService } from "./calls/service.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { marketLink, matchMessage } from "./predictions/match.js";
import { alike, lead, Polymarket, readChoice, matchOf, readEvent, worth, type PolyEvent } from "./predictions/polymarket.js";
import { Predictions } from "./predictions/service.js";
import { WalletSync } from "./trades/sync.js";

const NOW = new Date("2026-06-10T12:00:00Z");
let made = 100;
const mk = (question: string, o: Record<string, unknown> = {}) => ({ id: String(++made), question, outcomes: '["Yes","No"]', outcomePrices: '["0.34","0.66"]', clobTokenIds: `["${made}77","${made}78"]`, endDate: "2026-12-31T23:59:00Z", startDate: "2026-01-01T00:00:00Z", volumeNum: 4_200_000, active: true, closed: false, acceptingOrders: true, oneDayPriceChange: 0.05, description: "Sample rules.", ...o });
const ev = (title: string, markets: object[], o: Record<string, unknown> = {}) => ({ id: String(++made), slug: "sample-" + made, title, endDate: "2026-12-31T23:59:00Z", volume: 4_200_000, volume24hr: 1000, tags: [{ id: "21", slug: "crypto" }], markets, ...o });
const RAW = [
  ev("What price will Bitcoin hit in 2026?", [mk("Will Bitcoin reach $150,000 by December 31, 2026?", { groupItemTitle: "↑ 150,000", groupItemThreshold: "1" }), mk("Will Bitcoin dip to $60,000 by December 31, 2026?", { groupItemTitle: "↓ 60,000", groupItemThreshold: "2" })]),
  ev("Presidential Election Winner 2028", [mk("Will JD Vance win the 2028 US Presidential Election?", { groupItemTitle: "JD Vance", endDate: "2028-11-07T00:00:00Z" }), mk("Will Gavin Newsom win the 2028 US Presidential Election?", { groupItemTitle: "Gavin Newsom", endDate: "2028-11-07T00:00:00Z", outcomePrices: '["0.4","0.6"]' })], { negRisk: true, tags: [{ id: "2" }] }),
  ev("Will China invade Taiwan by end of 2026?", [mk("Will China invade Taiwan by end of 2026?")], { tags: [{ id: "2" }] }),
  ev("EPL: 2027 Champion", [mk("Will Arsenal win the 2026-27 English Premier League?", { groupItemTitle: "Arsenal", endDate: "2027-05-30T00:00:00Z" }), mk("Will Chelsea win the 2026-27 English Premier League?", { groupItemTitle: "Chelsea", endDate: "2027-05-30T00:00:00Z", outcomePrices: '["0.1","0.9"]' })], { negRisk: true, tags: [{ id: "1" }] }),
  ev("UEFA Champions League: 2027 Champion", [mk("Will Arsenal win the 2026-27 UEFA Champions League?", { groupItemTitle: "Arsenal", endDate: "2027-06-20T00:00:00Z" })], { negRisk: true, tags: [{ id: "1" }] }),
  ev("Thunder vs. Pelicans", [mk("Thunder vs. Pelicans", { outcomes: '["Thunder","Pelicans"]', sportsMarketType: "moneyline", endDate: "2026-06-11T01:00:00Z" }), mk("Spread: Thunder (-1.5)", { outcomes: '["Thunder","Pelicans"]', sportsMarketType: "spreads" })], { tags: [{ id: "1" }] }),
];
const EVENTS = RAW.map(readEvent) as PolyEvent[], match = (t: string) => { const m = matchMessage(t, EVENTS, NOW); return m ? m.choice?.question ?? m.event.title : null; };

describe("what a list shows", () => {
  const now = +NOW, one = (o: object, e: object = {}) => readEvent(ev("Will it rain?", [mk("Will it rain?", o)], e))!;
  it("leaves out what is decided, finished, about to close or barely traded", () => {
    expect(worth(one({}), now)).toBe(true);
    expect(worth(one({ outcomePrices: '["0.985","0.015"]' }), now)).toBe(false);
    expect(worth(one({ endDate: "2026-06-10T04:59:00Z" }), now)).toBe(false);
    expect(worth(one({ endDate: "2026-06-10T12:20:00Z" }), now)).toBe(false);
    expect(worth(one({}, { volume: 6_500 }), now)).toBe(false);
    expect(worth(one({}, { volume: 12_000 }), now, "new")).toBe(true);
  });
  it("shows a match until it starts, with its league", () => {
    const game = (gameStartTime: string) => readEvent(ev("A vs. B", [mk("A vs. B", { outcomes: '["A","B"]', sportsMarketType: "moneyline", gameStartTime })], { series: [{ title: "NBA 2026" }], tags: [{ id: "1" }] }))!;
    expect(worth(game("2026-06-10 12:30:00+00"), now)).toBe(true);
    expect(worth(game("2026-06-10 11:30:00+00"), now)).toBe(false);
    expect(game("2026-06-10 12:30:00+00").league).toBe("NBA");
    expect(alike(game("2026-06-10 12:30:00+00"))).toBeNull();
  });
  it("puts a match's two teams side by side, with the draw apart", () => {
    const fee = { feesEnabled: true, feeSchedule: { rate: .05, exponent: 1 } }, k = { sportsMarketType: "moneyline", gameStartTime: "2026-06-12 12:30:00+00", ...fee };
    const nba = matchOf(readEvent(ev("Spurs vs. Knicks", [mk("Spurs vs. Knicks", { outcomes: '["Spurs","Knicks"]', ...k })]))!)!;
    expect(nba.teams.map((t) => [t.name, t.side, Math.round(t.odds * 100)])).toEqual([["Spurs", "a", 34], ["Knicks", "b", 66]]);
    expect([nba.draw, nba.teams[0].fee]).toEqual([null, { r: .05, e: 1 }]);
    const cup = readEvent(ev("Hull City AFC vs. Liverpool FC", [mk("Liverpool?", { groupItemTitle: "Liverpool FC", outcomePrices: '["0.7","0.3"]', ...k }), mk("Draw?", { groupItemTitle: "Draw (Hull City AFC vs. Liverpool FC)", outcomePrices: '["0.2","0.8"]', ...k }), mk("Hull?", { groupItemTitle: "Hull City AFC", outcomePrices: '["0.1","0.9"]', ...k })], { negRisk: true }))!;
    expect(matchOf(cup)!.teams.map((t) => t.name)).toEqual(["Hull City AFC", "Liverpool FC"]);
    expect(matchOf(cup)!.draw!.odds).toBe(.2);
    expect(EVENTS.filter((e) => !e.kickoff).map(matchOf).every((x) => x === null)).toBe(true);
    expect(one({}).choices[0]!.fee).toBeNull();
  });
  it("puts the same question for other days together, and no others", () => {
    const k = (t: string) => alike({ ...one({}), title: t });
    expect(new Set(["What price will Bitcoin hit in 2026?", "What price will Bitcoin hit in December?", "What price will Bitcoin hit December 21-27?", "What price will Bitcoin hit on December 23?"].map(k)).size).toBe(1);
    expect(k("What price will Ethereum hit in 2026?")).not.toBe(k("What price will Bitcoin hit in 2026?"));
    expect(k("Democratic Presidential Nominee 2028")).not.toBe(k("Republican Presidential Nominee 2028"));
  });
});

describe("reading Polymarket", () => {
  it("knows open, being checked, disputed, decided and split apart", () => {
    const s = (o: object) => { const c = readChoice(mk("Q?", o as any))!; return [c.status, c.result]; };
    expect(s({})).toEqual(["open", null]);
    expect(s({ closed: true, outcomePrices: '["1","0"]' })).toEqual(["decided", 1]);
    expect(s({ closed: true, outcomePrices: '["0","1"]', umaResolutionStatus: "resolved" })).toEqual(["decided", 0]);
    expect(s({ closed: true, outcomePrices: '["0.5","0.5"]', umaResolutionStatus: "resolved" })).toEqual(["split", 0.5]);
    expect(s({ closed: true, outcomePrices: '["0.5","0.5"]' })).toEqual(["checking", null]); // 50% isn't an answer until they say so
    expect(s({ outcomePrices: '["0.99","0.01"]', umaResolutionStatus: "disputed" })).toEqual(["disputed", null]);
    expect(s({ closed: true, outcomePrices: '["1","0"]', umaResolutionStatus: "disputed" })).toEqual(["disputed", null]);
    expect(s({ umaResolutionStatus: "proposed" })).toEqual(["checking", null]);
    for (const o of [{ outcomes: '["A","B","C"]' }, { outcomePrices: "nope" }, { outcomePrices: '["7","0"]' }, { id: "../x" }, { clobTokenIds: '["x&y"]' }]) expect(readChoice(mk("Q?", o))).toBeNull();
  });
  it("shows who wins a match, not its side bets, and a sensible choice in a list", () => {
    expect(EVENTS[5]!.choices.map((c) => c.a)).toEqual(["Thunder"]);
    expect(lead(EVENTS[1]!).name).toBe("Gavin Newsom");
    expect(readEvent(ev("Bad", [mk("Q?")], { slug: "javascript:alert(1)" }))).toBeNull();
  });
});

describe("finding the market a message is about", () => {
  it("suggests only when a message clearly matches", () => {
    expect(match("I think Bitcoin will cross $150k before December")).toMatch(/reach \$150,000/); // the owner's own example
    expect(match("I think Bitcoin will cross $150k by the end of December")).toMatch(/reach \$150,000/);
    expect(match("btc will hit 150k this year")).toMatch(/reach \$150,000/);
    expect(match("BTC is gonna dip to 60k this year")).toMatch(/dip to \$60,000/);
    expect(match("China will invade Taiwan this year")).toMatch(/Taiwan/);
    expect(match("Newsom will win the presidential election in 2028")).toMatch(/Newsom/);
    expect(match("Arsenal will win the league")).toMatch(/Premier/);
    expect(match("arsenal will win the champions league")).toMatch(/UEFA/);
    expect(match("Thunder will beat the Pelicans tonight")).toMatch(/Thunder/);
  });
  it("stays quiet otherwise", () => {
    for (const t of ["Newsom will win", "btc will hit 150k by july", "btc will hit 140k this year", "bitcoin will dip to 150k this year", "eth will hit 150k this year", "will btc hit 150k this year?", "if btc hits 150k this year i'm retiring", "she said btc will hit 150k this year", "btc will hit 150k this year lol", "imagine btc hits 150k this year",
      "I will win this", "we will win the game tonight", "Russia will invade Poland this year", "China will invade Japan this year", "Trump will win the election in 2028", "bitcoin will go up", "gm", "I'm going to the shop before december", "Arsenal will win tomorrow", "Pelicans will win tonight"]) expect(match(t), t).toBeNull();
  });
  it("reads Polymarket links, and only those", () => {
    expect(marketLink("look https://polymarket.com/event/sample-1?tid=2")).toEqual({ event: "sample-1", market: null });
    expect(marketLink("polymarket.com/event/a-b/c-d")).toEqual({ event: "a-b", market: "c-d" });
    expect(marketLink("https://example.com/event/a-b")).toBeNull();
  });
});

const url = process.env.TEST_DATABASE_URL;
(url ? describe : describe.skip)("predictions", () => {
  let db: Db, app: Awaited<ReturnType<typeof buildApp>>, pred: Predictions, poly: Polymarket, chat = 0, clock = Date.now(), n = 0, spread = "0.01";
  const cookies: Record<string, string> = {}, uid: Record<string, number> = {}, asked: string[] = [], told: { u: number; body: string }[] = [], pushed: { users: number[]; title: string }[] = [], mids: Record<string, number> = {};
  const who = (k: string) => ({ pn: `23400${k}@s.whatsapp.net`, lid: `900${k}@lid` }), ids: Record<string, { pn: string; lid: string }> = { Ada: who("1"), Tobi: who("2"), Kunle: who("3") }, quiet = { info() {}, warn() {}, error() {} };
  const far = () => new Date(clock + 200 * 86400_000).toISOString();
  let event: any, market: any;
  const fetchImpl = (async (u: string, init: RequestInit) => {
    asked.push(u + (init.body ?? "")); const x = new URL(u);
    if (x.pathname === "/midpoints") return Response.json(Object.fromEntries(JSON.parse(String(init.body)).map((t: any) => [t.token_id, String(mids[t.token_id] ?? 0.34)])));
    if (x.pathname === "/spreads") return Response.json(Object.fromEntries(JSON.parse(String(init.body)).map((t: any) => [t.token_id, spread])));
    if (x.pathname === "/markets/keyset" && x.searchParams.has("id")) return Response.json({ markets: event.markets.filter((m: any) => x.searchParams.getAll("id").includes(m.id) && String(m.closed) === x.searchParams.get("closed")) });
    if (x.pathname === "/markets/keyset") return Response.json({ markets: [] });
    if (x.pathname === "/events/keyset") return Response.json({ events: [event] });
    if (x.pathname === "/events/" + event.id || x.pathname === "/events/slug/" + event.slug) return Response.json(event);
    if (x.pathname === "/v2/prices-history") return Response.json({ data: [{ timestamp: Number(x.searchParams.get("start")) + 60, price: 0.3 }] });
    if (x.pathname === "/public-search") return Response.json({ events: [event] });
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
  const req = (name: string, method: "GET" | "PUT" | "POST" | "DELETE", path: string, payload?: object) => app.inject({ method, url: "/api/predictions" + path, headers: cookies[name] ? { cookie: cookies[name]! } : {}, ...(payload ? { payload } : {}) });
  const says = async (name: string, body: string, x: object = {}) => {
    const id = (await db.query("INSERT INTO messages (conversation_id, wa_id, sender_pn, sender_lid, sender_name, body, kind, sent_at) VALUES ($1,$2,$3,$4,$5,$6,'text',$7) RETURNING id::int AS id", [chat, "p" + ++n, ids[name]!.pn, ids[name]!.lid, name, body, new Date(clock)])).rows[0].id as number;
    return { id, card: await pred.onMessage({ id, conversationId: chat, sender: ids[name]!, body, sentAt: new Date(clock), ...x }) };
  };
  const later = async (ms = 60_000) => { clock += ms; await pred.tick(async (u, _k, body) => { told.push({ u, body }); }); };
  const predict = (name: string, b: object = {}) => req(name, "POST", "", { chat, event: event.id, market: market.id, side: "a", named: true, tell: true, ...b });
  const token = () => JSON.parse(market.clobTokenIds)[0] as string;

  beforeAll(async () => {
    db = createPool(url!);
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"); await migrate(db, () => {});
    const cg = { background: () => cg } as any, sync = new WalletSync(db, cg, quiet, async () => {}), calls = new CallService(db, cg, quiet, () => clock);
    poly = new Polymarket({ fetchImpl, now: () => clock }); pred = new Predictions(db, poly, () => clock, (users, _k, note) => pushed.push({ users, title: note.title }));
    const market = { mintRpc: null } as any;
    app = await buildApp({ config: loadConfig({ DATABASE_URL: url!, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test" }), db, sync, wa: null, calls, market, predictions: pred });
    for (const name of ["Ada", "Tobi", "Kunle"]) {
      const kp = nacl.sign.keyPair(), address = bs58.encode(kp.publicKey), x = (await app.inject({ method: "POST", url: "/api/auth/nonce", payload: { address } })).json();
      const v = await app.inject({ method: "POST", url: "/api/auth/verify", payload: { address, nonce: x.nonce, signature: bs58.encode(nacl.sign.detached(new TextEncoder().encode(x.message), kp.secretKey)) } });
      cookies[name] = String(v.headers["set-cookie"]).split(";")[0]!; uid[name] = v.json().userId;
      await store.saveIdentity(db, uid[name]!, ids[name]!, name); await db.query("UPDATE users SET display_name = $2 WHERE id = $1", [uid[name], name]);
    }
    chat = await store.upsertConversation(db, { externalId: "9@g.us", kind: "group", title: "Sample chat", memberCount: 3 });
    for (const p of ["Ada", "Tobi"]) await store.follow(db, uid[p]!, chat);
    await db.query("UPDATE follows SET created_at = now() - interval '1 day'");
  });
  beforeEach(async () => {
    clock = Math.max(clock, Date.now()) + 60_000; spread = "0.01"; told.length = pushed.length = asked.length = 0; for (const k in mids) delete mids[k];
    (poly as any).kept.clear(); (poly as any).asked = []; (pred as any).made.clear();
    market = mk("Will China invade Taiwan by end of next year?", { endDate: far() }); event = ev("Will China invade Taiwan by end of next year?", [market], { endDate: far(), tags: [{ id: "2" }] });
    await db.query("DELETE FROM predictions; DELETE FROM prediction_links; DELETE FROM prediction_dismissed; DELETE FROM prediction_watches; DELETE FROM prediction_prefs; DELETE FROM prediction_markets; DELETE FROM caller_follows; DELETE FROM messages");
  });
  afterAll(async () => { await app?.close(); await db?.end(); });
  const cards = async (name = "Tobi") => (await req(name, "GET", `/chat/${chat}`)).json().cards as any[];

  it("puts a card under a message, never counts it as a prediction, and never sends the message anywhere", async () => {
    expect((await says("Ada", "I think China will invade Taiwan, my secret source is Zebediah")).card).toBe(true);
    expect(await cards()).toMatchObject([{ question: market.question, odds: 0.34, a: "Yes", b: "No", said: [], more: 0 }]);
    expect((await db.query("SELECT count(*)::int AS n FROM predictions")).rows[0].n).toBe(0);
    expect(asked.join(" ")).not.toMatch(/Zebediah|invade|Taiwan/i);
    expect((await says("Tobi", "China will invade Taiwan soon")).card).toBe(false); // once a day is enough
    for (const x of [{ fromBot: true }, { forwarded: true }, { sentAt: new Date(clock - 3600_000) }]) { await db.query("DELETE FROM prediction_links"); expect((await says("Ada", "China will invade Taiwan", x)).card).toBe(false); }
    expect((await says("Ada", `https://polymarket.com/event/${event.slug}`)).card).toBe(true);
    expect((await req("Kunle", "GET", `/chat/${chat}`)).statusCode).toBe(404);
  });
  it("hides a card for you, and for everyone when the writer says it's wrong", async () => {
    const { id } = await says("Ada", "China will invade Taiwan");
    expect((await req("Kunle", "POST", "/dismiss", { message: id })).statusCode).toBe(404);
    expect((await req("Tobi", "POST", "/dismiss", { message: id })).statusCode).toBe(200);
    expect(await cards("Tobi")).toEqual([]); expect(await cards("Ada")).toHaveLength(1);
    expect((await req("Ada", "POST", "/dismiss", { message: id })).statusCode).toBe(200);
    expect(await cards("Ada")).toEqual([]);
  });
  it("respects the settings: no cards, no topic", async () => {
    await says("Ada", "China will invade Taiwan");
    await req("Tobi", "PUT", "/prefs", { hidden: ["politics"] }); expect(await cards()).toEqual([]);
    expect((await req("Tobi", "GET", "/markets")).json().markets).toEqual([]);
    await req("Tobi", "PUT", "/prefs", { hidden: [], suggest: false }); expect(await cards()).toEqual([]);
    await req("Tobi", "PUT", "/prefs", { suggest: true }); expect(await cards()).toHaveLength(1);
    expect((await req("Tobi", "PUT", "/prefs", { hidden: ["weather"] })).statusCode).toBe(400);
  });
  it("starts a prediction at the live odds, not the list's older ones", async () => {
    mids[token()] = 0.61;
    const { id } = (await predict("Ada", { side: "b" })).json();
    expect((await req("Tobi", "GET", `/${id}`)).json()).toMatchObject({ prediction: { side: "b", odds: 0.39, now: 0.39, who: "Ada", isYou: false, right: null }, split: { people: 1, a: 0, b: 1 }, chat: "Sample chat" });
    expect((await req("Kunle", "GET", `/${id}`)).statusCode).toBe(404);
    expect((await predict("Kunle")).statusCode).toBe(404);
  });
  it("refuses closed markets, dead ones, near certainties and saying the same twice", async () => {
    spread = "0.6"; expect((await predict("Ada")).statusCode).toBe(409); spread = "0.01";
    mids[token()] = 0.995; expect((await predict("Ada")).statusCode).toBe(409); mids[token()] = 0.4;
    const both = await Promise.all([predict("Ada"), predict("Ada")]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await predict("Ada")).json().error).toMatch(/already said Yes/);
    (poly as any).kept.clear(); market.umaResolutionStatus = "proposed"; expect((await predict("Tobi")).statusCode).toBe(409);
    expect((await predict("Tobi", { market: "999999" })).statusCode).toBe(404);
  });
  it("keeps both when someone changes their mind, counts them once in the split, and has no way to delete", async () => {
    const { id } = (await predict("Ada")).json(); clock += 60_000; expect((await predict("Ada", { side: "b" })).statusCode).toBe(200);
    const d = (await req("Tobi", "GET", `/events/${event.id}?chat=${chat}`)).json();
    expect(d.said).toHaveLength(2); expect(d.event.choices[0].split).toMatchObject({ people: 1, a: 0, b: 1 });
    expect(d.event.choices[0]).not.toHaveProperty("token");
    expect((await req("Ada", "DELETE", `/${id}`)).statusCode).toBe(404);
    expect((await req("Ada", "PUT", `/${id}`, { side: "b" })).statusCode).toBe(404);
  });
  it("pins a prediction in its chat, and shows it to nobody outside", async () => {
    const { id } = (await predict("Ada")).json();
    expect((await req("Tobi", "GET", `/pinned?chat=${chat}`)).json().pinned.map((x: any) => x.id)).toEqual([id]);
    expect((await req("Tobi", "GET", "/pinned")).json().pinned).toEqual([]); expect((await req("Ada", "GET", "/pinned")).json().pinned).toHaveLength(1);
    expect((await req("Kunle", "GET", `/pinned?chat=${chat}`)).statusCode).toBe(404);
  });
  it("counts only the side when a name is left off", async () => {
    const { id } = (await predict("Ada", { named: false })).json();
    const d = (await req("Tobi", "GET", `/events/${event.id}?chat=${chat}`)).json();
    expect(d.said).toEqual([]); expect(d.event.choices[0].split).toMatchObject({ people: 1, a: 1, unnamed: { people: 1 } });
    expect((await req("Tobi", "GET", `/${id}`)).statusCode).toBe(404); expect((await req("Ada", "GET", `/${id}`)).statusCode).toBe(200);
    expect((await req("Tobi", "GET", `/board/${chat}`)).json().people).toEqual([]);
    expect(JSON.stringify(d)).not.toMatch(/Ada/);
  });
  it("follows the odds, warns once on a big move, waits out a dispute and then tells people the answer", async () => {
    const { id } = (await predict("Ada")).json(); await predict("Tobi", { side: "b", tell: false });
    await req("Ada", "PUT", `/${id}/watch`, { moves: true });
    mids[token()] = 0.71; market.oneDayPriceChange = 0.37; await later(); await later();
    expect(told).toHaveLength(1); expect(told[0]!.body).toMatch(/Yes is at 71%, up 37 points in a day/);
    mids[token()] = 0.68; await later();
    expect((await req("Ada", "GET", `/${id}`)).json().prediction).toMatchObject({ odds: 0.34, now: 0.68, best: 0.71, right: null });
    Object.assign(market, { closed: true, outcomePrices: '["1","0"]', umaResolutionStatus: "disputed" }); await later();
    expect((await req("Ada", "GET", `/${id}`)).json().prediction).toMatchObject({ status: "disputed", right: null }); told.length = 0;
    market.umaResolutionStatus = "resolved"; await later(); await later();
    expect(told).toEqual([{ u: uid.Ada, body: expect.stringMatching(/Decided: Yes\. .* You said Yes at 34%, so you were right\. From Polymarket\.$/) }]);
    expect((await req("Tobi", "GET", `/${id}`)).json()).toMatchObject({ prediction: { right: true, result: 1, best: 0.71 }, split: { people: 2, right: 1, typical: expect.closeTo(0.34) } });
    expect((await req("Ada", "PUT", `/${id}/watch`, { moves: true })).statusCode).toBe(409);
  });
  it("alerts on a market you never predicted on, and never makes a prediction by it", async () => {
    const at = `/events/${event.id}/watch`, id = event.choices ? event.choices[0].id : market.id;
    expect((await req("Ada", "PUT", at, { market: String(id), moves: true, decided: true })).json().watch).toEqual({ decided: true, moves: true });
    expect((await req("Ada", "GET", `${at}?market=${id}`)).json().watch).toEqual({ decided: true, moves: true });
    expect((await req("Tobi", "GET", `${at}?market=${id}`)).json().watch).toEqual({ decided: false, moves: false });
    expect((await req("Ada", "PUT", at, { market: "999", moves: true })).statusCode).toBe(404);
    mids[token()] = 0.71; market.oneDayPriceChange = 0.37; await later();
    expect(told).toEqual([{ u: uid.Ada, body: expect.stringMatching(/Yes is at 71%/) }]);
    expect((await req("Ada", "GET", `/events/${event.id}?chat=${chat}`)).json().said).toEqual([]);
  });
  it("counts a 50/50 split as neither right nor wrong", async () => {
    const { id } = (await predict("Ada")).json(); Object.assign(market, { closed: true, outcomePrices: '["0.5","0.5"]', umaResolutionStatus: "resolved" }); await later();
    expect(told[0]!.body).toMatch(/No clear answer.*neither right nor wrong/);
    expect((await req("Ada", "GET", `/${id}`)).json().prediction).toMatchObject({ status: "split", right: null });
    expect((await req("Ada", "GET", `/board/${chat}`)).json().people[0]).toMatchObject({ decided: 0, open: 0 });
  });
  it("ranks against the odds, with at least five decided", async () => {
    await predict("Ada");
    const add = (name: string, odds: number, right: boolean, i: number) => db.query(`WITH m AS (INSERT INTO prediction_markets (id, event_id, event_slug, event_title, topic, question, side_a, side_b, token, odds, observed, status, result, decided_at) VALUES ($1,'1','s','S','crypto','Q','Yes','No','1',$2,now(),'decided',$2,now()) RETURNING id)
      INSERT INTO predictions (conversation_id, user_id, market_id, side, odds, best, named, made_at) SELECT $3,$4,id,'a',$5,$5,true,now() FROM m`, [String(900000 + i), right ? 1 : 0, chat, uid[name], odds]);
    for (let i = 0; i < 5; i++) await add("Tobi", 0.95, true, i); // five safe picks
    for (let i = 5; i < 10; i++) await add("Ada", 0.3, i < 8, i); // three of five long shots
    const b = (await req("Tobi", "GET", `/board/${chat}`)).json().people;
    expect(b.map((x: any) => [x.who, x.right, x.wrong, x.vsOdds.toFixed(2), x.safe, x.open])).toEqual([["Ada", 3, 2, "1.50", false, 1], ["You", 5, 0, "0.25", true, 0]]);
    expect(b[0].topics).toMatchObject([{ topic: "crypto", decided: 5 }]);
  });
  it("lets you follow someone from their prediction, and tells followers about the next one", async () => {
    const { id } = (await predict("Ada")).json();
    expect((await req("Tobi", "PUT", `/${id}/follow`, { on: true })).json()).toEqual({ follow: true });
    expect((await req("Ada", "PUT", `/${id}/follow`, { on: true })).statusCode).toBe(404);
    expect((await req("Tobi", "GET", `/board/${chat}`)).json().people[0].follow).toBe(true);
    clock += 60_000; await predict("Ada", { side: "b" });
    expect(pushed).toEqual([{ users: [uid.Tobi], title: "Ada said No at 66%" }]);
    clock += 60_000; await predict("Ada", { named: false }); expect(pushed).toHaveLength(1); // no name, no news
  });
  it("needs a sign-in, checks what it's sent and joins long charts from pieces", async () => {
    expect((await app.inject({ method: "GET", url: "/api/predictions/markets" })).statusCode).toBe(401);
    expect((await req("Ada", "GET", "/events/..%2f..%2fx")).statusCode).toBe(400);
    expect((await predict("Ada", { odds: 0.01 })).statusCode).toBe(400); // nobody gets to say what the odds were
    const h = (await req("Ada", "GET", `/events/${event.id}/history?market=${market.id}&span=30d`)).json().points;
    expect(h.length).toBeGreaterThanOrEqual(2); for (const u of asked.filter((x) => x.includes("prices-history"))) { const q = new URL(u).searchParams; expect(Number(q.get("end")) - Number(q.get("start"))).toBeLessThanOrEqual(15 * 86400); }
    expect((await req("Ada", "GET", "/mine")).json().markets).toEqual([]);
  });
});
