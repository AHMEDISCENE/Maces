import type { CgTokenInfo } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { CHAINS, NATIVE, splitKey } from "../evm/chain.js";
import { EVM_MAJORS, knownOn } from "../market/networks.js";
import { CONCENTRATION_EXEMPT, tokenChecks, type Check, type TokenRiskInput } from "./rules.js";

/**
 * Risk for a coin on any chain, by its stored key: a Solana mint, or "base:0x..." elsewhere.
 */

/** Chains' own coins and the main stablecoins: holding mostly these is not a risk signal, and they are not "the coin" in a trade. */
export function isMajor(key: string): boolean {
  if (CONCENTRATION_EXEMPT.has(key)) return true;
  const c = splitKey(key);
  return !!c && (c.address === NATIVE || EVM_MAJORS.some((m) => m.quote && m.network === c.network && m.address === c.address));
}

export function coinChecks(key: string, input: Omit<TokenRiskInput, "address">): Check[] {
  const c = splitKey(key);
  if (!c) return tokenChecks({ address: key, ...input });
  if (c.address === NATIVE || c.address === CHAINS[c.network].wrapped) return tokenChecks({ address: c.address, ...input, native: CHAINS[c.network].coin, totalReserveUsd: null }).filter((x) => x.id !== "pool_liquidity");
  const real = Object.values(knownOn(c.network)).includes(c.address);
  return tokenChecks({ address: c.address, ...input, known: knownOn(c.network) })
    // Freezing is a Solana idea. For the best known coins, one pool's size says nothing about selling them.
    .filter((x) => (x.id !== "freeze_authority" || x.level === "danger") && !(real && x.id === "pool_liquidity"))
    .map((x) => (real && x.id === "mint_authority" && x.level === "caution" ? { ...x, level: "ok" as const, reason: "New coins are issued by design, normal for this coin" } : x));
}

/** The newest stored contract facts for each coin, by key. */
export async function riskInfo(db: Db, keys: string[]): Promise<Map<string, CgTokenInfo>> {
  if (!keys.length) return new Map();
  const at = keys.map((k) => splitKey(k) ?? { network: "solana", address: k });
  const { rows } = await db.query<{ network: string; token_address: string; payload: CgTokenInfo }>(
    `SELECT DISTINCT ON (network, token_address) network, token_address, payload FROM risk_snapshots
     WHERE (network, token_address) IN (SELECT * FROM unnest($1::text[], $2::text[])) ORDER BY network, token_address, fetched_at DESC`,
    [at.map((x) => x.network), at.map((x) => x.address)]);
  return new Map(rows.map((r) => [r.network === "solana" ? r.token_address : r.network + ":" + r.token_address, r.payload]));
}
