import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex } from "@noble/hashes/utils";
import { EVM_KEY, EVM_MAJORS, type EvmNetwork } from "../market/networks.js";

/**
 * Talking to Ethereum, Base, BNB Chain and HyperEVM directly, through free public endpoints (or your own,
 * from the environment). Only reads: Maces never holds a key, so it can never send anything.
 */
export const EVM_NETWORKS = ["ethereum", "base", "bsc", "hyperevm"] as const satisfies readonly EvmNetwork[];
/** How swaps and wallets name a chain's own coin, which has no contract. */
export const NATIVE = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
export const CHAINS: Record<EvmNetwork, { id: number; name: string; coin: string; coinName: string; wrapped: string; rpc: string[] }> = {
  ethereum: { id: 1, name: "Ethereum", coin: "ETH", coinName: "Ether", wrapped: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", rpc: ["https://ethereum-rpc.publicnode.com"] },
  base: { id: 8453, name: "Base", coin: "ETH", coinName: "Ether", wrapped: "0x4200000000000000000000000000000000000006", rpc: ["https://base-rpc.publicnode.com", "https://mainnet.base.org"] },
  bsc: { id: 56, name: "BNB Chain", coin: "BNB", coinName: "BNB", wrapped: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", rpc: ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.bnbchain.org"] },
  hyperevm: { id: 999, name: "HyperEVM", coin: "HYPE", coinName: "Hyperliquid", wrapped: "0x5555555555555555555555555555555555555555", rpc: ["https://rpc.hyperliquid.xyz/evm", "https://hyperliquid.drpc.org"] },
};

/**
 * One coin on one chain as a single text key, "base:0x...". The same address can be a different coin
 * on another chain, so wallets, swaps and hidden coins are always stored under this key.
 */
export const coinKey = (n: EvmNetwork, address: string) => n + ":" + address;
export function splitKey(key: string): { network: EvmNetwork; address: string } | null {
  const i = key.indexOf(":"), n = EVM_NETWORKS.find((x) => x === key.slice(0, i)), address = key.slice(i + 1);
  return n && EVM_KEY.test(address) ? { network: n, address } : null;
}
export const wrappedOf = (n: EvmNetwork, address: string) => (address === NATIVE ? CHAINS[n].wrapped : address);
export const isStable = (n: EvmNetwork, address: string) => EVM_MAJORS.some((m) => m.network === n && m.address === address && /^USD/.test(m.symbol));

// ---- The little of the contract language Maces needs ----
const utf8 = (s: string) => new TextEncoder().encode(s);
export const keccakHex = (s: string | Uint8Array) => bytesToHex(keccak_256(typeof s === "string" ? utf8(s) : s));
export const word = (v: string | bigint | number) => (typeof v === "string" ? v.replace(/^0x/, "").toLowerCase() : v.toString(16)).padStart(64, "0");
export const call = {
  balanceOf: (who: string) => "0x70a08231" + word(who),
  allowance: (owner: string, spender: string) => "0xdd62ed3e" + word(owner) + word(spender),
  approve: (spender: string, amount: bigint) => "0x095ea7b3" + word(spender) + word(amount),
  decimals: () => "0x313ce567",
};
/** The mixed-case spelling wallets show, which doubles as a typing check. */
export function checksum(address: string): string {
  const a = address.toLowerCase().slice(2), h = keccakHex(a);
  return "0x" + [...a].map((c, i) => (parseInt(h[i]!, 16) >= 8 ? c.toUpperCase() : c)).join("");
}

const MULTICALL = "0xca11bde05977b3631167028862be2a173976ca11";
/** aggregate3((address,bool,bytes)[]): many reads in one request; one that fails doesn't spoil the rest. */
export function packCalls(calls: { to: string; data: string }[]): string {
  const items = calls.map((c) => {
    const d = c.data.slice(2), bytes = d.length / 2;
    return word(c.to) + word(1) + word(96) + word(bytes) + d.padEnd(Math.ceil(bytes / 32) * 64, "0");
  });
  let at = calls.length * 32;
  const heads = items.map((x) => { const h = word(at); at += x.length / 2; return h; });
  return "0x82ad56cb" + word(32) + word(calls.length) + heads.join("") + items.join("");
}
/** The first word each call answered, or null where it failed or answered nothing. */
export function unpackCalls(hex: string, count: number): (bigint | null)[] {
  const h = hex.slice(2), num = (byte: number) => { const w = h.slice(byte * 2, byte * 2 + 64); if (w.length !== 64) throw new Error("short answer"); return BigInt("0x" + w); };
  const list = Number(num(0)), n = Number(num(list));
  if (n !== count) throw new Error("wrong answer");
  return Array.from({ length: n }, (_, i) => {
    const item = list + 32 + Number(num(list + 32 + i * 32)), ok = num(item) === 1n, body = item + Number(num(item + 32));
    return ok && num(body) >= 32n ? num(body + 32) : null;
  });
}

export interface Receipt { ok: boolean; from: string; to: string | null; block: number; logs: { address: string; topics: string[]; data: string }[] }
export class ChainError extends Error { constructor(message: string, readonly reverted = false) { super(message); } }

export class Chains {
  constructor(private readonly urls: Partial<Record<EvmNetwork, string>> = {}, private readonly fetchImpl: typeof fetch = fetch) {}

  async rpc(n: EvmNetwork, method: string, params: unknown[]): Promise<any> {
    let last: unknown;
    for (const url of [this.urls[n], ...CHAINS[n].rpc].filter((u): u is string => !!u)) {
      try {
        const res = await this.fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(10_000) });
        const r = (await res.json()) as { result?: unknown; error?: { code?: number; message?: string } };
        // "This would fail" is an answer about the transaction, the same everywhere. Anything else: try the next endpoint.
        if (r.error && (r.error.code === 3 || /revert|insufficient funds|exceeds allowance|exceeds balance/i.test(r.error.message ?? ""))) throw new ChainError(String(r.error.message).slice(0, 200), true);
        if (r.error || r.result === undefined) throw new ChainError(`${CHAINS[n].name} did not answer`);
        return r.result;
      } catch (e) { if (e instanceof ChainError && e.reverted) throw e; last = e; }
    }
    throw last instanceof ChainError ? last : new ChainError(`${CHAINS[n].name} did not answer`);
  }

  async read(n: EvmNetwork, calls: { to: string; data: string }[]): Promise<(bigint | null)[]> {
    const chunks: { to: string; data: string }[][] = [];
    for (let i = 0; i < calls.length; i += 800) chunks.push(calls.slice(i, i + 800));
    const out: (bigint | null)[] = [];
    for (let i = 0; i < chunks.length; i += 3) // a few at a time: these endpoints are shared
      out.push(...(await Promise.all(chunks.slice(i, i + 3).map(async (c) => unpackCalls(await this.rpc(n, "eth_call", [{ to: MULTICALL, data: packCalls(c) }, "latest"]), c.length)))).flat());
    return out;
  }
  async native(n: EvmNetwork, who: string): Promise<bigint> { return BigInt(await this.rpc(n, "eth_getBalance", [who, "latest"])); }
  async balance(n: EvmNetwork, token: string, who: string): Promise<bigint> {
    if (token === NATIVE) return this.native(n, who);
    const [v] = await this.read(n, [{ to: token, data: call.balanceOf(who) }]);
    if (v == null) throw new ChainError("Couldn't read that coin's balance");
    return v;
  }
  async receipt(n: EvmNetwork, hash: string): Promise<Receipt | null> {
    const r = await this.rpc(n, "eth_getTransactionReceipt", [hash]);
    return r ? { ok: r.status === "0x1", from: String(r.from).toLowerCase(), to: r.to ? String(r.to).toLowerCase() : null, block: Number(r.blockNumber), logs: r.logs ?? [] } : null;
  }
}

/** Base units to a plain decimal string, exactly. */
export function units(raw: bigint, decimals: number): string {
  const s = String(raw).padStart(decimals + 1, "0"), i = s.length - decimals, part = s.slice(i).replace(/0+$/, "");
  return s.slice(0, i) + (part ? "." + part : "");
}
