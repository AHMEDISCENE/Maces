import { Decimal } from "decimal.js";
import type { CgPnlTokenStat } from "../coingecko/types.js";

export interface TradeRow {
  from_token: string;
  to_token: string;
  from_amount: string;
  to_amount: string;
  price_from_usd: string | null;
  price_to_usd: string | null;
  block_time: Date;
}

/**
 * Average buy price and realized PnL per token, worked out from the wallet's stored trades.
 * Used only for tokens CoinGecko's PnL has no buys for (for example swaps filled by a market
 * maker, which CoinGecko does not list). Same definitions as CoinGecko's figures:
 *   average buy price = total USD spent on buys / tokens bought
 *   realized PnL      = for each sale, amount sold x (sale price - average cost at that time)
 * If any buy of a token has no price, its entry is unknown: never partly guessed.
 */
export function statsFromTrades(trades: TradeRow[], network = "solana"): CgPnlTokenStat[] {
  const sorted = [...trades].sort((a, b) => a.block_time.getTime() - b.block_time.getTime());
  const by = new Map<string, { buys: number; sells: number; boughtQty: Decimal; boughtUsd: Decimal; soldQty: Decimal; soldUsd: Decimal;
    qty: Decimal; cost: Decimal; realized: Decimal; unpricedBuy: boolean; realizedUnknown: boolean }>();
  const get = (t: string) => {
    let s = by.get(t);
    if (!s) {
      const z = new Decimal(0);
      s = { buys: 0, sells: 0, boughtQty: z, boughtUsd: z, soldQty: z, soldUsd: z, qty: z, cost: z, realized: z, unpricedBuy: false, realizedUnknown: false };
      by.set(t, s);
    }
    return s;
  };

  for (const t of sorted) {
    // The token received is a buy of that token.
    const b = get(t.to_token);
    const bq = new Decimal(t.to_amount);
    b.buys++;
    if (t.price_to_usd == null) b.unpricedBuy = true;
    else {
      const usd = bq.mul(t.price_to_usd);
      b.boughtQty = b.boughtQty.plus(bq);
      b.boughtUsd = b.boughtUsd.plus(usd);
      b.cost = b.cost.plus(usd);
    }
    b.qty = b.qty.plus(bq);

    // The token given is a sale of that token.
    const s = get(t.from_token);
    const sq = new Decimal(t.from_amount);
    s.sells++;
    if (t.price_from_usd != null) {
      s.soldQty = s.soldQty.plus(sq);
      s.soldUsd = s.soldUsd.plus(sq.mul(t.price_from_usd));
    }
    if (s.unpricedBuy || t.price_from_usd == null || s.qty.lt(sq)) {
      // Selling tokens whose cost is not fully known (e.g. received by transfer): no realized figure.
      s.realizedUnknown = true;
      s.qty = Decimal.max(s.qty.minus(sq), 0);
      s.cost = s.qty.isZero() ? new Decimal(0) : s.cost;
    } else {
      const avgCost = s.cost.div(s.qty);
      s.realized = s.realized.plus(sq.mul(new Decimal(t.price_from_usd).minus(avgCost)));
      s.cost = s.cost.minus(avgCost.mul(sq));
      s.qty = s.qty.minus(sq);
    }
  }

  const out: CgPnlTokenStat[] = [];
  for (const [address, s] of by) {
    const entryKnown = s.buys > 0 && !s.unpricedBuy && s.boughtQty.gt(0);
    out.push({
      network,
      address,
      name: null,
      symbol: null,
      decimals: 0,
      realized_pnl_usd: s.realizedUnknown || s.sells === 0 ? null : s.realized.toString(),
      unrealized_pnl_usd: null,
      average_buy_price_usd: entryKnown ? s.boughtUsd.div(s.boughtQty).toString() : null,
      average_sell_price_usd: s.soldQty.gt(0) ? s.soldUsd.div(s.soldQty).toString() : null,
      total_buy_count: entryKnown ? s.buys : 0,
      total_sell_count: s.sells,
      total_buy_token_amount: s.boughtQty.toString(),
      total_sell_token_amount: s.soldQty.toString(),
      total_buy_usd: s.boughtUsd.toString(),
      total_sell_usd: s.soldUsd.toString(),
      source: "maces",
    });
  }
  return out;
}

/** CoinGecko's stats win; Maces' own stats fill in only tokens CoinGecko has no buys for. */
export function mergeStats(coingecko: CgPnlTokenStat[], own: CgPnlTokenStat[]): CgPnlTokenStat[] {
  const covered = new Set(coingecko.filter((s) => (s.total_buy_count ?? 0) > 0).map((s) => s.address));
  return [
    ...coingecko.filter((s) => covered.has(s.address) || !own.some((o) => o.address === s.address)),
    ...own.filter((o) => !covered.has(o.address)),
  ];
}
