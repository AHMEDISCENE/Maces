import { randomBytes } from "node:crypto";
import { artUrl } from "./art.js";
import type { Db } from "../db/pool.js";
import { cleanTokenText } from "../risk/rules.js";
import { changed } from "../lib/live.js";
import { nftLink, type NftRef } from "./links.js";
import { NftError, type Collection, type NftNet, type NftSources, type Piece, type PricedNet } from "./sources.js";

/**
 * NFTs in chats. A floor is the cheapest one for sale, never what someone's own NFT is worth, and nothing here
 * says otherwise. A call counts only when someone taps Pin, is measured in the collection's own coin, and stays.
 */
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, STALE = 10 * MIN;
const MAX_WATCHES = 30, PER_HOUR = 30, CARDS_PER_HOUR = 10;
export type Row = Collection & { observed: Date; fresh: boolean };
type Notify = (userId: number, key: string, body: string) => Promise<void>;
type Heard = { id: number; conversationId: number; sender: { pn?: string | null; lid?: string | null }; body?: string | null; sentAt: Date; fromBot?: boolean; forwarded?: boolean };
const COLS = `c.network, c.key, c.slug, c.name, c.about, c.image, c.art, c.verified, c.coin, c.floor, c.floor_usd AS "floorUsd", c.volume24h, c.usual24h, c.change24h, c.owners, c.supply, c.listed, c.top_holder AS "topHolder", c.born, c.url, c.source, c.observed`;
export const amount = (v: number) => (v >= 1000 ? Math.round(v).toLocaleString("en-US") : String(Number(v.toPrecision(v >= 1 ? 4 : 3))));
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export class Nfts {
  private made = new Map<string, number[]>();
  private busy = false; private topAt = 0;
  private loading = new Map<string, Promise<Row | null>>();
  constructor(private readonly db: Db, readonly src: NftSources, private readonly now: () => number = Date.now) {}
  private room(key: string, max: number): boolean {
    const t = this.now(), recent = (this.made.get(key) ?? []).filter((x) => x > t - HOUR);
    if (recent.length >= max) return false;
    recent.push(t); this.made.set(key, recent);
    if (this.made.size > 5000) for (const [k, v] of this.made) if (!v.some((x) => x > t - HOUR)) this.made.delete(k);
    return true;
  }

  // ---- Collections ----
  private shape(r: any): Row { return { ...r, fresh: this.now() - new Date(r.observed).getTime() < 30 * MIN }; }
  private async kept(network: PricedNet, ref: string): Promise<Row | null> {
    const { rows } = await this.db.query(`SELECT ${COLS} FROM nft_collections c WHERE network = $1 AND (key = $2 OR (slug IS NOT NULL AND 'os:' || slug = $2)) ORDER BY key = $2 DESC LIMIT 1`, [network, ref]);
    return rows[0] ? this.shape(rows[0]) : null;
  }
  /** Live when it can be, else the last numbers Maces saw, marked as such. */
  get(network: PricedNet, ref: string, max = STALE): Promise<Row | null> {
    const id = network + ref, going = this.loading.get(id);
    if (going) return going;
    const work = (async () => {
      const had = await this.kept(network, ref);
      if (had && this.now() - new Date(had.observed).getTime() < max) return had;
      try { const c = await this.src.collection(network, had?.key ?? ref); return c ? await this.save(c, had) : had; }
      catch (e) { if (had) return { ...had, fresh: false }; throw e; }
    })().finally(() => this.loading.delete(id));
    this.loading.set(id, work);
    return work;
  }
  private async save(c: Collection, had: Row | null = null): Promise<Row> {
    const at = new Date(this.now()), key = had?.key ?? c.key;
    // No change from the source: compare with our own record of a day ago, if it goes back that far.
    if (c.change24h == null && c.floor) {
      const old = (await this.db.query<{ floor: number }>("SELECT floor FROM nft_floors WHERE network = $1 AND key = $2 AND at BETWEEN $3 AND $4 ORDER BY at DESC LIMIT 1", [c.network, key, new Date(this.now() - 30 * HOUR), new Date(this.now() - 22 * HOUR)])).rows[0];
      if (old) c = { ...c, change24h: (c.floor / old.floor - 1) * 100 };
    }
    await this.db.query(
      `INSERT INTO nft_collections AS k (network, key, slug, name, about, image, art, verified, coin, floor, floor_usd, volume24h, usual24h, change24h, owners, supply, listed, top_holder, born, url, source, observed)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
       ON CONFLICT (network, key) DO UPDATE SET slug = COALESCE(excluded.slug, k.slug), name = excluded.name, about = COALESCE(excluded.about, k.about), image = COALESCE(excluded.image, k.image), art = CASE WHEN cardinality(excluded.art) > 0 THEN excluded.art ELSE k.art END,
         verified = COALESCE(excluded.verified, k.verified), coin = excluded.coin, floor = excluded.floor, floor_usd = excluded.floor_usd, volume24h = excluded.volume24h, usual24h = COALESCE(excluded.usual24h, k.usual24h), change24h = excluded.change24h,
         owners = COALESCE(excluded.owners, k.owners), supply = COALESCE(excluded.supply, k.supply), listed = COALESCE(excluded.listed, k.listed), top_holder = COALESCE(excluded.top_holder, k.top_holder), born = COALESCE(excluded.born, k.born), url = excluded.url, source = excluded.source, observed = excluded.observed`,
      [c.network, key, c.slug, c.name, c.about, c.image, c.art, c.verified, c.coin, c.floor, c.floorUsd, c.volume24h, c.usual24h, c.change24h, c.owners, c.supply, c.listed, c.topHolder, c.born, c.url, c.source, at]);
    if (c.floor) await this.db.query("INSERT INTO nft_floors SELECT $1,$2,$3,$4 WHERE NOT EXISTS (SELECT 1 FROM nft_floors WHERE network = $1 AND key = $2 AND at > $5)", [c.network, key, at, c.floor, new Date(this.now() - 25 * MIN)]);
    return (await this.kept(c.network, key))!;
  }
  async resolve(ref: NftRef): Promise<Row | null> {
    if ("slug" in ref) { const c = await this.src.bySlug(ref.slug); return c && this.save(c, await this.kept(c.network, c.key)); }
    if ("mint" in ref) { const key = await this.src.meOf(ref.mint); return key ? this.get("solana", key) : null; }
    return this.get(ref.network, ref.key);
  }
  async history(c: Row, span: "24h" | "7d" | "30d"): Promise<{ points: { t: number; v: number }[]; ours: boolean }> {
    const got = await this.src.history(c, span);
    if (got) return { points: got, ours: false };
    const { rows } = await this.db.query<{ at: Date; floor: number }>("SELECT at, floor FROM nft_floors WHERE network = $1 AND key = $2 AND at > $3 ORDER BY at", [c.network, c.key, new Date(this.now() - { "24h": 1, "7d": 7, "30d": 30 }[span] * DAY)]), step = Math.max(1, Math.ceil(rows.length / 240));
    return { points: rows.filter((_, i) => i % step === 0 || i === rows.length - 1).map((r) => ({ t: new Date(r.at).getTime() / 1000, v: r.floor })), ours: true };
  }
  /** Public facts, each one passed, worth care, bad, or not known. Not known is never a pass. */
  async checks(c: Row): Promise<{ list: { id: string; state: "ok" | "care" | "bad" | "none"; text: string }[]; twin: { network: PricedNet; key: string; name: string } | null }> {
    const { rows } = await this.db.query<{ network: PricedNet; key: string; name: string }>("SELECT network, key, name FROM nft_collections WHERE verified AND NOT (network = $1 AND key = $2) AND regexp_replace(lower(name), '[^[:alnum:]]', '', 'g') = $3 LIMIT 1", [c.network, c.key, plain(c.name)]);
    const twin = c.verified ? null : rows[0] ?? null, age = c.born ? (this.now() - new Date(c.born).getTime()) / DAY : null, spread = c.owners != null && c.supply ? c.owners / c.supply : null;
    const list = [
      { id: "verified", ...(c.verified ? { state: "ok", text: `Verified by ${c.source}` } : c.verified == null ? { state: "none", text: "Verification not checked" } : { state: "care", text: `Not verified by ${c.source}` }) },
      { id: "name", ...(twin ? { state: "bad", text: "A verified collection has the same name" } : { state: c.verified ? "ok" : "none", text: c.verified ? "The name is its own" : "No verified twin seen, which doesn't prove much" }) },
      { id: "age", ...(age == null ? { state: "none", text: "Age not known" } : age < 14 ? { state: "care", text: `Only ${Math.max(1, Math.floor(age))} ${age < 2 ? "day" : "days"} old` } : { state: "ok", text: age > 730 ? `${Math.floor(age / 365)} years old` : age > 60 ? `${Math.floor(age / 30)} months old` : `${Math.floor(age)} days old` }) },
      { id: "trading", ...(c.volume24h == null ? { state: "none", text: "Trading not known" } : c.volume24h === 0 ? { state: "care", text: "Nothing sold in 24 hours, so selling may be hard" } : { state: "ok", text: `${amount(c.volume24h)} ${c.coin} traded in 24 hours` }) },
      { id: "owners", ...(c.owners == null ? { state: "none", text: "Owners not known" } : c.owners < 100 || (spread != null && spread < 0.1) ? { state: "care", text: `Few owners: ${c.owners.toLocaleString("en-US")}` } : { state: "ok", text: `${c.owners.toLocaleString("en-US")} owners` }) },
      { id: "holder", ...(c.topHolder == null ? { state: "none", text: "Biggest holder not known" } : c.topHolder >= 15 ? { state: "care", text: `One wallet holds ${Math.round(c.topHolder)}%` } : { state: "ok", text: `Biggest wallet holds ${c.topHolder < 1 ? "under 1" : Math.round(c.topHolder)}%` }) },
    ] as { id: string; state: "ok" | "care" | "bad" | "none"; text: string }[];
    return { list, twin };
  }
  private async withChats(uid: number, rows: any[]) {
    const { rows: n } = await this.db.query("SELECT n.network, n.key, count(*)::int AS n FROM nft_calls n JOIN follows f ON f.conversation_id = n.conversation_id AND f.user_id = $1 GROUP BY 1, 2", [uid]), by = new Map(n.map((x) => [x.network + x.key, x.n]));
    return rows.map((r) => ({ ...this.shape(r), calls: by.get(r.network + r.key) ?? 0 }));
  }
  async list(uid: number, sort: "volume" | "up" | "down" | "mine", nets: PricedNet[]) {
    const mine = sort === "mine", order = { volume: "c.volume24h * c.floor_usd / NULLIF(c.floor, 0) DESC NULLS LAST", up: "c.change24h DESC NULLS LAST", down: "c.change24h ASC NULLS LAST", mine: "c.name" }[sort];
    const { rows } = await this.db.query(`SELECT ${COLS} FROM nft_collections c WHERE c.network = ANY($1) AND ${mine
      ? "(EXISTS (SELECT 1 FROM nft_calls n JOIN follows f ON f.conversation_id = n.conversation_id AND f.user_id = $2 WHERE n.network = c.network AND n.key = c.key) OR EXISTS (SELECT 1 FROM nft_links l JOIN follows f ON f.conversation_id = l.conversation_id AND f.user_id = $2 JOIN visible_messages($2) m ON m.id = l.message_id AND m.sent_at >= f.created_at WHERE l.network = c.network AND l.key = c.key) OR EXISTS (SELECT 1 FROM nft_watches w WHERE w.user_id = $2 AND w.network = c.network AND w.key = c.key))"
      : `c.top_at > $3 AND c.floor IS NOT NULL AND $2::bigint IS NOT NULL ${sort === "up" ? "AND c.change24h > 0" : sort === "down" ? "AND c.change24h < 0" : ""}`} ORDER BY ${order} LIMIT 60`, mine ? [nets, uid] : [nets, uid, new Date(this.now() - DAY)]);
    const lines = new Map((await this.db.query(`SELECT network, key, array_agg(floor ORDER BY slot) AS v FROM (SELECT DISTINCT ON (network, key, slot) network, key, floor, floor(extract(epoch FROM at) / 43200) AS slot FROM nft_floors WHERE at > $1 AND (network, key) IN (SELECT * FROM unnest($2::text[], $3::text[])) ORDER BY network, key, slot, at DESC) x GROUP BY 1, 2`,
      [new Date(this.now() - 30 * DAY), rows.map((r) => r.network), rows.map((r) => r.key)])).rows.map((r) => [r.network + r.key, r.v as number[]]));
    return (await this.withChats(uid, rows)).map((r) => ({ ...r, spark: lines.get(r.network + r.key) ?? [] }));
  }
  async search(uid: number, q: string, nets: PricedNet[]) {
    const words = plain(q), like = "%" + words.replace(/[%_\\]/g, "") + "%";
    const [{ rows }, found] = await Promise.all([this.db.query(`SELECT ${COLS} FROM nft_collections c WHERE c.network = ANY($1) AND regexp_replace(lower(c.name), '[^[:alnum:]]', '', 'g') LIKE $2 ORDER BY c.verified DESC NULLS LAST, c.owners DESC NULLS LAST LIMIT 8`, [nets, like]), words.length < 2 ? [] : this.src.search(q, nets).catch(() => [])]);
    const known = await this.withChats(uid, rows), seen = new Set(known.flatMap((r) => [r.network + r.key, r.network + "os:" + r.slug, r.network + plain(r.name)])), fresh = found.filter((f) => plain(f.name).includes(words) && !seen.has(f.network + f.key) && !seen.has(f.network + plain(f.name)));
    // The first few get their numbers now, so the next look has them.
    for (const f of fresh.slice(0, 3)) void this.get(f.network, f.key).catch(() => null);
    return [...known, ...fresh].slice(0, 12);
  }

  // ---- Under messages ----
  async onMessage(m: Heard): Promise<boolean> {
    if (m.fromBot || m.forwarded || !(m.sender.pn || m.sender.lid) || this.now() - m.sentAt.getTime() > 5 * MIN) return false;
    const ref = nftLink(m.body);
    if (!ref || !this.room("chat" + m.conversationId, CARDS_PER_HOUR)) return false;
    const c = await this.resolve(ref);
    if (!c) return false;
    if ((await this.db.query("SELECT 1 FROM nft_links WHERE conversation_id = $1 AND network = $2 AND key = $3 AND made_at > $4", [m.conversationId, c.network, c.key, new Date(this.now() - DAY)])).rowCount) return false;
    await this.db.query("INSERT INTO nft_links (message_id, conversation_id, network, key, made_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING", [m.id, m.conversationId, c.network, c.key, new Date(this.now())]);
    changed(m.conversationId, "messages");
    return true;
  }
  async cards(uid: number, chat: number) {
    const { rows } = await this.db.query(
      `SELECT l.message_id::int AS mid, ${COLS} FROM nft_links l JOIN follows f ON f.conversation_id = l.conversation_id AND f.user_id = $1 JOIN visible_messages($1) m ON m.id = l.message_id AND m.sent_at >= f.created_at JOIN nft_collections c ON c.network = l.network AND c.key = l.key
       WHERE l.conversation_id = $2 AND l.made_at > $3 AND NOT EXISTS (SELECT 1 FROM nft_dismissed d WHERE d.message_id = l.message_id AND d.user_id = $1) ORDER BY l.made_at DESC LIMIT 60`, [uid, chat, new Date(this.now() - 30 * DAY)]);
    return rows.map((r) => this.shape(r) as Row & { mid: number });
  }
  async dismiss(uid: number, mid: number): Promise<boolean> {
    const r = await this.db.query("INSERT INTO nft_dismissed SELECT l.message_id, $1 FROM nft_links l JOIN follows f ON f.conversation_id = l.conversation_id AND f.user_id = $1 WHERE l.message_id = $2 ON CONFLICT DO NOTHING", [uid, mid]);
    return !!r.rowCount;
  }

  // ---- Calls ----
  async call(uid: number, chat: number, network: PricedNet, key: string): Promise<number> {
    const c = await this.get(network, key, 2 * MIN);
    if (!c) throw new NftError("Maces can't find that collection", 404);
    if (!c.floor || !c.fresh) throw new NftError(`${c.source} isn't giving a live floor right now, and a call has to start from one. Try again in a moment.`, 409);
    const client = await this.db.connect();
    try {
      await client.query("BEGIN"); await client.query("SELECT pg_advisory_xact_lock(hashtextextended('nft-call:' || $1::text, 0))", [uid]);
      const t = (ms: number) => new Date(this.now() - ms);
      if ((await client.query("SELECT 1 FROM nft_calls WHERE user_id = $1 AND conversation_id = $2 AND network = $3 AND key = $4 AND made_at > $5", [uid, chat, c.network, c.key, t(DAY)])).rowCount) throw new NftError("You already pinned this one here today", 409);
      if ((await client.query("SELECT count(*)::int AS n FROM nft_calls WHERE user_id = $1 AND made_at > $2", [uid, t(HOUR)])).rows[0].n >= PER_HOUR) throw new NftError(`You pinned ${PER_HOUR} in the last hour. Wait a bit.`, 429);
      const id = (await client.query("INSERT INTO nft_calls (conversation_id, user_id, network, key, floor, coin, made_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id::int AS id", [chat, uid, c.network, c.key, c.floor, c.coin, new Date(this.now())])).rows[0].id as number;
      await client.query("COMMIT"); changed(chat, "calls"); return id;
    } catch (e) { await client.query("ROLLBACK").catch(() => {}); throw e; } finally { client.release(); }
  }
  /** Calls this person may see: in chats they follow. */
  async calls(uid: number, o: { chat?: number | null; network?: string; key?: string; own?: boolean; days?: number; limit?: number }) {
    const { rows } = await this.db.query(
      `SELECT n.id::int AS id, n.conversation_id::int AS chat, n.user_id::int AS u, n.floor AS "calledAt", n.coin AS "calledCoin", n.made_at AS at, n.user_id = $1 AS "isYou", COALESCE(contact_name($1, i.pn_jid, i.lid_jid), NULLIF(u.display_name, ''), 'Member') AS who, maces_avatar(i.pn_jid, i.lid_jid) AS pic, ${COLS}
       FROM nft_calls n JOIN follows f ON f.conversation_id = n.conversation_id AND f.user_id = $1 JOIN nft_collections c ON c.network = n.network AND c.key = n.key JOIN users u ON u.id = n.user_id JOIN conversations v ON v.id = n.conversation_id
       LEFT JOIN LATERAL (SELECT pn_jid, lid_jid FROM chat_identities WHERE user_id = n.user_id AND platform = v.platform LIMIT 1) i ON true
       WHERE ($2::bigint IS NULL OR n.conversation_id = $2) AND ($3::text IS NULL OR (n.network = $3 AND n.key = $4)) AND (NOT $5 OR n.user_id = $1) AND n.made_at > $6 ORDER BY n.made_at DESC, n.id DESC LIMIT $7`,
      [uid, o.chat ?? null, o.network ?? null, o.key ?? null, !!o.own, new Date(this.now() - (o.days ?? 30) * DAY), o.limit ?? 40]);
    return rows.map((r) => ({ ...this.shape(r), who: r.isYou ? "You" : r.who, pct: r.floor && r.coin === r.calledCoin ? (r.floor / r.calledAt - 1) * 100 : null })) as (Row & { id: number; chat: number; u: number; calledAt: number; at: Date; isYou: boolean; who: string; pic: string | null; pct: number | null })[];
  }
  /** Who calls NFTs well here: the average move of the floor since each call, in the collection's own coin. */
  async board(uid: number, chat: number) {
    const by = new Map<number, Awaited<ReturnType<Nfts["calls"]>>>();
    for (const c of await this.calls(uid, { chat, limit: 2000 })) by.set(c.u, [...(by.get(c.u) ?? []), c]);
    return [...by.values()].map((l) => { const p = l.flatMap((c) => c.pct ?? []); return { who: l[0]!.who, pic: l[0]!.pic, isYou: l[0]!.isYou, calls: l.length, up: p.filter((x) => x > 0).length, avgPct: p.length ? p.reduce((a, b) => a + b, 0) / p.length : null }; })
      .sort((a, b) => Number(b.avgPct != null) - Number(a.avgPct != null) || (b.avgPct ?? 0) - (a.avgPct ?? 0) || b.calls - a.calls);
  }

  // ---- Alerts ----
  async watching(uid: number, network: PricedNet, key: string): Promise<{ moves: boolean; sales: boolean; above: number | null; below: number | null }> {
    return (await this.db.query("SELECT moves, sales, above, below FROM nft_watches WHERE user_id = $1 AND network = $2 AND key = $3", [uid, network, key])).rows[0] ?? { moves: false, sales: false, above: null, below: null };
  }
  async watch(uid: number, network: PricedNet, ref: string, patch: { moves?: boolean; sales?: boolean; above?: number | null; below?: number | null }) {
    const c = await this.get(network, ref);
    if (!c) throw new NftError("Maces can't find that collection", 404);
    const had = await this.watching(uid, c.network, c.key), w = { ...had, ...patch };
    if (patch.above != null && c.floor && patch.above <= c.floor) throw new NftError("The floor is already above that", 400);
    if (patch.below != null && c.floor && patch.below >= c.floor) throw new NftError("The floor is already below that", 400);
    if (!w.moves && !w.sales && w.above == null && w.below == null) { await this.db.query("DELETE FROM nft_watches WHERE user_id = $1 AND network = $2 AND key = $3", [uid, c.network, c.key]); return w; }
    const fresh = !had.moves && !had.sales && had.above == null && had.below == null;
    if (fresh && (await this.db.query("SELECT count(*)::int AS n FROM nft_watches WHERE user_id = $1", [uid])).rows[0].n >= MAX_WATCHES) throw new NftError(`You can track ${MAX_WATCHES} collections at a time. Turn one off first.`, 409);
    await this.db.query("INSERT INTO nft_watches (user_id, network, key, moves, sales, above, below) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (user_id, network, key) DO UPDATE SET moves = excluded.moves, sales = excluded.sales, above = excluded.above, below = excluded.below", [uid, c.network, c.key, w.moves, w.sales, w.above, w.below]);
    return w;
  }
  /** Once a minute: a few collections someone is waiting on, longest unseen first. */
  async tick(notify: Notify): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const old = (ms: number) => new Date(this.now() - ms), { rows } = await this.db.query<{ network: PricedNet; key: string }>(
        `SELECT network, key FROM nft_collections c WHERE tried < $1 AND (EXISTS (SELECT 1 FROM nft_watches w WHERE w.network = c.network AND w.key = c.key) OR EXISTS (SELECT 1 FROM nft_calls n WHERE n.network = c.network AND n.key = c.key AND n.made_at > $2)
           OR EXISTS (SELECT 1 FROM nft_links l WHERE l.network = c.network AND l.key = c.key AND l.made_at > $3) OR (top_at > $4 AND tried < $5)) ORDER BY tried LIMIT 5`, [old(STALE), old(30 * DAY), old(2 * DAY), old(DAY), old(40 * MIN)]);
      for (const r of rows) { await this.db.query("UPDATE nft_collections SET tried = $3 WHERE network = $1 AND key = $2", [r.network, r.key, new Date(this.now())]); const c = await this.get(r.network, r.key).catch(() => null); if (c?.fresh && c.floor) await this.tell(c, notify); }
      await this.recheck();
      if (this.now() - this.topAt > 3 * HOUR) { this.topAt = this.now(); void this.loadTop().catch(() => { this.topAt = this.now() - 2.8 * HOUR; }); }
    } finally { this.busy = false; }
  }
  async loadTop(): Promise<void> {
    for (const network of ["solana", "ethereum", "base"] as const) for (const ref of await this.src.top(network).catch(() => [])) {
      const c = await this.get(network, ref, 40 * MIN).catch(() => null);
      if (c) await this.db.query("UPDATE nft_collections SET top_at = $3 WHERE network = $1 AND key = $2", [c.network, c.key, new Date(this.now())]);
    }
  }
  private async tell(c: Row, notify: Notify): Promise<void> {
    const at = new Date(this.now()), day = new Date(this.now() - DAY), floor = `${amount(c.floor!)} ${c.coin}`, from = `Floor from ${c.source}. It's the cheapest one for sale, not what yours is worth.`, id = `nft:${c.network}:${c.key}`.slice(0, 180);
    const send = async (users: { u: number }[], text: string) => { for (const { u } of users) await notify(u, id, `Maces alert · ${c.name}: ${text} ${from}`); };
    // A target rings once, then it's gone. Claimed first, so it can't ring twice.
    await send((await this.db.query("WITH hit AS (SELECT user_id, network, key FROM nft_watches WHERE network = $1 AND key = $2 AND above <= $3 FOR UPDATE) UPDATE nft_watches w SET above = NULL FROM hit h WHERE w.user_id = h.user_id AND w.network = h.network AND w.key = h.key RETURNING w.user_id::int AS u", [c.network, c.key, c.floor])).rows, `the floor is up to ${floor}, past your alert.`);
    await send((await this.db.query("WITH hit AS (SELECT user_id, network, key FROM nft_watches WHERE network = $1 AND key = $2 AND below >= $3 FOR UPDATE) UPDATE nft_watches w SET below = NULL FROM hit h WHERE w.user_id = h.user_id AND w.network = h.network AND w.key = h.key RETURNING w.user_id::int AS u", [c.network, c.key, c.floor])).rows, `the floor is down to ${floor}, past your alert.`);
    if (c.change24h != null && Math.abs(c.change24h) >= 15) await send((await this.db.query("UPDATE nft_watches SET moves_at = $3 WHERE network = $1 AND key = $2 AND moves AND (moves_at IS NULL OR moves_at < $4) RETURNING user_id::int AS u", [c.network, c.key, at, day])).rows, `the floor is ${c.change24h > 0 ? "up" : "down"} ${Math.round(Math.abs(c.change24h))}% in a day, to ${floor}.`);
    if (c.volume24h && c.usual24h && c.volume24h >= 3 * c.usual24h) await send((await this.db.query("UPDATE nft_watches SET sales_at = $3 WHERE network = $1 AND key = $2 AND sales AND (sales_at IS NULL OR sales_at < $4) RETURNING user_id::int AS u", [c.network, c.key, at, day])).rows, `${amount(c.volume24h)} ${c.coin} sold in a day, ${Math.round(c.volume24h / c.usual24h)} times the usual.`);
  }

  // ---- Your own ----
  async wallets(uid: number): Promise<{ network: NftNet; address: string; label: string | null; id: number; watched: boolean }[]> {
    const { rows } = await this.db.query("SELECT id::int AS id, network, address, label FROM wallets WHERE user_id = $1 AND network IN ('solana','evm') ORDER BY id", [uid]), sui = await this.db.query("SELECT id::int AS id, address FROM nft_addresses WHERE user_id = $1 ORDER BY id", [uid]);
    return [...rows.flatMap((w) => (w.network === "evm" ? (["ethereum", "base"] as const) : (["solana"] as const)).map((network) => ({ id: w.id, network, address: w.address as string, label: cleanTokenText(w.label, 24), watched: false }))), ...sui.rows.map((a) => ({ id: a.id, network: "sui" as const, address: a.address, label: null, watched: true }))];
  }
  /** Everything this person holds, by collection. One wallet or chain failing leaves the rest standing. */
  async mine(uid: number) {
    const all = await this.wallets(uid), missing = new Set<NftNet>(), choice = new Map((await this.db.query<{ item: string; hidden: boolean }>("SELECT item, hidden FROM nft_hidden WHERE user_id = $1", [uid])).rows.map((r) => [r.item, r.hidden]));
    let more = false; const pieces = (await Promise.all(all.map((w) => this.src.wallet(w.network, w.address).then((r) => { more ||= r.more; return r.pieces; }, () => { missing.add(w.network); return [] as Piece[]; })))).flat();
    const groups = new Map<string, { network: NftNet; name: string; c: Row | null; pieces: (Piece & { hidden: boolean })[] }>();
    for (const p of pieces) { const k = p.network + ":" + (p.group ?? "one:" + p.id), g = groups.get(k) ?? { network: p.network, name: p.groupName ?? p.name.replace(/\s*#\s*\d+$/, ""), c: null, pieces: [] }; g.pieces.push({ ...p, hidden: choice.get(p.network + ":" + p.id) ?? p.spam }); groups.set(k, g); }
    const list = [...groups.values()].sort((a, b) => b.pieces.length - a.pieces.length);
    // Floors for the collections you can see. Slow ones arrive on the next look.
    const wait = new Promise<null>((go) => setTimeout(() => go(null), 4500).unref?.());
    await Promise.all(list.filter((g) => g.network !== "sui" && g.pieces.some((p) => !p.hidden)).slice(0, 20).map(async (g) => {
      const net = g.network as PricedNet, p = g.pieces[0]!;
      const work = (async () => { const ref = net === "solana" ? (p.known ? await this.src.meOf(p.id) : null) : p.group; return ref ? this.get(net, ref, 30 * MIN) : null; })().catch(() => null);
      g.c = await Promise.race([work, wait]);
    }));
    return { wallets: all, groups: list, missing: [...missing], more };
  }
  async piece(uid: number, network: NftNet, id: string): Promise<Piece | null> {
    for (const w of (await this.wallets(uid)).filter((x) => x.network === network)) { const p = (await this.src.wallet(network, w.address)).pieces.find((x) => x.id === id); if (p) return p; }
    return null;
  }
  /** Your picture in Maces: a small copy of an NFT you hold. Everyone in your chats sees it. */
  async picture(uid: number, network: NftNet, id: string, load: (url: string) => Promise<Buffer | null>): Promise<string> {
    const p = await this.piece(uid, network, id);
    if (!p) throw new NftError("That NFT isn't in your wallets any more", 404);
    const url = artUrl(p.image), image = url ? await load(url) : null;
    if (!image) throw new NftError("Couldn't load that NFT's picture. Try again, or pick another one.", 502);
    const name = "nft-" + randomBytes(16).toString("base64url");
    await this.db.query("WITH pic AS (INSERT INTO nft_pictures (user_id, id, network, item, image, checked_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (user_id) DO UPDATE SET id = excluded.id, network = excluded.network, item = excluded.item, image = excluded.image, checked_at = excluded.checked_at, missed = 0) UPDATE users SET avatar = $2 WHERE id = $1",
      [uid, name, network, id, image, new Date(this.now())]);
    return name;
  }
  /** Twice a day: still theirs? Gone on two looks in a row and the picture goes back to what it was before. A source that fails counts for nothing. */
  private async recheck(): Promise<void> {
    const { rows } = await this.db.query<{ u: number; id: string; network: NftNet; item: string; missed: number }>("UPDATE nft_pictures SET checked_at = $1 WHERE user_id = (SELECT user_id FROM nft_pictures WHERE checked_at < $2 ORDER BY checked_at LIMIT 1) RETURNING user_id::int AS u, id, network, item, missed", [new Date(this.now()), new Date(this.now() - 12 * HOUR)]);
    for (const r of rows) {
      let held = false;
      try { for (const w of (await this.wallets(r.u)).filter((x) => x.network === r.network)) { const all = await this.src.wallet(r.network, w.address); if (all.more || all.pieces.some((x) => x.id === r.item)) { held = true; break; } } } catch { continue; }
      if (held) await this.db.query("UPDATE nft_pictures SET missed = 0 WHERE id = $1", [r.id]);
      else if (!r.missed) await this.db.query("UPDATE nft_pictures SET missed = 1 WHERE id = $1", [r.id]);
      else await this.db.query("WITH gone AS (DELETE FROM nft_pictures WHERE id = $1 RETURNING user_id) UPDATE users SET avatar = NULL WHERE id IN (SELECT user_id FROM gone) AND avatar = $1", [r.id]);
    }
  }
  async hide(uid: number, item: string, hidden: boolean) { await this.db.query("INSERT INTO nft_hidden VALUES ($1,$2,$3) ON CONFLICT (user_id, item) DO UPDATE SET hidden = excluded.hidden", [uid, item, hidden]); }
  async addSui(uid: number, address: string) {
    if ((await this.db.query("SELECT count(*)::int AS n FROM nft_addresses WHERE user_id = $1", [uid])).rows[0].n >= 5) throw new NftError("You can add five Sui addresses", 409);
    await this.db.query("INSERT INTO nft_addresses (user_id, network, address) VALUES ($1,'sui',$2) ON CONFLICT DO NOTHING", [uid, address]);
  }
  async dropSui(uid: number, id: number) { return !!(await this.db.query("DELETE FROM nft_addresses WHERE user_id = $1 AND id = $2", [uid, id])).rowCount; }
}

declare module "fastify" { interface FastifyInstance { nfts: Nfts | null } }
