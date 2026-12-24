import { cleanTokenText } from "../risk/rules.js";
import type { StoredMessage } from "../calls/service.js";
import type { Db } from "../db/pool.js";
import { changed } from "../lib/live.js";
import { pushTo, type PushKind, type PushNote } from "../lib/push.js";
import { marketLink, matchMessage, maybeView } from "./match.js";
import { PolyError, type Choice, type PolyEvent, type Polymarket, type Status, type Topic } from "./polymarket.js";

/**
 * Predictions on public markets. One counts only when someone taps Predict: a message can bring up a
 * market, never a prediction. They can't be edited or deleted. Buying is a separate thing, in trading.ts.
 */
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** Decided predictions needed before someone is ranked. */
export const MIN_DECIDED = 5;
const BIG_MOVE = 0.1, MAX_WATCHES = 30, PER_HOUR = 30, CARDS_PER_HOUR = 10;
export type Side = "a" | "b";
export interface Prefs { shown: boolean; suggest: boolean; hidden: Topic[] }
export interface Prediction {
  id: number; chat: number; market: string; event: string; question: string; a: string; b: string; side: Side; /** Odds of the side they chose: then, now, and the best since. */ odds: number; now: number; best: number;
  at: Date; ends: Date | null; topic: Topic | null; status: Status; result: number | null; right: boolean | null; who: string; pic: string | null; isYou: boolean; named: boolean; fresh: boolean;
}
export interface Split { people: number; a: number; b: number; /** Right and wrong, once decided: everyone's latest side. */ right: number; /** Typical odds of side a when they predicted. */ typical: number | null; unnamed: { right: number; wrong: number; people: number } }
type Notify = (userId: number, key: string, body: string) => Promise<void>;
type Heard = Pick<StoredMessage, "id" | "conversationId" | "sender" | "body" | "sentAt" | "fromBot"> & { forwarded?: boolean };
interface Who { userId: number; pn: string | null; lid: string | null }

export const pct = (v: number) => (v > 0 && v < .01 ? "under 1%" : v < 1 && v > .99 ? "over 99%" : Math.round(v * 100) + "%");
const sideWord = (p: { a: string; b: string; side: Side }) => (p.side === "a" ? p.a : p.b);
/** What p's side is worth when side a is at `odds`. */
const of = (side: Side, odds: number) => (side === "a" ? odds : 1 - odds);

export class Predictions {
  private made = new Map<string, number[]>();
  private busy = false;
  private round = 0;
  constructor(private readonly db: Db, readonly poly: Polymarket, private readonly now: () => number = Date.now, private readonly push: (users: number[], kind: PushKind, note: PushNote) => void = pushTo) {}

  private room(key: string, max: number): boolean {
    const t = this.now(), recent = (this.made.get(key) ?? []).filter((x) => x > t - HOUR);
    if (recent.length >= max) return false;
    recent.push(t); this.made.set(key, recent);
    if (this.made.size > 5000) for (const [k, v] of this.made) if (!v.some((x) => x > t - HOUR)) this.made.delete(k);
    return true;
  }
  private async save(e: PolyEvent, c: Choice): Promise<void> {
    await this.db.query(
      `INSERT INTO prediction_markets AS m (id, event_id, event_slug, event_title, topic, question, name, side_a, side_b, token, volume, ends, odds, change24h, observed, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (id) DO UPDATE SET volume = excluded.volume, ends = excluded.ends, odds = excluded.odds, change24h = excluded.change24h, observed = excluded.observed, status = excluded.status, topic = COALESCE(m.topic, excluded.topic) WHERE m.result IS NULL`,
      // An answer is only written by settle(), so everyone waiting for it is told.
      [c.id, e.id, e.slug, e.title, e.topic, c.question, c.name, c.a, c.b, c.token, c.volumeUsd, c.ends, c.odds, c.change24h, new Date(this.now()), c.status === "decided" || c.status === "split" ? "checking" : c.status]);
  }

  // ---- Under messages ----
  /** Every new chat message. A Polymarket link is always clear; a sentence has to fit exactly one market. */
  async onMessage(m: Heard): Promise<boolean> {
    if (m.fromBot || m.forwarded || !(m.sender.pn || m.sender.lid) || this.now() - m.sentAt.getTime() > 5 * MIN) return false;
    const link = marketLink(m.body);
    if (!link && !maybeView(m.body)) return false;
    let event: PolyEvent | null = null, choice: Choice | null = null;
    if (link) {
      event = await this.poly.bySlug(link.event);
      if (event) choice = event.choices.length === 1 ? event.choices[0]! : event.choices.find((c) => link.market && c.slug === link.market) ?? null;
    } else {
      const hit = matchMessage(m.body, await this.poly.index(), new Date(this.now()));
      if (hit) ({ event, choice } = hit);
    }
    if (!event) return false;
    // The same market twice in a day is clutter.
    const again = await this.db.query("SELECT 1 FROM prediction_links WHERE conversation_id = $1 AND event_id = $2 AND market_id IS NOT DISTINCT FROM $3 AND made_at > $4", [m.conversationId, event.id, choice?.id ?? null, new Date(this.now() - DAY)]);
    if (again.rowCount || !this.room("chat" + m.conversationId, CARDS_PER_HOUR)) return false;
    if (choice) await this.save(event, choice);
    await this.db.query("INSERT INTO prediction_links (message_id, conversation_id, event_id, event_title, topic, market_id, made_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",
      [m.id, m.conversationId, event.id, event.title, event.topic, choice?.id ?? null, new Date(this.now())]);
    changed(m.conversationId, "messages");
    return true;
  }
  /** The cards of one chat, for someone who may read those messages and hasn't sent them away. */
  async cards(userId: number, chat: number) {
    const p = await this.prefs(userId);
    if (!p.shown || !p.suggest) return [];
    const { rows } = await this.db.query(
      `SELECT l.message_id::int AS mid, l.event_id AS event, l.event_title AS title, l.market_id AS market, k.event_slug AS slug, k.question, k.side_a AS a, k.side_b AS b, k.odds, k.volume, k.ends, k.status, k.result,
         k.observed > $4::timestamptz - interval '15 minutes' OR k.result IS NOT NULL AS fresh
       FROM prediction_links l JOIN follows f ON f.conversation_id = l.conversation_id AND f.user_id = $1
       JOIN visible_messages($1) m ON m.id = l.message_id AND m.sent_at >= f.created_at LEFT JOIN prediction_markets k ON k.id = l.market_id
       WHERE l.conversation_id = $2 AND l.made_at > $4::timestamptz - interval '30 days' AND NOT COALESCE(l.topic = ANY($3::text[]), false)
         AND NOT EXISTS (SELECT 1 FROM prediction_dismissed d WHERE d.message_id = l.message_id AND d.user_id = $1)
       ORDER BY l.made_at DESC LIMIT 60`, [userId, chat, p.hidden, new Date(this.now())]);
    const ids = [...new Set(rows.flatMap((r) => (r.market ? [r.market as string] : [])))], said = ids.length ? await this.list(userId, { chat, markets: ids }) : [];
    return rows.map((r) => { const all = said.filter((s) => s.market === r.market), first = all.filter((s, i) => s.named && all.findIndex((x) => x.who === s.who && x.isYou === s.isYou) === i);
      return { ...r, said: first.slice(0, 2), more: Math.max(0, first.length - 2) }; });
  }
  /** "Not this" hides it for you. From the person who wrote the message, it goes for everyone. */
  async dismiss(userId: number, messageId: number): Promise<boolean> {
    const m = (await this.db.query<{ chat: number; mine: boolean }>(
      `SELECT l.conversation_id::int AS chat, EXISTS (SELECT 1 FROM chat_identities i WHERE i.user_id = $1 AND ((i.pn_jid IS NOT NULL AND i.pn_jid = m.sender_pn) OR (i.lid_jid IS NOT NULL AND i.lid_jid = m.sender_lid))) AS mine
       FROM prediction_links l JOIN visible_messages($1) m ON m.id = l.message_id JOIN follows f ON f.conversation_id = l.conversation_id AND f.user_id = $1 WHERE l.message_id = $2`, [userId, messageId])).rows[0];
    if (!m) return false;
    if (m.mine) { await this.db.query("DELETE FROM prediction_links WHERE message_id = $1", [messageId]); changed(m.chat, "messages"); }
    else await this.db.query("INSERT INTO prediction_dismissed VALUES ($1,$2) ON CONFLICT DO NOTHING", [userId, messageId]);
    return true;
  }

  // ---- Predicting ----
  async predict(userId: number, chat: number, w: { event: string; market: string; side: Side; named: boolean; tell: boolean }): Promise<number> {
    const e = await this.poly.event(w.event), c = e?.choices.find((x) => x.id === w.market);
    if (!e || !c) throw new PolyError("Polymarket doesn't have that market any more", 404);
    if (c.status !== "open") throw new PolyError("This market has closed, so it's too late to predict", 409);
    // The lists can be minutes old, and a goal changes everything. Only odds from this moment count.
    const odds = (await this.poly.live([c.token])).get(c.token);
    if (odds == null) throw new PolyError("Too few people are trading this right now for its odds to mean much. Try again later.", 409);
    if (odds >= .99 || odds <= .01) throw new PolyError("This one is as good as decided, so it wouldn't count for much", 409);
    const mine = of(w.side, odds);
    await this.save(e, { ...c, odds });
    // One at a time per person, so two quick taps can't make two predictions.
    const client = await this.db.connect();
    let id: number;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('prediction:' || $1::text, 0))", [userId]);
      const last = (await client.query<{ side: Side }>("SELECT side FROM predictions WHERE user_id = $1 AND conversation_id = $2 AND market_id = $3 ORDER BY id DESC LIMIT 1", [userId, chat, c.id])).rows[0];
      if (last?.side === w.side) throw new PolyError(`You already said ${sideWord({ ...c, side: w.side })} here`, 409);
      if ((await client.query("SELECT count(*)::int AS n FROM predictions WHERE user_id = $1 AND made_at > $2", [userId, new Date(this.now() - HOUR)])).rows[0].n >= PER_HOUR) throw new PolyError(`You made ${PER_HOUR} predictions in the last hour. Wait a bit.`, 429);
      id = (await client.query<{ id: number }>("INSERT INTO predictions (conversation_id, user_id, market_id, side, odds, best, named, made_at) VALUES ($1,$2,$3,$4,$5,$5,$6,$7) RETURNING id::int AS id",
        [chat, userId, c.id, w.side, mine, w.named, new Date(this.now())])).rows[0]!.id;
      await client.query("COMMIT");
    } catch (err) { await client.query("ROLLBACK").catch(() => {}); throw err; } finally { client.release(); }
    await this.watch(userId, c.id, { decided: w.tell });
    changed(chat, "calls"); changed(chat, "messages");
    if (w.named) await this.tellFollowers(userId, chat, { ...c, side: w.side }, mine).catch(() => {});
    return id;
  }
  /** Only people who already follow this caller's calls hear about it. */
  private async tellFollowers(userId: number, chat: number, c: Choice & { side: Side }, odds: number): Promise<void> {
    const who = await this.who(userId, chat);
    const { rows } = await this.db.query<{ u: number; name: string | null; title: string | null }>(
      `SELECT DISTINCT cf.user_id::int AS u, contact_name(cf.user_id, $3, $4) AS name, v.title FROM caller_follows cf JOIN follows f ON f.user_id = cf.user_id AND f.conversation_id = $2 JOIN conversations v ON v.id = $2
       JOIN users u ON u.id = cf.user_id LEFT JOIN prediction_prefs p ON p.user_id = cf.user_id LEFT JOIN prediction_markets k ON k.id = $5
       WHERE cf.calls AND cf.user_id <> $1 AND (cf.conversation_id = $2 OR cf.everywhere) AND (cf.caller_user = $1 OR cf.caller_pn = $3 OR cf.caller_lid = $4)
         AND COALESCE((u.push_prefs->>'callers')::boolean, true) AND COALESCE(p.shown, true) AND NOT COALESCE(k.topic = ANY(p.hidden), false)`, [userId, chat, who.pn, who.lid, c.id]);
    const own = (await this.db.query<{ n: string | null }>("SELECT display_name AS n FROM users WHERE id = $1", [userId])).rows[0]?.n;
    for (const r of rows) if (this.room("push" + r.u, 40)) this.push([r.u], "callers", { title: `${r.name || cleanTokenText(own ?? null, 64) || "Someone you follow"} said ${sideWord(c)} at ${pct(odds)}`, body: `${c.question} In ${r.title || "a chat"}`, tag: "prediction" + chat, url: `/?chat=${chat}`, actions: [{ action: "open", title: "Open chat", url: `/?chat=${chat}` }] });
  }
  private async who(userId: number, chat: number): Promise<Who> {
    const r = (await this.db.query("SELECT pn_jid AS pn, lid_jid AS lid FROM chat_identities WHERE user_id = $1 AND platform = (SELECT platform FROM conversations WHERE id = $2) LIMIT 1", [userId, chat])).rows[0];
    return { userId, pn: r?.pn ?? null, lid: r?.lid ?? null };
  }
  /** Who made a prediction with their name on it, for following them. */
  async caller(viewer: number, id: number): Promise<{ who: Who; chat: number } | null> {
    const p = (await this.list(viewer, { id }))[0];
    if (!p || p.isYou || !p.named) return null;
    const u = (await this.db.query<{ u: number }>("SELECT user_id::int AS u FROM predictions WHERE id = $1", [id])).rows[0]!.u;
    return { who: await this.who(u, p.chat), chat: p.chat };
  }

  // ---- Reading ----
  /** Predictions this person may see: in chats they follow, with a name on them or their own. */
  async list(userId: number, o: { chat?: number | null; id?: number; markets?: string[]; limit?: number }): Promise<Prediction[]> {
    const { rows } = await this.db.query(
      `SELECT p.id::int AS id, p.conversation_id::int AS chat, p.market_id AS market, k.event_id AS event, k.question, k.side_a AS a, k.side_b AS b, p.side, p.odds, p.best, p.made_at AS at, k.ends, k.topic, k.status, k.result, p.named,
         CASE p.side WHEN 'a' THEN k.odds ELSE 1 - k.odds END AS now, p.user_id = $1 AS "isYou", k.observed > $6::timestamptz - interval '15 minutes' OR k.result IS NOT NULL AS fresh,
         COALESCE(contact_name($1, i.pn_jid, i.lid_jid), NULLIF(u.display_name, ''), 'Member') AS who, maces_avatar(i.pn_jid, i.lid_jid) AS pic
       FROM predictions p JOIN follows f ON f.conversation_id = p.conversation_id AND f.user_id = $1 JOIN prediction_markets k ON k.id = p.market_id JOIN users u ON u.id = p.user_id JOIN conversations v ON v.id = p.conversation_id
       LEFT JOIN LATERAL (SELECT pn_jid, lid_jid FROM chat_identities WHERE user_id = p.user_id AND platform = v.platform LIMIT 1) i ON true
       WHERE (p.named OR p.user_id = $1) AND ($2::bigint IS NULL OR p.conversation_id = $2) AND ($3::bigint IS NULL OR p.id = $3) AND ($4::text[] IS NULL OR p.market_id = ANY($4))
       ORDER BY p.made_at DESC, p.id DESC LIMIT $5`, [userId, o.chat ?? null, o.id ?? null, o.markets ?? null, o.limit ?? 200, new Date(this.now())]);
    return rows.map((r) => ({ ...r, who: r.isYou ? "You" : r.who, right: r.result == null || r.result === 0.5 ? null : (r.result === 1) === (r.side === "a") }));
  }
  /** How a chat splits on each market. People count once, by the side they said last; names stay out of it. */
  async splits(userId: number, chat: number | null, markets: string[]): Promise<Record<string, Split>> {
    if (!markets.length) return {};
    const { rows } = await this.db.query(
      `WITH last AS (SELECT DISTINCT ON (p.market_id, p.user_id) p.market_id, p.user_id, p.side, p.named, CASE p.side WHEN 'a' THEN p.odds ELSE 1 - p.odds END AS at_a FROM predictions p
         JOIN follows f ON f.conversation_id = p.conversation_id AND f.user_id = $1 WHERE p.market_id = ANY($3::text[]) AND ($2::bigint IS NULL OR p.conversation_id = $2) ORDER BY p.market_id, p.user_id, p.id DESC)
       SELECT l.market_id AS market, count(*)::int AS people, count(*) FILTER (WHERE side = 'a')::int AS a, count(*) FILTER (WHERE side = 'b')::int AS b,
         count(*) FILTER (WHERE (k.result = 1 AND side = 'a') OR (k.result = 0 AND side = 'b'))::int AS "right", percentile_cont(0.5) WITHIN GROUP (ORDER BY at_a) AS typical,
         count(*) FILTER (WHERE NOT named AND user_id <> $1)::int AS u, count(*) FILTER (WHERE NOT named AND user_id <> $1 AND ((k.result = 1 AND side = 'a') OR (k.result = 0 AND side = 'b')))::int AS ur
       FROM last l JOIN prediction_markets k ON k.id = l.market_id GROUP BY l.market_id`, [userId, chat, markets]);
    return Object.fromEntries(rows.map((r) => [r.market, { people: r.people, a: r.a, b: r.b, right: r.right, typical: r.typical, unnamed: { people: r.u, right: r.ur, wrong: r.u - r.ur } }]));
  }
  /** How many people in this person's chats predicted, for each event. */
  async counts(userId: number): Promise<Record<string, number>> {
    const { rows } = await this.db.query<{ e: string; n: number }>(`SELECT k.event_id AS e, count(DISTINCT (p.user_id, p.market_id))::int AS n FROM predictions p JOIN follows f ON f.conversation_id = p.conversation_id AND f.user_id = $1 JOIN prediction_markets k ON k.id = p.market_id GROUP BY 1`, [userId]);
    return Object.fromEntries(rows.map((r) => [r.e, r.n]));
  }
  /** Markets this person's chats predicted on, newest first. Read from what Maces keeps, so it works when Polymarket doesn't. */
  async inChats(userId: number) {
    return (await this.db.query(
      `SELECT k.id AS market, k.event_id AS event, k.event_slug AS slug, k.question AS title, k.topic, k.side_a AS a, k.side_b AS b, k.odds, k.change24h, k.volume, k.ends, k.status, k.result, count(DISTINCT p.user_id)::int AS predicted
       FROM predictions p JOIN follows f ON f.conversation_id = p.conversation_id AND f.user_id = $1 JOIN prediction_markets k ON k.id = p.market_id GROUP BY k.id ORDER BY max(p.made_at) DESC LIMIT 100`, [userId])).rows;
  }
  /**
   * Who predicts well here. Ranked by how many more they got right than the odds alone would have:
   * saying Yes at 95% and being right earns 0.05, saying it at 20% earns 0.8.
   */
  async board(userId: number, chat: number) {
    const { rows } = await this.db.query(
      `SELECT p.user_id::int AS u, p.id::int AS id, p.odds, p.side, k.result, k.topic, p.user_id = $1 AS you, p.made_at AS at,
         COALESCE(contact_name($1, i.pn_jid, i.lid_jid), NULLIF(u.display_name, ''), 'Member') AS who, maces_avatar(i.pn_jid, i.lid_jid) AS pic, COALESCE(cf.calls, false) AS follow
       FROM predictions p JOIN follows f ON f.conversation_id = p.conversation_id AND f.user_id = $1 JOIN prediction_markets k ON k.id = p.market_id JOIN users u ON u.id = p.user_id JOIN conversations v ON v.id = p.conversation_id
       LEFT JOIN LATERAL (SELECT pn_jid, lid_jid FROM chat_identities WHERE user_id = p.user_id AND platform = v.platform LIMIT 1) i ON true
       LEFT JOIN LATERAL (SELECT bool_or(calls) AS calls FROM caller_follows c WHERE c.user_id = $1 AND (c.conversation_id = p.conversation_id OR c.everywhere) AND (c.caller_user = p.user_id OR c.caller_pn = i.pn_jid OR c.caller_lid = i.lid_jid)) cf ON true
       WHERE p.conversation_id = $2 AND p.named ORDER BY p.id`, [userId, chat]);
    const people = new Map<number, any[]>();
    for (const r of rows) people.set(r.u, [...(people.get(r.u) ?? []), r]);
    const score = (list: any[]) => {
      const done = list.filter((r) => r.result === 0 || r.result === 1), right = done.filter((r) => (r.result === 1) === (r.side === "a")).length, expected = done.reduce((a, r) => a + r.odds, 0);
      return { decided: done.length, right, wrong: done.length - right, vsOdds: right - expected, safe: done.length > 0 && expected / done.length > .8 };
    };
    return [...people.values()].map((l) => ({ id: l.at(-1).id as number, who: l[0].you ? "You" : l[0].who as string, pic: l[0].pic as string | null, isYou: l[0].you as boolean, follow: l[0].follow as boolean, open: l.filter((r) => r.result == null).length, ...score(l),
      topics: [...new Set(l.map((r) => r.topic))].map((t) => ({ topic: t as Topic | null, ...score(l.filter((r) => r.topic === t)) })).filter((t) => t.decided).sort((a, b) => b.decided - a.decided) }))
      .sort((a, b) => Number(b.decided >= MIN_DECIDED) - Number(a.decided >= MIN_DECIDED) || (a.decided >= MIN_DECIDED ? b.vsOdds - a.vsOdds : b.decided - a.decided) || b.right - a.right);
  }

  // ---- Settings and being told ----
  async prefs(userId: number): Promise<Prefs> { return (await this.db.query("SELECT shown, suggest, hidden FROM prediction_prefs WHERE user_id = $1", [userId])).rows[0] ?? { shown: true, suggest: true, hidden: [] }; }
  async setPrefs(userId: number, patch: Partial<Prefs>): Promise<Prefs> {
    const p = { ...(await this.prefs(userId)), ...patch };
    await this.db.query("INSERT INTO prediction_prefs VALUES ($1,$2,$3,$4) ON CONFLICT (user_id) DO UPDATE SET shown = excluded.shown, suggest = excluded.suggest, hidden = excluded.hidden", [userId, p.shown, p.suggest, [...new Set(p.hidden)]]);
    return p;
  }
  async watching(userId: number, market: string): Promise<{ decided: boolean; moves: boolean }> {
    return (await this.db.query("SELECT decided, moves FROM prediction_watches WHERE user_id = $1 AND market_id = $2", [userId, market])).rows[0] ?? { decided: false, moves: false };
  }
  async watch(userId: number, market: string, patch: { decided?: boolean; moves?: boolean }): Promise<void> {
    const w = { ...(await this.watching(userId, market)), ...patch };
    await this.db.query("INSERT INTO prediction_watches (user_id, market_id, decided, moves) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id, market_id) DO UPDATE SET decided = excluded.decided, moves = excluded.moves", [userId, market, w.decided, w.moves]);
  }

  /** Alerts on a market nobody here has to have predicted on, the same as an alert on a coin. */
  async watchMarket(userId: number, event: string, market: string, patch: { decided?: boolean; moves?: boolean }): Promise<{ decided: boolean; moves: boolean } | null> {
    const e = await this.poly.event(event), c = e?.choices.find((x) => x.id === market);
    if (!e || !c) return null;
    if (c.status !== "open") throw new PolyError("That one is no longer open", 409);
    if (patch.decided || patch.moves) {
      const now = await this.watching(userId, market), { rows } = await this.db.query<{ n: number }>("SELECT count(*)::int AS n FROM prediction_watches w JOIN prediction_markets k ON k.id = w.market_id WHERE w.user_id = $1 AND (w.decided OR w.moves) AND k.result IS NULL", [userId]);
      if (!now.decided && !now.moves && rows[0]!.n >= MAX_WATCHES) throw new PolyError(`You can watch ${MAX_WATCHES} predictions at a time. Turn one off first.`, 409);
    }
    await this.save(e, c);
    await this.watch(userId, market, patch);
    return this.watching(userId, market);
  }

  // ---- Once a minute ----
  async tick(notify: Notify): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      // Every open prediction, and the cards of the last two days. A long list takes turns.
      const { rows } = await this.db.query<{ id: string; token: string; status: Status }>(
        `SELECT id, token, status FROM prediction_markets k WHERE result IS NULL AND (EXISTS (SELECT 1 FROM predictions p WHERE p.market_id = k.id) OR EXISTS (SELECT 1 FROM prediction_watches w WHERE w.market_id = k.id AND (w.decided OR w.moves)) OR EXISTS (SELECT 1 FROM prediction_links l WHERE l.market_id = k.id AND l.made_at > $1)) ORDER BY id`, [new Date(this.now() - 2 * DAY)]);
      if (!rows.length) return;
      const size = 400, from = (this.round++ * size) % rows.length, turn = [...rows.slice(from), ...rows.slice(0, from)].slice(0, size);
      const live = await this.poly.live(turn.filter((r) => r.status === "open").map((r) => r.token)).catch(() => new Map<string, number>());
      for (const c of await this.poly.byIds(turn.map((r) => r.id))) await this.settle(c, live.get(c.token), notify);
    } finally { this.busy = false; }
  }
  private async settle(c: Choice, live: number | undefined, notify: Notify): Promise<void> {
    const at = new Date(this.now()), done = c.result != null, odds = c.status === "open" && live != null ? live : c.odds;
    const r = await this.db.query(`UPDATE prediction_markets SET odds = $2, change24h = $3, volume = $4, ends = $5, observed = $6, status = $7, result = $8, decided_at = CASE WHEN $8::float8 IS NULL THEN NULL ELSE $6::timestamptz END WHERE id = $1 AND result IS NULL RETURNING event_id AS event`,
      [c.id, odds, c.change24h, c.volumeUsd, c.ends, at, c.status, c.result]);
    if (!r.rowCount) return;
    const event = r.rows[0]!.event as string;
    if (!done) {
      if (c.status === "open") await this.db.query("UPDATE predictions SET best = GREATEST(best, CASE side WHEN 'a' THEN $2::float8 ELSE 1 - $2::float8 END) WHERE market_id = $1", [c.id, odds]);
      if (c.status === "open" && c.change24h != null && Math.abs(c.change24h) >= BIG_MOVE) {
        const hit = await this.db.query<{ u: number }>("UPDATE prediction_watches SET told_at = $2 WHERE market_id = $1 AND moves AND (told_at IS NULL OR told_at < $3) RETURNING user_id::int AS u", [c.id, at, new Date(this.now() - DAY)]);
        for (const w of hit.rows) await notify(w.u, `prediction:${event}:${c.id}`, `Maces alert · ${c.question} ${c.a} is at ${pct(odds)}, ${c.change24h > 0 ? "up" : "down"} ${Math.round(Math.abs(c.change24h) * 100)} points in a day. Odds from Polymarket.`);
      }
      return;
    }
    const told = await this.db.query<{ u: number; decided: boolean; side: Side | null; odds: number | null }>(
      `WITH gone AS (DELETE FROM prediction_watches WHERE market_id = $1 RETURNING user_id, decided)
       SELECT g.user_id::int AS u, g.decided, p.side, p.odds FROM gone g LEFT JOIN LATERAL (SELECT side, odds FROM predictions WHERE market_id = $1 AND user_id = g.user_id ORDER BY id DESC LIMIT 1) p ON true`, [c.id]);
    const answer = c.result === 0.5 ? "It was split 50/50, so it counts as neither right nor wrong." : null;
    for (const w of told.rows) if (w.decided) await notify(w.u, `prediction:${event}:${c.id}`, `Maces alert · ${answer ? "No clear answer" : "Decided: " + (c.result === 1 ? c.a : c.b)}. ${c.question} ${answer ?? (w.side ? `You said ${sideWord({ ...c, side: w.side })} at ${pct(w.odds!)}, so you were ${(c.result === 1) === (w.side === "a") ? "right" : "wrong"}.` : "")} From Polymarket.`.replace(/  +/g, " "));
    for (const x of (await this.db.query<{ chat: number }>("SELECT DISTINCT conversation_id::int AS chat FROM predictions WHERE market_id = $1", [c.id])).rows) { changed(x.chat, "calls"); changed(x.chat, "messages"); }
  }
}

declare module "fastify" { interface FastifyInstance { predictions: Predictions | null } }
