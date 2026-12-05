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
  priceImpactPct: string | null;
  slippageBps: number | null;
  feeBps: number | null;
  router: string | null;
  gasless: boolean;
  /** Jupiter's reason when it could not build a transaction (e.g. not enough balance). */
  errorMessage: string | null;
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

  /** A quote and, with a taker, the transaction for that wallet to sign. Amount is in base units. */
  async order(p: { inputMint: string; outputMint: string; amount: string; taker?: string | null }): Promise<SwapOrder> {
    const q: Record<string, string> = { inputMint: p.inputMint, outputMint: p.outputMint, amount: p.amount };
    if (p.taker) q.taker = p.taker;
    const d = await this.call<any>("GET", "/ultra/v1/order", q);
    if (!d || (d.outAmount == null && !d.errorMessage && !d.error)) throw new JupiterError("Jupiter returned no route for this pair", 502);
    return {
      requestId: String(d.requestId ?? ""),
      transaction: typeof d.transaction === "string" && d.transaction ? d.transaction : null,
      inputMint: String(d.inputMint ?? p.inputMint),
      outputMint: String(d.outputMint ?? p.outputMint),
      inAmount: String(d.inAmount ?? p.amount),
      outAmount: String(d.outAmount ?? "0"),
      priceImpactPct: d.priceImpactPct != null ? String(d.priceImpactPct) : null,
      slippageBps: Number.isFinite(Number(d.slippageBps)) ? Number(d.slippageBps) : null,
      feeBps: Number.isFinite(Number(d.feeBps)) ? Number(d.feeBps) : null,
      router: d.router ?? d.swapType ?? null,
      gasless: d.gasless === true,
      errorMessage: d.errorMessage ?? d.error ?? null,
    };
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
