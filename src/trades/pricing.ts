import { BudgetError } from "../lib/usage.js";
import { Decimal } from "decimal.js";
import type { CoinGecko } from "../coingecko/client.js";
import { KNOWN_TOKENS } from "../risk/rules.js";
import type { OnchainSwap } from "./onchain.js";

/**
 * Deep, long-lived pools used as the price reference for SOL, USDC and USDT. One-minute candles
 * from these pools give the price at the minute of a swap, months back.
 */
export const REFERENCE: Record<string, { pool: string; token: "base" | "quote"; label: string }> = {
  [KNOWN_TOKENS.SOL!]: { pool: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE", token: "base", label: "SOL/USDC Orca pool" },
  [KNOWN_TOKENS.USDC!]: { pool: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE", token: "quote", label: "SOL/USDC Orca pool" },
  [KNOWN_TOKENS.USDT!]: { pool: "BZtgQEyS6eXUXicYPHecYQ7PybqodXQMvkjUbP4R8mUU", token: "quote", label: "USDC/USDT Raydium pool" },
};
/** A candle older than this before the swap is too far from the swap to price it. */
const MAX_CANDLE_GAP_MS = 15 * 60_000;
/** Pools under this depth are not trusted as a price reference for other tokens. */
const MIN_POOL_RESERVE_USD = 50_000;

export interface SwapPrices {
  soldUsd: string;
  boughtUsd: string;
  volumeUsd: string;
  /** Plain words: where the price came from, stored with the trade. */
  note: string;
}

/**
 * Prices both sides of a swap. One side is valued from a CoinGecko one-minute candle at the
 * swap's minute; the other side's price follows from the exact amounts swapped.
 * Returns null when no reliable price exists: the swap is then kept with no price, never guessed.
 */
export async function priceSwap(cg: CoinGecko, swap: OnchainSwap): Promise<SwapPrices | null> {
  // Candles are labelled by their start minute: ask for the candle of the swap's own minute, not the next one.
  const at = Math.floor(swap.timestamp.getTime() / 60_000) * 60 + 59;
  const sides = [
    { side: "sold" as const, mint: swap.sold.mint },
    { side: "bought" as const, mint: swap.bought.mint },
  ];
  // Known references first, then the deepest pool pairing a token with SOL, USDC or USDT.
  const order = [...sides.filter((s) => REFERENCE[s.mint]), ...sides.filter((s) => !REFERENCE[s.mint])];
  for (const s of order) {
    const ref = REFERENCE[s.mint] ?? (await referencePool(cg, s.mint));
    if (!ref) continue;
    const candle = await cg.poolMinuteClose(ref.pool, at, ref.token);
    if (!candle || swap.timestamp.getTime() - candle.at.getTime() > MAX_CANDLE_GAP_MS) continue;
    const known = new Decimal(candle.price);
    const knownAmount = s.side === "sold" ? swap.sold.amount : swap.bought.amount;
    const otherAmount = s.side === "sold" ? swap.bought.amount : swap.sold.amount;
    if (otherAmount.lte(0)) return null;
    const volume = known.mul(knownAmount);
    const other = volume.div(otherAmount);
    const minute = candle.at.toISOString().slice(11, 16);
    return {
      soldUsd: (s.side === "sold" ? known : other).toString(),
      boughtUsd: (s.side === "sold" ? other : known).toString(),
      volumeUsd: volume.toDecimalPlaces(6).toString(),
      note: `Priced by Maces from the on-chain amounts, valued at the ${minute} UTC price ${candle.source ? `from ${candle.source}` : `in the ${ref.label} (CoinGecko)`}`,
    };
  }
  return null;
}

async function referencePool(cg: CoinGecko, mint: string): Promise<{ pool: string; token: string; label: string } | null> {
  try {
    const pools = await cg.tokenPools(mint);
    const refs = new Set(Object.keys(REFERENCE));
    const best = pools
      .filter((p) => (p.base === mint && refs.has(p.quote)) || (p.quote === mint && refs.has(p.base)))
      .filter((p) => Number(p.reserveUsd ?? 0) >= MIN_POOL_RESERVE_USD)
      .sort((a, b) => Number(b.reserveUsd) - Number(a.reserveUsd))[0];
    return best ? { pool: best.address, token: mint, label: `deepest ${mint.slice(0, 4)}… pool` } : null;
  } catch (err) {
    if (err instanceof BudgetError) throw err; // out of credits is not "no price": try again later
    return null;
  }
}
