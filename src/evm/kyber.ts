import type { EvmNetwork } from "../market/networks.js";
import { call, keccakHex, NATIVE, type Receipt } from "./chain.js";

/**
 * Swaps on Ethereum, Base and BNB Chain through KyberSwap, which finds the route and builds the
 * transaction. No key is needed. Maces reads the transaction back before the wallet sees it and
 * refuses one that isn't exactly what was shown.
 */
/** KyberSwap's router, the same address on every chain. The only contract Maces ever asks a wallet to allow or call. */
export const ROUTER = "0x6131b5fae19ea4f9d964eac0408e4408b66337b5";
const SWAP = "0xe21fd0e9"; // swap((address,address,bytes,(address,address,address[],uint256[],address[],uint256[],address,uint256,uint256,uint256,bytes),bytes))
const SWAPPED = "0x" + keccakHex("Swapped(address,address,address,address,uint256,uint256)");
const TRANSFER = "0x" + keccakHex("Transfer(address,address,uint256)");

export class SwapError extends Error { constructor(message: string, readonly status = 502) { super(message); } }
export interface Route { summary: Record<string, unknown>; amountOut: bigint; gas: bigint; gasPrice: bigint; gasUsd: number | null; inUsd: number | null; outUsd: number | null; venues: string[] }
export interface SwapFacts { tokenIn: string; tokenOut: string; receiver: string; amountIn: bigint; minOut: bigint; fees: number; flags: bigint }

/** What a swap transaction really does, read from the transaction itself. */
export function readSwap(data: string): SwapFacts {
  if (!data.startsWith(SWAP)) throw new SwapError("KyberSwap sent a transaction Maces can't check, so it was stopped");
  const h = data.slice(10), num = (byte: number) => { const w = h.slice(byte * 2, byte * 2 + 64); if (w.length !== 64) throw new SwapError("KyberSwap sent an incomplete transaction"); return BigInt("0x" + w); };
  const addr = (byte: number) => "0x" + num(byte).toString(16).padStart(40, "0");
  const at = (v: bigint) => { if (v > 1_000_000n) throw new SwapError("KyberSwap sent an incomplete transaction"); return Number(v); };
  const top = at(num(0)), d = top + at(num(top + 96));
  return { tokenIn: addr(d), tokenOut: addr(d + 32), fees: at(num(d + at(num(d + 128)))), receiver: addr(d + 192), amountIn: num(d + 224), minOut: num(d + 256), flags: num(d + 288) };
}

/** What actually changed hands, from the finished transaction. */
export function readResult(r: Receipt, wallet: string, tokenIn: string, tokenOut: string): { spent: bigint | null; got: bigint | null } {
  const moved = (token: string, side: 1 | 2) => {
    const hits = r.logs.filter((l) => l.address.toLowerCase() === token && l.topics[0] === TRANSFER && l.topics.length === 3 && "0x" + l.topics[side]!.slice(-40).toLowerCase() === wallet);
    return hits.length ? hits.reduce((s, l) => s + BigInt(l.data), 0n) : null;
  };
  const e = r.logs.find((l) => l.address.toLowerCase() === ROUTER && l.topics[0] === SWAPPED && l.data.length >= 2 + 6 * 64);
  const w = (i: number) => BigInt("0x" + e!.data.slice(2 + i * 64, 66 + i * 64));
  // Coins with a transfer tax arrive short of what the router reports, so the wallet's own transfers come first.
  return { spent: (tokenIn === NATIVE ? null : moved(tokenIn, 1)) ?? (e ? w(4) : null), got: (tokenOut === NATIVE ? null : moved(tokenOut, 2)) ?? (e ? w(5) : null) };
}

export const allowTx = (token: string, amount: bigint) => ({ to: token, data: call.approve(ROUTER, amount), value: "0x0" });

export class Kyber {
  constructor(private readonly fetchImpl: typeof fetch = fetch, private readonly base = "https://aggregator-api.kyberswap.com") {}

  private async ask(n: EvmNetwork, path: string, init: RequestInit = {}): Promise<any> {
    let r: any, status = 0;
    try {
      const res = await this.fetchImpl(`${this.base}/${n}/api/v1/${path}`, { ...init, headers: { "x-client-id": "maces", accept: "application/json", ...(init.headers as Record<string, string>) }, signal: AbortSignal.timeout(10_000) });
      status = res.status;
      r = await res.json();
    } catch { throw new SwapError("KyberSwap isn't answering. Try again in a moment."); }
    if (r?.code === 0 && r.data) return r.data;
    if (r?.code === 4008 || r?.code === 4010) throw new SwapError("No route for this swap. Try another amount or coin.", 400);
    if (r?.code === 4011) throw new SwapError("KyberSwap doesn't know this coin.", 400);
    if (status === 429) throw new SwapError("KyberSwap is busy. Try again in a few seconds.", 429);
    throw new SwapError("KyberSwap couldn't quote this swap. Try again in a moment.");
  }

  async route(n: EvmNetwork, tokenIn: string, tokenOut: string, amountIn: bigint): Promise<Route> {
    const d = await this.ask(n, `routes?tokenIn=${tokenIn}&tokenOut=${tokenOut}&amountIn=${amountIn}`), s = d.routeSummary;
    if (String(d.routerAddress).toLowerCase() !== ROUTER || !/^\d+$/.test(String(s?.amountOut)) || s.amountOut === "0") throw new SwapError("KyberSwap sent an answer Maces can't use. Try again in a moment.");
    const usd = (v: unknown) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : null; }, whole = (v: unknown) => (/^\d+$/.test(String(v)) ? BigInt(String(v)) : 0n);
    const venues = [...new Set((s.route ?? []).flat().map((p: any) => String(p?.exchange ?? "").split("/").pop()!).filter(Boolean))] as string[];
    const gas = usd(s.gasUsd), l1 = usd(s.l1FeeUsd) ?? 0;
    return { summary: s, amountOut: BigInt(s.amountOut), gas: whole(s.gas), gasPrice: whole(s.gasPrice), gasUsd: gas == null ? null : gas + l1, inUsd: usd(s.amountInUsd), outUsd: usd(s.amountOutUsd), venues };
  }

  /** The transaction for a route, checked against what the person was shown. */
  async build(n: EvmNetwork, route: Route, p: { wallet: string; tokenIn: string; tokenOut: string; amountIn: bigint; minOut: bigint; slippageBps: number }): Promise<{ to: string; data: string; value: string; minOut: bigint }> {
    const d = await this.ask(n, "route/build", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ routeSummary: route.summary, sender: p.wallet, recipient: p.wallet, slippageTolerance: p.slippageBps, source: "maces" }) });
    const f = readSwap(String(d.data)), value = p.tokenIn === NATIVE ? p.amountIn : 0n;
    if (String(d.routerAddress).toLowerCase() !== ROUTER || BigInt(d.transactionValue ?? 0) !== value || f.tokenIn !== p.tokenIn || f.tokenOut !== p.tokenOut
      || f.receiver !== p.wallet || f.amountIn !== p.amountIn || f.fees !== 0 || (f.flags & 1n) !== 0n) throw new SwapError("KyberSwap's transaction didn't match this swap, so it was stopped");
    if (f.minOut < p.minOut) throw new SwapError("The price moved. Check the new amount and try again.", 409);
    return { to: ROUTER, data: String(d.data), value: "0x" + value.toString(16), minOut: f.minOut };
  }
}
