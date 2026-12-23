/** The chains Maces reads, by Maces' own name. `cg` is CoinGecko's network id for the same chain. */
export const NETWORKS = ["solana", "ethereum", "base", "bsc", "hyperevm"] as const;
export type Network = (typeof NETWORKS)[number];
/** Any chain Maces reads that isn't Solana. */
export type EvmChain = Exclude<Network, "solana">;
/**
 * The chains Maces can hold wallets, swap, pay and copy on. HyperEVM is for tracking only until
 * there is a risk checker that covers it, so it is never in this list.
 */
export const TRADE_NETWORKS = ["solana", "ethereum", "base", "bsc"] as const satisfies readonly Network[];
export type TradeNetwork = (typeof TRADE_NETWORKS)[number];
export type EvmNetwork = Exclude<TradeNetwork, "solana">;
export const canTrade = (n: string): n is TradeNetwork => (TRADE_NETWORKS as readonly string[]).includes(n);
/** Hyperliquid's perps are not on a chain of their own in Settings: the Hyperliquid switch covers both. */
export const PERPS = "hyperliquid";
export const switchFor = (network: string) => (network === PERPS ? "hyperevm" : network);
export const CHAIN_NAME: Record<string, string> = { solana: "Solana", ethereum: "Ethereum", base: "Base", bsc: "BNB Chain", hyperevm: "HyperEVM", hyperliquid: "Hyperliquid" };
export const CG_ID: Record<Network, string> = { solana: "solana", ethereum: "eth", base: "base", bsc: "bsc", hyperevm: "hyperevm" };
const FROM_CG = new Map(NETWORKS.map((n) => [CG_ID[n], n]));
export const EVM_KEY = /^0x[0-9a-f]{40}$/;

/** "eth_0xabc" as CoinGecko writes it, split into Maces' chain name and the address. */
export function splitId(id: string): { network: Network | null; address: string } {
  const i = id.indexOf("_");
  const network = i > 0 ? (FROM_CG.get(id.slice(0, i)) ?? null) : null;
  const address = id.slice(i + 1);
  return { network, address: network && network !== "solana" ? address.toLowerCase() : address };
}

/** A comma list from the browser, kept to chains Maces knows. Empty or unknown means Solana only. */
export function parseNetworks(raw: string | undefined, evmOn: boolean): Network[] {
  const asked = new Set(String(raw ?? "").split(","));
  const list = NETWORKS.filter((n) => asked.has(n) && (evmOn || n === "solana"));
  return list.length ? list : ["solana"];
}

/**
 * The coins people search for by name on each EVM chain, and the ones pools are priced in.
 * `home` marks the chain's own coin, so "BNB" finds BNB Chain's before a copy elsewhere.
 * A quote coin is never listed as the thing being traded in Explore.
 */
export const EVM_MAJORS: { network: EvmChain; address: string; symbol: string; words: string[]; home?: boolean; quote?: boolean }[] = [
  { network: "bsc", address: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", symbol: "WBNB", words: ["bnb", "wbnb", "binance", "binance coin", "wrapped bnb"], home: true, quote: true },
  { network: "ethereum", address: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", symbol: "WETH", words: ["eth", "ethereum", "weth", "ether", "wrapped ether"], home: true, quote: true },
  { network: "base", address: "0x4200000000000000000000000000000000000006", symbol: "WETH", words: ["eth", "ethereum", "weth", "ether", "wrapped ether"], quote: true },
  { network: "ethereum", address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", symbol: "USDC", words: ["usdc", "usd coin"], quote: true },
  { network: "base", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", symbol: "USDC", words: ["usdc", "usd coin"], quote: true },
  { network: "bsc", address: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", symbol: "USDC", words: ["usdc", "usd coin"], quote: true },
  { network: "ethereum", address: "0xdac17f958d2ee523a2206206994597c13d831ec7", symbol: "USDT", words: ["usdt", "tether"], quote: true },
  { network: "bsc", address: "0x55d398326f99059ff775485246999027b3197955", symbol: "USDT", words: ["usdt", "tether"], quote: true },
  { network: "ethereum", address: "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599", symbol: "WBTC", words: ["btc", "bitcoin", "wbtc", "wrapped bitcoin"] },
  { network: "base", address: "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf", symbol: "CBBTC", words: ["btc", "bitcoin", "cbbtc"] },
  { network: "hyperevm", address: "0x5555555555555555555555555555555555555555", symbol: "WHYPE", words: ["hype", "whype", "hyperliquid", "wrapped hype"], home: true, quote: true },
  { network: "hyperevm", address: "0xb88339cb7199b77e23db6e890353e22632ba630f", symbol: "USDC", words: ["usdc", "usd coin"], quote: true },
];
/** Native coins show up in newer pools as the zero address. */
const EVM_QUOTES = new Set(["0x0000000000000000000000000000000000000000", ...EVM_MAJORS.filter((m) => m.quote).map((m) => m.network + ":" + m.address)]);
export const isEvmQuote = (network: Network, address: string) => EVM_QUOTES.has(address) || EVM_QUOTES.has(network + ":" + address);

/** Well-known contracts per EVM chain, for spotting copies of their names. */
export function knownOn(network: Network): Record<string, string> {
  return Object.fromEntries(EVM_MAJORS.filter((m) => m.network === network).map((m) => [m.symbol, m.address]));
}
export function evmMajorsFor(q: string, network: Network) {
  const k = q.trim().toLowerCase();
  if (k.length < 2) return [];
  return EVM_MAJORS.filter((m) => m.network === network && m.words.some((w) => w === k || (k.length >= 3 && w.startsWith(k))));
}
