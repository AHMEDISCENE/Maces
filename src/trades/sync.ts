import { EventEmitter } from "node:events";
import type { CoinGecko } from "../coingecko/client.js";
import type { CgBalance, CgPnlTokenStat, CgTokenInfo, CgTrade } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { buildPortfolio, isLikelySpam, type PortfolioView } from "../portfolio/engine.js";
import { NATIVE_SOL } from "../risk/rules.js";

const RISK_TTL_MS = 30 * 60_000;
/** When Helius reports a transaction, CoinGecko usually lists the trade within about 15 seconds. */
export const TX_POLL_DELAYS_MS = [5_000, 10_000, 15_000, 30_000];

export interface WalletRef {
  id: number;
  address: string;
  network: string;
}

export interface NewTradeEvent {
  walletId: number;
  trade: CgTrade;
}

type Logger = { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void };

export class WalletSync extends EventEmitter {
  /** One sync at a time per wallet; a new signal during a sync just queues one more pass. */
  private running = new Map<number, Promise<void>>();

  constructor(
    private readonly db: Db,
    private readonly cg: CoinGecko,
    private readonly log: Logger,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    super();
  }

  /** Fetch new trades since the last one stored. Returns trades that were not stored before. */
  async syncTrades(w: WalletRef): Promise<CgTrade[]> {
    const { rows } = await this.db.query<{ last: Date | null }>(
      "SELECT max(block_time) AS last FROM trades WHERE wallet_id = $1",
      [w.id],
    );
    const last = rows[0]?.last ?? null;
    const iso = (d: Date) => d.toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM
    // First sync: CoinGecko's default window (last 7 days). Later: from 2 minutes before the last trade.
    const range = last ? { from: iso(new Date(last.getTime() - 120_000)), to: iso(new Date(Date.now() + 120_000)) } : {};

    const fresh: CgTrade[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const res = await this.cg.walletTrades(w.address, { network: w.network, ...range, cursor });
      for (const t of res.data) {
        const a = t.attributes;
        const ins = await this.db.query(
          `INSERT INTO trades (id, wallet_id, network, tx_hash, block_number, block_time, pool_address, pool_dex, kind,
             from_token, to_token, from_amount, to_amount, price_from_usd, price_to_usd, volume_usd, is_anomalous)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
           ON CONFLICT (id) DO NOTHING`,
          [t.id, w.id, w.network, a.tx_hash, a.block_number, a.block_timestamp, a.pool_address, a.pool_dex, a.kind,
           a.from_token_address, a.to_token_address, a.from_token_amount, a.to_token_amount,
           a.price_from_in_usd, a.price_to_in_usd, a.volume_in_usd, a.is_anomalous],
        );
        if (ins.rowCount) fresh.push(t);
      }
      cursor = res.meta?.next_cursor ?? undefined;
      if (!cursor || res.data.length === 0) break;
    }
    return fresh;
  }

  /** Balances and PnL, stored raw so every number can be traced back to CoinGecko. */
  async refreshSnapshots(w: WalletRef): Promise<void> {
    const [balances, pnl] = await Promise.all([this.cg.walletBalances(w.address, w.network), this.cg.walletPnl(w.address, w.network)]);
    await this.db.query("INSERT INTO wallet_snapshots (wallet_id, kind, payload) VALUES ($1, 'balances', $2), ($1, 'pnl', $3)", [
      w.id,
      JSON.stringify(balances),
      JSON.stringify(pnl),
    ]);
    const list = balances.data.attributes.balances;
    for (const b of list) {
      await this.db.query(
        "INSERT INTO price_snapshots (network, token_address, price_usd, total_reserve_usd, source) VALUES ($1,$2,$3,$4,'wallet_balances')",
        [b.network, b.address, b.price_usd, b.total_reserve_in_usd],
      );
    }
    await this.ensureRisk(list.filter((b) => b.address !== NATIVE_SOL && !isLikelySpam(b)).map((b) => b.address), w.network);
    await this.db.query("UPDATE wallets SET last_synced_at = now() WHERE id = $1", [w.id]);
  }

  /** Token info is cached for 30 minutes per token, and never fetched for spam (saves credits). */
  async ensureRisk(addresses: string[], network = "solana"): Promise<void> {
    for (const address of new Set(addresses)) {
      const { rows } = await this.db.query<{ fetched_at: Date }>(
        "SELECT fetched_at FROM risk_snapshots WHERE network=$1 AND token_address=$2 ORDER BY fetched_at DESC LIMIT 1",
        [network, address],
      );
      if (rows[0] && Date.now() - rows[0].fetched_at.getTime() < RISK_TTL_MS) continue;
      try {
        const info = (await this.cg.tokenInfo(address, network)).data.attributes;
        await this.db.query(
          `INSERT INTO risk_snapshots (network, token_address, is_honeypot, mint_authority, freeze_authority, top10_holders_pct, gt_score, payload)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [network, address, info.is_honeypot, info.mint_authority, info.freeze_authority,
           info.holders?.distribution_percentage?.top_10 ?? null, info.gt_score, JSON.stringify(info)],
        );
      } catch (err) {
        // A missing token info is shown as "not checked", never as safe.
        this.log.warn({ err: String(err), address }, "token info unavailable");
      }
    }
  }

  /**
   * The wallet's portfolio. `exclude` removes tokens BEFORE the maths, so hidden tokens leave no
   * trace in totals, PnL or concentration that a friend could use to work them out.
   */
  async portfolio(w: WalletRef, opts: { exclude?: Set<string> } = {}): Promise<PortfolioView | null> {
    const snap = await this.db.query<{ kind: string; payload: any; fetched_at: Date }>(
      `SELECT DISTINCT ON (kind) kind, payload, fetched_at FROM wallet_snapshots
       WHERE wallet_id = $1 ORDER BY kind, fetched_at DESC`,
      [w.id],
    );
    const bal = snap.rows.find((r) => r.kind === "balances");
    const pnl = snap.rows.find((r) => r.kind === "pnl");
    if (!bal) return null;
    const ex = opts.exclude ?? new Set<string>();
    const balances: CgBalance[] = (bal.payload.data.attributes.balances as CgBalance[]).filter((b) => !ex.has(b.address));
    const stats: CgPnlTokenStat[] = ((pnl?.payload.data.attributes.token_stats ?? []) as CgPnlTokenStat[]).filter((t) => !ex.has(t.address));
    const risk = await this.db.query<{ token_address: string; payload: CgTokenInfo }>(
      `SELECT DISTINCT ON (token_address) token_address, payload FROM risk_snapshots
       WHERE network = $1 AND token_address = ANY($2) ORDER BY token_address, fetched_at DESC`,
      [w.network, balances.map((b) => b.address)],
    );
    return buildPortfolio({
      walletAddress: w.address,
      balances,
      pnl: stats,
      tokenInfo: new Map(risk.rows.map((r) => [r.token_address, r.payload])),
      fetchedAt: bal.fetched_at,
    });
  }

  /** Full refresh: trades, then balances, PnL and risk. */
  async syncNow(w: WalletRef): Promise<CgTrade[]> {
    const fresh = await this.syncTrades(w);
    await this.refreshSnapshots(w);
    for (const trade of fresh) this.emit("trade", { walletId: w.id, trade } satisfies NewTradeEvent);
    return fresh;
  }

  /**
   * Called when Helius reports a transaction for a linked wallet. Polls CoinGecko until the
   * transaction shows up as a trade (or gives up: transfers and staking are not trades),
   * then refreshes the portfolio either way.
   */
  onChainActivity(w: WalletRef, signature: string | null): Promise<void> {
    const prev = this.running.get(w.id) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        let fresh: CgTrade[] = [];
        for (const delay of TX_POLL_DELAYS_MS) {
          await this.sleep(delay);
          fresh = fresh.concat(await this.syncTrades(w));
          if (!signature || fresh.some((t) => t.attributes.tx_hash === signature)) break;
        }
        await this.refreshSnapshots(w);
        for (const trade of fresh) this.emit("trade", { walletId: w.id, trade } satisfies NewTradeEvent);
        this.log.info({ walletId: w.id, newTrades: fresh.length }, "wallet synced after on-chain activity");
      })
      .catch((err) => this.log.error({ err: String(err), walletId: w.id }, "wallet sync failed"))
      .finally(() => {
        if (this.running.get(w.id) === next) this.running.delete(w.id);
      });
    this.running.set(w.id, next);
    return next;
  }
}
