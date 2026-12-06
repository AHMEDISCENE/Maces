/**
 * Jupiter Perpetuals, through Jupiter's Perps API (v2). Jupiter builds each transaction (open,
 * close, take profit, stop loss, collateral); the user's own wallet signs it in the browser;
 * Jupiter submits it, adding its keeper's signature where the program needs one.
 * Maces never holds keys or funds: it asks for the transaction, checks the signed one is the
 * same transaction, and passes it on.
 *
 * Amounts follow the API: USD values are integers scaled by 1e6, token amounts are raw units,
 * slippage is in basis points, leverage is a decimal string.
 */

export const PERP_ASSETS = ["SOL", "ETH", "BTC"] as const;
export type PerpAsset = (typeof PERP_ASSETS)[number];
export type PerpSide = "long" | "short";
export type PerpToken = PerpAsset | "USDC";

/** Mints Jupiter Perps trades and takes as collateral. */
export const PERP_MINTS = {
  SOL: "So11111111111111111111111111111111111111112",
  BTC: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh",
  ETH: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs",
  USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  USDT: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
} as const;
export const PERP_DECIMALS: Record<string, number> = { SOL: 9, BTC: 8, ETH: 8, USDC: 6, USDT: 6 };

export type PerpAction = "increase-position" | "decrease-position" | "create-tpsl" | "update-tpsl" | "cancel-tpsl";

export interface PerpTxResponse { serializedTxBase64: string | null; txMetadata?: unknown; [k: string]: unknown }

export interface PerpPosition {
  asset: PerpAsset;
  assetMint: string;
  collateralToken: string;
  collateralMint: string;
  positionPubkey: string;
  side: PerpSide;
  leverage: string;
  sizeUsd: string;
  sizeTokenAmount: string;
  collateralUsd: string;
  valueUsd: string;
  entryPriceUsd: string;
  markPriceUsd: string;
  liquidationPriceUsd: string;
  openFeesUsd: string;
  closeFeesUsd: string;
  borrowFeesUsd: string;
  totalFeesUsd: string;
  pnlBeforeFeesUsd: string;
  pnlBeforeFeesPct: string;
  pnlAfterFeesUsd: string;
  pnlAfterFeesPct: string;
  createdTime: number;
  updatedTime: number;
  tpslRequests: { positionRequestPubkey: string; requestType: "tp" | "sl"; triggerPriceUsd: string | null; entirePosition: boolean; sizeUsd: string }[];
}

export class PerpsError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export interface PerpsOptions { baseUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number }

export class JupiterPerps {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly opts: PerpsOptions = {}) {
    this.baseUrl = (opts.baseUrl || "https://perps-api.jup.ag/v1").replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async call<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, query?: Record<string, string>, body?: unknown): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { accept: "application/json", "x-perps-api-version": "v2", "x-client-name": "maces" };
    if (body !== undefined) headers["content-type"] = "application/json";
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.opts.timeoutMs ?? 15_000);
    try {
      const res = await this.fetchImpl(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal });
      const text = await res.text();
      let data: any = null;
      try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
      if (!res.ok) throw new PerpsError(String((data && (data.message || data.error)) || `Jupiter Perps answered ${res.status}`).slice(0, 200), res.status);
      return data as T;
    } catch (e) {
      if (e instanceof PerpsError) throw e;
      throw new PerpsError(ctl.signal.aborted ? "Jupiter Perps took too long to answer" : "Could not reach Jupiter Perps", 502);
    } finally { clearTimeout(timer); }
  }

  positions(walletAddress: string) { return this.call<{ count: number; dataList: PerpPosition[] }>("GET", "/positions", { walletAddress }); }
  marketStats(mint: string) { return this.call<{ price: string; priceChange24H: string; priceHigh24H: string; priceLow24H: string; volume: string }>("GET", "/market-stats", { mint }); }
  poolInfo(mint: string) { return this.call<Record<string, string>>("GET", "/pool-info", { mint }); }
  collateralLimits(inputMint: string, positionPubkey: string) { return this.call<Record<string, string>>("GET", "/positions/collateral-limits", { inputMint, positionPubkey }); }
  increase(body: Record<string, unknown>) { return this.call<PerpTxResponse & { quote: Record<string, string>; positionPubkey: string | null }>("POST", "/positions/increase", undefined, body); }
  decrease(body: Record<string, unknown>) { return this.call<PerpTxResponse & { quote: Record<string, string>; positionPubkey: string }>("POST", "/positions/decrease", undefined, body); }
  createTpsl(body: Record<string, unknown>) { return this.call<PerpTxResponse>("POST", "/tpsl", undefined, { ...body, transactionType: "instant" }); }
  updateTpsl(body: Record<string, unknown>) { return this.call<PerpTxResponse>("PATCH", "/tpsl", undefined, { ...body, transactionType: "instant" }); }
  cancelTpsl(body: Record<string, unknown>) { return this.call<PerpTxResponse>("DELETE", "/tpsl", undefined, body); }
  execute(action: PerpAction, serializedTxBase64: string) { return this.call<{ action: string; txid: string }>("POST", "/transaction/execute", undefined, { action, serializedTxBase64 }); }
}

/**
 * The message part of a serialized Solana transaction (everything after the signatures).
 * Two copies of the same transaction have the same message even after signing.
 */
export function txMessage(b64: string): Buffer | null {
  try {
    const buf = Buffer.from(b64, "base64");
    let n = 0, shift = 0, i = 0;
    for (;;) { const b = buf[i++]; if (b === undefined) return null; n |= (b & 0x7f) << shift; if (!(b & 0x80)) break; shift += 7; if (shift > 21) return null; }
    const start = i + n * 64;
    return start < buf.length ? buf.subarray(start) : null;
  } catch { return null; }
}
