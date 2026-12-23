import { Decimal } from "decimal.js";
import type { CgBalance, CgPnlTokenStat, CgTokenInfo } from "../coingecko/types.js";
import {
  KNOWN_TOKENS,
  NATIVE_SOL,
  THRESHOLDS,
  cleanTokenText,
  combine,
  concentrationCheck,
  exitRiskCheck,
  type Level,
  type RiskResult,
} from "../risk/rules.js";
import { coinChecks, isMajor } from "../risk/coins.js";
import { coinKey, splitKey, wrappedOf } from "../evm/chain.js";

/**
 * Builds a portfolio from CoinGecko wallet data.
 *
 * Unrealized PnL is computed here as balance x (current price - average buy price),
 * NOT taken from CoinGecko's unrealized figure: day-1 tests showed that figure can count
 * tokens that already left the wallet by transfer. CoinGecko's PnL endpoint is used only
 * for the average buy price and realized PnL.
 */

export interface HoldingView {
  address: string;
  /** The coin's chain. `key` names it across chains: the address on Solana, "base:0x..." elsewhere. */
  network: string;
  key: string;
  imageUrl?: string | null;
  symbol: string;
  name: string | null;
  isNative: boolean;
  amount: string;
  priceUsd: string | null;
  valueUsd: string | null;
  change24hPct: string | null;
  totalReserveUsd: string | null;
  avgBuyUsd: string | null;
  /** Where the entry came from: CoinGecko's PnL, or Maces reading the wallet's transactions. */
  entrySource: "coingecko" | "maces" | null;
  /** null when Maces cannot know the entry (e.g. tokens received by transfer, never bought). */
  unrealizedPnlUsd: string | null;
  unrealizedPnlPct: string | null;
  realizedPnlUsd: string | null;
  risk: RiskResult;
  /** Dust or unpriced tokens, usually airdropped spam. Excluded from totals, listed separately. */
  likelySpam: boolean;
}

export interface PortfolioView {
  walletAddress: string;
  fetchedAt: string;
  totalValueUsd: string;
  unrealizedPnlUsd: string;
  /** Unrealized PnL over the cost basis of holdings with a known entry. null when no entry is known. */
  unrealizedPnlPct: string | null;
  realizedPnlUsd: string;
  dangerExposurePct: string;
  level: Level;
  /** Headline reason for the portfolio badge, e.g. "31% danger-rated" or "54% in BONK". */
  summary: string;
  holdings: HoldingView[];
  spam: HoldingView[];
  /** Chains whose newest read failed: their coins are from an earlier one, or not there at all. */
  missing?: string[];
}

export interface BuildInput {
  walletAddress: string;
  balances: CgBalance[];
  pnl: CgPnlTokenStat[];
  /** Token info by token address; missing entries are treated as "not checked". */
  tokenInfo: Map<string, CgTokenInfo>;
  fetchedAt: Date;
  now?: Date;
  missing?: string[];
}

const d = (v: string | null | undefined): Decimal | null => (v == null || v === "" ? null : new Decimal(v));
const money = (x: Decimal) => x.toDecimalPlaces(2).toFixed(2);
const pct = (x: Decimal) => x.toDecimalPlaces(2).toFixed(2);

/** Dust with no meaningful market, or no price at all. */
export function isLikelySpam(b: CgBalance): boolean {
  if (b.token_type === "native") return false;
  const price = d(b.price_usd);
  if (!price || price.isZero()) return true;
  const value = d(b.value_usd) ?? new Decimal(0);
  const reserve = d(b.total_reserve_in_usd);
  return value.lt(1) && (!reserve || reserve.lt(1000));
}

export function buildPortfolio(input: BuildInput): PortfolioView {
  const now = input.now ?? new Date();
  const pnlByAddress = new Map(input.pnl.map((s) => [s.address, s]));

  const rows = input.balances.map((b) => {
    const isNative = b.token_type === "native" || b.address === NATIVE_SOL;
    // Swaps are recorded against wrapped SOL, so native SOL takes wSOL's buy history.
    const evm = splitKey(b.address);
    const stat = pnlByAddress.get(evm ? coinKey(evm.network, wrappedOf(evm.network, evm.address)) : isNative ? KNOWN_TOKENS.SOL! : b.address) ?? pnlByAddress.get(b.address);
    const amount = new Decimal(b.balance);
    const price = d(b.price_usd);
    const value = d(b.value_usd) ?? (price ? amount.mul(price) : null);
    const avgBuy = d(stat?.average_buy_price_usd);
    const entryKnown = !!avgBuy && avgBuy.gt(0) && (stat?.total_buy_count ?? 0) > 0;
    const unrealized = entryKnown && price ? amount.mul(price.minus(avgBuy!)) : null;
    const unrealizedPct = entryKnown && price ? price.div(avgBuy!).minus(1).mul(100) : null;
    const symbol = cleanTokenText(b.symbol) || (isNative ? "SOL" : cleanTokenText(b.name) || (evm ? evm.address.slice(0, 6) : b.address.slice(0, 4)));
    return { b, evm, isNative, stat, amount, price, value, avgBuy: entryKnown ? avgBuy : null, unrealized, unrealizedPct, symbol };
  });

  const spamFlags = rows.map((r) => isLikelySpam(r.b));
  const counted = rows.filter((r, i) => !spamFlags[i] && r.value);
  const total = counted.reduce((acc, r) => acc.plus(r.value!), new Decimal(0));

  const holdings: HoldingView[] = [];
  const spam: HoldingView[] = [];
  let dangerValue = new Decimal(0);
  let worstConcentration: { level: Level; reason: string } | null = null;

  rows.forEach((r, i) => {
    const major = r.isNative || isMajor(r.b.address), readAt = (r.b as { read_at?: string }).read_at;
    const checks = coinChecks(r.b.address, {
      symbol: r.b.symbol ?? r.symbol,
      name: r.b.name,
      info: input.tokenInfo.get(r.b.address) ?? null,
      totalReserveUsd: r.b.total_reserve_in_usd,
      priceUsd: r.b.price_usd,
      priceFetchedAt: readAt ? new Date(readAt) : input.fetchedAt,
      now,
    });
    if (r.value) {
      const exit = r.isNative || (r.evm && major) ? null : exitRiskCheck(r.value, d(r.b.total_reserve_in_usd));
      if (exit) checks.push(exit);
      if (!spamFlags[i] && !major) {
        const conc = concentrationCheck(r.value, total, r.symbol);
        if (conc) {
          checks.push(conc);
          if (conc.level !== "ok" && (!worstConcentration || rank(conc.level) > rank(worstConcentration.level))) {
            worstConcentration = { level: conc.level, reason: conc.reason };
          }
        }
      }
    }
    const risk = combine(checks);
    const view: HoldingView = {
      address: r.evm?.address ?? r.b.address,
      network: r.evm?.network ?? "solana",
      key: r.b.address,
      ...((r.b as { image_url?: string }).image_url ? { imageUrl: (r.b as { image_url?: string }).image_url } : {}),
      symbol: r.symbol,
      name: cleanTokenText(r.b.name, 48),
      isNative: r.isNative,
      amount: r.amount.toString(),
      priceUsd: r.price ? r.price.toString() : null,
      valueUsd: r.value ? money(r.value) : null,
      change24hPct: r.b.h24_price_change_percentage,
      totalReserveUsd: r.b.total_reserve_in_usd,
      avgBuyUsd: r.avgBuy ? r.avgBuy.toString() : null,
      entrySource: r.avgBuy ? (r.stat?.source ?? "coingecko") : null,
      unrealizedPnlUsd: r.unrealized ? money(r.unrealized) : null,
      unrealizedPnlPct: r.unrealizedPct ? pct(r.unrealizedPct) : null,
      realizedPnlUsd: d(r.stat?.realized_pnl_usd) ? money(d(r.stat!.realized_pnl_usd)!) : null,
      risk,
      likelySpam: spamFlags[i]!,
    };
    if (spamFlags[i]) {
      spam.push(view);
    } else {
      holdings.push(view);
      if (risk.level === "danger" && r.value) dangerValue = dangerValue.plus(r.value);
    }
  });

  // Totals over counted holdings only
  let unrealizedTotal = new Decimal(0);
  let costBasis = new Decimal(0);
  for (const r of counted) {
    if (r.unrealized && r.avgBuy) {
      unrealizedTotal = unrealizedTotal.plus(r.unrealized);
      costBasis = costBasis.plus(r.amount.mul(r.avgBuy));
    }
  }
  const realizedTotal = input.pnl.reduce((acc, s) => acc.plus(d(s.realized_pnl_usd) ?? 0), new Decimal(0));
  const dangerPct = total.gt(0) ? dangerValue.div(total).mul(100) : new Decimal(0);

  const t = THRESHOLDS.dangerExposurePct;
  let level: Level = dangerPct.gt(t.danger) ? "danger" : dangerPct.gt(t.caution) ? "caution" : "ok";
  let summary =
    level === "ok" ? "Checks clear" : `${dangerPct.toDecimalPlaces(0).toString()}% danger-rated`;
  const wc = worstConcentration as { level: Level; reason: string } | null;
  if (wc && rank(wc.level) > rank(level)) {
    level = wc.level;
    summary = wc.reason;
  }
  if (holdings.length === 0) {
    level = "not_checked";
    summary = "No priced holdings";
  }

  holdings.sort((a, b) => new Decimal(b.valueUsd ?? 0).cmp(new Decimal(a.valueUsd ?? 0)));

  return {
    walletAddress: input.walletAddress,
    fetchedAt: input.fetchedAt.toISOString(),
    totalValueUsd: money(total),
    unrealizedPnlUsd: money(unrealizedTotal),
    unrealizedPnlPct: costBasis.gt(0) ? pct(unrealizedTotal.div(costBasis).mul(100)) : null,
    realizedPnlUsd: money(realizedTotal),
    dangerExposurePct: pct(dangerPct),
    level,
    summary,
    holdings,
    spam,
    ...(input.missing?.length ? { missing: input.missing } : {}),
  };
}

function rank(l: Level): number {
  return { not_checked: 0, ok: 1, caution: 2, danger: 3 }[l];
}
