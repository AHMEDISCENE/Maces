import { BudgetError } from "../lib/usage.js";
import { EventEmitter } from "node:events";
import type { CoinGecko } from "../coingecko/client.js";
import type { CgBalance, CgPnlTokenStat, CgTrade } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { mergeStats, statsFromTrades, type TradeRow } from "../portfolio/costbasis.js";
import { buildPortfolio, isLikelySpam, type PortfolioView } from "../portfolio/engine.js";
import { CONCENTRATION_EXEMPT, NATIVE_SOL } from "../risk/rules.js";
import { riskInfo } from "../risk/coins.js";
import { NATIVE, splitKey } from "../evm/chain.js";
import type { EvmBalances, EvmWallets } from "../evm/wallets.js";
import { CG_ID, TRADE_NETWORKS, type Network } from "../market/networks.js";
import type { HeliusApi } from "./helius-api.js";
import { swapFromEnhancedTx } from "./onchain.js";
import { priceSwap } from "./pricing.js";

const RISK_TTL_MS = 30 * 60_000;
/** When Helius reports a transaction, CoinGecko usually lists the trade within about 15 seconds. */
import { combineBalances, combineStats } from "../portfolio/combine.js";
export const TX_POLL_DELAYS_MS = [5_000, 10_000, 15_000, 30_000];
/** History backfill reads at most this many past transactions per wallet (100 per page). */
export const BACKFILL_MAX_PAGES = 10;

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
  /** Background price refreshes: one in flight per wallet, and at most one try every 15 minutes. */
  private staleTries = new Map<number, { at: number; p: Promise<void> }>();
  /** Per wallet, the pass that is queued but not started yet. */
  private waiting = new Map<number, { items: { signature: string | null; tx: unknown }[]; done: Promise<void> }>();

  constructor(
    private readonly db: Db,
    private readonly cg: CoinGecko,
    private readonly log: Logger,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    super();
    this.bg = cg.background();
  }

  /** The same CoinGecko client with its calls marked as background work (history backfill). */
  private readonly bg: CoinGecko;

  /** Fetch new trades since the last one stored. Returns trades that were not stored before. */
  async syncTrades(w: WalletRef): Promise<CgTrade[]> {
    if (w.network === "evm") return []; // no free service lists these; swaps made in Maces are recorded as they finish
    const { rows } = await this.db.query<{ last: Date | null }>(
      "SELECT max(block_time) AS last FROM trades WHERE wallet_id = $1 AND source = 'coingecko'",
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
        if (ins.rowCount) {
          fresh.push(t);
          // CoinGecko now lists a swap Maces had read from the transaction: CoinGecko's record wins.
          await this.db.query("DELETE FROM trades WHERE wallet_id = $1 AND tx_hash = $2 AND source = 'maces'", [w.id, a.tx_hash]);
        }
      }
      cursor = res.meta?.next_cursor ?? undefined;
      if (!cursor || res.data.length === 0) break;
    }
    if (!this.cg.listsTrades) fresh.push(...(await this.readRecent(w)));
    return fresh;
  }

  /** Reads Ethereum, Base and BNB Chain wallets; set at start. */
  evm: EvmWallets | null = null;
  private readonly fullScan = new Map<number, number>();
  private async evmBalances(w: WalletRef, full: boolean): Promise<EvmBalances> {
    if (!this.evm) throw new Error("Ethereum wallets are not set up");
    const { rows } = await this.db.query<{ payload: EvmBalances }>("SELECT payload FROM wallet_snapshots WHERE wallet_id = $1 AND kind = 'balances' ORDER BY fetched_at DESC LIMIT 1", [w.id]);
    // Every listed coin when asked and every six hours; in between, only coins it holds or Maces has met.
    const all = full || !rows[0] || Date.now() - (this.fullScan.get(w.id) ?? 0) > 6 * 3600_000;
    const r = await this.evm.balances(w.address, rows[0]?.payload ?? null, all);
    if (all && !r.missing) this.fullScan.set(w.id, Date.now());
    return r;
  }

  /** The wallet's history API, set at start when there is a key. */
  history: HeliusApi | null = null;
  /** With no trade list to ask, new swaps are read from the wallet's latest transactions. */
  private async readRecent(w: WalletRef): Promise<CgTrade[]> {
    if (!this.history) return [];
    const { rows } = await this.db.query<{ last: Date | null }>("SELECT max(block_time) AS last FROM trades WHERE wallet_id = $1", [w.id]);
    const since = Math.max(rows[0]?.last ? rows[0].last.getTime() - 600_000 : 0, Date.now() - 7 * 86400_000) / 1000;
    const out: CgTrade[] = [];
    try {
      for (const tx of await this.history.transactions(w.address)) {
        if (Number(tx?.timestamp) < since) break;
        const t = await this.recordOnchainSwap(w, tx);
        if (t) out.push(t);
      }
    } catch (err) { this.log.warn({ err: String(err), walletId: w.id }, "recent transactions unavailable"); }
    return out;
  }

  /** Balances and PnL, stored raw so every number can be traced back to CoinGecko. */
  async refreshSnapshots(w: WalletRef, full = false): Promise<void> {
    const [balances, pnl] = w.network === "evm"
      ? [await this.evmBalances(w, full), { data: { id: w.address, type: "wallet_pnl", attributes: { source: "free" as const, token_stats: [] as CgPnlTokenStat[] } } }]
      : await Promise.all([this.cg.walletBalances(w.address, w.network), this.cg.walletPnl(w.address, w.network)]);
    // The free sources have no P&L of their own. Entry prices CoinGecko worked out earlier are kept,
    // for coins bought before Maces started recording this wallet's swaps.
    if (pnl.data.attributes.source === "free") {
      const { rows } = await this.db.query<{ payload: any }>("SELECT payload FROM wallet_snapshots WHERE wallet_id = $1 AND kind = 'pnl' ORDER BY fetched_at DESC LIMIT 1", [w.id]);
      pnl.data.attributes.token_stats = rows[0]?.payload?.data?.attributes?.token_stats ?? [];
    }
    await this.db.query("INSERT INTO wallet_snapshots (wallet_id, kind, payload) VALUES ($1, 'balances', $2), ($1, 'pnl', $3)", [
      w.id,
      JSON.stringify(balances),
      JSON.stringify(pnl),
    ]);
    const list = balances.data.attributes.balances;
    for (const b of list) {
      await this.db.query(
        "INSERT INTO price_snapshots (network, token_address, price_usd, total_reserve_usd, source) VALUES ($1,$2,$3,$4,'wallet_balances')",
        [b.network, splitKey(b.address)?.address ?? b.address, b.price_usd, b.total_reserve_in_usd],
      );
    }
    for (const network of TRADE_NETWORKS) {
      const coins = list.filter((b) => b.address !== NATIVE_SOL && !isLikelySpam(b) && (splitKey(b.address)?.network ?? "solana") === network).map((b) => splitKey(b.address)?.address ?? b.address).filter((a) => a !== NATIVE);
      await this.ensureRisk(coins, network);
    }
    await this.db.query("UPDATE wallets SET last_synced_at = now() WHERE id = $1", [w.id]);
  }

  /**
   * Refreshes balances and prices when the newest snapshot is older than `maxAgeMs` (2 CoinGecko
   * calls). Someone opening an idle wallet's portfolio no longer sees hours-old prices.
   * Never throws: a failed refresh leaves the last snapshot in place.
   */
  refreshIfStale(w: WalletRef, fetchedAt: Date | string, maxAgeMs = 15 * 60_000): Promise<void> {
    const age = Date.now() - new Date(fetchedAt).getTime();
    if (age < maxAgeMs) return Promise.resolve();
    const tried = this.staleTries.get(w.id);
    if (tried && Date.now() - tried.at < maxAgeMs) return tried.p;
    const p = this.refreshSnapshots(w).catch((err) => this.log.warn({ err: String(err), walletId: w.id }, "background price refresh failed"));
    this.staleTries.set(w.id, { at: Date.now(), p });
    return p;
  }

  /** Token info is cached for 30 minutes per token, and never fetched for spam (saves credits). */
  async ensureRisk(addresses: string[], network = "solana", background = false): Promise<void> {
    const cg = background ? this.bg : this.cg;
    for (const address of new Set(addresses)) {
      const { rows } = await this.db.query<{ fetched_at: Date }>(
        "SELECT fetched_at FROM risk_snapshots WHERE network=$1 AND token_address=$2 ORDER BY fetched_at DESC LIMIT 1",
        [network, address],
      );
      if (rows[0] && Date.now() - rows[0].fetched_at.getTime() < RISK_TTL_MS) continue;
      try {
        const info = (await cg.tokenInfo(address, CG_ID[network as Network] ?? network)).data.attributes;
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
    const stats = await this.pnlStats(w, ex, pnl?.payload);
    const risk = await riskInfo(this.db, balances.map((b) => b.address));
    return buildPortfolio({
      walletAddress: w.address,
      balances,
      pnl: stats,
      tokenInfo: risk,
      fetchedAt: bal.fetched_at,
      missing: bal.payload.missing,
    });
  }

  /**
   * One portfolio across several wallets: balances and buy/sell records of the same token are
   * added up before the maths, so totals, P&L and concentration describe the person, not one wallet.
   */
  async portfolioMany(ws: WalletRef[], opts: { exclude?: Set<string> } = {}): Promise<PortfolioView | null> {
    if (ws.length <= 1) return ws[0] ? this.portfolio(ws[0], opts) : null;
    const ex = opts.exclude ?? new Set<string>();
    const lists: CgBalance[][] = []; const statLists: CgPnlTokenStat[][] = []; let fetchedAt: Date | null = null; const missing = new Set<string>();
    for (const w of ws) {
      const snap = await this.db.query<{ kind: string; payload: any; fetched_at: Date }>(
        `SELECT DISTINCT ON (kind) kind, payload, fetched_at FROM wallet_snapshots WHERE wallet_id = $1 ORDER BY kind, fetched_at DESC`, [w.id]);
      const bal = snap.rows.find((r) => r.kind === "balances");
      if (!bal) continue;
      for (const n of (bal.payload.missing ?? []) as string[]) missing.add(n);
      lists.push((bal.payload.data.attributes.balances as CgBalance[]).filter((b) => !ex.has(b.address)));
      statLists.push(await this.pnlStats(w, ex, snap.rows.find((r) => r.kind === "pnl")?.payload));
      if (!fetchedAt || bal.fetched_at < fetchedAt) fetchedAt = bal.fetched_at;
    }
    if (!fetchedAt) return null;
    const balances = combineBalances(lists);
    const risk = await riskInfo(this.db, balances.map((b) => b.address));
    return buildPortfolio({ walletAddress: "", balances, pnl: combineStats(statLists), tokenInfo: risk, fetchedAt, missing: [...missing] });
  }

  async pnlStatsMany(ws: WalletRef[], ex: Set<string> = new Set()): Promise<CgPnlTokenStat[]> {
    if (ws.length === 1) return this.pnlStats(ws[0]!, ex);
    return combineStats(await Promise.all(ws.map((w) => this.pnlStats(w, ex))));
  }

  /** Per-token buys, sells and P&L: CoinGecko's, filled in from the wallet's own swaps. Hidden tokens left out. */
  async pnlStats(w: WalletRef, ex: Set<string> = new Set(), pnlPayload?: any): Promise<CgPnlTokenStat[]> {
    if (pnlPayload === undefined) {
      const r = await this.db.query<{ payload: any }>("SELECT payload FROM wallet_snapshots WHERE wallet_id = $1 AND kind = 'pnl' ORDER BY fetched_at DESC LIMIT 1", [w.id]);
      pnlPayload = r.rows[0]?.payload;
    }
    const cgStats = (pnlPayload?.data?.attributes?.token_stats ?? []) as CgPnlTokenStat[];
    const own = await this.db.query<TradeRow>(
      `SELECT from_token, to_token, from_amount::text, to_amount::text, price_from_usd::text, price_to_usd::text, block_time
       FROM trades WHERE wallet_id = $1 ORDER BY block_time`,
      [w.id],
    );
    const mine = statsFromTrades(own.rows, w.network);
    // Kept from an earlier day, CoinGecko's numbers only fill in what Maces' own record is missing.
    const old = pnlPayload?.data?.attributes?.source === "free";
    return (old ? mergeStats(mine, cgStats) : mergeStats(cgStats, mine)).filter((t) => !ex.has(t.address));
  }

  /** Full refresh: trades, then balances, PnL and risk. */
  async syncNow(w: WalletRef): Promise<CgTrade[]> {
    const fresh = await this.syncTrades(w);
    await this.refreshSnapshots(w, true);
    for (const trade of fresh) this.emit("trade", { walletId: w.id, trade } satisfies NewTradeEvent);
    return fresh;
  }

  /**
   * Stores a swap read from a Helius enhanced transaction, priced from CoinGecko candles at the
   * swap's minute. Skipped when the transaction is not a swap or is already stored.
   * Returns the trade in CoinGecko's shape, so call-follow matching treats it like any other.
   */
  async recordOnchainSwap(w: WalletRef, tx: any, cg: CoinGecko = this.cg): Promise<CgTrade | null> {
    const swap = swapFromEnhancedTx(tx, w.address);
    if (!swap) return null;
    const exists = await this.db.query("SELECT 1 FROM trades WHERE wallet_id = $1 AND tx_hash = $2", [w.id, swap.signature]);
    if (exists.rows.length) return null;
    let prices = null;
    try {
      prices = await priceSwap(cg, swap);
    } catch (err) {
      // Out of CoinGecko credits: store nothing, so the swap is priced properly on a later run.
      if (err instanceof BudgetError) throw err;
      this.log.warn({ err: String(err), signature: swap.signature }, "swap price lookup failed");
    }
    const stableOrSol = (m: string) => CONCENTRATION_EXEMPT.has(m);
    const kind = stableOrSol(swap.bought.mint) && !stableOrSol(swap.sold.mint) ? "sell" : "buy";
    const id = `maces:${swap.signature}`;
    const dex = typeof tx.source === "string" ? tx.source.toLowerCase() : null;
    const slot = Number.isFinite(Number(tx.slot)) ? Number(tx.slot) : 0;
    const note = prices?.note ?? "Read from the transaction; no reliable price was found for that minute, so it has no price";
    const ins = await this.db.query(
      `INSERT INTO trades (id, wallet_id, network, tx_hash, block_number, block_time, pool_address, pool_dex, kind,
         from_token, to_token, from_amount, to_amount, price_from_usd, price_to_usd, volume_usd, source, price_note)
       VALUES ($1,$2,$3,$4,$5,$6,NULL,$7,$8,$9,$10,$11,$12,$13,$14,$15,'maces',$16) ON CONFLICT (id) DO NOTHING`,
      [id, w.id, w.network, swap.signature, slot, swap.timestamp, dex, kind, swap.sold.mint, swap.bought.mint,
       swap.sold.amount.toString(), swap.bought.amount.toString(), prices?.soldUsd ?? null, prices?.boughtUsd ?? null,
       prices?.volumeUsd ?? null, note],
    );
    if (!ins.rowCount) return null;
    this.log.info({ walletId: w.id, signature: swap.signature, priced: !!prices }, "swap read from transaction");
    return {
      id,
      type: "trade",
      attributes: {
        block_number: slot,
        block_timestamp: swap.timestamp.toISOString(),
        tx_hash: swap.signature,
        pool_address: null,
        pool_dex: dex,
        kind,
        from_token_address: swap.sold.mint,
        to_token_address: swap.bought.mint,
        from_token_amount: swap.sold.amount.toString(),
        to_token_amount: swap.bought.amount.toString(),
        price_from_in_usd: prices?.soldUsd ?? null,
        price_to_in_usd: prices?.boughtUsd ?? null,
        volume_in_usd: prices?.volumeUsd ?? null,
        is_anomalous: false,
      },
    } as unknown as CgTrade;
  }

  /**
   * Fills in past swaps from the Helius history API, newest first, up to BACKFILL_MAX_PAGES pages.
   * Swaps already stored (from CoinGecko or an earlier run) are skipped. Returns how many were added.
   */
  async backfill(w: WalletRef, helius: HeliusApi): Promise<number> {
    let before: string | undefined;
    let added = 0;
    let scanned = 0;
    for (let page = 0; page < BACKFILL_MAX_PAGES; page++) {
      const txs = await helius.transactions(w.address, before);
      for (const tx of txs) {
        scanned++;
        try {
          if (await this.recordOnchainSwap(w, tx, this.bg)) added++;
        } catch (err) {
          if (err instanceof BudgetError) {
            // Stop here and leave the wallet marked as not filled in: the next start or button press continues.
            this.log.warn({ walletId: w.id, added, err: err.message }, "history backfill paused by the CoinGecko budget");
            return added;
          }
          this.log.warn({ err: String(err), walletId: w.id }, "backfill skipped a transaction");
        }
      }
      const last = txs[txs.length - 1];
      if (txs.length < 100 || typeof last?.signature !== "string") break;
      before = last.signature;
    }
    await this.db.query("UPDATE wallets SET backfilled_at = now() WHERE id = $1", [w.id]);
    this.log.info({ walletId: w.id, scanned, added }, "history backfill done");
    return added;
  }

  /**
   * Called when Helius reports a transaction for a linked wallet. Polls CoinGecko until the
   * transaction shows up as a trade (or gives up: transfers and staking are not trades),
   * then refreshes the portfolio either way.
   */
  onChainActivity(w: WalletRef, signature: string | null, tx: unknown = null): Promise<void> {
    // Signals that arrive while a pass is still waiting to start join that pass (a burst of spam
    // airdrops costs one refresh, not one each).
    const waiting = this.waiting.get(w.id);
    if (waiting) {
      waiting.items.push({ signature, tx });
      return waiting.done;
    }
    const batch: { items: { signature: string | null; tx: unknown }[]; done: Promise<void> } = { items: [{ signature, tx }], done: Promise.resolve() };
    this.waiting.set(w.id, batch);
    const prev = this.running.get(w.id) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        this.waiting.delete(w.id);
        // Only swaps are worth asking CoinGecko's trade list about. A transaction Helius gave us in full
        // that is plainly not a swap (a transfer, an airdrop, staking) skips the polling: about 4 calls saved.
        const lookFor = batch.items.filter((i) => !i.tx || needsTradePoll(i.tx, w.address));
        const signatures = lookFor.map((i) => i.signature);
        let fresh: CgTrade[] = [];
        // With no trade list to wait for, the swap is read from the transaction straight away.
        if (lookFor.length && this.cg.listsTrades) {
          for (const delay of TX_POLL_DELAYS_MS) {
            await this.sleep(delay);
            fresh = fresh.concat(await this.syncTrades(w));
            if (signatures.every((s) => !s || fresh.some((t) => t.attributes.tx_hash === s))) break;
          }
        }
        // Not listed by CoinGecko (e.g. a market-maker fill): read the swap from the transaction itself.
        for (const i of lookFor) {
          if (i.tx && i.signature && !fresh.some((t) => t.attributes.tx_hash === i.signature)) {
            const own = await this.recordOnchainSwap(w, i.tx);
            if (own) fresh.push(own);
          }
        }
        await this.refreshSnapshots(w);
        for (const trade of fresh) this.emit("trade", { walletId: w.id, trade } satisfies NewTradeEvent);
        this.log.info({ walletId: w.id, signals: batch.items.length, polled: lookFor.length > 0, newTrades: fresh.length }, "wallet synced after on-chain activity");
      })
      .catch((err) => this.log.error({ err: String(err), walletId: w.id }, "wallet sync failed"))
      .finally(() => {
        if (this.running.get(w.id) === next) this.running.delete(w.id);
      });
    batch.done = next;
    this.running.set(w.id, next);
    return next;
  }
}

/** A transaction worth looking up in CoinGecko's trade list: Helius calls it a swap, or its balance changes read as one. */
export function needsTradePoll(tx: any, wallet: string): boolean {
  // No Helius type (not an enhanced payload): we cannot tell, so check.
  if (typeof tx?.type !== "string" || tx.type === "SWAP") return true;
  return swapFromEnhancedTx(tx, wallet) != null;
}
