import { Decimal } from "decimal.js";

/**
 * Reads a swap straight from a Helius "enhanced" transaction, for swaps CoinGecko does not list
 * (for example ones filled by a market maker rather than a DEX pool). Amounts come from the
 * transaction's own balance changes, so they are exact; nothing here is estimated.
 */

export const WSOL = "So11111111111111111111111111111111111111112";
const LAMPORTS = new Decimal(1_000_000_000);

export interface OnchainSwap {
  signature: string;
  timestamp: Date;
  /** What left the wallet. SOL is reported as wrapped SOL's address. */
  sold: { mint: string; amount: Decimal };
  /** What arrived in the wallet. */
  bought: { mint: string; amount: Decimal };
}

interface TokenBalanceChange {
  userAccount?: string;
  tokenAccount?: string;
  mint?: string;
  rawTokenAmount?: { tokenAmount?: string; decimals?: number };
}

/**
 * The wallet's net change per asset in one transaction, or null when the transaction is not
 * a simple swap: exactly one asset out and one asset in.
 */
export function swapFromEnhancedTx(tx: any, wallet: string): OnchainSwap | null {
  if (!tx || typeof tx !== "object" || typeof tx.signature !== "string" || !Array.isArray(tx.accountData)) return null;
  if (tx.transactionError) return null;

  const changes: TokenBalanceChange[] = tx.accountData.flatMap((a: any) => (Array.isArray(a?.tokenBalanceChanges) ? a.tokenBalanceChanges : []));
  const mine = changes.filter((c) => c.userAccount === wallet);
  // Token accounts the wallet owns in this transaction. Their SOL (rent, wrapped SOL) still belongs to the wallet.
  const ownedAccounts = new Set(mine.map((c) => c.tokenAccount).filter((a): a is string => !!a));

  let lamports = new Decimal(0);
  for (const a of tx.accountData) {
    if (a?.account === wallet || ownedAccounts.has(a?.account)) lamports = lamports.plus(Number(a?.nativeBalanceChange ?? 0));
  }
  // The network fee is not part of the swap.
  if (tx.feePayer === wallet && Number.isFinite(Number(tx.fee))) lamports = lamports.plus(Number(tx.fee));

  const deltas = new Map<string, Decimal>();
  const add = (mint: string, v: Decimal) => deltas.set(mint, (deltas.get(mint) ?? new Decimal(0)).plus(v));
  for (const c of mine) {
    // Wrapped SOL is counted through lamports above, so it is not counted twice.
    if (!c.mint || c.mint === WSOL) continue;
    const raw = c.rawTokenAmount?.tokenAmount;
    const dec = c.rawTokenAmount?.decimals;
    if (raw == null || dec == null) continue;
    add(c.mint, new Decimal(raw).div(new Decimal(10).pow(dec)));
  }
  const sol = lamports.div(LAMPORTS);

  const tokens = [...deltas].filter(([, v]) => !v.isZero());
  const pick = (list: [string, Decimal][]) => ({ out: list.filter(([, v]) => v.isNegative()), inn: list.filter(([, v]) => v.isPositive()) });
  // Token for token: any SOL that moved is priority fees and tips, not a side of the swap.
  let { out, inn } = pick(tokens);
  if (!(out.length === 1 && inn.length === 1 && tokens.length === 2)) {
    ({ out, inn } = pick(sol.isZero() ? tokens : [...tokens, [WSOL, sol]]));
  }
  if (out.length !== 1 || inn.length !== 1) return null;

  const ts = Number(tx.timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  return {
    signature: tx.signature,
    timestamp: new Date(ts * 1000),
    sold: { mint: out[0]![0], amount: out[0]![1].abs() },
    bought: { mint: inn[0]![0], amount: inn[0]![1] },
  };
}
