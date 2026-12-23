import { Decimal } from "decimal.js";
import type { CgBalance, CgPnlTokenStat } from "../coingecko/types.js";

/**
 * One portfolio from several wallets: the same token in two wallets becomes one holding with
 * the amounts and values added up, and its buy and sell records added up too.
 */
const dec = (v: string | null | undefined) => (v == null || v === "" ? null : new Decimal(v));
function add(a: string | null | undefined, b: string | null | undefined): string | null {
  const x = dec(a), y = dec(b);
  if (x == null) return y == null ? null : y.toString();
  return y == null ? x.toString() : x.plus(y).toString();
}

export function combineBalances(lists: CgBalance[][]): CgBalance[] {
  const out = new Map<string, CgBalance>();
  for (const list of lists) for (const b of list) {
    const cur = out.get(b.address);
    if (!cur) { out.set(b.address, { ...b }); continue; }
    cur.balance = add(cur.balance, b.balance) ?? "0";
    cur.balance_raw = (BigInt(cur.balance_raw || "0") + BigInt(b.balance_raw || "0")).toString();
    cur.value_usd = add(cur.value_usd, b.value_usd);
    cur.price_usd ??= b.price_usd;
    const old = (b as { read_at?: string }).read_at; // as old as its oldest part
    if (old) (cur as { read_at?: string }).read_at = old;
  }
  return [...out.values()];
}

export function combineStats(lists: CgPnlTokenStat[][]): CgPnlTokenStat[] {
  const out = new Map<string, CgPnlTokenStat>();
  for (const list of lists) for (const s of list) {
    const cur = out.get(s.address);
    if (!cur) { out.set(s.address, { ...s }); continue; }
    cur.realized_pnl_usd = add(cur.realized_pnl_usd, s.realized_pnl_usd);
    cur.unrealized_pnl_usd = add(cur.unrealized_pnl_usd, s.unrealized_pnl_usd);
    cur.total_buy_count += s.total_buy_count;
    cur.total_sell_count += s.total_sell_count;
    cur.total_buy_token_amount = add(cur.total_buy_token_amount, s.total_buy_token_amount);
    cur.total_sell_token_amount = add(cur.total_sell_token_amount, s.total_sell_token_amount);
    cur.total_buy_usd = add(cur.total_buy_usd, s.total_buy_usd);
    cur.total_sell_usd = add(cur.total_sell_usd, s.total_sell_usd);
    // Averages come from the added-up totals when both are known.
    const bAmt = dec(cur.total_buy_token_amount), bUsd = dec(cur.total_buy_usd);
    cur.average_buy_price_usd = bAmt && bUsd && !bAmt.isZero() ? bUsd.div(bAmt).toString() : cur.average_buy_price_usd ?? s.average_buy_price_usd;
    const sAmt = dec(cur.total_sell_token_amount), sUsd = dec(cur.total_sell_usd);
    cur.average_sell_price_usd = sAmt && sUsd && !sAmt.isZero() ? sUsd.div(sAmt).toString() : cur.average_sell_price_usd ?? s.average_sell_price_usd;
    if (cur.source !== s.source) cur.source = "coingecko";
  }
  return [...out.values()];
}
