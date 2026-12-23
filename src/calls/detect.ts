import bs58 from "bs58";
import { CONCENTRATION_EXEMPT, KNOWN_TOKENS } from "../risk/rules.js";

/** At most this many tokens are looked up per message, so one pasted list cannot burn credits. */
export const MAX_MENTIONS_PER_MESSAGE = 3;

// Base58 (no 0, O, I, l), 32 to 44 characters, not part of a longer word.
const ADDRESS = /(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![1-9A-HJ-NP-Za-km-z])/g;
// $BONK style tickers. Only well-known names are resolved: a bare ticker is ambiguous on Solana.
const CASHTAG = /\$([A-Za-z][A-Za-z0-9]{1,9})\b/g;

/** True when the text decodes to a 32-byte Solana public key. */
export function isSolanaKey(text: string): boolean {
  try {
    return bs58.decode(text).length === 32;
  } catch {
    return false;
  }
}

/**
 * Candidate token addresses mentioned in a chat message, in order of appearance.
 * Addresses come from plain text or links (DEX Screener, Birdeye, pump.fun, GeckoTerminal all put
 * the address in the URL). A candidate may still be a wallet or a pool: the caller checks with
 * CoinGecko. SOL and stablecoins are not calls.
 */
export function findTokenMentions(text: string): string[] {
  // Do not reinterpret an EVM contract or its ticker as a Solana call.
  text = text.split("\n").map(line => /\b0x[a-f0-9]{40}\b/i.test(line)
    ? line.replace(/\b0x[a-f0-9]{40}\b/ig," ").replace(CASHTAG," ") : line).join("\n");
  const found: string[] = [];
  const add = (a: string) => {
    if (!CONCENTRATION_EXEMPT.has(a) && !found.includes(a)) found.push(a);
  };
  for (const m of text.matchAll(ADDRESS)) if (isSolanaKey(m[0])) add(m[0]);
  for (const m of text.matchAll(CASHTAG)) {
    const known = KNOWN_TOKENS[m[1]!.toUpperCase()];
    if (known) add(known);
  }
  return found.slice(0, MAX_MENTIONS_PER_MESSAGE);
}
