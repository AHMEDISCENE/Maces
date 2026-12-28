import { CG_ID, CHAIN_NAME } from "../market/networks.js";
import { chainOn, evmSales } from "../calls/evm.js";
import { splitKey, NATIVE } from "../evm/chain.js";
import { credit } from "../market/credit.js";
import { observe } from "../market/observations.js";
import { recentSales } from "../market/sales.js";
import { pushTo } from "../lib/push.js";
import { changed } from "../lib/live.js";
import { Decimal } from "decimal.js";
import type { CoinGecko } from "../coingecko/client.js";
import type { CgBalance, CgTokenInfo } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { BudgetError } from "../lib/usage.js";
import { isLikelySpam } from "../portfolio/engine.js";
import { cleanTokenText, KNOWN_TOKENS, NATIVE_SOL, tokenRisk, type Level } from "../risk/rules.js";
import type { WalletSync } from "../trades/sync.js";
import type { WhatsAppManager } from "../whatsapp/manager.js";
import type { TelegramManager } from "../telegram/manager.js";
import { bearish, DIRECTION_LABEL, type CallDirection } from "../calls/service.js";
import { MAX_ALERTS_PER_RUN, MIN_VALUE_USD, MOVE_WINDOW_MS, priceMove, priceMoveMessage, riskWorse, riskWorseMessage } from "./rules.js";

type Logger = { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void };

export interface AlertSettings {
  enabled: boolean;
  movePct: number;
}

interface Watched {
  userId: number;
  movePct: string;
  address: string; // as held (native SOL uses the system address)
  priceKey: string; // address used for prices and risk (native SOL is priced as wrapped SOL)
  symbol: string;
  name: string | null;
  amount: string;
}

/**
 * Checks the holdings of everyone who turned alerts on: one CoinGecko price call for all tokens
 * per check, token risk refreshed at most every 30 minutes. Alerts go to the person's own
 * WhatsApp ("Message yourself"), or, with only Telegram linked, to their Telegram Saved Messages,
 * through the same slow, capped send queue as everything else.
 */
/** Active price alerts per person, so one account cannot make every check expensive. */
export const MAX_ACTIVE_TARGETS = 10;
/** A live call this far against its direction alerts its caller, once. */
export const CALL_DRAWDOWN_PCT = 70;

export class TargetLimitError extends Error {}
/** Default trigger for a coin in price alerts: a move this far up or down from its base price. */
export const DEFAULT_MOVE_PCT = 10;
/** History shows unpinned and expired calls from the last 30 days. */
export const HISTORY_DAYS = 30;

/** Signed % move from base to now. */
function movePct(base: string, now: string): Decimal { return new Decimal(now).div(base).minus(1).mul(100); }

export function targetCrossed(direction: "below" | "above", target: string, price: string): boolean {
  return direction === "below" ? new Decimal(price).lt(target) : new Decimal(price).gt(target);
}

/** How far the price is from the level, as a % of the price (positive = not yet crossed). */
export function distancePct(direction: "below" | "above", target: string, price: string): string {
  const p = new Decimal(price);
  if (p.lte(0)) return "0";
  const d = direction === "below" ? p.minus(target) : new Decimal(target).minus(p);
  return d.div(p).mul(100).toDecimalPlaces(2).toString();
}

function fmtUsd(v: string): string {
  const d = new Decimal(v);
  return d.gte(1) ? d.toFixed(2) : d.toSignificantDigits(3).toString();
}

export class AlertService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly db: Db,
    private readonly cg: CoinGecko,
    private readonly sync: WalletSync,
    private readonly wa: WhatsAppManager | null,
    private readonly log: Logger,
    private readonly now: () => Date = () => new Date(),
    private readonly tg: TelegramManager | null = null,
  ) {}

  async settings(userId: number): Promise<AlertSettings> {
    const { rows } = await this.db.query("SELECT enabled, move_pct::float AS move_pct FROM alert_settings WHERE user_id = $1", [userId]);
    return { enabled: rows[0]?.enabled ?? false, movePct: rows[0]?.move_pct ?? 15 };
  }

  async updateSettings(userId: number, patch: Partial<AlertSettings>): Promise<AlertSettings> {
    const cur = await this.settings(userId);
    const next = { ...cur, ...patch };
    await this.db.query(
      `INSERT INTO alert_settings (user_id, enabled, move_pct) VALUES ($1,$2,$3)
       ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled, move_pct = EXCLUDED.move_pct, updated_at = now()`,
      [userId, next.enabled, next.movePct],
    );
    // Turning alerts on starts fresh: moves are measured from now, not from an old baseline.
    if (patch.enabled && !cur.enabled) await this.db.query("DELETE FROM alert_state WHERE user_id = $1", [userId]);
    if (patch.enabled === false) await this.db.query("DELETE FROM sale_watch WHERE user_id = $1", [userId]);
    return next;
  }

  async recent(userId: number, limit = 20) {
    const { rows } = await this.db.query(
      "SELECT kind, token_address, body, delivery, created_at FROM alerts WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2",
      [userId, limit],
    );
    return rows.map((r) => ({ kind: r.kind, tokenAddress: r.token_address, body: r.body, delivery: r.delivery, createdAt: r.created_at }));
  }

  start(intervalMs = 5 * 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.runOnce().catch((e) => this.log.error({ err: String(e) }, "alert check failed")), intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One check for everyone with alerts on. Returns how many alerts were created. */
  async runOnce(): Promise<number> {
    if (this.running) return 0; // a slow check is never overlapped by the next one
    this.running = true;
    try {
      return await this.check();
    } catch (err) {
      // Out of today's CoinGecko budget: skip quietly, the next day's checks carry on.
      if (err instanceof BudgetError) {
        this.log.info({ reason: err.message }, "alert check skipped");
        return 0;
      }
      throw err;
    } finally {
      this.running = false;
    }
  }

  private async check(): Promise<number> {
    const holdings = await this.watchedHoldings();
    const watched = holdings.filter(w => !splitKey(w.address));
    const targets = await this.activeTargets();
    const calls = await this.callsToWatch();
    const coins = await this.coinsToWatch();
    if (!holdings.length && !targets.length && !calls.length && !coins.length) return 0;
    const keys = [...new Set(watched.map((w) => w.priceKey))];
    const far = [...coins, ...targets].filter((c) => splitKey(c.token_address)).map((c) => c.token_address);
    const { prices: near, reserves } = await this.cg.tokenPrices([...new Set([...keys, ...targets.map((t) => t.token_address), ...calls.map((c) => c.token_address), ...coins.map((c) => c.token_address)])].filter((k) => !splitKey(k)));
    const prices = { ...near, ...(await this.chainPrices(far)) };
    if (keys.length) await this.sync.ensureRisk(keys.filter((k) => k !== KNOWN_TOKENS.SOL), "solana", true);
    const info = await this.latestInfo(keys);
    const now = this.now();

    let created = 0;
    const perUser = new Map<number, number>();

    // Price levels people set ("SOL < $78"): fire once when crossed, to the person who set it.
    for (const t of targets) {
      const price = prices[t.token_address] ?? null;
      if (price == null || !targetCrossed(t.direction, t.target_usd, price)) continue;
      const done = await this.db.query(
        "UPDATE price_targets SET crossed_at = $2, crossed_price_usd = $3 WHERE id = $1 AND crossed_at IS NULL AND cleared_at IS NULL RETURNING id",
        [t.id, now, price],
      );
      if (!done.rowCount) continue;
      if ((perUser.get(t.user_id) ?? 0) >= MAX_ALERTS_PER_RUN) continue;
      const chain = splitKey(t.token_address);
      const sym = chain ? `${t.symbol || chain.address} on ${CHAIN_NAME[chain.network]}` : t.symbol || "token";
      const side = t.direction === "below" ? "below" : "above";
      const body = `Maces alert: ${sym} is ${side} your level of $${fmtUsd(t.target_usd)}. Now $${fmtUsd(price)}.` + "\n" + credit() + ". Not financial advice.";
      await this.deliver(t.user_id, t.token_address, "price_target", body);
      created++;
      perUser.set(t.user_id, (perUser.get(t.user_id) ?? 0) + 1);
    }

    // Calls down 70% or more against their direction: tell the caller once, on their own WhatsApp.
    for (const c of calls) {
      const price = prices[c.token_address] ?? null;
      if (price == null) continue;
      const move = new Decimal(price).div(c.price).minus(1).mul(100);
      const result = bearish(c.direction) ? move.neg() : move;
      if (result.gt(-CALL_DRAWDOWN_PCT)) continue;
      const done = await this.db.query("UPDATE calls SET drawdown_alerted_at = $2 WHERE id = $1 AND drawdown_alerted_at IS NULL RETURNING id", [c.id, now]);
      if (!done.rowCount) continue;
      changed(c.conversation_id, "calls");
      if (c.user_id == null || (perUser.get(c.user_id) ?? 0) >= MAX_ALERTS_PER_RUN) continue;
      const dir = DIRECTION_LABEL[(c.direction ?? "long") as CallDirection] ?? "Long";
      const body = `Maces alert: your ${dir} ${c.symbol || "call"} in ${c.title || "a chat"} is down ${result.abs().toFixed(0)}% since the call ($${fmtUsd(c.price)} to $${fmtUsd(price)}).` + "\n" + credit() + ". Not financial advice.";
      await this.deliver(c.user_id, c.token_address, "call_drawdown", body);
      created++;
      perUser.set(c.user_id, (perUser.get(c.user_id) ?? 0) + 1);
    }

    // Coins in price alerts (pinned in a followed chat, or added yourself): once, when the price has
    // moved the person's % up or down from the base. Each person gets their own message.
    for (const c of coins) {
      const price = prices[c.token_address] ?? null;
      if (price == null) continue;
      const pct = movePct(c.base, price);
      if (pct.abs().lt(c.move_pct)) continue;
      const done = c.call_id != null
        ? await this.db.query(
          `INSERT INTO call_alert_prefs (user_id, call_id, fired_at, fired_price_usd) VALUES ($1,$2,$3,$4)
           ON CONFLICT (user_id, call_id) DO UPDATE SET fired_at = EXCLUDED.fired_at, fired_price_usd = EXCLUDED.fired_price_usd
           WHERE call_alert_prefs.fired_at IS NULL RETURNING user_id`, [c.user_id, c.call_id, now, price])
        : await this.db.query("UPDATE coin_alerts SET fired_at = $2, fired_price_usd = $3 WHERE id = $1 AND fired_at IS NULL RETURNING id", [c.coin_id, now, price]);
      if (!done.rowCount) continue;
      if ((perUser.get(c.user_id) ?? 0) >= MAX_ALERTS_PER_RUN) continue;
      const sym = c.symbol || "token";
      const way = pct.gt(0) ? "up" : "down";
      const from = c.call_id != null
        ? `since ${c.caller ? c.caller + "'s" : "the"} ${DIRECTION_LABEL[(c.direction ?? "long") as CallDirection] ?? ""} call in ${c.title || "a chat"}`.replace("  ", " ")
        : "since you added it";
      const body = `Maces alert: ${sym} is ${way} ${pct.abs().toFixed(1)}% ${from} ($${fmtUsd(c.base)} to $${fmtUsd(price)}).` + "\n" + credit() + ". Not financial advice.";
      await this.deliver(c.user_id, c.token_address, "coin_move", body);
      created++;
      perUser.set(c.user_id, (perUser.get(c.user_id) ?? 0) + 1);
    }

    for (const w of watched) {
      if ((perUser.get(w.userId) ?? 0) >= MAX_ALERTS_PER_RUN) continue;
      const price = prices[w.priceKey] ?? null;
      if (price == null || new Decimal(w.amount).mul(price).lt(MIN_VALUE_USD)) continue;

      const { rows } = await this.db.query<{ baseline_price: string | null; baseline_at: Date | null; last_level: Level | null }>(
        "SELECT baseline_price::text, baseline_at, last_level FROM alert_state WHERE user_id = $1 AND token_address = $2",
        [w.userId, w.address],
      );
      const st = rows[0];
      const messages: { kind: "price_move" | "risk_worse"; body: string }[] = [];

      // Price move within the window, measured from the baseline.
      const fresh = st?.baseline_price != null && st.baseline_at && now.getTime() - st.baseline_at.getTime() <= MOVE_WINDOW_MS;
      const baseline = fresh ? { price: st!.baseline_price!, at: st!.baseline_at! } : null;
      const move = priceMove(baseline, price, w.movePct);
      if (move && baseline) {
        messages.push({ kind: "price_move", body: priceMoveMessage({ symbol: w.symbol, pct: move, from: baseline.price, to: price, since: baseline.at, now, amount: w.amount }) });
      }
      const resetBaseline = !baseline || !!move;

      // Risk getting worse. Native SOL has no token risk to watch.
      let level: Level | null = st?.last_level ?? null;
      if (w.priceKey !== KNOWN_TOKENS.SOL) {
        const risk = tokenRisk({ address: w.priceKey, symbol: w.symbol, name: w.name, info: info.get(w.priceKey) ?? null,
          totalReserveUsd: reserves[w.priceKey] ?? null, priceUsd: price, priceFetchedAt: now, now });
        if (risk.level !== "not_checked") {
          if (riskWorse(level, risk.level)) {
            messages.push({ kind: "risk_worse", body: riskWorseMessage({ symbol: w.symbol, from: level!, to: risk.level, reasons: risk.reasons }) });
          }
          level = risk.level;
        }
      }

      await this.db.query(
        `INSERT INTO alert_state (user_id, token_address, baseline_price, baseline_at, last_level) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (user_id, token_address) DO UPDATE SET baseline_price = EXCLUDED.baseline_price,
           baseline_at = EXCLUDED.baseline_at, last_level = EXCLUDED.last_level`,
        [w.userId, w.address, resetBaseline ? price : st!.baseline_price, resetBaseline ? now : st!.baseline_at, level],
      );

      for (const m of messages) {
        await this.deliver(w.userId, w.address, m.kind, m.body);
        created++;
        perUser.set(w.userId, (perUser.get(w.userId) ?? 0) + 1);
      }
    }
    created += await this.checkSales(holdings, prices, now, perUser);
    if (created) this.log.info({ created }, "alerts sent");
    return created;
  }

  // Share each mint across users, rotating the queue to bound background usage.
  private previousMint = "";
  private previousEvm = "";
  developer?: (mint: string) => Promise<string | null>;

  private async checkSales(watched: Watched[], prices: Record<string, string | null>, now: Date, counts: Map<number, number>) {
    const holdings = watched.filter(w => w.address !== NATIVE_SOL && Number(w.amount) > 0 && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(w.address));
    const mints = [...new Set(holdings.map(w => w.address))].sort();
    const start = Math.max(0, mints.findIndex(m => m > this.previousMint));
    const queue = [...mints.slice(start), ...mints.slice(0, start)].slice(0, 4);
    const evm = [...new Set(watched.filter(w=>Number(w.amount)>0 && splitKey(w.address)).map(w=>w.address))].sort();
    const next = evm.find(key=>key>this.previousEvm) ?? evm[0];
    if(next)queue.push(next);
    let created = 0;
    for (const mint of queue) {
      const asset = splitKey(mint);
      if(asset)this.previousEvm=mint;
      else this.previousMint=mint;
      const people = watched.filter(w => w.address === mint);
      const report = asset ? await evmSales(asset.network, asset.address) : null;
      if(asset && (!report || (!report.creator && !report.holders))) continue;
      const sample = asset ? null : await recentSales(this.cg, mint, this.developer?.(mint) ?? Promise.resolve(null), now.getTime(), this.db)
        .catch(() => null);
      if(sample) await observe(this.db, mint, sample, prices[mint]);
      else if(!report)continue;
      for (const w of people) {
        if ((counts.get(w.userId) ?? 0) >= MAX_ALERTS_PER_RUN) continue;
        const args = [w.userId, mint, now];
        const { rows } = await this.db.query<{checked_at: Date}>(
          `SELECT checked_at FROM sale_watch WHERE user_id=$1 AND token_address=$2`, args.slice(0, 2));
        const since = Math.max(rows[0]?.checked_at.getTime() ?? now.getTime(), now.getTime() - 3600000);
        const sales = (sample?.matches ?? report!.matches.map(m=>({...m,previousRank:false,usd:null}))).filter(m => m.at > since);
        await this.db.query(
          `INSERT INTO sale_watch(user_id,token_address,checked_at) VALUES ($1,$2,$3)
           ON CONFLICT(user_id,token_address) DO UPDATE SET checked_at=GREATEST(sale_watch.checked_at,EXCLUDED.checked_at)`, args);
        if (!sales.length) continue;
        // One message per holding per hour, even across overlapping deployments.
        const claim = await this.db.query(
          `UPDATE sale_watch SET notified_at=$3 WHERE user_id=$1 AND token_address=$2
           AND (notified_at IS NULL OR notified_at <= $3::timestamptz - interval '1 hour')
           AND EXISTS (SELECT 1 FROM alert_settings WHERE user_id=$1 AND enabled) RETURNING user_id`, args);
        if (!claim.rowCount) continue;
        const example = sales.find(m => m.developer) ?? sales[0]!;
        const who = example.developer ? "Developer wallet" : (example.previousRank ? "Previously ranked holder #" : "Current holder #") + example.rank;
        const amount = example.usd ? " worth $" + example.usd.toLocaleString("en-US", {maximumFractionDigits: 2}) : "";
        const body = asset ? "Maces alert: " + (example.developer ? "The contract creator" : "Current holder #" + example.rank) +
          " sent a transaction that included a sale of " + w.symbol + " on " + CHAIN_NAME[asset.network] +
          " at " + new Date(example.at).toISOString().slice(11,16) + " UTC. Sampled by GeckoTerminal and GoPlus." :
          "Maces alert: " + who + " sold " + w.symbol + amount + " at " +
          new Date(example.at).toISOString().slice(11,16) + " UTC. " + sales.length + (sales.length === 1 ? " matching sale" : " matching sales") + " in the sample." +
          (sample!.sellersInMinute > 1 ? " " + sample!.sellersInMinute + " tracked wallets sold within one minute in the 24h sample." : "") +
          " " + credit() + ".";
        await this.deliver(w.userId, mint, "holder_sale", body);
        created++;
        counts.set(w.userId, (counts.get(w.userId) ?? 0) + 1);
      }
    }
    return created;
  }


  async deliver(userId: number, token: string, kind: "price_move" | "risk_worse" | "price_target" | "call_drawdown" | "coin_move" | "holder_sale", body: string): Promise<void> {
    let delivery: "queued" | "dropped" | "not_linked" = "not_linked";
    // WhatsApp first; someone who only linked Telegram gets it in their Telegram Saved Messages.
    const wa = this.wa?.status(userId);
    const tg = this.tg?.status(userId);
    try {
      const quiet = (await this.db.query<{ on: boolean }>("SELECT alert_to_chat AS on FROM users WHERE id = $1", [userId])).rows[0]?.on === false;
      if (quiet) delivery = "not_linked";
      else if (this.wa && wa?.me?.pn) delivery = await this.wa.sendText(userId, wa.me.pn, body, "alert");
      else if (this.tg && tg?.me?.pn) delivery = await this.tg.sendText(userId, tg.me.pn, body, "alert");
    } catch (err) {
      this.log.warn({ err: String(err), userId }, "alert not sent");
    }
    await this.db.query("INSERT INTO alerts (user_id, token_address, kind, body, delivery) VALUES ($1,$2,$3,$4,$5)", [userId, token, kind, body, delivery]);
    pushTo([userId], "alerts", { title: "Maces alert", body: body.length > 180 ? body.slice(0, 179) + "…" : body, tag: `a${token}`, url: "/?alert=" + encodeURIComponent(token) });
  }

  // ---- Price levels ----

  async addTarget(userId: number, t: { tokenAddress: string; symbol: string | null; direction: "below" | "above"; targetUsd: string; conversationId: number | null; priceNowUsd: string | null }) {
    const { rows: n } = await this.db.query<{ n: string }>(
      "SELECT count(*) AS n FROM price_targets WHERE user_id = $1 AND crossed_at IS NULL AND cleared_at IS NULL",
      [userId],
    );
    if (Number(n[0]?.n ?? 0) >= MAX_ACTIVE_TARGETS) throw new TargetLimitError(`You can have ${MAX_ACTIVE_TARGETS} price alerts at a time. Clear one first.`);
    const { rows } = await this.db.query<{ id: number }>(
      `INSERT INTO price_targets (user_id, conversation_id, token_address, symbol, direction, target_usd, price_at_set_usd, network)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id::int AS id`,
      [userId, t.conversationId, t.tokenAddress, t.symbol, t.direction, t.targetUsd, t.priceNowUsd, splitKey(t.tokenAddress)?.network ?? "solana"],
    );
    return rows[0]!.id;
  }

  async clearTarget(userId: number, id: number): Promise<boolean> {
    const r = await this.db.query("UPDATE price_targets SET cleared_at = now() WHERE id = $1 AND user_id = $2 AND cleared_at IS NULL", [id, userId]);
    return (r.rowCount ?? 0) > 0;
  }

  /** The viewer's own levels, plus levels others shared with this chat. Cleared ones are left out. */
  async targetsFor(userId: number, conversationId: number | null) {
    const { rows } = await this.db.query(
      `SELECT t.id::int AS id, t.user_id::int AS user_id, t.conversation_id::int AS conversation_id, t.token_address, t.symbol,
              t.direction, t.target_usd::text AS target_usd, t.created_at, t.crossed_at, t.crossed_price_usd::text AS crossed_price_usd,
              u.display_name
       FROM price_targets t JOIN users u ON u.id = t.user_id
       WHERE t.cleared_at IS NULL AND (t.user_id = $1 OR ($2::bigint IS NOT NULL AND t.conversation_id = $2))
       ORDER BY t.crossed_at DESC NULLS FIRST, t.created_at DESC LIMIT 20`,
      [userId, conversationId],
    );
    return rows.map((r) => ({
      id: r.id as number,
      isYours: r.user_id === userId,
      setBy: r.user_id === userId ? null : (r.display_name as string | null),
      shared: r.conversation_id != null,
      conversationId: r.conversation_id as number | null,
      tokenAddress: r.token_address as string,
      symbol: r.symbol as string | null,
      direction: r.direction as "below" | "above",
      targetUsd: r.target_usd as string,
      createdAt: r.created_at as Date,
      crossedAt: r.crossed_at as Date | null,
      crossedPriceUsd: r.crossed_price_usd as string | null,
    }));
  }

  /** Coins waiting for their move: pinned coins for every follower who has not muted or removed them, and own coins. */
  /** Prices for coins on other chains, kept as "base:0x…". A chain that doesn't answer is skipped until the next check. */
  async chainPrices(keys: string[]): Promise<Record<string, string | null>> {
    const by = new Map<keyof typeof CG_ID, string[]>(), out: Record<string, string | null> = {};
    for (const k of new Set(keys)) { const s = splitKey(k); if (s) by.set(s.network, [...(by.get(s.network) ?? []), s.address]); }
    await Promise.all([...by].map(async ([n, list]) => {
      const r = await this.cg.tokenPrices(list, CG_ID[n]).catch(() => null);
      for (const a of list) out[`${n}:${a}`] = r?.prices[a] ?? null;
    }));
    return out;
  }

  private async coinsToWatch() {
    const { rows } = await this.db.query<{ user_id: number; call_id: number | null; coin_id: number | null; token_address: string; symbol: string | null;
      base: string; move_pct: string; direction: string | null; caller: string | null; title: string | null }>(
      `SELECT * FROM (
         SELECT f.user_id::int AS user_id, c.id::int AS call_id, NULL::int AS coin_id, c.token_address, c.symbol, c.price_at_call_usd::text AS base,
                COALESCE(p.move_pct, (SELECT alert_move_pct FROM users WHERE id = f.user_id), $1)::text AS move_pct, c.direction,
                COALESCE(contact_name(f.user_id, c.caller_pn, c.caller_lid), c.caller_name) AS caller, v.title
         FROM calls c JOIN follows f ON f.conversation_id = c.conversation_id JOIN conversations v ON v.id = c.conversation_id
         LEFT JOIN call_alert_prefs p ON p.user_id = f.user_id AND p.call_id = c.id
         WHERE c.unpinned_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > now()) AND c.price_at_call_usd > 0
           AND (p.user_id IS NULL OR (NOT p.muted AND p.removed_at IS NULL AND p.fired_at IS NULL))
         ORDER BY c.called_at DESC LIMIT 3000) pins
       UNION ALL
       SELECT user_id::int, NULL, id::int, token_address, symbol, base_price_usd::text, move_pct::text, NULL, NULL, NULL
       FROM coin_alerts WHERE removed_at IS NULL AND fired_at IS NULL`,
      [DEFAULT_MOVE_PCT],
    );
    return rows;
  }

  // ---- Price alerts as a list of coins ----

  /** Your price alert coins: pins in this chat (or every followed chat), coins you added, and old price levels. */
  async coinList(userId: number, conversationId: number | null) {
    const pins = await this.db.query(
      `SELECT c.id::int AS call_id, c.conversation_id::int AS conversation_id, c.token_address, c.symbol, c.direction, c.price_at_call_usd::text AS base,
              COALESCE(p.move_pct, (SELECT alert_move_pct FROM users WHERE id = $1), $3)::text AS move_pct, COALESCE(p.muted, false) AS muted, p.fired_at, p.fired_price_usd::text AS fired_price,
              COALESCE(contact_name($1, c.caller_pn, c.caller_lid), c.caller_name) AS caller, c.pinned_by = $1 AS mine, c.called_at
       FROM calls c JOIN follows f ON f.conversation_id = c.conversation_id AND f.user_id = $1
       LEFT JOIN call_alert_prefs p ON p.user_id = $1 AND p.call_id = c.id
       WHERE c.unpinned_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > now()) AND c.price_at_call_usd > 0
         AND p.removed_at IS NULL AND ($2::bigint IS NULL OR c.conversation_id = $2)
       ORDER BY c.called_at DESC LIMIT 50`,
      [userId, conversationId, DEFAULT_MOVE_PCT],
    );
    const own = await this.db.query(
      `SELECT id::int AS id, token_address, symbol, base_price_usd::text AS base, move_pct::text AS move_pct, fired_at, fired_price_usd::text AS fired_price, created_at
       FROM coin_alerts WHERE user_id = $1 AND removed_at IS NULL ORDER BY created_at DESC`,
      [userId],
    );
    return {
      pins: pins.rows.map((r) => ({ callId: r.call_id as number, tokenAddress: r.token_address as string, symbol: r.symbol as string | null,
        direction: r.direction as CallDirection | null, caller: r.caller as string | null, mine: !!r.mine, baseUsd: r.base as string,
        movePct: r.move_pct as string, muted: !!r.muted, firedAt: r.fired_at as Date | null, firedPriceUsd: r.fired_price as string | null, since: r.called_at as Date })),
      own: own.rows.map((r) => ({ id: r.id as number, tokenAddress: r.token_address as string, symbol: r.symbol as string | null, baseUsd: r.base as string,
        movePct: r.move_pct as string, firedAt: r.fired_at as Date | null, firedPriceUsd: r.fired_price as string | null, since: r.created_at as Date })),
    };
  }

  /** Change your copy of a pinned coin: its %, muted, or removed from your list. Only for chats you follow. */
  async setPinPref(userId: number, callId: number, patch: { movePct?: number; muted?: boolean; removed?: boolean }): Promise<boolean> {
    const ok = await this.db.query("SELECT 1 FROM calls c JOIN follows f ON f.conversation_id = c.conversation_id AND f.user_id = $1 WHERE c.id = $2", [userId, callId]);
    if (!ok.rowCount) return false;
    await this.db.query(
      `INSERT INTO call_alert_prefs (user_id, call_id, move_pct, muted, removed_at) VALUES ($1, $2, $3, COALESCE($4, false), CASE WHEN $5 THEN now() END)
       ON CONFLICT (user_id, call_id) DO UPDATE SET
         move_pct = COALESCE($3, call_alert_prefs.move_pct),
         muted = COALESCE($4, call_alert_prefs.muted),
         removed_at = CASE WHEN $5 IS NULL THEN call_alert_prefs.removed_at WHEN $5 THEN now() END,
         -- a new % starts watching again
         fired_at = CASE WHEN $3 IS NOT NULL AND $3 IS DISTINCT FROM call_alert_prefs.move_pct THEN NULL ELSE call_alert_prefs.fired_at END,
         fired_price_usd = CASE WHEN $3 IS NOT NULL AND $3 IS DISTINCT FROM call_alert_prefs.move_pct THEN NULL ELSE call_alert_prefs.fired_price_usd END`,
      [userId, callId, patch.movePct ?? null, patch.muted ?? null, patch.removed ?? null],
    );
    return true;
  }

  /** Add a coin yourself. Pinned coins never count toward the limit. */
  async addCoin(userId: number, c: { tokenAddress: string; symbol: string | null; priceNowUsd: string; movePct: number }): Promise<number> {
    const n = await this.db.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM coin_alerts WHERE user_id = $1 AND removed_at IS NULL)
            + (SELECT count(*) FROM price_targets WHERE user_id = $1 AND crossed_at IS NULL AND cleared_at IS NULL) AS n`, [userId]);
    if (Number(n.rows[0]?.n ?? 0) >= MAX_ACTIVE_TARGETS) throw new TargetLimitError(`You can add ${MAX_ACTIVE_TARGETS} coins yourself. Remove one first. Pinned coins don't count.`);
    const dup = await this.db.query<{ id: number }>("SELECT id::int AS id FROM coin_alerts WHERE user_id = $1 AND token_address = $2 AND removed_at IS NULL", [userId, c.tokenAddress]);
    if (dup.rows[0]) {
      await this.db.query("UPDATE coin_alerts SET move_pct = $2, base_price_usd = $3, fired_at = NULL, fired_price_usd = NULL WHERE id = $1", [dup.rows[0].id, c.movePct, c.priceNowUsd]);
      return dup.rows[0].id;
    }
    const r = await this.db.query<{ id: number }>(
      "INSERT INTO coin_alerts (user_id, token_address, symbol, base_price_usd, move_pct) VALUES ($1,$2,$3,$4,$5) RETURNING id::int AS id",
      [userId, c.tokenAddress, c.symbol, c.priceNowUsd, c.movePct]);
    return r.rows[0]!.id;
  }

  async updateCoin(userId: number, id: number, movePct: number): Promise<boolean> {
    const r = await this.db.query(
      `UPDATE coin_alerts SET move_pct = $3,
         fired_at = CASE WHEN move_pct <> $3 THEN NULL ELSE fired_at END, fired_price_usd = CASE WHEN move_pct <> $3 THEN NULL ELSE fired_price_usd END
       WHERE id = $1 AND user_id = $2 AND removed_at IS NULL`, [id, userId, movePct]);
    return (r.rowCount ?? 0) > 0;
  }

  async removeCoin(userId: number, id: number): Promise<boolean> {
    const r = await this.db.query("UPDATE coin_alerts SET removed_at = now() WHERE id = $1 AND user_id = $2 AND removed_at IS NULL", [id, userId]);
    return (r.rowCount ?? 0) > 0;
  }

  /** Unpinned and expired calls in this chat from the last 30 days, until you clear them. */
  async history(userId: number, conversationId: number) {
    const { rows } = await this.db.query(
      `SELECT c.id::int AS call_id, c.token_address, c.symbol, c.direction, c.price_at_call_usd::text AS base, c.price_at_unpin_usd::text AS end_price,
              COALESCE(c.unpinned_at, c.expires_at) AS ended_at, c.called_at, c.unpinned_at IS NOT NULL AS unpinned,
              COALESCE(contact_name($1, c.caller_pn, c.caller_lid), c.caller_name) AS caller, c.pinned_by = $1 AS mine
       FROM calls c JOIN follows f ON f.conversation_id = c.conversation_id AND f.user_id = $1
       LEFT JOIN call_alert_prefs p ON p.user_id = $1 AND p.call_id = c.id
       WHERE c.conversation_id = $2 AND c.price_at_call_usd > 0 AND c.called_at > now() - ($3 || ' days')::interval
         AND (c.unpinned_at IS NOT NULL OR c.expires_at <= now()) AND p.history_hidden_at IS NULL
       ORDER BY COALESCE(c.unpinned_at, c.expires_at) DESC LIMIT 50`,
      [userId, conversationId, String(HISTORY_DAYS)],
    );
    return rows.map((r) => ({ callId: r.call_id as number, tokenAddress: r.token_address as string, symbol: r.symbol as string | null,
      direction: r.direction as CallDirection | null, caller: r.caller as string | null, mine: !!r.mine, baseUsd: r.base as string,
      endPriceUsd: r.end_price as string | null, unpinned: !!r.unpinned, endedAt: r.ended_at as Date, calledAt: r.called_at as Date }));
  }

  /** Hide calls from your History: one, or all of this chat's. */
  async hideHistory(userId: number, conversationId: number, callId: number | null): Promise<number> {
    const r = await this.db.query(
      `INSERT INTO call_alert_prefs (user_id, call_id, history_hidden_at)
       SELECT $1, c.id, now() FROM calls c JOIN follows f ON f.conversation_id = c.conversation_id AND f.user_id = $1
       WHERE c.conversation_id = $2 AND ($3::bigint IS NULL OR c.id = $3) AND (c.unpinned_at IS NOT NULL OR c.expires_at <= now())
       ON CONFLICT (user_id, call_id) DO UPDATE SET history_hidden_at = now()`,
      [userId, conversationId, callId]);
    return r.rowCount ?? 0;
  }

  /** Live calls not yet alerted for a big loss, with who made them (when they are on Maces). */
  private async callsToWatch() {
    const { rows } = await this.db.query<{ id: number; conversation_id: number; token_address: string; symbol: string | null; direction: string | null; price: string; user_id: number | null; title: string | null }>(
      `SELECT c.id::int AS id, c.conversation_id::int AS conversation_id, c.token_address, c.symbol, c.direction, c.price_at_call_usd::text AS price,
              COALESCE(c.pinned_by, ci.user_id)::int AS user_id, v.title
       FROM calls c JOIN conversations v ON v.id = c.conversation_id
       LEFT JOIN LATERAL (SELECT user_id FROM chat_identities i WHERE TRUE
         AND ((i.pn_jid IS NOT NULL AND i.pn_jid = c.caller_pn) OR (i.lid_jid IS NOT NULL AND i.lid_jid = c.caller_lid)) LIMIT 1) ci ON true
       WHERE c.unpinned_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > now())
         AND c.drawdown_alerted_at IS NULL AND c.price_at_call_usd > 0
       ORDER BY c.called_at DESC LIMIT 500`,
    );
    return rows;
  }

  private async activeTargets() {
    const { rows } = await this.db.query<{ id: number; user_id: number; token_address: string; symbol: string | null; direction: "below" | "above"; target_usd: string }>(
      `SELECT id::int AS id, user_id::int AS user_id, token_address, symbol, direction, target_usd::text AS target_usd
       FROM price_targets WHERE crossed_at IS NULL AND cleared_at IS NULL ORDER BY id LIMIT 500`,
    );
    return rows;
  }

  /** Holdings from each opted-in person's latest balance snapshot (no extra CoinGecko calls). */
  private async watchedHoldings(): Promise<Watched[]> {
    const { rows } = await this.db.query<{ user_id: number; move_pct: string; payload: any }>(
      `SELECT s.user_id::int AS user_id, s.move_pct::text AS move_pct, snap.payload
       FROM alert_settings s
       JOIN wallets w ON w.user_id = s.user_id AND w.enabled
       JOIN LATERAL (SELECT payload FROM wallet_snapshots ws WHERE ws.wallet_id = w.id AND ws.kind = 'balances'
                     ORDER BY fetched_at DESC LIMIT 1) snap ON true
       WHERE s.enabled`,
    );
    const out: Watched[] = [];
    const seen = new Set<string>();
    for (const r of rows) {
      const balances = (r.payload?.data?.attributes?.balances ?? []) as CgBalance[];
      for (const b of balances) {
        if (isLikelySpam(b)) continue;
        const asset = splitKey(b.address);
        if (asset && (!chainOn() || asset.network === "hyperevm" || asset.address === NATIVE)) continue;
        if (seen.has(r.user_id + ":" + b.address)) continue;
        seen.add(r.user_id + ":" + b.address);
        out.push({
          userId: r.user_id,
          movePct: r.move_pct,
          address: b.address,
          priceKey: b.address === NATIVE_SOL ? KNOWN_TOKENS.SOL! : b.address,
          symbol: cleanTokenText(b.symbol, 16) || "token",
          name: cleanTokenText(b.name, 48),
          amount: b.balance,
        });
      }
    }
    return out;
  }

  private async latestInfo(addresses: string[]): Promise<Map<string, CgTokenInfo>> {
    const { rows } = await this.db.query<{ token_address: string; payload: CgTokenInfo }>(
      `SELECT DISTINCT ON (token_address) token_address, payload FROM risk_snapshots
       WHERE network = 'solana' AND token_address = ANY($1) ORDER BY token_address, fetched_at DESC`,
      [addresses],
    );
    return new Map(rows.map((r) => [r.token_address, r.payload]));
  }
}
