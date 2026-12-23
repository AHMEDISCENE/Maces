/**
 * Jupiter swaps, the Ultra API: Jupiter finds the route across Solana DEXes and builds the
 * transaction; the user's own wallet signs it in their browser; Jupiter sends it to the network.
 * Maces never holds keys or funds. It only passes the order and the signed transaction along.
 *
 * Base URL and key come from settings, so a change on Jupiter's side needs no code change:
 *   JUPITER_API_KEY set     -> https://api.jup.ag (key sent in x-api-key)
 *   JUPITER_API_KEY empty   -> https://lite-api.jup.ag (free, keyless)
 *   JUPITER_BASE_URL        -> overrides either
 */

export interface JupiterOptions {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface SwapOrder {
  requestId: string;
  /** Base64 transaction for the taker to sign; null when no taker was given or no route exists. */
  transaction: string | null;
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  minimumOutputAmount: string | null;
  priceImpactPct: string | null;
  slippageBps: number | null;
  feeBps: number | null;
  router: string | null;
  gasless: boolean;
  /** Network fees in lamports, and the refundable deposit a new coin account needs. Null when Jupiter does not say. */
  networkLamports?: number | null;
  depositLamports?: number | null;
  /** Jupiter's reason when it could not build a transaction (e.g. not enough balance). */
  errorMessage: string | null;
  /** Where the order goes, e.g. ["Raydium CLMM 71%", "Whirlpool 29%"], when Jupiter says. */
  route: string[];
}

export interface SwapResult {
  status: "Success" | "Failed";
  signature: string | null;
  error: string | null;
  code: number | null;
  inputAmount: string | null;
  outputAmount: string | null;
}

export class JupiterError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export class Jupiter {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: JupiterOptions = {}) {
    this.baseUrl = (opts.baseUrl || (opts.apiKey ? "https://api.jup.ag" : "https://lite-api.jup.ag")).replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async call<T>(method: "GET" | "POST", path: string, query?: Record<string, string>, body?: unknown): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.opts.apiKey) headers["x-api-key"] = this.opts.apiKey;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.opts.timeoutMs ?? 15_000);
    try {
      const res = await this.fetchImpl(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal });
      const text = await res.text();
      let data: any = null;
      try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
      if (!res.ok) {
        // Never echo the URL or headers: keep the key out of logs and answers.
        const why = (data && (data.error || data.errorMessage || data.message)) || `Jupiter answered ${res.status}`;
        throw new JupiterError(String(why).slice(0, 200), res.status);
      }
      return data as T;
    } catch (e) {
      if (e instanceof JupiterError) throw e;
      throw new JupiterError(ctl.signal.aborted ? "Jupiter took too long to answer" : "Could not reach Jupiter", 502);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Which of these mints Jupiter marks as verified (Tokens API v2 search, up to 100 mints per call).
   * Best effort: any error means "no answer", never "not verified".
   */
  async verified(mints: string[], creationDates?: Map<string, string>): Promise<Set<string>> {
    const out = new Set<string>();
    for (let i = 0; i < mints.length; i += 100) {
      const chunk = mints.slice(i, i + 100);
      const d = await this.call<any>("GET", "/tokens/v2/search", { query: chunk.join(",") });
      for (const t of Array.isArray(d) ? d : []) {
        const id = t?.id ?? t?.address ?? t?.mint;
        // A pool can be younger than the mint. Never substitute its launch for the creation date.
        if (creationDates && chunk.includes(id) && typeof t.createdAt === "string") {
          const created = Date.parse(t.createdAt);
          const pool = Date.parse(t.firstPool?.createdAt);
          if (Number.isFinite(created) && created > 0 && created <= Date.now() &&
              (!Number.isFinite(pool) || created <= pool)) creationDates.set(id, new Date(created).toISOString());
        }
        if (typeof id === "string" && (t.isVerified === true || (Array.isArray(t.tags) && t.tags.includes("verified")))) out.add(id);
      }
    }
    return out;
  }

  async developer(mint: string): Promise<string | null> {
    const rows = await this.call<{ id: string; dev?: string }[]>("GET", "/tokens/v2/search", { query: mint });
    const dev = rows.find(row => row.id === mint)?.dev;
    return typeof dev === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(dev) ? dev : null;
  }

  /** A quote and, with a taker, the transaction for that wallet to sign. Amount is in base units. */
  async order(p: { inputMint: string; outputMint: string; amount: string; taker?: string | null; excludeRouters?: string[]; slippageBps?: number }): Promise<SwapOrder> {
    const q: Record<string, string> = { inputMint: p.inputMint, outputMint: p.outputMint, amount: p.amount };
    if (p.taker) q.taker = p.taker;
    if (p.slippageBps != null) q.slippageBps = String(p.slippageBps);
    if (p.excludeRouters?.length) q.excludeRouters = p.excludeRouters.join(",");
    const d = await this.call<any>("GET", "/ultra/v1/order", q);
    if (!d || (d.outAmount == null && !d.errorMessage && !d.error)) throw new JupiterError("Jupiter returned no route for this pair", 502);
    return {
      requestId: String(d.requestId ?? ""),
      transaction: typeof d.transaction === "string" && d.transaction ? d.transaction : null,
      inputMint: String(d.inputMint ?? p.inputMint),
      outputMint: String(d.outputMint ?? p.outputMint),
      inAmount: String(d.inAmount ?? p.amount),
      outAmount: String(d.outAmount ?? "0"),
      minimumOutputAmount: d.swapMode === "ExactIn" && typeof d.otherAmountThreshold === "string" &&
        /^\d+$/.test(d.otherAmountThreshold) ? d.otherAmountThreshold : null,
      priceImpactPct: d.priceImpactPct != null ? String(d.priceImpactPct) : null,
      slippageBps: d.slippageBps != null && Number.isFinite(Number(d.slippageBps)) ? Number(d.slippageBps) : null,
      feeBps: d.feeBps != null && Number.isFinite(Number(d.feeBps)) ? Number(d.feeBps) : null,
      router: d.router ?? d.swapType ?? null,
      gasless: d.gasless === true,
      networkLamports: d.signatureFeeLamports != null ? (Number(d.signatureFeeLamports) || 0) + (Number(d.prioritizationFeeLamports) || 0) : null,
      depositLamports: d.rentFeeLamports != null ? Number(d.rentFeeLamports) || 0 : null,
      errorMessage: d.errorMessage ?? d.error ?? null,
      route: routeOf(d.routePlan),
    };
  }

  /** Ultra quotes exact input. Use an indicative quote to size it, then require a live
   * minimum output that covers the requested shortfall before returning a signable order. */
  async orderForMinimum(p: { inputMint: string; outputMint: string; minimumOutput: string; taker: string }): Promise<SwapOrder> {
    const target = BigInt(p.minimumOutput);
    const limit = 2n ** 64n - 1n;
    const asUnits = (s: string | null) => s && /^\d+$/.test(s) ? BigInt(s) : 0n;
    const size = (input: bigint, output: bigint) => (input * target * 1002n + output * 1000n - 1n) / (output * 1000n);
    const reverse = await this.order({ inputMint: p.outputMint, outputMint: p.inputMint, amount: p.minimumOutput }).catch((e) => {
      if (e instanceof JupiterError && e.status === 429) throw e;
      return null;
    });
    let amount = asUnits(reverse?.outAmount ?? null);
    if (amount > 0n) {
      amount = size(amount, target);
    } else {
      // A small request may be below the reverse quote's minimum. Probe forward without a wallet.
      const seed = p.inputMint === "So11111111111111111111111111111111111111112" ? 20_000_000n : 1_000_000n;
      const probe = await this.order({ inputMint: p.inputMint, outputMint: p.outputMint, amount: String(seed) });
      const output = asUnits(probe.minimumOutputAmount);
      if (!output) throw new JupiterError(probe.errorMessage || "Jupiter has no quote for this payment.", 400);
      amount = size(seed, output);
    }
    for (let attempt = 0; attempt < 3 && amount <= limit; attempt++) {
      const order = await this.order({ inputMint: p.inputMint, outputMint: p.outputMint, amount: String(amount), taker: p.taker });
      if (order.inputMint !== p.inputMint || order.outputMint !== p.outputMint || order.inAmount !== String(amount)) break;
      if (!order.transaction || !order.requestId) throw new JupiterError(order.errorMessage || "Jupiter could not build this payment swap.", 400);
      const minimum = asUnits(order.minimumOutputAmount);
      if (!minimum) break;
      if (minimum >= target) return order;
      amount = size(amount, minimum);
    }
    throw new JupiterError("Jupiter could not quote enough of the requested token. Try refreshing or switch the funding asset.", 400);
  }

  /** Sends the wallet-signed transaction. Jupiter lands it and reports the outcome. */
  async execute(p: { requestId: string; signedTransaction: string }): Promise<SwapResult> {
    const d = await this.call<any>("POST", "/ultra/v1/execute", undefined, { signedTransaction: p.signedTransaction, requestId: p.requestId });
    return {
      status: d?.status === "Success" ? "Success" : "Failed",
      signature: d?.signature ?? null,
      error: d?.status === "Success" ? null : String(d?.error ?? "The swap did not go through").slice(0, 200),
      code: Number.isFinite(Number(d?.code)) ? Number(d.code) : null,
      inputAmount: d?.inputAmountResult ?? d?.totalInputAmount ?? null,
      outputAmount: d?.outputAmountResult ?? d?.totalOutputAmount ?? null,
    };
  }
}

/** "Raydium CLMM 71%" per step of Jupiter's route plan; venues with the same name are added up. */
export function routeOf(plan: unknown): string[] {
  if (!Array.isArray(plan)) return [];
  const by = new Map<string, number>();
  for (const st of plan) {
    const label = typeof st?.swapInfo?.label === "string" ? st.swapInfo.label.slice(0, 40) : null;
    if (!label) continue;
    const share = Number.isFinite(Number(st.percent)) ? Number(st.percent) : Number.isFinite(Number(st.bps)) ? Number(st.bps) / 100 : 0;
    by.set(label, (by.get(label) ?? 0) + share);
  }
  const parts = [...by.entries()].sort((a, b) => b[1] - a[1]);
  return parts.length === 1 ? [parts[0]![0]] : parts.map(([l, v]) => (v > 0 ? `${l} ${Math.round(v)}%` : l));
}
