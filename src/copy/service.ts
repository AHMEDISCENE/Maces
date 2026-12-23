import { Decimal } from "decimal.js";
import { ALL_CALLS, bearish, type CallService } from "../calls/service.js";
import type { CgTrade } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { CHAINS, coinKey, NATIVE, splitKey, units } from "../evm/chain.js";
import type { EvmSwaps } from "../evm/swaps.js";
import type { EvmWallets } from "../evm/wallets.js";
import { pushTo, type PushKind, type PushNote } from "../lib/push.js";
import { canTrade, EVM_MAJORS, TRADE_NETWORKS, type EvmNetwork, type TradeNetwork as Network } from "../market/networks.js";
import type { MarketService, TokenDetail } from "../market/service.js";
import { isMajor } from "../risk/coins.js";
import { cleanTokenText, KNOWN_TOKENS } from "../risk/rules.js";
import { sameCaller, type Caller, type SocialService } from "../social/service.js";
import { JupiterError, type Jupiter } from "../swap/jupiter.js";
import type { Orders } from "../swap/orders.js";
import type { WalletRef, WalletSync } from "../trades/sync.js";

/**
 * Copying a caller. Maces only ever prepares: a copy is practice (no money at all) or an offer that
 * waits for its owner's signature. Every limit is checked here on the server, when the offer is made,
 * when it is opened, and again right before the signed swap is sent.
 */
const MIN = 60_000, DAY = 24 * 60 * MIN;
/** The longest anyone can let an offer wait, so older news is history and says nothing. */
export const MAX_STALE_MIN = 60;
export const MAX_RULES = 50;
/** A signed order must have been checked within this long. */
const CHECKED_MS = 60_000;
/** Other people really selling a coin today, when no honeypot check has an answer. */
const ENOUGH_SELLS = 20;
const NAMES: Record<string, string> = { solana: "Solana", ethereum: "Ethereum", base: "Base", bsc: "BNB Chain" };
const SOL = KNOWN_TOKENS.SOL!, USDC = KNOWN_TOKENS.USDC!;

export interface CopySettings {
  mode: "practice" | "review"; what: "buys" | "calls" | "both"; amountUsd: number; dailyUsd: number; maxOpen: number; copySells: boolean; networks: Network[];
  skipRisky: boolean; skipUnproven: boolean; skipHeld: boolean; minPoolUsd: number; maxMovePct: number; slippageBps: number; staleMin: number;
}
export const COPY_DEFAULTS: CopySettings = { mode: "practice", what: "buys", amountUsd: 5, dailyUsd: 25, maxOpen: 3, copySells: true, networks: ["solana", "base"],
  skipRisky: true, skipUnproven: true, skipHeld: true, minPoolUsd: 50_000, maxMovePct: 5, slippageBps: 100, staleMin: 10 };
interface Rule extends CopySettings, Caller { id: number; uid: number; chat: number; callerName: string | null; active: boolean; paused: boolean }
interface Copy {
  id: number; ruleId: number; uid: number; source: "buy" | "call"; sourceId: string; sourceAt: Date; sourcePrice: string | null; network: Network; address: string; symbol: string | null;
  practice: boolean; status: string; expiresAt: Date; decimals: number | null; walletId: number | null; payToken: string | null; spentUsd: string | null; feesUsd: string; amount: string | null; left: string | null; backUsd: string;
  evmSwap: string | null; takenAt: Date | null;
}
interface Sale { id: number; copyId: number; sourceAt: Date; why: "sold" | "call"; share: string; exact: boolean; status: string; expiresAt: Date; evmSwap: string | null }
interface News { source: "buy" | "call"; id: string; at: Date; price: string | null; network: Network; address: string; symbol: string | null }
type Holding = { address: string; key: string; network: string; isNative: boolean; amount: string; priceUsd: string | null };

/** Something the person can act on, in their words. */
export class CopyError extends Error { constructor(message: string, readonly status = 409) { super(message); } }

const RULE = `r.id::int AS id, r.user_id::int AS uid, r.conversation_id::int AS chat, r.caller_user::int AS "userId", r.caller_pn AS pn, r.caller_lid AS lid, r.caller_name AS "callerName", r.active,
  (SELECT copy_paused FROM users u WHERE u.id = r.user_id) AS paused, r.mode, r.what, r.amount_usd::float8 AS "amountUsd", r.daily_usd::float8 AS "dailyUsd", r.max_open AS "maxOpen", r.copy_sells AS "copySells", r.networks,
  r.skip_risky AS "skipRisky", r.skip_unproven AS "skipUnproven", r.skip_held AS "skipHeld", r.min_pool_usd::float8 AS "minPoolUsd", r.max_move_pct::float8 AS "maxMovePct", r.slippage_bps AS "slippageBps", r.stale_min AS "staleMin"`;
const COPY = `c.id::int AS id, c.rule_id::int AS "ruleId", c.user_id::int AS uid, c.source, c.source_id AS "sourceId", c.source_at AS "sourceAt", c.source_price AS "sourcePrice", c.network, c.address, c.symbol, c.practice, c.status,
  c.expires_at AS "expiresAt", c.decimals, c.wallet_id::int AS "walletId", c.pay_token AS "payToken", c.spent_usd AS "spentUsd", c.fees_usd AS "feesUsd", c.amount, c.left_amount AS left, c.back_usd AS "backUsd", c.evm_swap AS "evmSwap", c.taken_at AS "takenAt"`;
const SALE = `s.id::int AS id, s.copy_id::int AS "copyId", s.source_at AS "sourceAt", s.why, s.share, s.exact, s.status, s.expires_at AS "expiresAt", s.evm_swap AS "evmSwap"`;
/** The rule's caller is this Maces user, directly or through a linked chat identity. */
const BY_USER = `(r.caller_user = $1 OR EXISTS (SELECT 1 FROM chat_identities i WHERE i.user_id = $1 AND ((i.pn_jid IS NOT NULL AND i.pn_jid = r.caller_pn) OR (i.lid_jid IS NOT NULL AND i.lid_jid = r.caller_lid))))`;

const usd = (v: number) => "$" + v.toLocaleString("en-US", { maximumFractionDigits: v < 100 && v % 1 ? 2 : 0, minimumFractionDigits: v < 100 && v % 1 ? 2 : 0 });
const pct = (v: number) => Number(v.toFixed(v < 9.95 ? 1 : 0)) + "%";
const raw = (amount: Decimal.Value, decimals: number) => BigInt(new Decimal(amount).mul(new Decimal(10).pow(decimals)).toFixed(0, Decimal.ROUND_DOWN));
const shareWord = (s: number, exact: boolean) => (!exact ? "" : s >= 0.95 ? "all of " : s > 0.45 && s < 0.55 ? "half of " : `${Math.max(1, Math.round(s * 100))}% of `);

export interface CopyDeps {
  db: Db; social: SocialService; calls: CallService; market: Pick<MarketService, "token" | "tokenOn" | "watch"> | null; sync: WalletSync; orders: Orders; jupiter: Jupiter | null;
  evm: { wallets: EvmWallets | null; swaps: EvmSwaps | null } | null; send?: (users: number[], kind: PushKind, note: PushNote) => void; now?: () => number;
}

export class CopyService {
  private readonly db: Db; private readonly now: () => number; private readonly send: NonNullable<CopyDeps["send"]>;
  /** KyberSwap quotes made for a copy: which one, and when it was checked. */
  private readonly quotes = new Map<string, { uid: number; tag: string; at: number }>();
  /** One piece of news at a time, so two buys landing together can't both pass the same limit. */
  private line: Promise<unknown> = Promise.resolve();
  constructor(private readonly d: CopyDeps) { this.db = d.db; this.now = d.now ?? Date.now; this.send = d.send ?? pushTo; }
  /** Requests in the last minute, by person and kind, so looking a lot never blocks signing. */
  readonly asked = new Map<string, number[]>();
  private queue<T>(fn: () => Promise<T>): Promise<T> { const p = this.line.then(fn); this.line = p.catch(() => {}); return p; }

  // ---- Settings ----
  async ruleFor(uid: number, chat: number, who: Caller): Promise<Rule | null> {
    const { rows } = await this.db.query<Rule>(`SELECT ${RULE} FROM copy_rules r WHERE r.user_id = $1 AND r.conversation_id = $2 ORDER BY r.id`, [uid, chat]);
    return rows.find((r) => sameCaller(r, who)) ?? null;
  }
  async save(uid: number, chat: number, who: Caller, name: string | null, s: CopySettings): Promise<Rule> {
    if (s.what !== "calls" && !(await this.d.social.canSeeTrades(uid, who.userId, chat))) throw new CopyError("They don't share trades with you in this chat, so only their calls can be copied", 403);
    const had = await this.ruleFor(uid, chat, who);
    const v = [s.mode, s.what, s.amountUsd, s.dailyUsd, s.maxOpen, s.copySells, s.networks, s.skipRisky, s.skipUnproven, s.skipHeld, s.minPoolUsd, s.maxMovePct, s.slippageBps, s.staleMin];
    if (had) { await this.write(uid, had.id, s, true); return (await this.ruleFor(uid, chat, who))!; }
    const { rows } = await this.db.query<{ n: number }>("SELECT count(*)::int AS n FROM copy_rules WHERE user_id = $1", [uid]);
    if (rows[0]!.n >= MAX_RULES) throw new CopyError(`You can copy up to ${MAX_RULES} callers`);
    await this.db.query(`INSERT INTO copy_rules (user_id, conversation_id, caller_user, caller_pn, caller_lid, caller_name, mode, what, amount_usd, daily_usd, max_open, copy_sells, networks, skip_risky, skip_unproven, skip_held, min_pool_usd, max_move_pct, slippage_bps, stale_min)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`, [uid, chat, who.userId, who.pn, who.lid, cleanTokenText(name, 64), ...v]);
    return (await this.ruleFor(uid, chat, who))!;
  }
  private async write(uid: number, id: number, s: CopySettings, on: boolean) {
    await this.db.query(`UPDATE copy_rules SET active = active OR $3, mode = $4, what = $5, amount_usd = $6, daily_usd = $7, max_open = $8, copy_sells = $9, networks = $10, skip_risky = $11, skip_unproven = $12, skip_held = $13,
      min_pool_usd = $14, max_move_pct = $15, slippage_bps = $16, stale_min = $17 WHERE id = $1 AND user_id = $2`,
      [id, uid, on, s.mode, s.what, s.amountUsd, s.dailyUsd, s.maxOpen, s.copySells, s.networks, s.skipRisky, s.skipUnproven, s.skipHeld, s.minPoolUsd, s.maxMovePct, s.slippageBps, s.staleMin]);
    // An offer made under the old settings isn't what was just agreed to.
    await this.cancel(uid, id, "Your settings changed");
  }
  /** New settings for someone already copied. Copying buys may stay chosen while sharing is off, but can't be chosen then. */
  async change(uid: number, id: number, s: CopySettings): Promise<boolean> {
    const r = (await this.db.query<Rule>(`SELECT ${RULE} FROM copy_rules r WHERE r.id = $1 AND r.user_id = $2`, [id, uid])).rows[0];
    if (!r) return false;
    if (s.what !== "calls" && s.what !== r.what && !(await this.d.social.canSeeTrades(uid, r.userId ?? (await this.userOf(r)), r.chat))) throw new CopyError("They don't share trades with you in this chat, so only their calls can be copied", 403);
    await this.write(uid, id, s, false);
    return true;
  }
  /** Stops new offers at once, and takes back the ones still waiting. */
  private cancel(uid: number, ruleId: number | null, reason: string) {
    return this.db.query("UPDATE copies SET status = 'dismissed', reason = $3 WHERE user_id = $1 AND ($2::bigint IS NULL OR rule_id = $2) AND status = 'offered'", [uid, ruleId, reason]);
  }
  async setActive(uid: number, id: number, on: boolean): Promise<boolean> {
    const r = await this.db.query("UPDATE copy_rules SET active = $3 WHERE id = $2 AND user_id = $1", [uid, id, on]);
    if (r.rowCount && !on) await this.cancel(uid, id, "You switched this off");
    return !!r.rowCount;
  }
  async pauseAll(uid: number, paused: boolean) {
    await this.db.query("UPDATE users SET copy_paused = $2 WHERE id = $1", [uid, paused]);
    if (paused) await this.cancel(uid, null, "You paused copying");
  }
  async stop(uid: number, id: number): Promise<boolean> {
    const busy = await this.db.query("SELECT 1 FROM copies c LEFT JOIN copy_sales s ON s.copy_id = c.id AND s.status = 'sending' WHERE c.rule_id = $1 AND c.user_id = $2 AND (c.status = 'sending' OR s.id IS NOT NULL)", [id, uid]);
    if (busy.rows.length) throw new CopyError("A swap is still finishing. Try again in a minute, or switch it off now.");
    return !!(await this.db.query("DELETE FROM copy_rules WHERE id = $1 AND user_id = $2", [id, uid])).rowCount;
  }
  /** How many people copy this Maces user. Only ever told to them, and only as a number. */
  async copiers(uid: number): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(`SELECT count(DISTINCT r.user_id)::int AS n FROM copy_rules r WHERE r.active AND r.user_id <> $1 AND ${BY_USER}`, [uid]);
    return rows[0]!.n;
  }

  // ---- What the caller does ----
  /** Their real trade. Returns who was told about it here, so nobody hears the same news twice. */
  onTrade(walletId: number, trade: CgTrade): Promise<Set<number>> {
    return this.queue(async () => {
      const a = trade.attributes, at = new Date(a.block_timestamp), told = new Set<number>();
      if (!(this.now() - at.getTime() < MAX_STALE_MIN * MIN)) return told;
      const owner = (await this.db.query<{ u: number }>("SELECT user_id::int AS u FROM wallets WHERE id = $1 AND enabled", [walletId])).rows[0]?.u;
      if (owner == null) return told;
      const place = (key: string) => { const e = splitKey(key); return { network: (e?.network ?? "solana") as Network, address: e?.address ?? key }; };
      const bought = a.to_token_address, sold = a.from_token_address;
      if (sold && !isMajor(sold)) await this.sold(owner, sold, { ...place(sold), id: a.tx_hash, at, amount: a.from_token_amount }, told);
      if (!bought || isMajor(bought)) return told;
      const { rows } = await this.db.query<Rule>(`SELECT ${RULE} FROM copy_rules r JOIN follows f ON f.user_id = r.user_id AND f.conversation_id = r.conversation_id JOIN users u ON u.id = r.user_id AND NOT u.copy_paused
        WHERE r.active AND r.what IN ('buys','both') AND r.user_id <> $1 AND ${BY_USER} ORDER BY r.id`, [owner]);
      for (const r of rows) if (await this.d.social.canSeeTrades(r.uid, owner, r.chat, bought)) await this.consider(r, { source: "buy", id: a.tx_hash, at, price: a.price_to_in_usd, ...place(bought), symbol: null }, told);
      return told;
    });
  }
  /** Their call, by its ref. A call to sell or short is a reason to ask about selling, never to buy. */
  onCall(ref: string): Promise<Set<number>> {
    return this.queue(async () => {
      const told = new Set<number>();
      const c = (await this.db.query(`SELECT c.*, COALESCE(c.pinned_by, i.user_id)::int AS uid, c.conversation_id::int AS chat FROM ${ALL_CALLS} c
        LEFT JOIN LATERAL (SELECT user_id FROM chat_identities i WHERE (i.pn_jid IS NOT NULL AND i.pn_jid = c.caller_pn) OR (i.lid_jid IS NOT NULL AND i.lid_jid = c.caller_lid) LIMIT 1) i ON true WHERE c.ref = $1`, [ref])).rows[0];
      const at = c && new Date(c.called_at);
      // A perp, or a coin on a chain that is only tracked, is never copied.
      if (!c || !canTrade(c.network) || !(this.now() - at.getTime() < MAX_STALE_MIN * MIN)) return told;
      const who: Caller = { userId: c.uid, pn: c.caller_pn, lid: c.caller_lid }, network = c.network as Network, key = network === "solana" ? c.token_address : coinKey(network, c.token_address);
      if (isMajor(key)) return told;
      const { rows } = await this.db.query<Rule>(`SELECT ${RULE} FROM copy_rules r JOIN follows f ON f.user_id = r.user_id AND f.conversation_id = r.conversation_id JOIN users u ON u.id = r.user_id
        WHERE r.conversation_id = $1 AND r.what IN ('calls','both') AND r.user_id IS DISTINCT FROM $2::bigint ORDER BY r.id`, [c.chat, c.uid]);
      for (const r of rows.filter((x) => sameCaller(x, who))) {
        if (bearish(c.direction)) { for (const x of r.copySells ? await this.openCopies(r.id, network, c.token_address, at) : []) await this.askSale(r, x, { id: ref, at, why: "call", share: 1, exact: true }, told); }
        else if (r.active && !r.paused) await this.consider(r, { source: "call", id: ref, at, price: c.price, network, address: c.token_address, symbol: c.symbol }, told);
      }
      return told;
    });
  }

  /** Practice buys, a review offer, or a skip with its reason. */
  private async consider(r: Rule, n: News, told: Set<number>): Promise<void> {
    if ((await this.db.query("SELECT 1 FROM copies WHERE rule_id = $1 AND source = $2 AND source_id = $3", [r.id, n.source, n.id])).rows.length) return;
    // Said no to this coin a moment ago: the caller buying a little more isn't a new question.
    if ((await this.db.query("SELECT 1 FROM copies WHERE rule_id = $1 AND network = $2 AND address = $3 AND status IN ('skipped','dismissed') AND created_at > $4", [r.id, n.network, n.address, new Date(this.now() - 60 * MIN)])).rows.length) return;
    const practice = r.mode === "practice", expires = new Date(n.at.getTime() + r.staleMin * MIN);
    const facts = await this.judge(r, n);
    const base = [r.id, r.uid, n.source, n.id, n.at, n.price, n.network, n.address, facts.coin?.symbol ?? cleanTokenText(n.symbol, 16), practice, expires, new Date(this.now())];
    const add = async (status: string, reason: string | null, x: { decimals?: number; spent?: number; fees?: number; amount?: string } = {}) => (await this.db.query<{ id: number }>(
      `INSERT INTO copies (rule_id, user_id, source, source_id, source_at, source_price, network, address, symbol, practice, expires_at, created_at, status, reason, decimals, spent_usd, fees_usd, amount, left_amount, taken_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$18,$19) ON CONFLICT (rule_id, source, source_id) DO NOTHING RETURNING id::int AS id`,
      [...base, status, reason, x.decimals ?? null, x.spent ?? null, x.fees ?? 0, x.amount ?? null, x.amount ? new Date(this.now()) : null])).rows[0]?.id;
    let reason = facts.reason, id: number | undefined;
    try {
      if (!reason && practice) {
        const got = await this.practiceBuy(r, n.network, n.address, facts.coin!.decimals);
        if (got) { await add("open", null, { decimals: facts.coin!.decimals!, spent: r.amountUsd, fees: got.fees, amount: got.amount }); return; }
        reason = "No swap was available for it just then";
      }
      if (!reason) id = await add("offered", null);
    } catch (e) {
      if ((e as { code?: string }).code !== "23505") throw e;
      reason = "You already copied this coin";
    }
    if (reason) { await add("skipped", reason); return; }
    if (id == null) return;
    told.add(r.uid);
    const name = await this.d.social.nameFor(r.uid, r, r.callerName), left = Math.max(1, Math.round((expires.getTime() - this.now()) / MIN));
    this.send([r.uid], "copies", { title: `${name} ${n.source === "buy" ? "bought" : "called"} ${facts.coin?.symbol ?? "a coin"}${n.network === "solana" ? "" : " on " + NAMES[n.network]}`,
      body: `${n.source === "buy" ? "Real buy" : "A call, not a confirmed buy"}. Copy with ${usd(r.amountUsd)}? ${left} min left.`, tag: "copy" + id, url: `/?copy=${id}`, actions: [{ action: "review", title: "Review", url: `/?copy=${id}` }] });
  }

  /** Every limit that can say no, in the order a person would ask. A null reason means nothing did. */
  private async judge(r: Rule, n: News, opening = false): Promise<{ reason: string | null; coin: TokenDetail | null; movedPct: number | null }> {
    const no = (reason: string, coin: TokenDetail | null = null, movedPct: number | null = null) => ({ reason, coin, movedPct });
    if (!r.networks.includes(n.network)) return no(`${NAMES[n.network]} is off in your limits`);
    if (this.now() - n.at.getTime() > r.staleMin * MIN) return no(`Seen after more than ${r.staleMin} min`);
    const use = await this.usage(r);
    if (use.open >= r.maxOpen) return no(`You already have ${use.open} open, your limit is ${r.maxOpen}`);
    if (use.spent + r.amountUsd > r.dailyUsd + 1e-9) return no(`${usd(use.spent)} of ${usd(r.dailyUsd)} is used, so ${usd(r.amountUsd)} more is over your limit`);
    if (!opening) {
      const live = await this.db.query("SELECT 1 FROM copies WHERE user_id = $1 AND practice = $2 AND network = $3 AND address = $4 AND status IN ('offered','sending','open')", [r.uid, r.mode === "practice", n.network, n.address]);
      if (live.rows.length) return no("You already copied this coin");
    }
    const coin = await this.coin(n.network, n.address);
    if (!coin || !Number(coin.priceUsd) || coin.decimals == null) return no("No price for it right now", coin);
    const theirs = Number(n.price), moved = theirs > 0 ? (Number(coin.priceUsd) / theirs - 1) * 100 : null;
    const say = (reason: string) => no(reason, coin, moved);
    if (moved == null) return say(n.source === "buy" ? "Maces couldn't price their buy" : "The call has no price to compare with");
    if (Math.abs(moved) > r.maxMovePct) return say(`Price already ${moved > 0 ? "moved" : "fell"} ${pct(Math.abs(moved))}, your limit is ${pct(r.maxMovePct)}`);
    const pool = coin.liquidityUsd == null ? null : Number(coin.liquidityUsd);
    if (r.minPoolUsd > 0 && (pool == null || pool < r.minPoolUsd)) return say(pool == null ? "Its pool size is unknown" : `Pool is only ${usd(pool)}`);
    if (r.skipRisky && coin.risk.level === "danger") return say("High risk: " + (coin.risk.reasons[0] ?? "failed Maces' checks"));
    if (r.skipUnproven && !(await this.sellable(n.network, coin))) return say("Selling isn't proven for this coin");
    if (r.skipHeld && r.mode === "review" && (await this.held(await this.wallets(r.uid, n.network), n.network, n.address)) > 0) return say("You already hold it");
    return { reason: null, coin, movedPct: moved };
  }
  private async usage(r: Pick<Rule, "id" | "mode">) {
    const { rows } = await this.db.query<{ open: number; spent: number }>(`SELECT count(*) FILTER (WHERE status IN ('open','sending'))::int AS open,
      COALESCE(sum(spent_usd) FILTER (WHERE taken_at > $3 AND status IN ('sending','unread','open','closed')), 0)::float8 AS spent FROM copies WHERE rule_id = $1 AND practice = $2`, [r.id, r.mode === "practice", new Date(this.now() - DAY)]);
    return rows[0]!;
  }
  private async coin(network: Network, address: string): Promise<TokenDetail | null> {
    try { return this.d.market ? await (network === "solana" ? this.d.market.token(address) : this.d.market.tokenOn(network, address)) : null; } catch { return null; }
  }
  /** Selling is proven by a clean honeypot check, or by enough other people really selling today. */
  private async sellable(network: Network, coin: TokenDetail): Promise<boolean> {
    const hp = coin.risk.checks.find((c) => c.id === "honeypot");
    if (hp?.level === "ok") return true;
    if (hp && hp.level !== "not_checked") return false;
    const [row] = await this.d.market!.watch([coin.address], false, network).catch(() => []);
    return Number(row?.sells24h ?? 0) >= ENOUGH_SELLS;
  }

  // ---- Wallets and quotes ----
  private async wallets(uid: number, network: Network): Promise<(WalletRef & { label: string | null })[]> {
    return (await this.db.query("SELECT id::int AS id, address, network, label FROM wallets WHERE user_id = $1 AND network = $2 ORDER BY id", [uid, network === "solana" ? "solana" : "evm"])).rows;
  }
  private async holdings(w: WalletRef): Promise<Holding[]> {
    const p = await this.d.sync.portfolioMany([w]).catch(() => null);
    return p ? [...p.holdings, ...p.spam] : [];
  }
  private async held(ws: WalletRef[], network: Network, address: string): Promise<number> {
    const key = network === "solana" ? address : coinKey(network, address);
    let sum = 0;
    for (const w of ws) for (const h of await this.holdings(w)) if (h.key === key) sum += Number(h.amount) || 0;
    return sum;
  }
  private stable = (n: Network) => (n === "solana" ? USDC : EVM_MAJORS.find((m) => m.network === n && m.symbol === "USDC")!.address);
  private nativeOf = (n: Network) => (n === "solana" ? SOL : NATIVE);
  private async decimalsOf(n: Network, token: string): Promise<number> {
    if (n === "solana") return token === SOL ? 9 : 6;
    const f = (await this.d.evm?.wallets?.facts(n as EvmNetwork, [token]))?.get(token);
    if (!f) throw new CopyError("Couldn't read that coin. Try again in a moment.", 502);
    return f.decimals;
  }
  /** Dollars first, else the chain's own coin with a little kept back for fees. */
  private async payWith(w: WalletRef, n: Network, amountUsd: number): Promise<{ token: string; symbol: string; amount: bigint; decimals: number } | null> {
    const list = (await this.holdings(w)).filter((h) => h.network === n), key = (t: string) => (n === "solana" ? t : coinKey(n as EvmNetwork, t));
    const stable = this.stable(n), have = list.find((h) => h.key === key(stable));
    if (have && Number(have.amount) >= amountUsd) { const d = await this.decimalsOf(n, stable); return { token: stable, symbol: "USDC", amount: raw(amountUsd, d), decimals: d }; }
    const own = list.find((h) => h.isNative), price = Number(own?.priceUsd), spare = n === "solana" ? 0.005 : n === "ethereum" ? 0.002 : 0.0002;
    if (own && price > 0 && Number(own.amount) >= amountUsd / price + spare) { const d = n === "solana" ? 9 : 18; return { token: this.nativeOf(n), symbol: n === "solana" ? "SOL" : CHAINS[n as EvmNetwork].coin, amount: raw(new Decimal(amountUsd).div(price), d), decimals: d }; }
    return null;
  }
  private async price(n: Network, from: string, to: string, amount: bigint, slippageBps: number): Promise<{ out: bigint; fees: number } | null> {
    try {
      if (n === "solana") {
        const o = await this.d.jupiter?.order({ inputMint: from, outputMint: to, amount: String(amount), slippageBps });
        return o && !o.errorMessage && BigInt(o.outAmount) > 0n ? { out: BigInt(o.outAmount), fees: 0 } : null;
      }
      const q = await this.d.evm?.swaps?.quote(0, null, { network: n, tokenIn: from, tokenOut: to, amountIn: amount, slippageBps });
      return q && BigInt(q.amountOut) > 0n ? { out: BigInt(q.amountOut), fees: q.gasUsd ?? 0 } : null;
    } catch { return null; }
  }
  /** Practice uses real quotes, so the price it "pays" includes the swap fee and the size of the pool. */
  private async practiceBuy(r: Rule, n: Network, address: string, decimals: number | null) {
    const cash = this.stable(n), q = decimals == null ? null : await this.price(n, cash, address, raw(r.amountUsd, await this.decimalsOf(n, cash).catch(() => 6)), r.slippageBps);
    return q ? { amount: units(q.out, decimals!), fees: q.fees } : null;
  }

  // ---- They sold ----
  private async openCopies(ruleId: number, network: string, address: string, before: Date): Promise<Copy[]> {
    return (await this.db.query<Copy>(`SELECT ${COPY} FROM copies c WHERE c.rule_id = $1 AND c.network = $2 AND c.address = $3 AND c.status = 'open' AND c.source_at < $4`, [ruleId, network, address, before])).rows;
  }
  private async sold(owner: number, key: string, s: { network: Network; address: string; id: string; at: Date; amount: string | null }, told: Set<number>) {
    const { rows } = await this.db.query<Rule>(`SELECT ${RULE} FROM copy_rules r JOIN follows f ON f.user_id = r.user_id AND f.conversation_id = r.conversation_id
      WHERE r.copy_sells AND r.user_id <> $1 AND ${BY_USER} AND EXISTS (SELECT 1 FROM copies c WHERE c.rule_id = r.id AND c.status = 'open' AND c.network = $2 AND c.address = $3)`, [owner, s.network, s.address]);
    if (!rows.length) return;
    // What they held just before, from their own recorded trades. If those don't add up, the share is unknown.
    const { rows: t } = await this.db.query<{ net: string | null }>(`SELECT sum(CASE WHEN t.to_token = $2 THEN t.to_amount ELSE -t.from_amount END) AS net FROM trades t JOIN wallets w ON w.id = t.wallet_id
      WHERE w.user_id = $1 AND (t.to_token = $2 OR t.from_token = $2) AND t.block_time <= $3 AND t.tx_hash <> $4`, [owner, key, s.at, s.id]);
    const had = Number(t[0]?.net ?? 0), part = Number(s.amount), exact = had > 0 && part > 0 && part <= had * 1.02, share = exact ? Math.min(1, part / had) : 1;
    for (const r of rows) {
      if (!(await this.d.social.canSeeTrades(r.uid, owner, r.chat, key))) continue;
      for (const c of await this.openCopies(r.id, s.network, s.address, s.at)) await this.askSale(r, c, { id: s.id, at: s.at, why: "sold", share: share < 0.005 ? 0.005 : share, exact }, told);
    }
  }
  private async askSale(r: Rule, c: Copy, s: { id: string; at: Date; why: "sold" | "call"; share: number; exact: boolean }, told: Set<number>) {
    if ((await this.db.query("SELECT 1 FROM copy_sales WHERE copy_id = $1 AND source_id = $2", [c.id, s.id])).rows.length) return;
    const add = async (status: string, share: number, amount: string | null = null, back: number | null = null) => (await this.db.query<{ id: number }>(
      "INSERT INTO copy_sales (copy_id, source_id, source_at, why, share, exact, status, expires_at, amount, back_usd) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (copy_id, source_id) DO NOTHING RETURNING id::int AS id",
      [c.id, s.id, s.at, s.why, new Decimal(share).toDecimalPlaces(6).toString(), s.exact, status, new Date(this.now() + DAY), amount, back])).rows[0]?.id;
    if (c.practice) {
      const amount = new Decimal(c.left!).mul(s.share), cash = this.stable(c.network), d = await this.decimalsOf(c.network, cash).catch(() => 6);
      const q = await this.price(c.network, c.address, cash, raw(amount, c.decimals!), r.slippageBps);
      const back = q ? Number(units(q.out, d)) : Number((await this.coin(c.network, c.address))?.priceUsd ?? NaN) * amount.toNumber();
      if (!Number.isFinite(back) || !(await add("done", s.share, amount.toString(), back))) return;
      await this.settleSale(c, amount, back, q?.fees ?? 0);
      return;
    }
    // Two sales in a row become one question about both.
    const prev = (await this.db.query<Sale>(`SELECT ${SALE} FROM copy_sales s WHERE s.copy_id = $1 AND s.status = 'offered'`, [c.id])).rows;
    const share = 1 - prev.reduce((k, p) => k * (1 - Number(p.share)), 1 - s.share);
    const id = await add("offered", Math.min(1, share));
    if (id == null) return;
    await this.db.query("UPDATE copy_sales SET status = 'expired' WHERE copy_id = $1 AND status = 'offered' AND id <> $2", [c.id, id]);
    told.add(r.uid);
    const name = await this.d.social.nameFor(r.uid, r, r.callerName);
    this.send([r.uid], "copies", { title: s.why === "sold" ? `${name} sold ${shareWord(s.share, s.exact)}${c.symbol ?? "a coin you copied"}` : `${name} called a sell on ${c.symbol ?? "a coin you copied"}`,
      body: "You copied this buy. Sell the same share?", tag: "copysale" + c.id, url: `/?sale=${id}`, actions: [{ action: "review", title: "Review", url: `/?sale=${id}` }] });
  }
  private settleSale(c: Copy, amount: Decimal, back: number, fees: number) {
    const left = Decimal.max(0, new Decimal(c.left!).minus(amount)), done = left.lt(new Decimal(c.amount!).mul(0.005));
    return this.db.query("UPDATE copies SET left_amount = $2, back_usd = back_usd + $3, fees_usd = fees_usd + $4, status = $5 WHERE id = $1", [c.id, done ? "0" : left.toString(), back, fees, done ? "closed" : "open"]);
  }

  // ---- Reviewing a buy ----
  private async offer(uid: number, id: number): Promise<{ c: Copy; r: Rule }> {
    const c = (await this.db.query<Copy>(`SELECT ${COPY} FROM copies c WHERE c.id = $1 AND c.user_id = $2`, [id, uid])).rows[0];
    if (!c || c.practice) throw new CopyError("That offer isn't there any more", 404);
    if (c.status !== "offered") throw new CopyError({ dismissed: "You turned this one down", expired: "Too late to copy this one", sending: "This one is already on its way", open: "You already copied this one", closed: "You already copied this one" }[c.status] ?? "This offer is over", 409);
    if (this.now() >= c.expiresAt.getTime()) { await this.db.query("UPDATE copies SET status = 'expired' WHERE id = $1 AND status = 'offered'", [id]); throw new CopyError("Too late to copy this one"); }
    const r = (await this.db.query<Rule>(`SELECT ${RULE} FROM copy_rules r WHERE r.id = $1`, [c.ruleId])).rows[0]!;
    return { c, r };
  }
  /** Why this can't be copied at this moment, from fresh facts. */
  private async stopper(c: Copy, r: Rule) {
    const n: News = { source: c.source, id: c.sourceId, at: c.sourceAt, price: c.sourcePrice, network: c.network, address: c.address, symbol: c.symbol };
    const j = await this.judge(r, n, true);
    if (r.paused || !r.active || r.mode !== "review") return { ...j, reason: r.paused ? "Copying is paused" : "Copying this caller is switched off" };
    if (c.source === "buy" && !(await this.d.social.canSeeTrades(r.uid, r.userId ?? (await this.userOf(r)), r.chat, c.network === "solana" ? c.address : coinKey(c.network, c.address)))) return { ...j, reason: "They stopped sharing trades with you" };
    return j;
  }
  private async userOf(who: Caller): Promise<number | null> {
    return (await this.db.query<{ u: number }>("SELECT user_id::int AS u FROM chat_identities WHERE (pn_jid IS NOT NULL AND pn_jid = $1) OR (lid_jid IS NOT NULL AND lid_jid = $2) LIMIT 1", [who.pn, who.lid])).rows[0]?.u ?? null;
  }
  private async order(uid: number, w: WalletRef, tag: string, n: Network, from: string, to: string, amount: bigint, slippageBps: number) {
    if (n === "solana") {
      if (!this.d.jupiter) throw new CopyError("Swaps are not set up on this server", 503);
      const o = await this.d.jupiter.order({ inputMint: from, outputMint: to, amount: String(amount), taker: w.address, slippageBps });
      if (o.inputMint !== from || o.outputMint !== to || o.inAmount !== String(amount)) throw new CopyError("Jupiter answered with a different swap, so it was stopped", 502);
      const ok = !!o.transaction && !!o.requestId;
      if (ok) this.d.orders.hold(uid, w, o, tag);
      const sol = o.networkLamports || o.depositLamports ? Number((await this.coin("solana", SOL))?.priceUsd ?? 0) : 0;
      return { chain: "solana" as const, requestId: ok ? o.requestId : null, transaction: ok ? o.transaction : null, out: o.outAmount, minOut: o.minimumOutputAmount, fees: ((o.networkLamports ?? 0) / 1e9) * sol, swapFeePct: (o.feeBps ?? 0) / 100, deposit: ((o.depositLamports ?? 0) / 1e9) * sol,
        steps: 1, problem: ok ? null : o.errorMessage ?? "Jupiter could not build this swap" };
    }
    if (!this.d.evm?.swaps) throw new CopyError("Swaps are not set up on this server", 503);
    const q = await this.d.evm.swaps.quote(uid, w, { network: n, tokenIn: from, tokenOut: to, amountIn: amount, slippageBps });
    for (const [k, x] of this.quotes) if (this.now() - x.at > 10 * MIN) this.quotes.delete(k);
    if (q.id) this.quotes.set(q.id, { uid, tag, at: this.now() });
    return { chain: n, quoteId: q.id, out: q.amountOut, minOut: q.minOut, fees: q.gasUsd ?? 0, swapFeePct: 0, deposit: 0, steps: q.steps,
      problem: q.enough === false ? "This wallet doesn't hold enough for it" : q.enoughGas === false ? `Not enough ${q.gasCoin} on ${NAMES[n]} for the network fee` : null };
  }

  /** The whole review: their price, today's, what you pay and get, the checks, and, only if nothing objects, something to sign. */
  async review(uid: number, id: number, walletId?: number) {
    const { c, r } = await this.offer(uid, id);
    const j = await this.stopper(c, r), use = await this.usage(r), ws = await this.wallets(uid, c.network);
    let blocked = j.reason, pay: Awaited<ReturnType<CopyService["payWith"]>> = null, quote: Awaited<ReturnType<CopyService["order"]>> | null = null;
    let w = walletId ? ws.find((x) => x.id === walletId) ?? null : null;
    if (walletId && !w) throw new CopyError("Wallet not found", 404);
    if (w) pay = await this.payWith(w, c.network, r.amountUsd);
    else for (const x of ws) if ((pay = await this.payWith(x, c.network, r.amountUsd))) { w = x; break; }
    w ??= ws[0] ?? null;
    const cash = c.network === "solana" ? "SOL" : CHAINS[c.network].coin;
    if (!blocked && !pay) blocked = !ws.length ? `Add a wallet for ${NAMES[c.network]} first` : `This wallet has less than ${usd(r.amountUsd)} in USDC or ${cash} on ${NAMES[c.network]}`;
    if (!blocked && w && pay && j.coin) {
      quote = await this.order(uid, w, "copy" + c.id, c.network, pay.token, c.address, pay.amount, r.slippageBps);
      const worth = Number(units(BigInt(quote.out), j.coin.decimals!)) * Number(j.coin.priceUsd), lost = (1 - worth / r.amountUsd) * 100;
      if (quote.problem) blocked = quote.problem;
      else if (lost > Math.max(3, r.maxMovePct)) blocked = `The best swap loses ${pct(lost)} on the price right now`;
      if (blocked) quote = null;
      if (!blocked) await this.db.query("UPDATE copies SET decimals = $2, wallet_id = $3, pay_token = $4, spent_usd = $5, fees_usd = $6 WHERE id = $1 AND status = 'offered'", [c.id, j.coin.decimals, w.id, pay.token, r.amountUsd, quote!.fees]);
    }
    return { ...(await this.head(uid, r, c)), theirPrice: c.sourcePrice, priceNow: j.coin?.priceUsd ?? null, movedPct: j.movedPct, limitPct: r.maxMovePct, amountUsd: r.amountUsd, slippageBps: r.slippageBps,
      wallets: ws.map((x) => ({ id: x.id, address: x.address, label: x.label })), walletId: w?.id ?? null, pay: pay && { symbol: pay.symbol, amount: units(pay.amount, pay.decimals) }, decimals: j.coin?.decimals ?? null, risk: j.coin?.risk ?? null,
      today: { spent: use.spent, daily: r.dailyUsd, open: use.open, maxOpen: r.maxOpen }, expiresAt: c.expiresAt, blocked, quote };
  }
  private async head(uid: number, r: Rule, c: Copy) {
    const t = await this.db.query<{ title: string | null }>("SELECT title FROM conversations WHERE id = $1", [r.chat]);
    return { id: c.id, source: c.source, at: c.sourceAt, name: await this.d.social.nameFor(uid, r, r.callerName), chat: t.rows[0]?.title ?? "a chat", network: c.network, address: c.address, symbol: c.symbol };
  }
  async dismiss(uid: number, id: number) { return !!(await this.db.query("UPDATE copies SET status = 'dismissed' WHERE id = $1 AND user_id = $2 AND status = 'offered'", [id, uid])).rowCount; }

  /** Takes the offer, or throws. Locked per person, so two signatures at once can't both fit under one limit. */
  private async claim(c: Copy, r: Rule) {
    const cx = await this.db.connect();
    try {
      await cx.query("BEGIN");
      await cx.query("SELECT pg_advisory_xact_lock(50, $1::int)", [c.uid]);
      const { rowCount } = await cx.query(`UPDATE copies c SET status = 'sending', taken_at = $2, spent_usd = r.amount_usd FROM copy_rules r JOIN users u ON u.id = r.user_id
        WHERE c.id = $1 AND c.status = 'offered' AND c.expires_at > $2 AND r.id = c.rule_id AND r.active AND r.mode = 'review' AND NOT u.copy_paused
          AND (SELECT count(*) FROM copies o WHERE o.rule_id = r.id AND NOT o.practice AND o.status IN ('open','sending')) < r.max_open
          AND r.amount_usd + (SELECT COALESCE(sum(o.spent_usd), 0) FROM copies o WHERE o.rule_id = r.id AND NOT o.practice AND o.taken_at > $3 AND o.status IN ('sending','unread','open','closed')) <= r.daily_usd`,
        [c.id, new Date(this.now()), new Date(this.now() - DAY)]);
      await cx.query("COMMIT");
      if (!rowCount) throw new CopyError(r.paused ? "Copying is paused. Nothing was sent." : "This no longer fits your limits. Nothing was sent.");
    } catch (e) { await cx.query("ROLLBACK").catch(() => {}); throw e; } finally { cx.release(); }
  }
  /** Solana: the signed swap. Risk, price and limits are checked once more before it goes out. */
  async execute(uid: number, id: number, requestId: string, signed: string) {
    const tag = "copy" + id, { c, r } = await this.offer(uid, id), o = this.d.orders.peek(uid, requestId, tag);
    if (!this.d.jupiter || !o || this.now() - o.at > CHECKED_MS) throw new CopyError("This price is over a minute old. Check the new one and try again.");
    const why = (await this.stopper(c, r)).reason;
    if (why) throw new CopyError(why + ". Nothing was sent.");
    await this.claim(c, r);
    let res;
    try { res = await this.d.orders.send(this.d.jupiter, uid, requestId, signed, tag); }
    catch (e) {
      // No clear answer: it may have gone through, so this offer can't be used to buy twice.
      await this.db.query("UPDATE copies SET status = 'unread', reason = 'Jupiter gave no clear answer' WHERE id = $1", [id]);
      if (e instanceof JupiterError) throw new CopyError("Jupiter gave no clear answer. Check your wallet before buying it yourself.", 502);
      throw e;
    }
    if (res?.status !== "Success") {
      await this.db.query("UPDATE copies SET status = 'offered', taken_at = NULL WHERE id = $1", [id]);
      throw new CopyError(`The swap failed: ${res?.error ?? "unknown reason"}. Nothing was bought.`, 502);
    }
    const got = units(BigInt(res.outputAmount ?? o.outAmount), c.decimals!);
    await this.db.query("UPDATE copies SET status = 'open', amount = $2, left_amount = $2, signature = $3 WHERE id = $1", [id, got, res.signature]);
    return { amount: got, signature: res.signature };
  }
  /** Ethereum, Base and BNB Chain: the next step to sign, after the same checks. */
  async next(uid: number, kind: "copy" | "sale", id: number, quoteId: string) {
    const q = this.quotes.get(quoteId);
    if (!this.d.evm?.swaps || !q || q.uid !== uid || q.tag !== kind + id) throw new CopyError("This price expired. Check the new one and try again.");
    if (kind === "copy") { const { c, r } = await this.offer(uid, id), why = (await this.stopper(c, r)).reason; if (why) throw new CopyError(why + ". Nothing was sent."); }
    else await this.saleOffer(uid, id);
    const s = await this.d.evm.swaps.next(uid, quoteId);
    if (s.step === "swap") await this.db.query(kind === "copy" ? "UPDATE copies SET evm_swap = $2 WHERE id = $1 AND user_id = $3" : "UPDATE copy_sales s SET evm_swap = $2 FROM copies c WHERE s.id = $1 AND c.id = s.copy_id AND c.user_id = $3", [id, s.swapId, uid]);
    return s;
  }
  /** Their wallet sent it, so it counts from now, whatever the clock or the switches say. */
  async sent(uid: number, kind: "copy" | "sale", id: number, swapId: string, hash: string) {
    const { rows } = await this.db.query(kind === "copy" ? "SELECT 1 FROM copies WHERE id = $1 AND user_id = $2 AND evm_swap = $3" : "SELECT 1 FROM copy_sales s JOIN copies c ON c.id = s.copy_id WHERE s.id = $1 AND c.user_id = $2 AND s.evm_swap = $3", [id, uid, swapId]);
    if (!rows.length || !(await this.d.evm?.swaps?.sent(uid, swapId, hash))) return false;
    if (kind === "copy") await this.db.query("UPDATE copies SET status = 'sending', taken_at = $2 WHERE id = $1 AND status IN ('offered','expired','dismissed')", [id, new Date(this.now())]);
    else await this.db.query("UPDATE copy_sales SET status = 'sending' WHERE id = $1 AND status IN ('offered','expired','dismissed')", [id]);
    return true;
  }

  // ---- Reviewing a sale ----
  private async saleOffer(uid: number, id: number): Promise<{ s: Sale; c: Copy; r: Rule }> {
    const s = (await this.db.query<Sale>(`SELECT ${SALE} FROM copy_sales s JOIN copies c ON c.id = s.copy_id WHERE s.id = $1 AND c.user_id = $2`, [id, uid])).rows[0];
    if (!s) throw new CopyError("That offer isn't there any more", 404);
    if (s.status !== "offered" || this.now() >= s.expiresAt.getTime()) throw new CopyError(s.status === "done" ? "You already sold this" : s.status === "sending" ? "This sale is already on its way" : "This question is over. You can still sell from your portfolio.");
    const c = (await this.db.query<Copy>(`SELECT ${COPY} FROM copies c WHERE c.id = $1`, [s.copyId])).rows[0]!;
    if (c.status !== "open") throw new CopyError("You already sold this");
    return { s, c, r: (await this.db.query<Rule>(`SELECT ${RULE} FROM copy_rules r WHERE r.id = $1`, [c.ruleId])).rows[0]! };
  }
  /** At most the copied coins, times the share they sold. Coins from anywhere else are only ever shown as untouched. */
  async reviewSale(uid: number, id: number) {
    const { s, c, r } = await this.saleOffer(uid, id);
    const w = (await this.wallets(uid, c.network)).find((x) => x.id === c.walletId) ?? null, left = new Decimal(c.left!);
    const has = w ? new Decimal(await this.held([w], c.network, c.address)) : new Decimal(0);
    // A balance that hasn't caught up yet reads as nothing; the wallet itself then has the last word.
    const seen = has.gt(0), sell = Decimal.min(left.mul(s.share), seen ? has : left), coin = await this.coin(c.network, c.address);
    let blocked = w ? null : "The wallet you copied with isn't linked any more", quote: Awaited<ReturnType<CopyService["order"]>> | null = null, back: number | null = null;
    if (w && raw(sell, c.decimals!) > 0n) {
      quote = await this.order(uid, w, "sale" + s.id, c.network, c.address, c.payToken!, raw(sell, c.decimals!), r.slippageBps);
      const stable = c.payToken === this.stable(c.network), got = Number(units(BigInt(quote.out), await this.decimalsOf(c.network, c.payToken!)));
      back = stable ? got : got * Number((await this.coin(c.network, c.network === "solana" ? SOL : CHAINS[c.network].wrapped))?.priceUsd ?? NaN);
      if (!Number.isFinite(back)) back = null;
      if (quote.problem) blocked = quote.problem;
      else await this.db.query("UPDATE copy_sales SET amount = $2, back_usd = $3 WHERE id = $1 AND status = 'offered'", [s.id, sell.toString(), back]);
    }
    const cost = new Decimal(c.spentUsd!).mul(sell).div(c.amount!).toNumber();
    return { ...(await this.head(uid, r, c)), id: s.id, why: s.why, soldAt: s.sourceAt, copiedAt: c.takenAt, share: Number(s.share), exact: s.exact, copied: left.toString(), entry: new Decimal(c.spentUsd!).div(c.amount!).toString(), sell: sell.toString(),
      priceNow: coin?.priceUsd ?? null, backUsd: back, resultPct: back != null && cost > 0 ? (back / cost - 1) * 100 : null, own: seen ? Decimal.max(0, has.minus(left)).toString() : null, decimals: c.decimals, slippageBps: r.slippageBps,
      wallet: w && { id: w.id, address: w.address, label: w.label }, payDecimals: await this.decimalsOf(c.network, c.payToken!), paySymbol: c.payToken === this.stable(c.network) ? "USDC" : c.network === "solana" ? "SOL" : CHAINS[c.network].coin, blocked, quote };
  }
  async keep(uid: number, id: number) { return !!(await this.db.query("UPDATE copy_sales s SET status = 'dismissed' FROM copies c WHERE s.id = $1 AND c.id = s.copy_id AND c.user_id = $2 AND s.status = 'offered'", [id, uid])).rowCount; }
  async executeSale(uid: number, id: number, requestId: string, signed: string) {
    const tag = "sale" + id, { s, c } = await this.saleOffer(uid, id), o = this.d.orders.peek(uid, requestId, tag);
    if (!this.d.jupiter || !o || this.now() - o.at > CHECKED_MS) throw new CopyError("This price is over a minute old. Check the new one and try again.");
    if (raw(c.left!, c.decimals!) < BigInt(o.inAmount)) throw new CopyError("That is more than you copied. Nothing was sent.");
    if (!(await this.db.query("UPDATE copy_sales SET status = 'sending' WHERE id = $1 AND status = 'offered'", [s.id])).rowCount) throw new CopyError("This sale is already on its way");
    let res;
    try { res = await this.d.orders.send(this.d.jupiter, uid, requestId, signed, tag); }
    catch (e) {
      await this.db.query("UPDATE copy_sales SET status = 'unread' WHERE id = $1", [id]);
      if (e instanceof JupiterError) throw new CopyError("Jupiter gave no clear answer. Check your wallet before selling it yourself.", 502);
      throw e;
    }
    if (res?.status !== "Success") { await this.db.query("UPDATE copy_sales SET status = 'offered' WHERE id = $1", [id]); throw new CopyError(`The sale failed: ${res?.error ?? "unknown reason"}. Nothing was sold.`, 502); }
    const back = await this.finishSale(id, c, res.outputAmount, o.outAmount, res.signature);
    return { backUsd: back, signature: res.signature };
  }
  /** Books a finished sale, scaled from the quote to what really came back. */
  private async finishSale(id: number, c: Copy, got: string | null, quoted: string | null, signature: string | null): Promise<number> {
    const s = (await this.db.query<{ amount: string; back: string | null }>("SELECT amount, back_usd AS back FROM copy_sales WHERE id = $1", [id])).rows[0]!;
    const back = Number(s.back ?? 0) * (got && quoted && Number(quoted) > 0 ? Number(got) / Number(quoted) : 1);
    const done = await this.db.query("UPDATE copy_sales SET status = 'done', back_usd = $2, signature = $3 WHERE id = $1 AND status = 'sending'", [id, back, signature]);
    if (done.rowCount) await this.settleSale(c, new Decimal(s.amount), back, 0);
    return back;
  }

  // ---- Housekeeping ----
  /** Lets old offers go and reads how swaps on the other chains ended. */
  async tick(): Promise<void> {
    const t = new Date(this.now());
    await this.db.query("UPDATE copies SET status = 'expired' WHERE status = 'offered' AND expires_at <= $1", [t]);
    await this.db.query("UPDATE copy_sales SET status = 'expired' WHERE status = 'offered' AND expires_at <= $1", [t]);
    const { rows } = await this.db.query<{ id: number; decimals: number; st: string; out: string | null; hash: string }>("SELECT c.id::int AS id, c.decimals, e.status AS st, e.amount_out::text AS out, e.tx_hash AS hash FROM copies c JOIN evm_swaps e ON e.id = c.evm_swap WHERE c.status = 'sending' AND e.status IN ('success','failed','unread')");
    for (const x of rows) {
      if (x.st === "success" && x.out) await this.db.query("UPDATE copies SET status = 'open', amount = $2, left_amount = $2, signature = $3 WHERE id = $1 AND status = 'sending'", [x.id, units(BigInt(x.out), x.decimals), x.hash]);
      else await this.db.query("UPDATE copies SET status = $2, reason = $3 WHERE id = $1 AND status = 'sending'", [x.id, x.st === "failed" ? "failed" : "unread", x.st === "failed" ? "The network turned it down" : "It finished, but Maces couldn't read the amounts"]);
    }
    const sales = (await this.db.query<Copy & { sale: number; st: string; out: string | null; hash: string }>(`SELECT ${COPY}, s.id::int AS sale, e.status AS st, e.amount_out::text AS out, e.tx_hash AS hash
      FROM copy_sales s JOIN copies c ON c.id = s.copy_id JOIN evm_swaps e ON e.id = s.evm_swap WHERE s.status = 'sending' AND e.status IN ('success','failed','unread')`)).rows;
    for (const x of sales) {
      if (x.st === "success") await this.finishSale(x.sale, x, null, null, x.hash);
      else await this.db.query("UPDATE copy_sales SET status = $2 WHERE id = $1", [x.sale, x.st === "failed" ? "failed" : "unread"]);
    }
  }

  // ---- The Copying page ----
  async overview(uid: number) {
    await this.tick();
    const { rows: rules } = await this.db.query<Rule & { title: string | null; jid: string | null; avatar: string | null }>(`SELECT ${RULE}, v.title FROM copy_rules r JOIN conversations v ON v.id = r.conversation_id WHERE r.user_id = $1 ORDER BY r.id`, [uid]);
    const { rows: copies } = await this.db.query<Copy>(`SELECT ${COPY} FROM copies c WHERE c.user_id = $1 AND c.status IN ('open','closed')`, [uid]);
    const prices = await this.prices(copies.filter((c) => c.status === "open"));
    const out = [];
    for (const r of rules) {
      const mine = copies.filter((c) => c.ruleId === r.id && c.practice === (r.mode === "practice")), use = await this.usage(r);
      let result: number | null = 0;
      for (const c of mine) {
        const p = c.status === "open" ? prices.get(c.network + c.address) : 0;
        result = result == null || p == null ? null : result + Number(c.backUsd) + Number(c.left) * p - Number(c.spentUsd) - Number(c.feesUsd);
      }
      const { paused: _p, uid: _u, userId, pn, lid, callerName, ...s } = r;
      out.push({ ...s, name: await this.d.social.nameFor(uid, { userId, pn, lid }, callerName), copies: mine.length, result, open: use.open, spent: use.spent,
        shares: r.what === "calls" || (await this.d.social.canSeeTrades(uid, userId ?? (await this.userOf(r)), r.chat)) });
    }
    const names = new Map(out.map((r) => [r.id, r.name]));
    const { rows: offers } = await this.db.query(`SELECT c.id::int AS id, c.rule_id::int AS "ruleId", c.source, c.network, c.address, c.symbol, c.source_at AS at, c.expires_at AS "expiresAt" FROM copies c WHERE c.user_id = $1 AND c.status = 'offered' ORDER BY c.expires_at`, [uid]);
    const { rows: sales } = await this.db.query(`SELECT s.id::int AS id, c.rule_id::int AS "ruleId", s.why, s.share::float8 AS share, s.exact, c.network, c.address, c.symbol, s.source_at AS at FROM copy_sales s JOIN copies c ON c.id = s.copy_id WHERE c.user_id = $1 AND s.status = 'offered' ORDER BY s.id DESC`, [uid]);
    const { rows: skipped } = await this.db.query(`SELECT c.rule_id::int AS "ruleId", c.network, c.address, c.symbol, c.reason, c.created_at AS at FROM copies c WHERE c.user_id = $1 AND c.status IN ('skipped','failed','unread') AND c.created_at > $2 ORDER BY c.id DESC LIMIT 20`, [uid, new Date(this.now() - DAY)]);
    const named = <T extends { ruleId: number }>(xs: T[]) => xs.map((x) => ({ ...x, name: names.get(x.ruleId) ?? null }));
    return { paused: !!(await this.db.query<{ p: boolean }>("SELECT copy_paused AS p FROM users WHERE id = $1", [uid])).rows[0]?.p, rules: out, offers: named(offers), sales: named(sales), skipped: named(skipped) };
  }
  private async prices(open: Copy[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const n of TRADE_NETWORKS) {
      const list = [...new Set(open.filter((c) => c.network === n).map((c) => c.address))];
      for (let i = 0; i < list.length; i += 30) for (const row of (await this.d.market?.watch(list.slice(i, i + 30), false, n).catch(() => [])) ?? []) if (Number(row.priceUsd) > 0) out.set(n + row.address, Number(row.priceUsd));
    }
    return out;
  }

  // ---- A caller's profile ----
  async profile(uid: number, chat: number, ref: string) {
    const who = await this.d.social.callerOf(chat, ref);
    if (!who) return null;
    const now = this.now(), all = (await this.d.calls.results(chat, uid, new Date(now - 30 * DAY), new Date(now + DAY))).filter((r) => sameCaller(r, who)), done = all.filter((r) => r.pct != null);
    const v = done.map((r) => r.pct!), sorted = [...v].sort((a, b) => a - b), mid = sorted.length >> 1, owner = who.userId, shares = await this.d.social.canSeeTrades(uid, owner, chat);
    let run = 0, losing = 0;
    for (const r of [...done].sort((a, b) => a.at.getTime() - b.at.getTime())) { run = r.pct! < 0 ? run + 1 : 0; losing = Math.max(losing, run); }
    const by = [...done].sort((a, b) => b.pct! - a.pct!), coin = (r: (typeof done)[number] | undefined) => (r ? { symbol: r.symbol, network: r.network, address: r.address, pct: r.pct! } : null);
    // Calls to buy, against their own confirmed trades. A coin they hide from this chat just reads as not bought.
    const buys = all.filter((r) => !bearish(r.direction) && canTrade(r.network));
    let bought = 0, quick = 0;
    if (shares && owner != null && buys.length) {
      const keys = [...new Set(buys.map((r) => (r.network === "solana" ? r.address : r.network + ":" + r.address)))], ok = new Set<string>();
      for (const k of keys) if (await this.d.social.canSeeTrades(uid, owner, chat, k)) ok.add(k);
      const { rows: t } = await this.db.query<{ at: Date; f: string; t: string }>("SELECT t.block_time AS at, t.from_token AS f, t.to_token AS t FROM trades t JOIN wallets w ON w.id = t.wallet_id WHERE w.user_id = $1 AND t.block_time > $2 AND (t.from_token = ANY($3) OR t.to_token = ANY($3))", [owner, new Date(now - 31 * DAY), [...ok]]);
      for (const r of buys) {
        const k = r.network === "solana" ? r.address : r.network + ":" + r.address, at = r.at.getTime();
        if (t.some((x) => x.t === k && Math.abs(x.at.getTime() - at) <= DAY)) bought++;
        if (t.some((x) => x.f === k && x.at.getTime() >= at && x.at.getTime() - at <= 60 * MIN)) quick++;
      }
    }
    const isYou = owner === uid, rule = isYou ? null : await this.ruleFor(uid, chat, who);
    return { name: all[0]?.name ?? null, pic: all[0]?.pic ?? null, isYou, calls: done.length, wonPct: v.length ? Math.round((v.filter((x) => x > 0).length / v.length) * 100) : null, avgPct: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null,
      medianPct: v.length ? (v.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2) : null, best: coin(by[0]), worst: coin(by.length > 1 ? by[by.length - 1] : undefined), losingRun: losing,
      shares, buyCalls: buys.length, bought, soldQuick: quick, copiers: isYou ? await this.copiers(uid) : null, copy: rule && this.settingsOf(rule) };
  }
  private settingsOf(r: Rule): CopySettings & { id: number; active: boolean } {
    return { id: r.id, active: r.active, mode: r.mode, what: r.what, amountUsd: r.amountUsd, dailyUsd: r.dailyUsd, maxOpen: r.maxOpen, copySells: r.copySells, networks: r.networks, skipRisky: r.skipRisky, skipUnproven: r.skipUnproven, skipHeld: r.skipHeld,
      minPoolUsd: r.minPoolUsd, maxMovePct: r.maxMovePct, slippageBps: r.slippageBps, staleMin: r.staleMin };
  }
}

declare module "fastify" { interface FastifyInstance { copies: CopyService | null } }
