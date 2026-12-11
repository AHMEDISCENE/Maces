/**
 * Jupiter Trigger Order API V2 (https://developers.jup.ag/docs/trigger), the engine behind trade
 * plans: take profit, stop loss and buy-the-dip orders that fill while you're away.
 *
 * Each wallet signs a sign-in message once; Jupiter's access and refresh tokens stay in this
 * server's memory only (never stored, never sent to the browser). A restart means one more
 * signature. Coins for an order sit in Jupiter's vault for that wallet (run by Privy) until the
 * order fills, expires or is cancelled; Maces never holds them.
 */
export class TriggerError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

interface Session { access: string; refresh: string; expiresAt: number }
export interface TriggerOrder {
  id: string; orderType: string; orderState: string; inputMint: string; outputMint: string;
  initialInputAmount?: string; remainingInputAmount?: string; outputAmount?: string | null; triggerPriceUsd?: number; fillPercent?: number | null;
}
export interface DcaOrder {
  id: string; inputMint: string; outputMint: string; inputAmountInitial: string; inputAmountUsed?: string; outputAmountTotal?: string;
  amountPerRound?: string; numberOfRounds?: number; roundsFilled?: number; intervalSeconds?: number; nextFillAt?: string | null; state?: string; displayState?: string; createdAt?: string;
}
type Fetch = typeof fetch;

export class Trigger {
  private sessions = new Map<string, Session>();
  readonly base: string;
  constructor(private o: { apiKey: string; baseUrl?: string; fetch?: Fetch; now?: () => number }) {
    this.base = (o.baseUrl || "https://api.jup.ag/trigger/v2").replace(/\/+$/, "");
  }
  private get now() { return this.o.now ?? Date.now; }

  private async call<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
    const headers: Record<string, string> = { "x-api-key": this.o.apiKey, accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (token) headers.authorization = `Bearer ${token}`;
    let res: Response;
    try { res = await (this.o.fetch ?? fetch)(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000) }); }
    catch { throw new TriggerError(502, "Jupiter didn't answer. Try again in a moment."); }
    const text = await res.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok) {
      const d = data as { error?: string; message?: string } | null;
      throw new TriggerError(res.status, d?.error || d?.message || `Jupiter answered ${res.status}`);
    }
    return data as T;
  }

  /** Step 1 of signing in: the message the wallet signs. */
  async challenge(wallet: string): Promise<string> {
    const r = await this.call<{ challenge?: string }>("POST", "/auth/challenge", { walletPubkey: wallet, type: "message" });
    if (!r.challenge) throw new TriggerError(502, "Jupiter sent no sign-in message");
    return r.challenge;
  }
  /** Step 2: the base58 signature of that message. */
  async verify(wallet: string, signature58: string): Promise<void> {
    const r = await this.call<{ accessToken: string; refreshToken: string; expiresAt: string }>("POST", "/auth/verify",
      { type: "message", walletPubkey: wallet, signature: signature58, authMode: "access_refresh" });
    this.sessions.set(wallet, { access: r.accessToken, refresh: r.refreshToken, expiresAt: Date.parse(r.expiresAt) || this.now() + 14 * 60_000 });
  }
  signedIn(wallet: string): boolean { return this.sessions.has(wallet); }

  /** A fresh access token, refreshed when it's within a minute of expiring. Throws 401 when the wallet must sign in again. */
  private async token(wallet: string): Promise<string> {
    const s = this.sessions.get(wallet);
    if (!s) throw new TriggerError(401, "Sign in to Jupiter orders with your wallet first");
    if (s.expiresAt - this.now() > 60_000) return s.access;
    try {
      const r = await this.call<{ accessToken: string; refreshToken: string; expiresAt: string }>("POST", "/auth/refresh", { refreshToken: s.refresh });
      const next = { access: r.accessToken, refresh: r.refreshToken, expiresAt: Date.parse(r.expiresAt) || this.now() + 14 * 60_000 };
      this.sessions.set(wallet, next);
      return next.access;
    } catch {
      this.sessions.delete(wallet);
      throw new TriggerError(401, "Your Jupiter sign-in expired. Sign again with your wallet.");
    }
  }
  private async authed<T>(wallet: string, method: string, path: string, body?: unknown): Promise<T> {
    return this.call<T>(method, path, body, await this.token(wallet));
  }

  /** The wallet's vault, made on first use. */
  async ensureVault(wallet: string): Promise<void> {
    try { await this.authed(wallet, "GET", "/vault"); }
    catch (e) { if (e instanceof TriggerError && e.status === 404) await this.authed(wallet, "GET", "/vault/register"); else throw e; }
  }
  /** An unsigned deposit for one order. */
  async craftDeposit(wallet: string, d: { inputMint: string; outputMint: string; amount: string; subType: "single" | "oco" }): Promise<{ transaction: string; requestId: string }> {
    const r = await this.authed<{ transaction?: string; requestId?: string }>(wallet, "POST", "/deposit/craft",
      { inputMint: d.inputMint, outputMint: d.outputMint, userAddress: wallet, amount: d.amount, orderType: "price", orderSubType: d.subType });
    if (!r.transaction || !r.requestId) throw new TriggerError(502, "Jupiter didn't build the deposit");
    return { transaction: r.transaction, requestId: r.requestId };
  }
  async createOrder(wallet: string, body: Record<string, unknown>): Promise<{ id: string; txSignature: string }> {
    return this.authed(wallet, "POST", "/orders/price", { ...body, userPubkey: wallet });
  }
  async updateOrder(wallet: string, id: string, body: Record<string, unknown>): Promise<void> {
    await this.authed(wallet, "PATCH", `/orders/price/${encodeURIComponent(id)}`, body);
  }
  async cancel(wallet: string, id: string): Promise<{ transaction: string; requestId: string }> {
    return this.authed(wallet, "POST", `/orders/price/cancel/${encodeURIComponent(id)}`, {});
  }
  async confirmCancel(wallet: string, id: string, signedTransaction: string, cancelRequestId: string): Promise<void> {
    await this.authed(wallet, "POST", `/orders/price/confirm-cancel/${encodeURIComponent(id)}`, { signedTransaction, cancelRequestId });
  }
  // ---- DCA: one deposit split into equal rounds, swapped every interval; output goes to the wallet ----
  async craftDcaDeposit(wallet: string, d: { inputMint: string; outputMint: string; amount: string }): Promise<{ transaction: string; requestId: string }> {
    const r = await this.authed<{ transaction?: string; requestId?: string }>(wallet, "POST", "/deposit/craft",
      { inputMint: d.inputMint, outputMint: d.outputMint, userAddress: wallet, amount: d.amount, orderType: "dca" });
    if (!r.transaction || !r.requestId) throw new TriggerError(502, "Jupiter didn't build the deposit");
    return { transaction: r.transaction, requestId: r.requestId };
  }
  async createDca(wallet: string, body: Record<string, unknown>): Promise<{ id: string; txSignature: string }> {
    return this.authed(wallet, "POST", "/orders/dca", { ...body, userPubkey: wallet, orderType: "time_based" });
  }
  async dcaOrders(wallet: string, state: "active" | "past"): Promise<DcaOrder[]> {
    const r = await this.authed<{ orders?: DcaOrder[] }>(wallet, "GET", `/orders/history/dca?state=${state}&limit=50`);
    return r.orders ?? [];
  }
  async cancelDca(wallet: string, id: string): Promise<{ transaction: string; requestId: string; refundAmount: string }> {
    return this.authed(wallet, "POST", `/orders/dca/cancel/${encodeURIComponent(id)}`, {});
  }
  async confirmCancelDca(wallet: string, id: string, signedTransaction: string, cancelRequestId: string): Promise<void> {
    await this.authed(wallet, "POST", `/orders/dca/confirm-cancel/${encodeURIComponent(id)}`, { signedTransaction, cancelRequestId });
  }
  /** Every price order this wallet has (active and past), newest first. */
  async orders(wallet: string): Promise<TriggerOrder[]> {
    const out: TriggerOrder[] = [];
    for (const state of ["active", "past"]) {
      const r = await this.authed<{ orders?: TriggerOrder[] }>(wallet, "GET", `/orders/history?state=${state}&limit=100`);
      out.push(...(r.orders ?? []));
    }
    return out;
  }
}
