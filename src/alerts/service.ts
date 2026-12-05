import { Decimal } from "decimal.js";
import type { CoinGecko } from "../coingecko/client.js";
import type { CgBalance, CgTokenInfo } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { BudgetError } from "../lib/usage.js";
import { isLikelySpam } from "../portfolio/engine.js";
import { cleanTokenText, KNOWN_TOKENS, NATIVE_SOL, tokenRisk, type Level } from "../risk/rules.js";
import type { WalletSync } from "../trades/sync.js";
import type { WhatsAppManager } from "../whatsapp/manager.js";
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
 * WhatsApp ("Message yourself"), through the same slow, capped send queue as everything else.
 */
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
    const watched = await this.watchedHoldings();
    if (!watched.length) return 0;
    const keys = [...new Set(watched.map((w) => w.priceKey))];
    const { prices, reserves } = await this.cg.tokenPrices(keys);
    await this.sync.ensureRisk(keys.filter((k) => k !== KNOWN_TOKENS.SOL), "solana", true);
    const info = await this.latestInfo(keys);
    const now = this.now();

    let created = 0;
    const perUser = new Map<number, number>();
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
    if (created) this.log.info({ created }, "alerts sent");
    return created;
  }

  private async deliver(userId: number, token: string, kind: "price_move" | "risk_worse", body: string): Promise<void> {
    let delivery: "queued" | "dropped" | "not_linked" = "not_linked";
    const me = this.wa?.status(userId).me;
    if (this.wa && me?.pn) {
      try {
        delivery = await this.wa.sendText(userId, me.pn, body, "alert");
      } catch (err) {
        this.log.warn({ err: String(err), userId }, "alert not sent");
      }
    }
    await this.db.query("INSERT INTO alerts (user_id, token_address, kind, body, delivery) VALUES ($1,$2,$3,$4,$5)", [userId, token, kind, body, delivery]);
  }

  /** Holdings from each opted-in person's latest balance snapshot (no extra CoinGecko calls). */
  private async watchedHoldings(): Promise<Watched[]> {
    const { rows } = await this.db.query<{ user_id: number; move_pct: string; payload: any }>(
      `SELECT s.user_id::int AS user_id, s.move_pct::text AS move_pct, snap.payload
       FROM alert_settings s
       JOIN LATERAL (SELECT id FROM wallets w WHERE w.user_id = s.user_id ORDER BY id LIMIT 1) w ON true
       JOIN LATERAL (SELECT payload FROM wallet_snapshots ws WHERE ws.wallet_id = w.id AND ws.kind = 'balances'
                     ORDER BY fetched_at DESC LIMIT 1) snap ON true
       WHERE s.enabled`,
    );
    const out: Watched[] = [];
    for (const r of rows) {
      const balances = (r.payload?.data?.attributes?.balances ?? []) as CgBalance[];
      for (const b of balances) {
        if (isLikelySpam(b)) continue;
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
