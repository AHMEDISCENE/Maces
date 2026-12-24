import { EventEmitter } from "node:events";
import { cleanTokenText } from "../risk/rules.js";
import { PERP_MINE, type StoredMessage } from "../calls/service.js";
import type { Db } from "../db/pool.js";
import { changed } from "../lib/live.js";
import { HyperError, liquidationAt, moved, type Hyperliquid, type PerpAccount, type PerpMarket, type PerpPosition } from "./hyperliquid.js";
import { maybePerp, readPerps, sensible, type Side } from "./read-call.js";

/**
 * Perp calls on Hyperliquid: shared ideas, followed at the market price. Nothing here can open,
 * change or close a trade. A call is scored by how far the price moved, never by its leverage.
 */
const MIN = 60_000, DAY = 24 * 3600_000;
/** A call that waits for its entry price gives up after a week; prices are followed for two months. */
const WAIT_MS = 7 * DAY, FOLLOW_MS = 60 * DAY, PER_CHAT_PER_HOUR = 30, MAX_ALERTS = 20;
/** A warning is "within 10%", or half the room it started with when that is less: 20x starts 3% away. */
export const NEAR_PCT = 10;
export const nearPct = (from: number, liquidation: number) => Math.min(NEAR_PCT, Math.floor((Math.abs(from - liquidation) / from) * 500) / 10);
export const awayPct = (price: number, liquidation: number) => (Math.abs(price - liquidation) / price) * 100;
/** Prices for a message: enough figures to tell them apart, no more. */
export const say = (v: number) => "$" + (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: v >= 10_000 ? 0 : 1 }) : String(Number(v.toPrecision(5))));

export interface PerpCall {
  id: number; chat: number; mid: number | null; coin: string; side: Side; leverage: number | null; entry: number | null; wanted: number | null; target: number | null; stop: number | null;
  liquidation: number | null; at: Date; liquidatedAt: Date | null; endedAt: Date | null; endedBy: string | null; endPrice: number | null; price: number | null; history: number[];
  caller: string; isYou: boolean; watch: { levels: boolean; liquidation: boolean } | null;
}
export interface PerpNews { id: number; chat: number; coin: string; side: Side; planned: boolean; callerName: string | null; userId: number | null; pn: string | null; lid: string | null }
export interface NewPerp { coin: string; side: Side; leverage: number | null; entry: number | null; target: number | null; stop: number | null }
type Heard = StoredMessage & { forwarded?: boolean };
type Notify = (userId: number, key: string, body: string) => Promise<void>;

export class PerpCalls extends EventEmitter {
  private made = new Map<number, number[]>();
  private busy = false;
  private round = 0;
  constructor(private readonly db: Db, readonly hl: Hyperliquid, private readonly now: () => number = Date.now) { super(); }

  // ---- Making a call ----
  /** Every new chat message. A call starts at the market price when it is read, or waits for the entry it names. */
  async onMessage(m: Heard): Promise<number[]> {
    if (m.fromBot || m.forwarded || !(m.sender.pn || m.sender.lid) || !maybePerp(m.body)) return [];
    // An old message being filled in has no fair price now.
    if (this.now() - m.sentAt.getTime() > 5 * MIN) return [];
    const markets = await this.hl.markets(), ids: number[] = [];
    for (const idea of readPerps(m.body, markets)) {
      const market = markets.find((x) => x.coin === idea.coin)!, i = sensible(idea, market.price);
      // The target was the only thing that made it a call, and it can't be right.
      if (i.leverage == null && i.target == null) continue;
      if (!this.room(m.conversationId)) break;
      // "Still long ETH 5x" the same day is the same call, not another win or loss.
      const again = await this.db.query("SELECT 1 FROM perp_calls WHERE conversation_id = $1 AND coin = $2 AND direction = $3 AND ended_at IS NULL AND called_at > $4 AND (caller_pn = $5 OR caller_lid = $6)",
        [m.conversationId, i.coin, i.side, new Date(this.now() - DAY), m.sender.pn, m.sender.lid]);
      if (again.rowCount) continue;
      const id = await this.save(market, { ...i, entry: i.wanted }, { chat: m.conversationId, mid: m.id, by: null, pn: m.sender.pn ?? null, lid: m.sender.lid ?? null, name: m.senderName });
      if (id) ids.push(id);
    }
    if (ids.length) changed(m.conversationId, "messages");
    return ids;
  }

  /** What is wrong with a call someone is about to pin, in plain words, or null. */
  problem(c: NewPerp, m: PerpMarket): string | null {
    const from = c.entry ?? m.price, up = c.side === "long" ? 1 : -1;
    if (c.leverage != null && c.leverage > m.maxLeverage) return `Hyperliquid allows up to ${m.maxLeverage}× on ${c.coin}`;
    if (c.leverage == null && c.target == null) return "Add the leverage or a target";
    if (c.entry != null && !(c.entry > m.price / 2 && c.entry < m.price * 2)) return "That entry is too far from the price now";
    if (c.target != null && !((c.target - from) * up > 0 && c.target < from * 20)) return `A ${c.side}’s target is ${up > 0 ? "above" : "below"} its entry`;
    if (c.stop != null && !((c.stop - from) * up < 0 && c.stop < from * 20)) return `A ${c.side}’s stop loss is ${up > 0 ? "below" : "above"} its entry`;
    return null;
  }
  async pin(userId: number, chat: number, c: NewPerp): Promise<number> {
    const market = await this.hl.market(c.coin);
    if (!market) throw new HyperError("Hyperliquid doesn't list that coin", 404);
    const wrong = this.problem(c, market);
    if (wrong) throw new HyperError(wrong, 400);
    const me = (await this.db.query(`SELECT u.display_name AS name, i.pn_jid AS pn, i.lid_jid AS lid FROM users u
      LEFT JOIN chat_identities i ON i.user_id = u.id AND i.platform = (SELECT platform FROM conversations WHERE id = $2) WHERE u.id = $1 LIMIT 1`, [userId, chat])).rows[0];
    const wait = c.entry != null && Math.abs(c.entry / market.price - 1) > 0.003;
    const id = await this.save(market, { ...c, entry: wait ? c.entry : null }, { chat, mid: null, by: userId, pn: me?.pn ?? null, lid: me?.lid ?? null, name: me?.name ?? null });
    changed(chat, "calls");
    return id!;
  }
  private async save(m: PerpMarket, c: NewPerp, w: { chat: number; mid: number | null; by: number | null; pn: string | null; lid: string | null; name: string | null }): Promise<number | null> {
    const at = new Date(this.now()), start = c.entry == null ? m.price : null;
    await this.mark([m], at);
    const { rows } = await this.db.query<{ id: number }>(
      `INSERT INTO perp_calls (conversation_id, message_id, pinned_by, caller_pn, caller_lid, caller_name, coin, direction, leverage, entry, wanted, seen, target, stop, liquidation, called_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT (message_id, coin) DO NOTHING RETURNING id::int AS id`,
      [w.chat, w.mid, w.by, w.pn, w.lid, cleanTokenText(w.name, 64), c.coin, c.side, c.leverage, start, c.entry, m.price, c.target, c.stop, liquidationAt(c.entry ?? m.price, c.side, c.leverage, m.maxLeverage), at]);
    const id = rows[0]?.id;
    if (!id) return null;
    this.emit("call", { id, chat: w.chat, coin: c.coin, side: c.side, planned: c.target != null && c.stop != null, callerName: w.name, userId: w.by, pn: w.pn, lid: w.lid } satisfies PerpNews);
    return id;
  }
  private room(chat: number): boolean {
    const recent = (this.made.get(chat) ?? []).filter((t) => t > this.now() - 60 * MIN);
    if (recent.length >= PER_CHAT_PER_HOUR) return false;
    recent.push(this.now()); this.made.set(chat, recent);
    return true;
  }
  /** Only the caller can end their call. The result stays on record at the price now. */
  async unpin(userId: number, id: number): Promise<boolean> {
    const c = (await this.db.query<{ coin: string; entry: number | null; chat: number }>(`SELECT c.coin, c.entry, c.conversation_id::int AS chat FROM perp_calls c WHERE c.id = $2 AND c.ended_at IS NULL AND ${PERP_MINE}`, [userId, id])).rows[0];
    if (!c) return false;
    const price = c.entry == null ? null : (await this.hl.market(c.coin))?.price ?? null;
    // Without a price the result would vanish from the record, so it stays pinned.
    if (c.entry != null && price == null) throw new HyperError("There's no price for it right now. Try again in a moment.");
    const r = await this.db.query("UPDATE perp_calls SET ended_at = $2, ended_by = $3, end_price = $4 WHERE id = $1 AND ended_at IS NULL", [id, new Date(this.now()), c.entry == null ? "missed" : "unpinned", price]);
    if (r.rowCount) { changed(c.chat, "calls"); if (c.entry == null) changed(c.chat, "messages"); }
    return !!r.rowCount;
  }

  // ---- Reading calls ----
  /** Calls this person may see: chats they follow, messages they can read. */
  async list(userId: number, o: { chat?: number | null; coin?: string | null; id?: number | null; mine?: boolean; limit?: number }): Promise<PerpCall[]> {
    const { rows } = await this.db.query(
      `SELECT * FROM (SELECT c.id::int AS id, c.conversation_id::int AS chat, c.message_id::int AS mid, c.coin, c.direction AS side, c.leverage, c.entry, c.wanted, c.target, c.stop, c.liquidation, c.called_at AS at,
         c.liquidated_at AS "liquidatedAt", c.ended_at AS "endedAt", c.ended_by AS "endedBy", c.end_price AS "endPrice", COALESCE(k.history, '[]') AS history,
         CASE WHEN k.observed > $6::timestamptz - interval '10 minutes' THEN k.price END AS price, ${PERP_MINE} AS "isYou",
         COALESCE(contact_name($1, c.caller_pn, c.caller_lid), NULLIF(m.sender_name, ''), NULLIF(c.caller_name, ''), 'Member') AS caller,
         CASE WHEN w.user_id IS NOT NULL THEN jsonb_build_object('levels', w.levels, 'liquidation', w.liquidation) END AS watch
       FROM perp_calls c JOIN follows f ON f.conversation_id = c.conversation_id AND f.user_id = $1
       LEFT JOIN visible_messages($1) m ON m.id = c.message_id
       LEFT JOIN perp_marks k ON k.coin = c.coin LEFT JOIN perp_watches w ON w.user_id = $1 AND w.call_id = c.id
       WHERE ($2::bigint IS NULL OR c.conversation_id = $2) AND ($3::text IS NULL OR c.coin = $3) AND ($4::bigint IS NULL OR c.id = $4)
         AND (c.message_id IS NULL OR (m.id IS NOT NULL AND m.sent_at >= f.created_at)) AND c.ended_by IS DISTINCT FROM 'missed'
         AND ($4::bigint IS NOT NULL OR c.called_at > $6::timestamptz - interval '30 days')) x
       WHERE NOT $5::boolean OR "isYou" ORDER BY at DESC, id DESC LIMIT $7`,
      [userId, o.chat ?? null, o.coin ?? null, o.id ?? null, !!o.mine, new Date(this.now()), o.limit ?? 100]);
    return rows.map((r) => ({ ...r, caller: r.isYou ? "You" : r.caller }));
  }
  /** How many live calls each coin has in this person's chats. */
  async counts(userId: number): Promise<Record<string, number>> {
    const { rows } = await this.db.query<{ coin: string; n: number }>(
      `SELECT c.coin, count(*)::int AS n FROM perp_calls c JOIN follows f ON f.conversation_id = c.conversation_id AND f.user_id = $1
       WHERE c.ended_at IS NULL AND c.called_at > $2 AND c.called_at >= CASE WHEN c.message_id IS NULL THEN c.called_at ELSE f.created_at END GROUP BY c.coin`, [userId, new Date(this.now() - 30 * DAY)]);
    return Object.fromEntries(rows.map((r) => [r.coin, r.n]));
  }
  /** What the same trade would really have made: with leverage, then after the funding it paid. Estimates, and never used to rank anyone. */
  async real(c: PerpCall) {
    const end = c.endedAt ? c.endPrice : c.price;
    if (c.entry == null || end == null) return null;
    const move = moved(c.side, c.entry, end);
    if (c.leverage == null) return { movePct: move, leveragedPct: null, fundingPct: null, fundingHours: null, afterPct: null };
    const f = await this.hl.fundingSince(c.coin, c.at, c.endedAt ?? undefined), leveraged = Math.max(-100, move * c.leverage);
    const paid = f && f.rate * 100 * c.leverage * (c.side === "long" ? 1 : -1);
    return { movePct: move, leveragedPct: leveraged, fundingPct: paid, fundingHours: f?.hours ?? null, afterPct: paid == null ? null : Math.max(-100, leveraged - paid) };
  }

  // ---- Being told ----
  async watch(userId: number, c: PerpCall, w: { levels: boolean; liquidation: boolean }): Promise<void> {
    if (!w.levels && !w.liquidation) { await this.db.query("DELETE FROM perp_watches WHERE user_id = $1 AND call_id = $2", [userId, c.id]); return; }
    // Already past the line: warned once it comes back and crosses it again.
    const near = c.price != null && c.liquidation != null && awayPct(c.price, c.liquidation) <= nearPct(c.entry ?? c.price, c.liquidation);
    await this.db.query(`INSERT INTO perp_watches (user_id, call_id, levels, liquidation, warned) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (user_id, call_id) DO UPDATE SET levels = excluded.levels, liquidation = excluded.liquidation, warned = CASE WHEN perp_watches.liquidation THEN perp_watches.warned ELSE excluded.warned END`, [userId, c.id, w.levels, w.liquidation, near]);
  }
  async alerts(userId: number, coin: string) {
    return (await this.db.query<{ id: number; target: number; direction: string }>("SELECT id::int AS id, target, direction FROM perp_alerts WHERE user_id = $1 AND coin = $2 ORDER BY id", [userId, coin])).rows;
  }
  async addAlert(userId: number, coin: string, target: number): Promise<void> {
    const m = await this.hl.market(coin);
    if (!m) throw new HyperError("Hyperliquid doesn't list that coin", 404);
    if (target === m.price || target > m.price * 20 || target < m.price / 20) throw new HyperError("Pick a price further from, or closer to, the price now", 400);
    if ((await this.db.query("SELECT count(*)::int AS n FROM perp_alerts WHERE user_id = $1", [userId])).rows[0].n >= MAX_ALERTS) throw new HyperError(`You can have ${MAX_ALERTS} perp alerts at a time. Remove one first.`, 409);
    await this.db.query("INSERT INTO perp_alerts (user_id, coin, direction, target) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [userId, coin, target > m.price ? "above" : "below", target]);
  }
  async removeAlert(userId: number, id: number): Promise<void> { await this.db.query("DELETE FROM perp_alerts WHERE user_id = $1 AND id = $2", [userId, id]); }

  // ---- Their own positions, view only ----
  async prefs(userId: number): Promise<{ warn: boolean; share: boolean }> {
    return (await this.db.query("SELECT warn, share FROM perp_prefs WHERE user_id = $1", [userId])).rows[0] ?? { warn: true, share: false };
  }
  async setPrefs(userId: number, patch: { warn?: boolean; share?: boolean }): Promise<{ warn: boolean; share: boolean }> {
    const p = { ...(await this.prefs(userId)), ...patch };
    await this.db.query("INSERT INTO perp_prefs VALUES ($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET warn = excluded.warn, share = excluded.share", [userId, p.warn, p.share]);
    return p;
  }
  /** One address can be linked once per chain; Hyperliquid only knows the address. */
  private async wallets(userId: number) {
    return (await this.db.query<{ id: number; address: string }>("SELECT DISTINCT ON (lower(address)) id::int AS id, lower(address) AS address FROM wallets WHERE user_id = $1 AND enabled AND address ~* '^0x[0-9a-f]{40}$' ORDER BY lower(address), id", [userId])).rows;
  }
  async positions(userId: number): Promise<{ address: string; account: PerpAccount | null }[]> {
    return Promise.all((await this.wallets(userId)).slice(0, 5).map(async (w) => {
      const account = await this.hl.account(w.address).catch(() => null);
      if (account) await this.db.query("INSERT INTO perp_wallets (wallet_id, read_at, open) VALUES ($1,$2,$3) ON CONFLICT (wallet_id) DO UPDATE SET read_at = excluded.read_at, open = excluded.open", [w.id, new Date(this.now()), account.positions.length]);
      return { address: w.address, account };
    }));
  }
  /** For a chat they already share their portfolio with, and only when they turned this on: coin, side, leverage and percent. Never dollars or an address. */
  async shared(ownerId: number): Promise<{ asset: string; side: Side; leverage: number; pnlPct: number; venue: string }[]> {
    if (!(await this.prefs(ownerId)).share) return [];
    return (await this.positions(ownerId)).flatMap((w) => w.account?.positions ?? []).map((p) => ({ asset: p.coin, side: p.side, leverage: p.leverage, pnlPct: p.pnlPct, venue: "Hyperliquid" }));
  }

  // ---- Once a minute ----
  private async mark(list: PerpMarket[], at: Date): Promise<void> {
    if (!list.length) return;
    await this.db.query(`INSERT INTO perp_marks AS k (coin, price, observed, history) SELECT c, p, $3, jsonb_build_array(p) FROM unnest($1::text[], $2::float8[]) AS x(c, p)
      ON CONFLICT (coin) DO UPDATE SET price = excluded.price, observed = excluded.observed,
        history = (CASE WHEN jsonb_array_length(k.history) >= 72 THEN k.history - 0 ELSE k.history END) || excluded.history WHERE k.observed < excluded.observed`, [list.map((m) => m.coin), list.map((m) => m.price), at]);
  }
  async tick(notify: Notify): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const at = new Date(this.now()), used = (await this.db.query<{ coin: string }>(`SELECT coin FROM perp_calls WHERE (ended_at IS NULL AND called_at > $1) UNION SELECT coin FROM perp_alerts`, [new Date(this.now() - FOLLOW_MS)])).rows.map((r) => r.coin);
      if (used.length) {
        const live = (await this.hl.markets()).filter((m) => used.includes(m.coin));
        await this.mark(live, at);
        for (const m of live) await this.move(m, at, notify);
      }
      await this.db.query("UPDATE perp_calls SET ended_at = $1, ended_by = 'missed' WHERE ended_at IS NULL AND entry IS NULL AND called_at < $2", [at, new Date(this.now() - WAIT_MS)]);
      await this.warnOwners(notify);
    } finally { this.busy = false; }
  }
  /** One coin's price now, against every call and alert on it. */
  private async move(m: PerpMarket, at: Date, notify: Notify): Promise<void> {
    const p = m.price, touched = new Set<number>(), key = "hyperliquid:" + m.coin;
    // A call waiting for its entry starts the first time the price is there, and counts from then.
    const begun = await this.db.query<{ chat: number }>(`UPDATE perp_calls SET entry = wanted, called_at = $3 WHERE coin = $1 AND ended_at IS NULL AND entry IS NULL
      AND CASE WHEN wanted < seen THEN $2::float8 <= wanted ELSE $2::float8 >= wanted END RETURNING conversation_id::int AS chat`, [m.coin, p, at]);
    for (const r of begun.rows) touched.add(r.chat);
    // A target fills at its price. A stop fills at the market, so a fast fall costs more than the stop said.
    const done = await this.db.query<{ id: number; chat: number; by: string; end: number; entry: number; side: Side }>(
      `UPDATE perp_calls c SET ended_at = $3, ended_by = x.hit, end_price = CASE x.hit WHEN 'target' THEN c.target ELSE $2::float8 END
       FROM (SELECT id, CASE WHEN CASE direction WHEN 'long' THEN $2::float8 >= target ELSE $2::float8 <= target END THEN 'target'
                             WHEN CASE direction WHEN 'long' THEN $2::float8 <= stop ELSE $2::float8 >= stop END THEN 'stop' END AS hit
             FROM perp_calls WHERE coin = $1 AND ended_at IS NULL AND entry IS NOT NULL) x
       WHERE c.id = x.id AND x.hit IS NOT NULL RETURNING c.id::int AS id, c.conversation_id::int AS chat, c.ended_by AS by, c.end_price AS end, c.entry, c.direction AS side`, [m.coin, p, at]);
    for (const d of done.rows) {
      touched.add(d.chat);
      const move = moved(d.side, d.entry, d.end), said = `Maces alert · ${m.coin} ${d.side} reached its ${d.by === "target" ? "target" : "stop loss"} at ${say(d.end)}. The price moved ${move >= 0 ? "+" : ""}${move.toFixed(1)}% ${move >= 0 ? "its way" : "against it"}. From Hyperliquid.`;
      for (const w of (await this.db.query<{ u: number }>(`DELETE FROM perp_watches w USING perp_calls c, follows f WHERE w.call_id = $1 AND c.id = w.call_id AND f.user_id = w.user_id AND f.conversation_id = c.conversation_id AND w.levels RETURNING w.user_id::int AS u`, [d.id])).rows) await notify(w.u, key, said);
    }
    const gone = await this.db.query<{ chat: number }>(`UPDATE perp_calls SET liquidated_at = $3 WHERE coin = $1 AND ended_at IS NULL AND entry IS NOT NULL AND liquidated_at IS NULL
      AND CASE direction WHEN 'long' THEN $2::float8 <= liquidation ELSE $2::float8 >= liquidation END RETURNING conversation_id::int AS chat`, [m.coin, p, at]);
    for (const r of gone.rows) touched.add(r.chat);
    const watched = await this.db.query<{ u: number; id: number; liq: number; entry: number; side: Side; warned: boolean }>(
      `SELECT w.user_id::int AS u, c.id::int AS id, c.liquidation AS liq, c.entry, c.direction AS side, w.warned FROM perp_watches w JOIN perp_calls c ON c.id = w.call_id JOIN follows f ON f.user_id = w.user_id AND f.conversation_id = c.conversation_id
       WHERE c.coin = $1 AND c.ended_at IS NULL AND c.entry IS NOT NULL AND c.liquidation IS NOT NULL AND w.liquidation`, [m.coin]);
    for (const w of watched.rows) {
      const away = -moved(w.side, p, w.liq), near = nearPct(w.entry, w.liq);
      if (!w.warned && away <= near) {
        await this.db.query("UPDATE perp_watches SET warned = true WHERE user_id = $1 AND call_id = $2", [w.u, w.id]);
        await notify(w.u, key, away <= 0 ? `Maces alert · ${m.coin} ${w.side} call: the price passed the estimated liquidation, ${say(w.liq)}. ${m.coin} is ${say(p)}. From Hyperliquid.`
          : `Maces alert · ${m.coin} ${w.side} call is ${away.toFixed(1)}% from its estimated liquidation, ${say(w.liq)}. ${m.coin} is ${say(p)}. From Hyperliquid.`);
      } else if (w.warned && away > near * 1.5) await this.db.query("UPDATE perp_watches SET warned = false WHERE user_id = $1 AND call_id = $2", [w.u, w.id]);
    }
    const hits = await this.db.query<{ u: number; target: number; direction: string }>(`DELETE FROM perp_alerts WHERE coin = $1 AND CASE direction WHEN 'above' THEN $2::float8 >= target ELSE $2::float8 <= target END RETURNING user_id::int AS u, target, direction`, [m.coin, p]);
    for (const h of hits.rows) await notify(h.u, key, `Maces alert · ${m.coin} is ${h.direction} ${say(h.target)}, now ${say(p)}. From Hyperliquid.`);
    for (const chat of touched) { changed(chat, "calls"); changed(chat, "messages"); }
  }
  /** People who opened their positions here and left the warning on. An address nobody asked about is never looked up. */
  private async warnOwners(notify: Notify): Promise<void> {
    const { rows } = await this.db.query<{ id: number; u: number; address: string; warned: string[] }>(
      `SELECT w.id::int AS id, w.user_id::int AS u, w.address, pw.warned FROM perp_wallets pw JOIN wallets w ON w.id = pw.wallet_id LEFT JOIN perp_prefs p ON p.user_id = w.user_id
       WHERE w.enabled AND COALESCE(p.warn, true) AND (pw.open > 0 OR pw.read_at < $1) ORDER BY w.id`, [new Date(this.now() - 60 * MIN)]);
    if (!rows.length) return;
    const size = 40, from = (this.round++ * size) % rows.length;
    for (const w of [...rows.slice(from), ...rows.slice(0, from)].slice(0, size)) {
      const a = await this.hl.account(w.address, 45_000).catch(() => null);
      if (!a) continue;
      const was = new Set(w.warned), now = new Set<string>();
      for (const x of a.positions) {
        if (x.price == null || x.liquidation == null) continue;
        const id = x.coin + ":" + x.side, near = nearPct(x.entry, x.liquidation) || NEAR_PCT, away = awayPct(x.price, x.liquidation);
        if (away <= near) { now.add(id); if (!was.has(id)) await notify(w.u, "hyperliquid:" + x.coin, warning(x, away)); }
        else if (was.has(id) && away <= near * 1.5) now.add(id);
      }
      await this.db.query("UPDATE perp_wallets SET read_at = $2, open = $3, warned = $4 WHERE wallet_id = $1", [w.id, new Date(this.now()), a.positions.length, [...now]]);
    }
  }
}
const warning = (p: PerpPosition, away: number) => `Maces alert · Your ${p.coin} ${p.side} is ${away.toFixed(1)}% from liquidation at ${say(p.liquidation!)}. ${p.coin} is ${say(p.price!)}. Manage it on Hyperliquid.`;

declare module "fastify" { interface FastifyInstance { perpCalls: PerpCalls | null } }
