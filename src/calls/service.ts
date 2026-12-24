import { picFor } from "../lib/pics.js";
import { changed } from "../lib/live.js";
import { Decimal } from "decimal.js";
import { EventEmitter } from "node:events";
import { CoinGeckoError, type CoinGecko } from "../coingecko/client.js";
import type { CgTokenInfo, CgTrade } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { cleanTokenText, CONCENTRATION_EXEMPT, tokenRisk, type Level } from "../risk/rules.js";
import type { PersonIds } from "../whatsapp/identity.js";
import { findTokenMentions } from "./detect.js";
import { unpinOn } from "./evm.js";

/** A buy counts as following a call when it happens within this time after the call. */
/** Calls picked up from a token link in the chat stop showing after this. */
const DETECTED_CALL_TTL_MS = 3 * 24 * 3600_000;

export const FOLLOW_WINDOW_MS = 7 * 24 * 60 * 60_000;
/** Token lookups per chat per hour, so a spammy group cannot burn the CoinGecko budget. */
export const LOOKUPS_PER_CHAT_PER_HOUR = 20;
const RISK_TTL_MS = 30 * 60_000;
const PRICE_TTL_MS = 60_000;

export interface StoredMessage {
  id: number;
  conversationId: number;
  sender: PersonIds;
  senderName: string | null;
  body: string;
  sentAt: Date;
  /** Sent by a bot (Telegram). Shown in the chat, never counted as a call. */
  fromBot?: boolean;
}

/** Buy and Long win when the price rises; Short and Sell win when it falls. */
export type CallDirection = "buy" | "long" | "short" | "sell";
export const CALL_DIRECTIONS = ["buy", "long", "short", "sell"] as const;
export function bearish(direction: string | null | undefined): boolean { return direction === "short" || direction === "sell"; }
export const DIRECTION_LABEL: Record<CallDirection, string> = { buy: "Buy", long: "Long", short: "Short", sell: "Sell" };

export interface CallRow {
  id: number;
  conversationId: number;
  tokenAddress: string;
  symbol: string | null;
  name: string | null;
  callerName: string | null;
  callerUserId: number | null;
  /** Caller's WhatsApp ids and Maces avatar: for each viewer's contact name and the picture. */
  callerPn?: string | null;
  callerLid?: string | null;
  callerAvatar?: string | null;
  calledAt: Date;
  priceAtCallUsd: string | null;
  riskLevelAtCall: Level;
  riskReasonsAtCall: string[];
  /** Set for calls pinned from the market drawer; null for tokens posted in the chat. */
  direction: CallDirection | null;
  note: string | null;
  /** The caller's trade plan (take profit, stop loss, dip buys), if they attached one. */
  plan: unknown | null;
  /** When the call stops showing, if the caller chose an expiry. */
  expiresAt: Date | null;
  /** When the caller was told this call is down 70%; null until then. */
  drawdownAlertedAt: Date | null;
  /** When the call ended (unpinned or expired), and the price then, for history. */
  endedAt?: Date | null;
  priceAtEndUsd?: string | null;
}

export interface FollowRow {
  callId: number;
  userId: number;
  followedAt: Date;
  entryPriceUsd: string | null;
}

type Logger = { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void };

interface ResolvedToken {
  address: string;
  info: CgTokenInfo;
}

/** % change from a to b, or null when either is unknown or a is zero. Never guessed. */
export function changePct(from: string | null, to: string | null): string | null {
  if (from == null || to == null) return null;
  const a = new Decimal(from);
  if (a.lte(0)) return null;
  return new Decimal(to).minus(a).div(a).mul(100).toDecimalPlaces(2).toString();
}

/**
 * Every call, whichever chain it is on, in one shape. A call on Ethereum, Base or BNB Chain counts
 * from the first price after the sender confirmed the chain, and is priced from the saved quotes;
 * a quote older than an hour is unknown. A perp on Hyperliquid counts by how far the price itself
 * moved, never by its leverage, and stops at its target or stop. `ref` names one call without giving away who made it.
 */
export const ALL_CALLS = `(
  SELECT 's' || id AS ref, 'solana' AS network, conversation_id, message_id, pinned_by, caller_pn, caller_lid, caller_name, symbol, token_address, direction,
         price_at_call_usd::text AS price, price_at_unpin_usd::text AS end_price, unpinned_at IS NOT NULL AS unpinned, called_at,
         risk_level_at_call AS risk, plan IS NOT NULL AS planned
  FROM calls
  UNION ALL
  SELECT 'e' || e.id, e.network, e.conversation_id, e.message_id, e.pinned_by, e.caller_pn, e.caller_lid, e.caller_name, COALESCE(e.symbol, q.symbol), e.address, e.direction,
         e.entry::text, CASE WHEN e.unpinned_at IS NOT NULL THEN e.end_price::text WHEN q.observed > now() - interval '1 hour' THEN q.price::text END,
         e.unpinned_at IS NOT NULL, COALESCE(e.priced_at, e.confirmed_at), e.risk, e.plan IS NOT NULL
  FROM evm_calls e LEFT JOIN evm_quotes q ON q.network = e.network AND q.address = e.address
  WHERE e.network IS NOT NULL AND e.confirmed_at IS NOT NULL AND (e.caller_pn IS NOT NULL OR e.caller_lid IS NOT NULL OR e.pinned_by IS NOT NULL)
  UNION ALL
  SELECT 'p' || p.id, 'hyperliquid', p.conversation_id, p.message_id, p.pinned_by, p.caller_pn, p.caller_lid, p.caller_name, p.coin, p.coin, p.direction,
         p.entry::text, COALESCE(p.end_price::text, CASE WHEN p.ended_at IS NULL AND k.observed > now() - interval '1 hour' THEN k.price::text END),
         p.ended_by IS NOT DISTINCT FROM 'unpinned', p.called_at, NULL, p.target IS NOT NULL AND p.stop IS NOT NULL
  FROM perp_calls p LEFT JOIN perp_marks k ON k.coin = p.coin
  WHERE p.ended_by IS DISTINCT FROM 'missed'
)`;
/** Only the calls with a price to score from: an unknown result is left out, never guessed. */
/** Calls on the other chains and Hyperliquid that are still running (`c` is a row of ALL_CALLS). */
const ELSEWHERE_LIVE = `c.network <> 'solana' AND NOT EXISTS (SELECT 1 FROM perp_calls p WHERE c.ref = 'p' || p.id AND p.ended_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM evm_calls v WHERE c.ref = 'e' || v.id AND (v.unpinned_at IS NOT NULL OR v.expires_at <= now()))`;
const SCORED = `(SELECT * FROM ${ALL_CALLS} x WHERE x.price::numeric > 0)`;

/** Whether perp call `c` was made by user $1. */
export const PERP_MINE = `(COALESCE(c.pinned_by = $1, false) OR EXISTS (SELECT 1 FROM chat_identities i WHERE i.user_id = $1
  AND ((i.pn_jid IS NOT NULL AND i.pn_jid = c.caller_pn) OR (i.lid_jid IS NOT NULL AND i.lid_jid = c.caller_lid))))`;

/** The parts of a call that rings and widgets need, whichever chain it is on. */
export type LiveCall = Pick<CallRow, "tokenAddress" | "symbol" | "priceAtCallUsd" | "callerUserId" | "calledAt"> & { direction: string | null; now?: string | null };
/** The coins in these calls whose price still has to be asked for. */
export const unpriced = (rows: LiveCall[]) => rows.filter((r) => r.now === undefined).map((r) => r.tokenAddress);

/** One call with its caller and its result so far. */
export interface CallResult {
  ref: string; key: string; userId: number | null; pn: string | null; lid: string | null;
  /** As this viewer saved them in their phone. Never send this to anyone else: use publicName. */
  name: string | null; publicName: string | null; pic: string | null;
  network: string; address: string; symbol: string | null; direction: string | null;
  messageId: number | null; planned: boolean; risk: Level | null; unpinned: boolean; at: Date; pct: number | null;
}

export class CallService extends EventEmitter {
  private lookups = new Map<number, number[]>();
  private priceCache = new Map<string, { at: number; price: string | null; reserve: string | null }>();

  constructor(
    private readonly db: Db,
    private readonly cg: CoinGecko,
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {
    super();
  }

  /**
   * A call pinned on purpose from the market drawer: "Long SOL". Price and risk are saved at this
   * moment and can't be edited later.
   */
  async pin(p: { conversationId: number; userId: number; tokenAddress: string; direction: CallDirection; note: string | null; expiresInHours?: number | null; plan?: unknown | null }): Promise<CallRow | null> {
    const token = await this.resolve(p.tokenAddress);
    if (!token) return null;
    const { price, reserve } = await this.price(token.address, true);
    const now = new Date(this.now());
    const risk = tokenRisk({ address: token.address, symbol: token.info.symbol, name: token.info.name, info: token.info,
      totalReserveUsd: reserve, priceUsd: price, priceFetchedAt: now, now });
    const ident = await this.db.query<{ pn_jid: string | null; lid_jid: string | null }>(
      "SELECT pn_jid, lid_jid FROM chat_identities WHERE user_id = $1 AND platform = (SELECT platform FROM conversations WHERE id = $2) LIMIT 1",
      [p.userId, p.conversationId],
    );
    const me = await this.db.query<{ display_name: string | null }>("SELECT display_name FROM users WHERE id = $1", [p.userId]);
    const { rows } = await this.db.query<{ id: number }>(
      `INSERT INTO calls (conversation_id, message_id, caller_pn, caller_lid, caller_name, token_address, symbol, name,
         called_at, price_at_call_usd, reserve_at_call_usd, risk_level_at_call, risk_reasons_at_call, direction, note, pinned_by, expires_at, plan)
       VALUES ($1,NULL,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id::int AS id`,
      [p.conversationId, ident.rows[0]?.pn_jid ?? null, ident.rows[0]?.lid_jid ?? null, me.rows[0]?.display_name ?? null,
       token.address, cleanTokenText(token.info.symbol, 16), cleanTokenText(token.info.name, 48), now, price, reserve,
       risk.level, JSON.stringify(risk.reasons), p.direction, p.note, p.userId,
       p.expiresInHours ? new Date(now.getTime() + p.expiresInHours * 3600_000) : null, p.plan ? JSON.stringify(p.plan) : null],
    );
    const call = (await this.byIds([rows[0]!.id]))[0]!;
    this.emit("call", call);
    changed(p.conversationId, "calls");
    return call;
  }

  /** Called for every new stored chat message. Records a call for each real token it mentions. */
  async onMessage(m: StoredMessage): Promise<CallRow[]> {
    if (m.fromBot) return [];
    const mentions = findTokenMentions(m.body);
    const calls: CallRow[] = [];
    for (const candidate of mentions) {
      if (!this.allowLookup(m.conversationId)) {
        this.log.warn({ conversationId: m.conversationId }, "call lookups paused for this chat (hourly limit)");
        break;
      }
      const token = await this.resolve(candidate);
      if (!token || CONCENTRATION_EXEMPT.has(token.address)) continue;
      const { price, reserve } = await this.price(token.address, true);
      const risk = tokenRisk({
        address: token.address,
        symbol: token.info.symbol,
        name: token.info.name,
        info: token.info,
        totalReserveUsd: reserve,
        priceUsd: price,
        priceFetchedAt: new Date(this.now()),
        now: new Date(this.now()),
      });
      const { rows } = await this.db.query<{ id: number }>(
        `INSERT INTO calls (conversation_id, message_id, caller_pn, caller_lid, caller_name, token_address, symbol, name,
           called_at, price_at_call_usd, reserve_at_call_usd, risk_level_at_call, risk_reasons_at_call, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (message_id, token_address) DO NOTHING RETURNING id::int AS id`,
        [m.conversationId, m.id, m.sender.pn, m.sender.lid, m.senderName, token.address,
         cleanTokenText(token.info.symbol, 16), cleanTokenText(token.info.name, 48), m.sentAt, price, reserve,
         risk.level, JSON.stringify(risk.reasons), new Date(m.sentAt.getTime() + DETECTED_CALL_TTL_MS)],
      );
      if (!rows[0]) continue;
      const call = (await this.byIds([rows[0].id]))[0]!;
      calls.push(call);
      this.emit("call", call);
      changed(m.conversationId, "calls");
      this.log.info({ conversationId: m.conversationId, token: token.address, level: risk.level }, "call detected");
    }
    return calls;
  }

  /**
   * Called for every new trade of a linked wallet. A buy of a token that was called in a chat the
   * buyer is in, within the follow window, is recorded as following the first such call in that chat.
   */
  async onTrade(walletId: number, trade: CgTrade): Promise<FollowRow[]> {
    const a = trade.attributes;
    const token = a.to_token_address;
    if (!token || CONCENTRATION_EXEMPT.has(token)) return [];
    const at = new Date(a.block_timestamp);
    const { rows: w } = await this.db.query<{ user_id: number }>("SELECT user_id::int AS user_id FROM wallets WHERE id = $1", [walletId]);
    const userId = w[0]?.user_id;
    if (userId == null) return [];

    // The earliest call of this token per chat the buyer belongs to, not made by the buyer.
    const { rows: calls } = await this.db.query<{ id: number }>(
      `SELECT DISTINCT ON (c.conversation_id) c.id::int AS id
       FROM calls c
       JOIN chat_identities me ON me.user_id = $1 AND me.platform = (SELECT platform FROM conversations WHERE id = c.conversation_id)
       WHERE c.token_address = $2 AND c.called_at <= $3 AND c.called_at >= $4
         AND EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = c.conversation_id
                     AND ((cm.pn_jid IS NOT NULL AND cm.pn_jid = me.pn_jid) OR (cm.lid_jid IS NOT NULL AND cm.lid_jid = me.lid_jid)))
         AND NOT ((c.caller_pn IS NOT NULL AND c.caller_pn = me.pn_jid) OR (c.caller_lid IS NOT NULL AND c.caller_lid = me.lid_jid))
       ORDER BY c.conversation_id, c.called_at ASC`,
      [userId, token, at, new Date(at.getTime() - FOLLOW_WINDOW_MS)],
    );
    const out: FollowRow[] = [];
    for (const c of calls) {
      const ins = await this.db.query(
        `INSERT INTO call_follows (call_id, user_id, wallet_id, trade_id, followed_at, entry_price_usd, token_amount)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (call_id, trade_id) DO NOTHING`,
        [c.id, userId, walletId, trade.id, at, a.price_to_in_usd, a.to_token_amount],
      );
      if (ins.rowCount) {
        const f = { callId: c.id, userId, followedAt: at, entryPriceUsd: a.price_to_in_usd };
        out.push(f);
        this.emit("follow", f);
      }
    }
    return out;
  }

  /** Live calls in a chat, newest first: not unpinned and not past their expiry. */
  async forConversation(conversationId: number, limit = 50): Promise<CallRow[]> {
    const { rows } = await this.db.query<{ id: number }>(
      `SELECT id::int AS id FROM calls WHERE conversation_id = $1 AND unpinned_at IS NULL
         AND (expires_at IS NULL OR expires_at > $3) ORDER BY called_at DESC LIMIT $2`,
      [conversationId, limit, new Date(this.now())],
    );
    return this.byIds(rows.map((r) => r.id));
  }

  /**
   * Live calls in a chat on every chain and on Hyperliquid, newest first, for rings and widgets.
   * `now` is the saved price; left out for Solana, whose prices are asked for together.
   */
  async liveCalls(conversationId: number, limit = 50): Promise<LiveCall[]> {
    const [solana, { rows }] = await Promise.all([this.forConversation(conversationId, limit), this.db.query(
      `SELECT c.network, c.symbol, c.token_address, c.direction, c.price, c.end_price, c.called_at, COALESCE(c.pinned_by, ci.user_id)::int AS user_id
       FROM ${ALL_CALLS} c
       LEFT JOIN LATERAL (SELECT user_id FROM chat_identities i WHERE (i.pn_jid IS NOT NULL AND i.pn_jid = c.caller_pn)
         OR (i.lid_jid IS NOT NULL AND i.lid_jid = c.caller_lid) LIMIT 1) ci ON true
       WHERE c.conversation_id = $1 AND ${ELSEWHERE_LIVE}
       ORDER BY c.called_at DESC LIMIT $2`, [conversationId, limit])]);
    return [...solana, ...rows.map((r): LiveCall => ({ tokenAddress: r.network + ":" + r.token_address, symbol: r.symbol, direction: r.direction,
      priceAtCallUsd: r.price, now: r.end_price, callerUserId: r.user_id, calledAt: new Date(r.called_at) }))]
      .sort((a, b) => b.calledAt.getTime() - a.calledAt.getTime()).slice(0, limit);
  }

  /** Live calls this person made, in every chat they follow (the general Overview). */
  async forCaller(userId: number, limit = 50): Promise<CallRow[]> {
    const { rows } = await this.db.query<{ id: number }>(
      `SELECT c.id::int AS id FROM calls c JOIN follows f ON f.conversation_id = c.conversation_id AND f.user_id = $1
       WHERE c.unpinned_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > $3)
         AND (c.pinned_by = $1 OR EXISTS (SELECT 1 FROM chat_identities i WHERE i.user_id = $1
           AND ((i.pn_jid IS NOT NULL AND i.pn_jid = c.caller_pn) OR (i.lid_jid IS NOT NULL AND i.lid_jid = c.caller_lid))))
       ORDER BY c.called_at DESC LIMIT $2`,
      [userId, limit, new Date(this.now())],
    );
    return this.byIds(rows.map((r) => r.id));
  }

  /**
   * This person's call record over `days`, per chat they follow, scored like the chat scoreboard
   * (a short gains when the price falls; ended calls at the price when unpinned).
   */
  async myRecord(userId: number, days = 30) {
    const { rows } = await this.db.query<{ conversation_id: number; symbol: string | null; token_address: string; direction: string | null;
      network: string; price: string; end_price: string | null; unpinned: boolean }>(
      `SELECT c.conversation_id::int AS conversation_id, c.network, c.symbol, c.token_address, c.direction, c.price, c.end_price, c.unpinned
       FROM ${SCORED} c JOIN follows f ON f.conversation_id = c.conversation_id AND f.user_id = $1
       WHERE c.called_at > $2
         AND (c.pinned_by = $1 OR EXISTS (SELECT 1 FROM chat_identities i WHERE i.user_id = $1
           AND ((i.pn_jid IS NOT NULL AND i.pn_jid = c.caller_pn) OR (i.lid_jid IS NOT NULL AND i.lid_jid = c.caller_lid))))
       ORDER BY c.called_at DESC LIMIT 1000`,
      [userId, new Date(this.now() - days * 86400_000)],
    );
    const needNow = [...new Set(rows.filter((r) => r.network === "solana" && (!r.unpinned || r.end_price == null)).map((r) => r.token_address))];
    const now = needNow.length ? await this.currentPrices(needNow).catch(() => new Map<string, string | null>()) : new Map<string, string | null>();
    const by = new Map<number, { results: number[]; best: { symbol: string | null; pct: number } | null }>();
    for (const r of rows) {
      const end = r.network !== "solana" || (r.unpinned && r.end_price != null) ? r.end_price : now.get(r.token_address) ?? null;
      const move = changePct(r.price, end);
      if (move == null) continue;
      const pct = bearish(r.direction) ? -Number(move) : Number(move);
      if (!Number.isFinite(pct)) continue;
      const g = by.get(r.conversation_id) ?? { results: [], best: null };
      g.results.push(pct);
      if (!g.best || pct > g.best.pct) g.best = { symbol: r.symbol, pct };
      by.set(r.conversation_id, g);
    }
    const shape = (results: number[], best: { symbol: string | null; pct: number } | null) => {
      const wins = results.filter((x) => x > 0).length;
      return { calls: results.length, wins, winRatePct: Math.round((wins / results.length) * 100),
        avgPct: (results.reduce((a, b) => a + b, 0) / results.length).toFixed(1), best: best ? { symbol: best.symbol, pct: best.pct.toFixed(1) } : null };
    };
    const all = [...by.values()];
    const allResults = all.flatMap((g) => g.results);
    const allBest = all.reduce<{ symbol: string | null; pct: number } | null>((b, g) => (g.best && (!b || g.best.pct > b.pct) ? g.best : b), null);
    return {
      total: allResults.length ? shape(allResults, allBest) : null,
      byChat: [...by.entries()].map(([conversationId, g]) => ({ conversationId, ...shape(g.results, g.best) }))
        .sort((a, b) => Number(b.avgPct) - Number(a.avgPct) || b.calls - a.calls),
    };
  }

  async followsFor(callIds: number[]): Promise<FollowRow[]> {
    if (!callIds.length) return [];
    const { rows } = await this.db.query(
      `SELECT call_id::int AS call_id, user_id::int AS user_id, followed_at, entry_price_usd::text AS entry
       FROM call_follows WHERE call_id = ANY($1) ORDER BY followed_at`,
      [callIds],
    );
    return rows.map((r) => ({ callId: r.call_id, userId: r.user_id, followedAt: r.followed_at, entryPriceUsd: r.entry }));
  }

  /** Current prices for many tokens, cached for a minute. */
  /**
   * Who calls well in this chat: every call of the last `days`, live or ended, scored by its
   * result (a short gains when the price falls). Ended calls use the price when they were unpinned;
   * live and expired ones use the price now. Callers are grouped by Maces account, else WhatsApp id.
   */
  /** Calendar months (UTC, "YYYY-MM") that have priced calls in this chat, newest first, up to 12. */
  async callMonths(conversationId: number, network: string | null = null): Promise<string[]> {
    const { rows } = await this.db.query<{ m: string }>(
      `SELECT DISTINCT to_char(called_at AT TIME ZONE 'UTC', 'YYYY-MM') AS m FROM ${SCORED} c
       WHERE conversation_id = $1 AND ($2::text IS NULL OR network = $2) ORDER BY m DESC LIMIT 12`, [conversationId, network]);
    return rows.map((r) => r.m);
  }

  /** Every call in a chat over a span, newest first, with who made it and how it has done. `pct` is null when a price is unknown. */
  async results(conversationId: number, viewerId: number, from: Date, to: Date, network: string | null = null): Promise<CallResult[]> {
    const { rows } = await this.db.query(
      `SELECT c.*, c.message_id::int AS mid, COALESCE(c.pinned_by, ci.user_id)::int AS user_id,
              COALESCE(COALESCE(c.pinned_by, ci.user_id)::text, c.caller_pn, c.caller_lid, c.caller_name, '?') AS key,
              contact_name($3, c.caller_pn, c.caller_lid) AS saved_name, COALESCE(cm.display_name, c.caller_name) AS public_name,
              COALESCE(c.caller_pn, c.caller_lid) AS pic_jid, (SELECT avatar FROM users WHERE id = COALESCE(c.pinned_by, ci.user_id)) AS avatar
       FROM ${ALL_CALLS} c
       LEFT JOIN LATERAL (SELECT display_name FROM conversation_members m WHERE m.conversation_id = c.conversation_id
         AND ((m.pn_jid IS NOT NULL AND m.pn_jid = c.caller_pn) OR (m.lid_jid IS NOT NULL AND m.lid_jid = c.caller_lid)) LIMIT 1) cm ON true
       LEFT JOIN LATERAL (SELECT user_id FROM chat_identities i WHERE (i.pn_jid IS NOT NULL AND i.pn_jid = c.caller_pn)
         OR (i.lid_jid IS NOT NULL AND i.lid_jid = c.caller_lid) LIMIT 1) ci ON true
       WHERE c.conversation_id = $1 AND c.called_at >= $2 AND c.called_at < $4 AND ($5::text IS NULL OR c.network = $5)
       ORDER BY c.called_at DESC LIMIT 1000`,
      [conversationId, from, viewerId, to, network],
    );
    const ended = (r: { network: string; unpinned: boolean; end_price: string | null }) => r.network !== "solana" || (r.unpinned && r.end_price != null);
    const needNow = [...new Set(rows.filter((r) => !ended(r) && r.price != null).map((r) => r.token_address as string))];
    const now = needNow.length ? await this.currentPrices(needNow).catch(() => new Map<string, string | null>()) : new Map<string, string | null>();
    return rows.map((r) => {
      const move = changePct(r.price, ended(r) ? r.end_price : now.get(r.token_address) ?? null);
      const pct = move == null ? null : bearish(r.direction) ? -Number(move) : Number(move);
      return { ref: r.ref, key: r.key, userId: r.user_id, pn: r.caller_pn, lid: r.caller_lid, name: r.saved_name ?? r.public_name, publicName: r.public_name,
        pic: picFor(r.avatar, r.pic_jid), network: r.network, address: r.token_address, symbol: r.symbol, direction: r.direction, messageId: r.mid,
        planned: r.planned, risk: r.risk, unpinned: r.unpinned, at: new Date(r.called_at), pct: pct != null && Number.isFinite(pct) ? pct : null };
    });
  }

  /**
   * Results by caller, for the last `days` days or, with `month` ("YYYY-MM", UTC), that calendar month.
   * All chains count together unless the viewer picks one. Chains someone switched off in Settings
   * never change a score, so everyone in the chat sees the same ranking.
   */
  async scoreboard(conversationId: number, viewerId: number, days = 30, month?: string, network: string | null = null) {
    let from = new Date(this.now() - days * 86400_000), to = new Date(this.now() + 86400_000);
    if (month) { const y = Number(month.slice(0, 4)), mo = Number(month.slice(5, 7)); from = new Date(Date.UTC(y, mo - 1, 1)); to = new Date(Date.UTC(y, mo, 1)); }
    const by = new Map<string, { ref: string; who: { userId: number | null; pn: string | null; lid: string | null }; name: string | null; userId: number | null; pic: string | null; results: number[]; best: { symbol: string | null; pct: number } | null;
      worst: { symbol: string | null; pct: number } | null; recent: { symbol: string | null; address: string; network: string; direction: string | null; pct: string; at: string; live: boolean }[] }>();
    for (const r of await this.results(conversationId, viewerId, from, to, network)) {
      if (r.pct == null) continue;
      const pct = r.pct;
      const g = by.get(r.key) ?? { ref: r.ref, who: { userId: r.userId, pn: r.pn, lid: r.lid }, name: r.name, userId: r.userId, pic: r.pic, results: [], best: null, worst: null, recent: [] };
      g.results.push(pct);
      if (!g.best || pct > g.best.pct) g.best = { symbol: r.symbol, pct };
      if (!g.worst || pct < g.worst.pct) g.worst = { symbol: r.symbol, pct };
      // Rows come newest first: the first five are this caller's latest calls.
      if (g.recent.length < 5) g.recent.push({ symbol: r.symbol, address: r.address, network: r.network, direction: r.direction, pct: pct.toFixed(1), at: r.at.toISOString(), live: !r.unpinned });
      by.set(r.key, g);
    }
    return [...by.values()].map((g) => {
      const wins = g.results.filter((x) => x > 0).length;
      const avg = g.results.reduce((a, b) => a + b, 0) / g.results.length;
      return { ref: g.ref, who: g.who, name: g.name, pic: g.pic, isYou: g.userId === viewerId, calls: g.results.length, wins, winRatePct: Math.round((wins / g.results.length) * 100),
        avgPct: avg.toFixed(1), best: g.best ? { symbol: g.best.symbol, pct: g.best.pct.toFixed(1) } : null,
        worst: g.worst ? { symbol: g.worst.symbol, pct: g.worst.pct.toFixed(1) } : null, recent: g.recent };
    }).sort((a, b) => Number(b.avgPct) - Number(a.avgPct) || b.calls - a.calls);
  }

  /**
   * Average result of the live calls in each chat (a short gains when the price falls), for the
   * chat list ring. Live: not unpinned and not expired. Chats with no priced live call are left out.
   */
  async liveAverages(conversationIds: number[]): Promise<Map<number, number>> {
    const out = new Map<number, number>();
    if (!conversationIds.length) return out;
    const { rows } = await this.db.query<{ cid: number; token_address: string; direction: string | null; price: string; now: string | null; solana: boolean }>(
      `SELECT conversation_id::int AS cid, token_address, direction, price_at_call_usd::text AS price, NULL AS now, true AS solana FROM calls
       WHERE conversation_id = ANY($1::bigint[]) AND unpinned_at IS NULL AND (expires_at IS NULL OR expires_at > now()) AND price_at_call_usd > 0
       UNION ALL SELECT c.conversation_id::int, c.token_address, c.direction, c.price, c.end_price, false FROM ${ALL_CALLS} c
       WHERE c.conversation_id = ANY($1::bigint[]) AND ${ELSEWHERE_LIVE} AND c.price::numeric > 0`,
      [conversationIds],
    );
    if (!rows.length) return out;
    const now = await this.currentPrices(rows.filter((r) => r.solana).map((r) => r.token_address)).catch(() => new Map<string, string | null>());
    const sums = new Map<number, { t: number; n: number }>();
    for (const r of rows) {
      const move = changePct(r.price, (r.solana ? now.get(r.token_address) : r.now) ?? null);
      if (move == null || !Number.isFinite(Number(move))) continue;
      const pct = bearish(r.direction) ? -Number(move) : Number(move);
      const g = sums.get(r.cid) ?? { t: 0, n: 0 }; g.t += pct; g.n++; sums.set(r.cid, g);
    }
    for (const [cid, g] of sums) out.set(cid, g.t / g.n);
    return out;
  }

  async currentPrices(addresses: string[]): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    const missing = [...new Set(addresses)].filter((a) => {
      const c = this.priceCache.get(a);
      if (c && this.now() - c.at < PRICE_TTL_MS) {
        out.set(a, c.price);
        return false;
      }
      return true;
    });
    if (missing.length) {
      try {
        const { prices, reserves } = await this.cg.tokenPrices(missing);
        for (const a of missing) {
          this.priceCache.set(a, { at: this.now(), price: prices[a] ?? null, reserve: reserves[a] ?? null });
          out.set(a, prices[a] ?? null);
        }
      } catch (err) {
        this.log.warn({ err: String(err) }, "current prices unavailable");
        for (const a of missing) out.set(a, null);
      }
    }
    return out;
  }

  /** Liquidity per token, from the same one-minute price cache. */
  async currentReserves(addresses: string[]): Promise<Map<string, string | null>> {
    await this.currentPrices(addresses);
    return new Map(addresses.map((a) => [a, this.priceCache.get(a)?.reserve ?? null]));
  }

  /**
   * The caller takes down their own call. Nothing is posted to WhatsApp; the row is kept with the
   * price at that moment, so the result stays on record. Returns false if it isn't theirs or is gone.
   */
  async unpin(conversationId: number, callId: number, userId: number): Promise<boolean> {
    const call = (await this.byIds([callId]))[0];
    if (!call || call.conversationId !== conversationId || call.callerUserId !== userId) return false;
    const { price } = await this.price(call.tokenAddress, false).catch(() => ({ price: null }));
    const r = await this.db.query(
      "UPDATE calls SET unpinned_at = $2, price_at_unpin_usd = $3 WHERE id = $1 AND unpinned_at IS NULL",
      [callId, new Date(this.now()), price],
    );
    if ((r.rowCount ?? 0) > 0) changed(conversationId, "calls");
    return (r.rowCount ?? 0) > 0;
  }

  /**
   * Unpin every live call this user made, in one chat or (conversationId null) in every chat.
   * Silent like a single unpin; each call keeps its price at this moment. Returns how many ended.
   */
  async unpinAll(userId: number, conversationId: number | null): Promise<number> {
    const { rows } = await this.db.query<{ id: number; token_address: string; conversation_id: number }>(
      `SELECT c.id::int AS id, c.token_address, c.conversation_id::int AS conversation_id FROM calls c
       LEFT JOIN chat_identities me ON me.user_id = $1 AND me.platform = (SELECT platform FROM conversations WHERE id = c.conversation_id)
       WHERE c.unpinned_at IS NULL AND ($2::bigint IS NULL OR c.conversation_id = $2)
         AND (c.pinned_by = $1 OR (c.caller_pn IS NOT NULL AND c.caller_pn = me.pn_jid) OR (c.caller_lid IS NOT NULL AND c.caller_lid = me.lid_jid))`,
      [userId, conversationId],
    );
    const perps = await this.db.query<{ chat: number }>(
      `UPDATE perp_calls c SET ended_at = $3, ended_by = CASE WHEN c.entry IS NULL THEN 'missed' ELSE 'unpinned' END,
         end_price = CASE WHEN c.entry IS NULL THEN NULL ELSE (SELECT price FROM perp_marks k WHERE k.coin = c.coin AND k.observed > now() - interval '1 hour') END
       WHERE c.ended_at IS NULL AND ($2::bigint IS NULL OR c.conversation_id = $2) AND ${PERP_MINE} RETURNING c.conversation_id::int AS chat`,
      [userId, conversationId, new Date(this.now())]);
    for (const c of new Set(perps.rows.map((r) => r.chat))) changed(c, "calls");
    const elsewhere = perps.rows.length + (await unpinOn(this.db, userId, { chat: conversationId }));
    if (!rows.length) return elsewhere;
    const prices = await this.currentPrices(rows.map((r) => r.token_address)).catch(() => new Map<string, string | null>());
    const at = new Date(this.now());
    for (const r of rows) {
      await this.db.query("UPDATE calls SET unpinned_at = $2, price_at_unpin_usd = $3 WHERE id = $1 AND unpinned_at IS NULL", [r.id, at, prices.get(r.token_address) ?? null]);
    }
    for (const c of new Set(rows.map((r) => r.conversation_id))) changed(c, "calls");
    return rows.length + elsewhere;
  }

  private async byIds(ids: number[]): Promise<CallRow[]> {
    if (!ids.length) return [];
    const { rows } = await this.db.query(
      `SELECT c.id::int AS id, c.conversation_id::int AS conversation_id, c.token_address, c.symbol, c.name,
              COALESCE(cm.display_name, c.caller_name) AS caller_name, COALESCE(c.pinned_by, ci.user_id)::int AS caller_user_id,
              c.caller_pn, c.caller_lid, (SELECT avatar FROM users WHERE id = COALESCE(c.pinned_by, ci.user_id)) AS caller_avatar,
              c.called_at, c.price_at_call_usd::text AS price, c.risk_level_at_call, c.risk_reasons_at_call, c.direction, c.note, c.plan, c.expires_at, c.drawdown_alerted_at,
              CASE WHEN c.unpinned_at IS NOT NULL THEN c.unpinned_at WHEN c.expires_at <= now() THEN c.expires_at END AS ended_at, c.price_at_unpin_usd::text AS end_price
       FROM calls c
       LEFT JOIN LATERAL (SELECT display_name FROM conversation_members m WHERE m.conversation_id = c.conversation_id
         AND ((m.pn_jid IS NOT NULL AND m.pn_jid = c.caller_pn) OR (m.lid_jid IS NOT NULL AND m.lid_jid = c.caller_lid)) LIMIT 1) cm ON true
       LEFT JOIN LATERAL (SELECT user_id FROM chat_identities i WHERE TRUE
         AND ((i.pn_jid IS NOT NULL AND i.pn_jid = c.caller_pn) OR (i.lid_jid IS NOT NULL AND i.lid_jid = c.caller_lid)) LIMIT 1) ci ON true
       WHERE c.id = ANY($1) ORDER BY c.called_at DESC, c.id DESC`,
      [ids],
    );
    return rows.map((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      tokenAddress: r.token_address,
      symbol: r.symbol,
      name: r.name,
      callerName: r.caller_name,
      callerUserId: r.caller_user_id,
      callerPn: r.caller_pn ?? null,
      callerLid: r.caller_lid ?? null,
      callerAvatar: r.caller_avatar ?? null,
      calledAt: r.called_at,
      priceAtCallUsd: r.price,
      riskLevelAtCall: r.risk_level_at_call,
      riskReasonsAtCall: r.risk_reasons_at_call,
      direction: r.direction,
      note: r.note,
      plan: r.plan ?? null,
      expiresAt: r.expires_at ?? null,
      drawdownAlertedAt: r.drawdown_alerted_at ?? null,
      endedAt: r.ended_at ?? null,
      priceAtEndUsd: r.end_price ?? null,
    }));
  }

  /**
   * Call history across every chat this person follows, live and ended: their own calls, calls they
   * took (bought after the call), or other people's calls. Newest first, at most 150.
   */
  async history(userId: number, o: { who: "all" | "mine" | "taken" | "friends"; from?: Date | null; to?: Date | null }): Promise<CallRow[]> {
    const mine = `(c.pinned_by = $1 OR EXISTS (SELECT 1 FROM chat_identities i WHERE i.user_id = $1
           AND ((i.pn_jid IS NOT NULL AND i.pn_jid = c.caller_pn) OR (i.lid_jid IS NOT NULL AND i.lid_jid = c.caller_lid))))`;
    const who = o.who === "mine" ? mine : o.who === "friends" ? `NOT ${mine}`
      : o.who === "taken" ? "EXISTS (SELECT 1 FROM call_follows cf WHERE cf.call_id = c.id AND cf.user_id = $1)" : "TRUE";
    const { rows } = await this.db.query<{ id: number }>(
      `SELECT c.id::int AS id FROM calls c JOIN follows f ON f.conversation_id = c.conversation_id AND f.user_id = $1
       WHERE ${who} AND ($2::timestamptz IS NULL OR c.called_at >= $2) AND ($3::timestamptz IS NULL OR c.called_at <= $3)
       ORDER BY c.called_at DESC LIMIT 150`,
      [userId, o.from ?? null, o.to ?? null],
    );
    return this.byIds(rows.map((r) => r.id));
  }

  /** The same history for calls on Ethereum, Base and BNB Chain. "Taken" is only known on Solana, so that filter has none. */
  async evmHistory(userId: number, o: { who: "all" | "mine" | "taken" | "friends"; from?: Date | null; to?: Date | null }) {
    if (o.who === "taken") return [];
    const { rows } = await this.db.query<{ id: number; cid: number; network: string; address: string; symbol: string | null; entry: string | null; at: Date; price: string | null;
      name: string | null; mine: boolean; direction: string | null; ended: Date | null; risk: string | null; reasons: string[] }>(
      `SELECT e.id, e.direction, e.risk, e.risk_reasons AS reasons, COALESCE(e.unpinned_at, CASE WHEN e.expires_at <= now() THEN e.expires_at END) AS ended, e.conversation_id::int AS cid, e.network, e.address, e.symbol, e.entry::text AS entry, COALESCE(e.priced_at, e.confirmed_at) AS at,
              CASE WHEN e.unpinned_at IS NOT NULL THEN e.end_price::text WHEN q.observed > now() - interval '1 hour' THEN q.price::text END AS price,
              COALESCE(contact_name($1, e.caller_pn, e.caller_lid), e.caller_name) AS name, o.mine
       FROM evm_calls e JOIN follows f ON f.conversation_id = e.conversation_id AND f.user_id = $1
       CROSS JOIN LATERAL (SELECT COALESCE(e.pinned_by = $1, false) OR EXISTS (SELECT 1 FROM chat_identities x WHERE x.user_id = $1
         AND ((x.pn_jid IS NOT NULL AND x.pn_jid = e.caller_pn) OR (x.lid_jid IS NOT NULL AND x.lid_jid = e.caller_lid))) AS mine) o
       LEFT JOIN evm_quotes q ON q.network = e.network AND q.address = e.address
       WHERE e.network IS NOT NULL AND ($2::text = 'all' OR o.mine = ($2::text = 'mine'))
         AND ($3::timestamptz IS NULL OR e.confirmed_at >= $3) AND ($4::timestamptz IS NULL OR e.confirmed_at <= $4)
       ORDER BY e.confirmed_at DESC LIMIT 150`, [userId, o.who, o.from ?? null, o.to ?? null]);
    return rows.map((r) => ({ id: "evm-" + r.id, network: r.network, conversationId: r.cid, token: { address: r.address, symbol: r.symbol, name: null },
      caller: { name: r.name, isYou: r.mine }, calledAt: r.at, priceAtCallUsd: r.entry, priceNowUsd: r.price, changeSinceCallPct: changePct(r.entry, r.price),
      riskAtCall: { level: r.risk ?? "not_checked", reasons: r.reasons }, direction: r.direction, followers: [], endedAt: r.ended }));
  }

  /** The same history for perp calls on Hyperliquid. */
  async perpHistory(userId: number, o: { who: "all" | "mine" | "taken" | "friends"; from?: Date | null; to?: Date | null }) {
    if (o.who === "taken") return [];
    const { rows } = await this.db.query<{ id: number; cid: number; coin: string; direction: string; entry: string | null; end: string | null; price: string | null; at: Date; ended: Date | null; name: string | null; mine: boolean }>(
      `SELECT * FROM (SELECT c.id::int AS id, c.conversation_id::int AS cid, c.coin, c.direction, c.entry::text AS entry, c.end_price::text AS end, c.called_at AS at, c.ended_at AS ended,
              CASE WHEN k.observed > now() - interval '1 hour' THEN k.price::text END AS price, COALESCE(contact_name($1, c.caller_pn, c.caller_lid), c.caller_name) AS name, ${PERP_MINE} AS mine
       FROM perp_calls c JOIN follows f ON f.conversation_id = c.conversation_id AND f.user_id = $1 LEFT JOIN perp_marks k ON k.coin = c.coin
       WHERE c.ended_by IS DISTINCT FROM 'missed' AND ($3::timestamptz IS NULL OR c.called_at >= $3) AND ($4::timestamptz IS NULL OR c.called_at <= $4)) x
       WHERE $2::text = 'all' OR mine = ($2::text = 'mine') ORDER BY at DESC LIMIT 150`, [userId, o.who, o.from ?? null, o.to ?? null]);
    return rows.map((r) => {
      const end = r.ended ? r.end : r.price, move = changePct(r.entry, end);
      return { id: "perp-" + r.id, network: "hyperliquid", conversationId: r.cid, token: { address: r.coin, symbol: r.coin, name: null }, caller: { name: r.name, isYou: r.mine }, calledAt: r.at,
        priceAtCallUsd: r.entry, priceNowUsd: end, changeSinceCallPct: move, riskAtCall: { level: "not_checked", reasons: [] as string[] }, direction: r.direction, followers: [], endedAt: r.ended };
    });
  }

  private allowLookup(conversationId: number): boolean {
    const hourAgo = this.now() - 60 * 60_000;
    const recent = (this.lookups.get(conversationId) ?? []).filter((t) => t > hourAgo);
    if (recent.length >= LOOKUPS_PER_CHAT_PER_HOUR) return false;
    recent.push(this.now());
    this.lookups.set(conversationId, recent);
    return true;
  }

  /** Token info for an address, or for a pool's base token. Null when it is neither (e.g. a wallet). */
  private async resolve(address: string): Promise<ResolvedToken | null> {
    const cached = await this.cachedInfo(address);
    if (cached) return { address, info: cached };
    const info = await this.fetchInfo(address);
    if (info) return { address, info };
    try {
      const base = await this.cg.poolBaseToken(address);
      if (!base) return null;
      const baseInfo = (await this.cachedInfo(base)) ?? (await this.fetchInfo(base));
      return baseInfo ? { address: base, info: baseInfo } : null;
    } catch (err) {
      if (!(err instanceof CoinGeckoError && err.status === 404)) this.log.warn({ err: String(err), address }, "pool lookup failed");
      return null;
    }
  }

  private async cachedInfo(address: string): Promise<CgTokenInfo | null> {
    const { rows } = await this.db.query<{ payload: CgTokenInfo; fetched_at: Date }>(
      "SELECT payload, fetched_at FROM risk_snapshots WHERE network = 'solana' AND token_address = $1 ORDER BY fetched_at DESC LIMIT 1",
      [address],
    );
    const r = rows[0];
    return r && this.now() - r.fetched_at.getTime() < RISK_TTL_MS ? r.payload : null;
  }

  private async fetchInfo(address: string): Promise<CgTokenInfo | null> {
    try {
      const info = (await this.cg.tokenInfo(address)).data.attributes;
      await this.db.query(
        `INSERT INTO risk_snapshots (network, token_address, is_honeypot, mint_authority, freeze_authority, top10_holders_pct, gt_score, payload)
         VALUES ('solana',$1,$2,$3,$4,$5,$6,$7)`,
        [address, info.is_honeypot, info.mint_authority, info.freeze_authority,
         info.holders?.distribution_percentage?.top_10 ?? null, info.gt_score, JSON.stringify(info)],
      );
      return info;
    } catch (err) {
      if (!(err instanceof CoinGeckoError && err.status === 404)) this.log.warn({ err: String(err), address }, "token info failed");
      return null;
    }
  }

  private async price(address: string, fresh = false): Promise<{ price: string | null; reserve: string | null }> {
    if (fresh) this.priceCache.delete(address);
    await this.currentPrices([address]);
    const c = this.priceCache.get(address);
    return { price: c?.price ?? null, reserve: c?.reserve ?? null };
  }
}
