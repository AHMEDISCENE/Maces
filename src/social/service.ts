import { ALL_CALLS, bearish, type CallResult, type CallService } from "../calls/service.js";
import type { CgTrade } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { splitKey } from "../evm/chain.js";
import { chatAudience, pushTo, type PushKind, type PushNote } from "../lib/push.js";
import type { MarketService, ExploreRow, ExploreWindow } from "../market/service.js";
import { NETWORKS, type Network } from "../market/networks.js";
import { coinChecks, isMajor, riskInfo } from "../risk/coins.js";
import { cleanTokenText, combine, type Level } from "../risk/rules.js";
import { hiddenFor, visibility } from "../sharing/permissions.js";
import type { SharingService } from "../sharing/service.js";

/**
 * Social intelligence: callers you follow, coins your chats talk about, what you missed, and the
 * week in one card. Everything is worked out here, from calls and messages Maces already stores.
 * No message is ever sent to an outside service for it.
 */
const HOUR = 3600_000, DAY = 24 * HOUR;
/** A trade older than this is history being filled in, not news. */
const FRESH_TRADE_MS = 30 * 60_000;
export const MAX_FOLLOWS = 100;
export const WINDOW_MS: Record<ExploreWindow, number> = { "5m": 5 * 60_000, "1h": HOUR, "6h": 6 * HOUR, "24h": DAY };
const CHAIN_NAME: Record<string, string> = { solana: "Solana", ethereum: "Ethereum", base: "Base", bsc: "BNB Chain" };

export interface Caller { userId: number | null; pn: string | null; lid: string | null }
export interface CallNews extends Caller {
  conversationId: number; network: string; address: string; symbol: string | null; direction: string | null; callerName: string | null; planned: boolean;
}
export interface FollowState { calls: boolean; trades: boolean; everywhere: boolean }
type Send = (users: number[], kind: PushKind, note: PushNote) => void;

export const sameCaller = (a: Caller, b: Caller) => (a.userId != null && a.userId === b.userId) || (a.pn != null && a.pn === b.pn) || (a.lid != null && a.lid === b.lid);
const keyOf = (network: string, address: string) => (network === "solana" ? address : network + ":" + address);

// ---- Mentions ----
export interface Coin { network: string; address: string; symbol: string | null }
/**
 * Which of a chat's known coins a message talks about: by contract, by $TICKER in any case, or by
 * TICKER in capitals (3 letters or more, so everyday words don't count). A ticker that two coins in
 * the chat share is left out: Maces can't tell which one was meant.
 */
export function mentionsIn(body: string, coins: Coin[]): Coin[] {
  const byAddress = new Map(coins.map((c) => [c.address, c]));
  const byTicker = new Map<string, Coin | null>();
  for (const c of coins) {
    const t = c.symbol?.toUpperCase(); if (!t) continue;
    const had = byTicker.get(t);
    byTicker.set(t, had === undefined || (had && had.network === c.network && had.address === c.address) ? c : null);
  }
  const out = new Map<string, Coin>();
  for (const m of body.matchAll(/(\$?)([A-Za-z0-9]{2,64})/g)) {
    const w = m[2]!;
    const c = byAddress.get(w) ?? byAddress.get(w.toLowerCase()) ?? (m[1] || (w.length >= 3 && w === w.toUpperCase() && /[A-Z]/.test(w)) ? byTicker.get(w.toUpperCase()) : null);
    if (c) out.set(keyOf(c.network, c.address), c);
  }
  return [...out.values()];
}

/** The last full week, Monday to Sunday (UTC), or the one still running. */
export function weekSpan(which: "last" | "this", now: Date): { from: Date; to: Date } {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const monday = day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY;
  return which === "this" ? { from: new Date(monday), to: now } : { from: new Date(monday - 7 * DAY), to: new Date(monday) };
}

const signed = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export class SocialService {
  private sends = new Map<string, number[]>();
  private talk = new Map<string, { at: number; list: Awaited<ReturnType<SocialService["readTalk"]>> }>();

  constructor(
    private readonly db: Db,
    private readonly calls: CallService,
    private readonly sharing: SharingService,
    private readonly market: MarketService | null,
    private readonly send: Send = pushTo,
    private readonly now: () => number = Date.now,
  ) {}

  /** Spam guard: at most `max` of these an hour. */
  private allow(key: string, max: number): boolean {
    const t = this.now(), recent = (this.sends.get(key) ?? []).filter((x) => x > t - HOUR);
    if (recent.length >= max) return false;
    recent.push(t); this.sends.set(key, recent);
    if (this.sends.size > 5000) for (const [k, v] of this.sends) if (!v.some((x) => x > t - HOUR)) this.sends.delete(k);
    return true;
  }

  // ---- Callers you follow ----
  private async followsOf(userId: number, conversationId: number): Promise<(FollowState & Caller & { id: number })[]> {
    const { rows } = await this.db.query(
      `SELECT id::int AS id, caller_user::int AS "userId", caller_pn AS pn, caller_lid AS lid, everywhere, calls, trades FROM caller_follows
       WHERE user_id = $1 AND (conversation_id = $2 OR everywhere) ORDER BY id`, [userId, conversationId]);
    return rows;
  }
  /** Who made this call, if it was made in this chat. */
  async callerOf(conversationId: number, ref: string): Promise<Caller | null> {
    const { rows } = await this.db.query(
      `SELECT COALESCE(c.pinned_by, i.user_id)::int AS "userId", c.caller_pn AS pn, c.caller_lid AS lid FROM ${ALL_CALLS} c
       LEFT JOIN LATERAL (SELECT user_id FROM chat_identities i WHERE (i.pn_jid IS NOT NULL AND i.pn_jid = c.caller_pn) OR (i.lid_jid IS NOT NULL AND i.lid_jid = c.caller_lid) LIMIT 1) i ON true
       WHERE c.conversation_id = $1 AND c.ref = $2`, [conversationId, ref]);
    const c = rows[0] as Caller | undefined;
    return c && (c.userId != null || c.pn || c.lid) ? c : null;
  }
  async rules(userId: number, conversationId: number): Promise<{ top3: boolean; sameCoin: boolean }> {
    const { rows } = await this.db.query('SELECT top3, same_coin AS "sameCoin" FROM caller_rules WHERE user_id = $1 AND conversation_id = $2', [userId, conversationId]);
    return rows[0] ?? { top3: false, sameCoin: true };
  }
  async setRules(userId: number, conversationId: number, patch: { top3?: boolean; sameCoin?: boolean }) {
    const r = { ...(await this.rules(userId, conversationId)), ...patch };
    await this.db.query(`INSERT INTO caller_rules (user_id, conversation_id, top3, same_coin) VALUES ($1,$2,$3,$4)
      ON CONFLICT (user_id, conversation_id) DO UPDATE SET top3 = excluded.top3, same_coin = excluded.same_coin`, [userId, conversationId, r.top3, r.sameCoin]);
    return r;
  }
  /** Adds what this viewer follows to a scoreboard, and takes out who the callers really are. */
  async withFollows<T extends { who: Caller }>(userId: number, conversationId: number, board: T[]): Promise<(Omit<T, "who"> & { follow: FollowState | null })[]> {
    const mine = await this.followsOf(userId, conversationId);
    return board.map(({ who, ...c }) => { const f = mine.find((x) => sameCaller(x, who)); return { ...c, follow: f ? { calls: f.calls, trades: f.trades, everywhere: f.everywhere } : null }; });
  }
  /** Following nothing about someone removes them. */
  async follow(userId: number, conversationId: number, who: Caller, want: FollowState): Promise<FollowState | null | "full"> {
    const mine = (await this.followsOf(userId, conversationId)).filter((x) => sameCaller(x, who));
    const keep = mine[0];
    if (!want.calls && !want.trades) {
      await this.db.query("DELETE FROM caller_follows WHERE user_id = $1 AND id = ANY($2::bigint[])", [userId, mine.map((x) => x.id)]);
      return null;
    }
    if (keep) {
      await this.db.query("UPDATE caller_follows SET calls = $3, trades = $4, everywhere = $5, conversation_id = $6 WHERE id = $1 AND user_id = $2", [keep.id, userId, want.calls, want.trades, want.everywhere, conversationId]);
      await this.db.query("DELETE FROM caller_follows WHERE user_id = $1 AND id = ANY($2::bigint[])", [userId, mine.slice(1).map((x) => x.id)]);
    } else {
      const { rows } = await this.db.query("SELECT count(*)::int AS n FROM caller_follows WHERE user_id = $1", [userId]);
      if (rows[0].n >= MAX_FOLLOWS) return "full";
      await this.db.query("INSERT INTO caller_follows (user_id, conversation_id, caller_user, caller_pn, caller_lid, everywhere, calls, trades) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [userId, conversationId, who.userId, who.pn, who.lid, want.everywhere, want.calls, want.trades]);
    }
    return want;
  }
  /** Whether `owner` lets `viewer` see their trades in this chat: exactly the rules for their portfolio. */
  async canSeeTrades(viewer: number, owner: number | null, conversationId: number, token?: string): Promise<boolean> {
    if (owner == null || owner === viewer) return false;
    const convo = await this.sharing.conversation(conversationId);
    if (!convo) return false;
    const members = await this.sharing.members(conversationId);
    const facts = await this.sharing.ownerFacts(owner, conversationId, members);
    if (!visibility(facts, viewer, members.some((m) => m.userId === viewer), { id: convo.id, memberCount: convo.memberCount }).visible) return false;
    return !token || !hiddenFor(await this.sharing.hiddenTokens(owner), conversationId).has(token);
  }

  /** People who still want this kind of notification and haven't switched the coin's chain off. */
  private async wanting(users: number[], kind: PushKind, network: string): Promise<Set<number>> {
    if (!users.length) return new Set();
    const { rows } = await this.db.query<{ id: number }>(
      `SELECT u.id::int AS id FROM users u LEFT JOIN chain_preferences p ON p.user_id = u.id
       WHERE u.id = ANY($1::bigint[]) AND COALESCE((u.push_prefs->>$2)::boolean, true) AND (p.networks IS NULL OR $3 = ANY(p.networks))`, [users, kind, network]);
    return new Set(rows.map((r) => r.id));
  }
  async nameFor(viewer: number, who: Caller, fallback: string | null): Promise<string> {
    const { rows } = await this.db.query("SELECT contact_name($1, $2, $3) AS n", [viewer, who.pn, who.lid]);
    return rows[0]?.n || fallback || "Someone";
  }

  /**
   * A new call: everyone in the chat with call notifications on hears about it, and people who follow
   * this caller (or the chat's top 3) hear it as such. Each person gets one notification, never two.
   */
  async onCall(c: CallNews, told: Set<number> = new Set()): Promise<void> {
    if (!this.allow("chat" + c.conversationId, 40)) return;
    if (c.userId == null) {
      const { rows } = await this.db.query<{ u: number }>("SELECT user_id::int AS u FROM chat_identities WHERE pn_jid = $1 OR lid_jid = $2 LIMIT 1", [c.pn, c.lid]);
      c = { ...c, userId: rows[0]?.u ?? null };
    }
    // `told` already got an offer to copy this, which says the same and more.
    const audience = (await chatAudience(this.db, c.conversationId, { userId: c.userId, pn: c.pn, lid: c.lid })).filter((u) => !told.has(u));
    if (!audience.length) return;
    const title = (await this.db.query<{ title: string | null }>("SELECT title FROM conversations WHERE id = $1", [c.conversationId])).rows[0]?.title || "a chat";
    const followed = (await this.db.query<{ id: number }>(
      `SELECT DISTINCT user_id::int AS id FROM caller_follows WHERE calls AND user_id = ANY($1::bigint[]) AND (conversation_id = $2 OR everywhere)
         AND (caller_user = $3 OR caller_pn = $4 OR caller_lid = $5)`, [audience, c.conversationId, c.userId, c.pn, c.lid])).rows.map((r) => r.id);
    const topUsers = (await this.db.query<{ id: number }>("SELECT user_id::int AS id FROM caller_rules WHERE top3 AND conversation_id = $1 AND user_id = ANY($2::bigint[])", [c.conversationId, audience])).rows.map((r) => r.id);
    const top = topUsers.length ? (await this.calls.scoreboard(c.conversationId, topUsers[0]!)).slice(0, 3).map((x) => x.who) : [];
    const isTop = top.some((x) => sameCaller(x, c));
    const interested = await this.wanting([...new Set([...followed, ...(isTop ? topUsers : [])])], "callers", c.network);

    const coin = c.symbol || "a coin", dir = ({ buy: "Buy", sell: "Sell", long: "Long", short: "Short" } as Record<string, string>)[c.direction ?? ""] ?? "New";
    const on = c.network === "solana" ? "" : ` on ${CHAIN_NAME[c.network] ?? c.network}`;
    const link = `/?chat=${c.conversationId}` + (c.network === "solana" ? "&buy=" + c.address : "");
    const base = { tag: "call" + c.conversationId, url: `/?chat=${c.conversationId}`,
      actions: [c.network === "solana" ? { action: "buy", title: "Buy", url: link } : { action: "open", title: "Open coin", url: `/?coin=${c.network}:${c.address}` }] };
    const agree = interested.size ? await this.agreement(c, [...interested], topUsers, top) : new Map<number, number>();
    for (const id of interested) {
      if (!this.allow("caller" + id, 40)) continue;
      const n = agree.get(id) ?? 0, name = await this.nameFor(id, c, c.callerName);
      this.send([id], "callers", n >= 2
        ? { ...base, tag: "agree" + c.conversationId, title: `${n} callers picked ${coin}${on}`, body: `${name} is the latest, in ${title}` }
        : { ...base, title: `${name}: ${dir === "New" ? "new" : dir.toLowerCase()} call, ${coin}${on}`, body: `${followed.includes(id) ? "You follow them" : "Top 3 caller"} in ${title}${c.planned ? " · with a plan" : ""}` });
    }
    const rest = await this.wanting(audience.filter((id) => !interested.has(id)), "calls", c.network);
    if (rest.size) this.send([...rest], "calls", { ...base, title: `${dir} call: ${coin}${on}`, body: `${c.callerName || "Someone"} in ${title}` });
  }

  /** For people with "Same coin" on: how many callers they follow here called this coin, the same way, in a day. */
  private async agreement(c: CallNews, users: number[], topUsers: number[], top: Caller[]): Promise<Map<number, number>> {
    const out = new Map<number, number>();
    const recent = (await this.calls.results(c.conversationId, users[0]!, new Date(this.now() - DAY), new Date(this.now() + 60_000), c.network))
      .filter((r) => r.address === c.address && bearish(r.direction) === bearish(c.direction));
    const callers = new Map<string, Caller>(recent.map((r) => [r.key, r]));
    // Said again by the same person is not agreement, so it isn't news a second time.
    if (callers.size < 2 || recent.filter((r) => sameCaller(r, c)).length > 1) return out;
    for (const id of users) {
      if (!(await this.rules(id, c.conversationId)).sameCoin) continue;
      const mine = (await this.followsOf(id, c.conversationId)).filter((f) => f.calls);
      const n = [...callers.values()].filter((x) => x.userId !== id && (mine.some((f) => sameCaller(f, x)) || (topUsers.includes(id) && top.some((t) => sameCaller(t, x))))).length;
      if (n >= 2) out.set(id, n);
    }
    return out;
  }

  /** A new trade by someone: told only to people who follow their trades and may already see them. */
  async onTrade(walletId: number, trade: CgTrade, already: Set<number> = new Set()): Promise<void> {
    const a = trade.attributes, at = Date.parse(a.block_timestamp);
    if (!(this.now() - at < FRESH_TRADE_MS)) return;
    const owner = (await this.db.query<{ u: number }>("SELECT user_id::int AS u FROM wallets WHERE id = $1 AND enabled", [walletId])).rows[0]?.u;
    if (owner == null) return;
    const sell = a.kind === "sell";
    let token = sell ? a.from_token_address : a.to_token_address;
    const other = sell ? a.to_token_address : a.from_token_address;
    if (isMajor(token) && !isMajor(other)) token = other;
    if (!token || isMajor(token)) return; // SOL to USDC and the like is housekeeping, not a trade idea.
    const evm = splitKey(token), network = evm?.network ?? "solana", address = evm?.address ?? token;
    const { rows } = await this.db.query<{ viewer: number; chat: number; title: string | null; pn: string | null; lid: string | null }>(
      `SELECT DISTINCT cf.user_id::int AS viewer, f.conversation_id::int AS chat, c.title, cf.caller_pn AS pn, cf.caller_lid AS lid, (f.conversation_id = cf.conversation_id) AS home
       FROM caller_follows cf JOIN follows f ON f.user_id = cf.user_id AND (f.conversation_id = cf.conversation_id OR cf.everywhere)
       JOIN conversations c ON c.id = f.conversation_id
       WHERE cf.trades AND cf.user_id <> $1 AND (cf.caller_user = $1 OR EXISTS (SELECT 1 FROM chat_identities i WHERE i.user_id = $1
         AND ((i.pn_jid IS NOT NULL AND i.pn_jid = cf.caller_pn) OR (i.lid_jid IS NOT NULL AND i.lid_jid = cf.caller_lid))))
       ORDER BY home DESC, chat`, [owner]);
    const wants = await this.wanting([...new Set(rows.map((r) => r.viewer))], "callers", network);
    const told = new Set<number>(already);
    if (!wants.size) return;
    const facts = (await riskInfo(this.db, [token])).get(token);
    const symbol = cleanTokenText(facts?.symbol ?? null, 16)
      ?? (await this.db.query<{ s: string }>(`SELECT symbol AS s FROM ${ALL_CALLS} c WHERE network = $1 AND token_address = $2 AND symbol IS NOT NULL LIMIT 1`, [network, address])).rows[0]?.s ?? "a coin";
    const name = (await this.db.query<{ n: string | null }>("SELECT display_name AS n FROM users WHERE id = $1", [owner])).rows[0]?.n ?? null;
    for (const r of rows) {
      if (told.has(r.viewer) || !wants.has(r.viewer) || !(await this.canSeeTrades(r.viewer, owner, r.chat, token))) continue;
      told.add(r.viewer);
      if (!this.allow(`trade${r.viewer}:${owner}`, 10)) continue;
      const bought = token === a.to_token_address;
      this.send([r.viewer], "callers", { title: `${await this.nameFor(r.viewer, { userId: owner, pn: r.pn, lid: r.lid }, name)} ${bought ? "bought" : "sold"} ${symbol}${network === "solana" ? "" : " on " + CHAIN_NAME[network]}`,
        body: `Shared with you in ${r.title || "a chat"}`, tag: "trade" + owner, url: `/?chat=${r.chat}`,
        actions: [network === "solana" ? { action: "buy", title: "Buy", url: `/?chat=${r.chat}&buy=${address}` } : { action: "open", title: "Open coin", url: `/?coin=${network}:${address}` }] });
    }
  }

  // ---- Trending in your chats ----
  /** Reads each chain's trending list and remembers when each coin was first on it. */
  async recordTrending(networks: readonly Network[] = NETWORKS): Promise<void> {
    if (!this.market) return;
    for (const n of networks) {
      const rows = await this.market.explore("trending", "1h", [n]).catch(() => [] as ExploreRow[]);
      if (!rows.length || this.market.exploreMissing("trending", "1h", [n]).length) continue;
      const at = new Date(this.now());
      const before = (await this.db.query<{ at: Date | null }>("SELECT max(at) AS at FROM trend_runs WHERE network = $1 AND at < $2", [n, at])).rows[0]?.at ?? null;
      await this.db.query(`INSERT INTO trend_seen (network, address, first_seen, last_seen, previous_run) SELECT $1, a, $3, $3, $4 FROM unnest($2::text[]) a
        ON CONFLICT (network, address) DO UPDATE SET last_seen = excluded.last_seen`, [n, [...new Set(rows.map((r) => r.address))], at, before]);
      await this.db.query("INSERT INTO trend_runs VALUES ($1,$2) ON CONFLICT DO NOTHING", [n, at]);
    }
    const old = new Date(this.now() - 30 * DAY);
    await this.db.query("DELETE FROM trend_runs WHERE at < $1", [old]);
    await this.db.query("DELETE FROM trend_seen WHERE last_seen < $1", [old]);
  }

  /** What the viewer's chats said about coins since `from`: how often, in how many chats. Only what they can read themselves. */
  private async readTalk(userId: number, from: Date, to: Date, only: number | null = null) {
    const month = new Date(from.getTime() - 30 * DAY);
    const { rows: known } = await this.db.query<Coin & { chat: number; mid: number | null; at: Date }>(
      `SELECT c.conversation_id::int AS chat, c.network, c.token_address AS address, c.symbol, c.message_id::int AS mid, c.called_at AS at FROM ${ALL_CALLS} c
       JOIN follows f ON f.conversation_id = c.conversation_id AND f.user_id = $1
       WHERE c.called_at >= GREATEST(f.created_at, $2) AND c.called_at < $4 AND ($3::bigint IS NULL OR c.conversation_id = $3) ORDER BY c.called_at LIMIT 5000`, [userId, month, only, to]);
    const inChat = new Map<number, Coin[]>();
    for (const k of known) inChat.set(k.chat, [...(inChat.get(k.chat) ?? []), k]);
    const got = new Map<string, Coin & { chats: Set<number>; mentions: number; first: Date }>();
    const add = (chat: number, c: Coin) => {
      const k = keyOf(c.network, c.address);
      const g = got.get(k) ?? { network: c.network, address: c.address, symbol: c.symbol, chats: new Set<number>(), mentions: 0, first: known.find((x) => x.network === c.network && x.address === c.address)!.at };
      g.chats.add(chat); g.mentions++; g.symbol ??= c.symbol; got.set(k, g);
    };
    if (inChat.size) {
      const { rows } = await this.db.query<{ chat: number; body: string }>(
        `SELECT m.conversation_id::int AS chat, m.body FROM visible_messages($1) m JOIN follows f ON f.conversation_id = m.conversation_id AND f.user_id = $1
         WHERE m.conversation_id = ANY($2::bigint[]) AND m.sent_at >= GREATEST(f.created_at, $3) AND m.sent_at < $4 AND m.kind = 'text'
           AND COALESCE(m.sender_name, '') NOT LIKE '% (bot)' AND m.body NOT LIKE 'Weekly recap,%' ORDER BY m.sent_at DESC LIMIT 20000`, [userId, [...inChat.keys()], from, to]);
      for (const m of rows) for (const c of mentionsIn(m.body, inChat.get(m.chat)!)) add(m.chat, c);
    }
    // A call pinned in Maces has no message of its own, but it is still talk about the coin.
    for (const k of known) if (k.mid == null && new Date(k.at) >= from) add(k.chat, k);
    return [...got.values()].map((g) => ({ ...g, chats: g.chats.size })).sort((a, b) => b.chats - a.chats || b.mentions - a.mentions);
  }

  async chatTrends(userId: number, w: ExploreWindow, networks: readonly Network[]) {
    if (!this.market) return { rows: [] };
    const key = userId + w;
    let hit = this.talk.get(key);
    if (!hit || this.now() - hit.at > 60_000) {
      hit = { at: this.now(), list: await this.readTalk(userId, new Date(this.now() - WINDOW_MS[w]), new Date(this.now() + 60_000)) };
      if (this.talk.size > 500) this.talk.clear();
      this.talk.set(key, hit);
    }
    const list = hit.list.filter((x) => (networks as readonly string[]).includes(x.network)).slice(0, 30);
    if (!list.length) return { rows: [] };
    // A coin's place is on its own chain's list: chains have no score in common, so a mixed list would hide most of them.
    const used = networks.filter((n) => list.some((x) => x.network === n));
    const lists = new Map(await Promise.all(used.map(async (n) => {
      const r = await this.market!.explore("trending", w, [n]).catch(() => null);
      return [n as string, r?.length && !this.market!.exploreMissing("trending", w, [n]).length ? r : null] as const;
    })));
    const live = (await Promise.all(used.map((n) => {
      const a = list.filter((x) => x.network === n).map((x) => x.address);
      return a.length ? this.market!.watch(a, true, n).catch(() => [] as ExploreRow[]) : [];
    }))).flat();
    const early = await this.early(list);
    const change = { "5m": "ch5m", "1h": "ch1h", "6h": "ch6h", "24h": "ch24h" } as const;
    const rows = list.map((x) => {
      const m = live.find((r) => (r.network ?? "solana") === x.network && r.address === x.address);
      const empty: ExploreRow = { network: x.network as Network, address: x.address, symbol: x.symbol, name: null, imageUrl: null, pool: "", createdAt: null, priceUsd: null, changePct: null, liquidityUsd: null,
        volumeUsd: null, fdvUsd: null, buys: null, sells: null, ch5m: null, ch1h: null, ch6h: null, ch24h: null, vol24hUsd: null, buys24h: null, sells24h: null };
      const trending = lists.get(x.network), rank = trending ? trending.findIndex((r) => r.address === x.address) + 1 : 0;
      return { ...(m ?? empty), changePct: m?.[change[w]] ?? null, chats: x.chats, mentions: x.mentions, rank: rank || null,
        rankKnown: !!trending, earlyHours: early.get(keyOf(x.network, x.address)) ?? null };
    });
    return { rows: await this.market.exploreRisk(rows) };
  }

  /**
   * How many hours before the market's trending list these chats had the coin. Only from what Maces
   * recorded: it must have been reading the list, without the coin on it, just before the first
   * message, and again just before the coin showed up. Otherwise nothing is claimed.
   */
  private async early(list: (Coin & { first: Date })[]): Promise<Map<string, number>> {
    const { rows } = await this.db.query<{ network: string; address: string; first_seen: Date }>(
      `SELECT s.network, s.address, s.first_seen FROM trend_seen s JOIN unnest($1::text[], $2::text[], $3::timestamptz[]) AS x(network, address, first) ON x.network = s.network AND x.address = s.address
       WHERE s.first_seen >= x.first + interval '1 hour' AND s.previous_run >= s.first_seen - interval '1 hour'
         AND EXISTS (SELECT 1 FROM trend_runs r WHERE r.network = s.network AND r.at BETWEEN x.first - interval '1 hour' AND x.first)`,
      [list.map((x) => x.network), list.map((x) => x.address), list.map((x) => x.first)]);
    return new Map(rows.map((r) => {
      const first = list.find((x) => x.network === r.network && x.address === r.address)!.first;
      return [keyOf(r.network, r.address), Math.floor((new Date(r.first_seen).getTime() - new Date(first).getTime()) / HOUR)];
    }));
  }

  // ---- While you were away ----
  async away(userId: number, conversationId: number, since: Date) {
    const start = (await this.db.query<{ at: Date }>("SELECT GREATEST(created_at, $3::timestamptz, $4::timestamptz) AS at FROM follows WHERE user_id = $1 AND conversation_id = $2",
      [userId, conversationId, since, new Date(this.now() - 14 * DAY)])).rows[0]?.at;
    if (!start) return null;
    const from = new Date(start);
    const mine = `EXISTS (SELECT 1 FROM chat_identities i WHERE i.user_id = $1 AND ((m.sender_pn IS NOT NULL AND i.pn_jid = m.sender_pn) OR (m.sender_lid IS NOT NULL AND i.lid_jid = m.sender_lid)))`;
    const messages = (await this.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM visible_messages($1) m WHERE m.conversation_id = $2 AND m.sent_at > $3 AND NOT ${mine}`, [userId, conversationId, from])).rows[0]!.n;
    const chains = (await this.db.query<{ networks: string[] }>("SELECT networks FROM chain_preferences WHERE user_id = $1", [userId])).rows[0]?.networks;
    const calls = (await this.calls.results(conversationId, userId, from, new Date(this.now() + 60_000)))
      .filter((c) => c.userId !== userId && !c.unpinned && (!chains || chains.includes(c.network)));
    const groups = new Map<string, CallResult[]>();
    for (const c of calls) { const k = keyOf(c.network, c.address); groups.set(k, [...(groups.get(k) ?? []), c]); }
    const risks = await this.newRisks(calls.filter((c) => c.network === "solana"));
    const coins = [...groups.values()].map((g) => {
      const first = g.at(-1)!; // newest first
      return { network: first.network, address: first.address, symbol: first.symbol, callers: new Set(g.map((x) => x.key)).size, first: first.name, pct: first.pct, risk: risks.get(first.address) ?? null };
    }).sort((a, b) => Number(!!b.risk) - Number(!!a.risk) || b.callers - a.callers || Math.abs(b.pct ?? 0) - Math.abs(a.pct ?? 0)).slice(0, 3);
    const ids = calls.map((c) => c.messageId).filter((x): x is number => x != null);
    const jump = ids.length ? (await this.db.query("SELECT id::int AS id, sent_at AS \"sentAt\" FROM visible_messages($1) WHERE id = ANY($2::bigint[]) ORDER BY sent_at LIMIT 1", [userId, ids])).rows[0] ?? null : null;
    return { messages, calls: calls.map(shape), plans: calls.filter((c) => c.planned).length, coins, first: jump };
  }

  /** Coins whose risk is worse now than when they were called, with the reason. Uses facts Maces already has. */
  private async newRisks(calls: CallResult[]): Promise<Map<string, { level: Level; reason: string }>> {
    const rank: Record<Level, number> = { not_checked: 0, ok: 0, caution: 1, danger: 2 };
    const out = new Map<string, { level: Level; reason: string }>();
    const info = await riskInfo(this.db, [...new Set(calls.map((c) => c.address))]);
    for (const c of calls) {
      const i = info.get(c.address);
      // Not checked at the time means there is nothing to compare with.
      if (!i || !c.risk || c.risk === "not_checked") continue;
      const now = combine(coinChecks(c.address, { symbol: i.symbol ?? null, name: i.name ?? null, info: i, totalReserveUsd: null, priceUsd: null, priceFetchedAt: null, now: new Date(this.now()) }).filter((x) => x.id !== "price_age"));
      if (rank[now.level] > rank[c.risk] && now.reasons[0]) out.set(c.address, { level: now.level, reason: now.reasons[0] });
    }
    return out;
  }

  // ---- Weekly recap ----
  async recap(userId: number, conversationId: number, which: "last" | "this") {
    const { from, to } = weekSpan(which, new Date(this.now()));
    const followed = (await this.db.query<{ at: Date }>("SELECT created_at AS at FROM follows WHERE user_id = $1 AND conversation_id = $2", [userId, conversationId])).rows[0]?.at;
    const calls = await this.calls.results(conversationId, userId, from, to);
    const scored = calls.filter((c): c is CallResult & { pct: number } => c.pct != null).sort((a, b) => b.pct - a.pct);
    const by = new Map<string, (CallResult & { pct: number })[]>();
    for (const c of scored) by.set(c.key, [...(by.get(c.key) ?? []), c]);
    const people = [...by.values()].map((g) => ({ name: g[0]!.name, publicName: g[0]!.publicName, pic: g[0]!.pic, isYou: g[0]!.userId === userId, calls: g.length, won: g.filter((x) => x.pct > 0).length,
      avg: g.reduce((a, x) => a + x.pct, 0) / g.length })).sort((a, b) => b.avg - a.avg || b.calls - a.calls);
    const talked = (await this.readTalk(userId, from, to, conversationId)).sort((a, b) => b.mentions - a.mentions)[0] ?? null;
    const best = scored[0] ?? null, worst = scored.length > 1 ? scored.at(-1)! : null, top = people[0] ?? null;
    const won = scored.length ? Math.round((scored.filter((c) => c.pct > 0).length / scored.length) * 100) : null;
    const callers = new Set(calls.map((c) => c.key)).size;
    const last = new Date(which === "last" ? to.getTime() - 1 : to.getTime());
    const day = (d: Date) => `${d.getUTCDate()} ${d.toLocaleString("en-GB", { month: "short", timeZone: "UTC" })}`;
    const span = from.getUTCMonth() === last.getUTCMonth() ? `${from.getUTCDate()} to ${day(last)}` : `${day(from)} to ${day(last)}`;
    // Everyone in the chat reads this: public names only, never how the sender saved someone, and no name on the worst call.
    const post = calls.length ? [`Weekly recap, ${span}`, `${plural(calls.length, "call")} by ${plural(callers, "caller")}${won == null ? "" : `, ${won}% won`}`,
      best ? `Best call: ${best.symbol || "?"} ${signed(best.pct)}${best.publicName ? ` (${best.publicName})` : ""}` : "", worst ? `Worst call: ${worst.symbol || "?"} ${signed(worst.pct)}` : "",
      talked ? `Most talked about: ${talked.symbol || "?"}, ${plural(talked.mentions, "mention")}` : "", top?.publicName ? `Top caller: ${top.publicName}, ${plural(top.calls, "call")}, ${signed(top.avg)} on average` : "",
      "Results so far, from Maces. Not financial advice."].filter(Boolean).join("\n") : null;
    return { week: which, span, partial: !!followed && new Date(followed) > from, calls: calls.length, callers, wonPct: won, best: best && shape(best), worst: worst && shape(worst),
      talked: talked && { network: talked.network, address: talked.address, symbol: talked.symbol, mentions: talked.mentions },
      top: top && { name: top.name, pic: top.pic, isYou: top.isYou, calls: top.calls, won: top.won, avgPct: top.avg.toFixed(1) }, all: calls.map(shape), post };
  }
}

const shape = (c: CallResult) => ({ network: c.network, address: c.address, symbol: c.symbol, direction: c.direction, name: c.name, at: c.at, pct: c.pct == null ? null : c.pct.toFixed(1), planned: c.planned });
