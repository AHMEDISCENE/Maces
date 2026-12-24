import {
  createPhoenixClient, MarginType, Side,
  baseUnitsToBaseLotsWithMarketParams, orderPriceUsdToTicksWithMarketParams,
} from "@ellipsis-labs/rise";
import {
  address, appendTransactionMessageInstructions, compileTransaction, createTransactionMessage, getBase64EncodedWireTransaction,
  pipe, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash, type Blockhash, type Instruction,
} from "@solana/kit";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { KNOWN_TOKENS } from "../risk/rules.js";
import { movesOf } from "../pay/transfer.js";

/**
 * Leveraged trading on Phoenix, Solana's fully on-chain perps exchange: crypto, stocks, gold, oil
 * and currencies, over a hundred markets. Maces builds each transaction for the user's own wallet,
 * checks it on Solana first (simulation), the wallet signs it in the browser, and Maces sends it
 * only if the steps are exactly the ones it built. Maces never holds keys or funds.
 *
 * Each trade is "isolated": the money you put in moves into its own Phoenix subaccount, so a trade
 * can only lose what you put into it. Opening one deposits the USDC from your wallet and places the
 * order in a single signature. Closing puts what is left back in your Phoenix balance; moving it to
 * your wallet is one more signature.
 */
export const PHOENIX_API = "https://perp-api.phoenix.trade";
const USDC = 1_000_000;
const SLIPPAGE = 0.02;
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const PRIORITY_MICRO_LAMPORTS = 50_000n;

export class PhoenixError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export interface PhxMarket {
  symbol: string; name: string; assetClass: string; logo: string | null; coinGeckoId: string | null;
  maxLeverage: number; takerFee: number; status: string; price: number | null; change24hPct: number | null;
  tickSize: number; baseLotsDecimals: number;
}
export interface PhxPosition {
  symbol: string; name: string; logo: string | null; subaccountIndex: number; side: "long" | "short";
  size: number; entryPrice: number; markPrice: number | null; valueUsd: number; collateralUsd: number;
  pnlUsd: number; pnlPct: number | null; leverage: number | null; liquidationPrice: number | null;
}
export interface PhxState { registered: boolean; balanceUsd: number; withdrawableUsd: number; positions: PhxPosition[] }
export interface Built { tx: string; moves: string[]; lastValidBlockHeight: number; payer: string }

type Fetch = typeof fetch;
const ui = (x: unknown) => { const v = Number((x as { ui?: string })?.ui ?? x); return Number.isFinite(v) ? v : 0; };

export class Phoenix {
  readonly api: string;
  private client: ReturnType<typeof createPhoenixClient>;
  private cache: { at: number; list: PhxMarket[] } | null = null;
  constructor(private o: { rpcUrl: string; apiUrl?: string; fetch?: Fetch }) {
    this.api = o.apiUrl || PHOENIX_API;
    this.client = createPhoenixClient({ apiUrl: this.api, rpcUrl: o.rpcUrl, ws: false, exchangeMetadata: { stream: false } } as Parameters<typeof createPhoenixClient>[0]);
  }
  private get f(): Fetch { return this.o.fetch ?? fetch; }
  private async get<T>(path: string): Promise<T> {
    const r = await this.f(this.api + path, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!r) throw new PhoenixError("Couldn't reach Phoenix. Try again in a moment.", 502);
    if (!r.ok) throw new PhoenixError(`Phoenix answered ${r.status}`, 502);
    return r.json() as Promise<T>;
  }
  private async post<T>(path: string, body: unknown): Promise<T> {
    const r = await this.f(this.api + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (!r) throw new PhoenixError("Couldn't reach Phoenix. Try again in a moment.", 502);
    const j = await r.json().catch(() => ({})) as T & { error?: string };
    if (!r.ok) throw new PhoenixError(j.error || `Phoenix answered ${r.status}`, r.status >= 500 ? 502 : 400);
    return j;
  }
  private async rpc<T>(method: string, params: unknown[]): Promise<T> {
    const r = await this.f(this.o.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(20_000) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) as { result?: T; error?: { message?: string } } | null : null;
    if (!j || j.error) throw new PhoenixError("Solana didn't answer: " + (j?.error?.message || "no reply").slice(0, 120), 502);
    return j.result as T;
  }

  /** Every Phoenix market with its price, 24h change and the most leverage it allows. Kept 30 seconds. */
  async markets(): Promise<PhxMarket[]> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache.list;
    type Raw = { symbol: string; marketStatus: string; tickSize: number; baseLotsDecimals: number; takerFee: number; leverageTiers?: { maxLeverage: number }[]; metadata?: { name?: string; assetClass?: string; logoUri?: string; coinGeckoId?: string } };
    type Stat = { symbol: string; mark_price?: number; prev_day_mark_price?: number };
    const [raw, stats] = await Promise.all([this.get<Raw[]>("/v1/view/exchange/markets"), this.get<{ markets: Stat[] }>("/v1/markets/stats/latest").catch(() => ({ markets: [] as Stat[] }))]);
    const by = new Map(stats.markets.map((s) => [s.symbol, s]));
    const list = raw.filter((m) => m.marketStatus === "active").map((m): PhxMarket => {
      const s = by.get(m.symbol); const p = s?.mark_price ?? null, prev = s?.prev_day_mark_price ?? null;
      return { symbol: m.symbol, name: m.metadata?.name || m.symbol, assetClass: m.metadata?.assetClass || "crypto", logo: m.metadata?.logoUri || null, coinGeckoId: m.metadata?.coinGeckoId || null,
        maxLeverage: Math.max(1, ...(m.leverageTiers ?? []).map((t) => t.maxLeverage)), takerFee: m.takerFee, status: m.marketStatus,
        price: p, change24hPct: p != null && prev ? (p / prev - 1) * 100 : null, tickSize: m.tickSize, baseLotsDecimals: m.baseLotsDecimals };
    }).sort((a, b) => a.symbol.localeCompare(b.symbol));
    this.cache = { at: Date.now(), list };
    return list;
  }
  async market(symbol: string): Promise<PhxMarket> {
    const m = (await this.markets()).find((x) => x.symbol === symbol);
    if (!m) throw new PhoenixError("Phoenix doesn't trade that market");
    return m;
  }
  // Read only. No transaction is built or held for a comparison.
  async comparison(symbol: string, owner: string) {
    const market = await this.market(symbol);
    const ata = getAssociatedTokenAddressSync(new PublicKey(KNOWN_TOKENS.USDC!), new PublicKey(owner), true).toBase58();
    const [state, balance, book, mark] = await Promise.all([
      this.state(owner),
      this.rpc<{ value: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } | null }>("getAccountInfo", [ata, { encoding: "jsonParsed", commitment: "confirmed" }]),
      this.get<{ symbol: string; bids: number[][]; asks: number[][] }>(`/v1/view/orderbook/${encodeURIComponent(symbol)}`),
      this.markPrice(symbol),
    ]);
    const amount = balance.value === null ? "0" : balance.value.data.parsed.info.tokenAmount.amount;
    if (book.symbol !== symbol || !/^\d+$/.test(amount)) throw new PhoenixError("Could not compare this market", 502);
    return { registered: state.registered, walletUsd: Number(amount) / USDC,
      free: Number(amount) / USDC + Math.max(0, state.withdrawableUsd - 0.01),
      mark, rate: market.takerFee, decimals: market.baseLotsDecimals, max: market.maxLeverage,
      levels: [book.bids.slice(0, 60), book.asks.slice(0, 60)] };
  }

  async markPrice(symbol: string): Promise<number> {
    const r = await this.get<{ markPrice?: { price?: number } }>(`/v1/market/${encodeURIComponent(symbol)}/mark-price`);
    const p = Number(r.markPrice?.price);
    if (!(p > 0)) throw new PhoenixError("Phoenix has no price for that market right now", 502);
    return p;
  }

  /** The wallet's Phoenix account: whether it exists, the USDC balance outside trades, and each open trade. */
  async state(authority: string): Promise<PhxState> {
    type Sub = { subaccountIndex: number; collateral: string; positions?: { symbol: string; basePositionLots: string; entryPriceUsd: string }[];
      margin?: { effectiveCollateral?: unknown; withdrawableQuoteCollateral?: unknown; unrealizedPnl?: unknown; positions?: Record<string, { positionValue?: unknown; liquidationPrice?: unknown }> } };
    const s = await this.get<{ snapshot?: { subaccounts?: Sub[] } }>(`/v1/trader/state/${authority}?traderPdaIndex=0`);
    const subs = s.snapshot?.subaccounts ?? [];
    if (!subs.length) return { registered: false, balanceUsd: 0, withdrawableUsd: 0, positions: [] };
    const markets = await this.markets().catch(() => [] as PhxMarket[]);
    const mk = new Map(markets.map((m) => [m.symbol, m]));
    const cross = subs.find((x) => x.subaccountIndex === 0);
    const positions: PhxPosition[] = [];
    for (const sub of subs) for (const p of sub.positions ?? []) {
      const m = mk.get(p.symbol); const lots = Number(p.basePositionLots);
      if (!lots) continue;
      const size = Math.abs(lots) / 10 ** (m?.baseLotsDecimals ?? 0);
      const pm = sub.margin?.positions?.[p.symbol];
      const value = Math.abs(ui(pm?.positionValue)) || size * (m?.price ?? Number(p.entryPriceUsd));
      const entry = Number(p.entryPriceUsd), mark = m?.price ?? null;
      const side = lots > 0 ? "long" : "short";
      const pnl = sub.subaccountIndex > 0 ? ui(sub.margin?.unrealizedPnl) : mark != null ? (mark - entry) * size * (side === "long" ? 1 : -1) : 0;
      const coll = sub.subaccountIndex > 0 ? ui(sub.margin?.effectiveCollateral) : 0;
      const liq = ui(pm?.liquidationPrice);
      positions.push({ symbol: p.symbol, name: m?.name || p.symbol, logo: m?.logo ?? null, subaccountIndex: sub.subaccountIndex, side, size, entryPrice: entry, markPrice: mark,
        valueUsd: value, collateralUsd: coll, pnlUsd: pnl, pnlPct: coll > 0 ? (pnl / Math.max(coll - pnl, 1e-9)) * 100 : null,
        leverage: coll > 0 ? value / coll : null, liquidationPrice: liq > 0 ? liq : null });
    }
    return { registered: true, balanceUsd: Number(cross?.collateral ?? 0) / USDC, withdrawableUsd: ui(cross?.margin?.withdrawableQuoteCollateral), positions };
  }

  /** First time only: the instructions that create the wallet's Phoenix account. Phoenix co-signs on submit. */
  async buildRegister(authority: string): Promise<Built | null> {
    type Ix = { programId: string; data: number[]; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[] };
    const r = await this.post<{ instructions: Ix[] }>("/v1/exchange/build-register-ixs", { traderAuthority: authority, txFeePayer: authority });
    if (!r.instructions?.length) return null;
    const ixs: Instruction[] = r.instructions.map((i) => ({ programAddress: address(i.programId), data: new Uint8Array(i.data),
      accounts: i.keys.map((k) => ({ address: address(k.pubkey), role: (k.isSigner ? 2 : 0) + (k.isWritable ? 1 : 0) })) })) as Instruction[];
    return this.compile(authority, ixs, 150_000, false);
  }
  async submitRegister(signed: string, authority: string): Promise<string> {
    const r = await this.post<{ signature?: string; txSignature?: string }>("/v1/exchange/send-register-ixs", { transaction: signed, traderAuthority: authority, txFeePayer: authority });
    return r.signature || r.txSignature || "";
  }

  /**
   * Open a trade: move `collateralUsd` of USDC from the wallet (only what the Phoenix balance can't
   * cover), put it in a fresh isolated subaccount, and buy or sell `leverage` times that much.
   */
  async buildOpen(o: { authority: string; symbol: string; side: "long" | "short"; collateralUsd: number; leverage: number; balanceUsd: number; slippageBps?: number }): Promise<Built & { preview: { sizeUsd: number; size: number; price: number; feeUsd: number; depositUsd: number } }> {
    const m = await this.market(o.symbol);
    if (o.leverage > m.maxLeverage) throw new PhoenixError(`${m.symbol} allows up to ${m.maxLeverage}x on Phoenix`);
    const price = await this.markPrice(m.symbol);
    const params = { tickSize: m.tickSize, baseLotsDecimals: m.baseLotsDecimals };
    const sizeUsd = o.collateralUsd * o.leverage;
    const units = sizeUsd / price;
    const numBaseLots = baseUnitsToBaseLotsWithMarketParams(units.toFixed(Math.max(0, m.baseLotsDecimals)), params);
    if (numBaseLots <= 0n) throw new PhoenixError(`That's too small for ${m.symbol}. Put in more, or raise the leverage.`);
    const side = o.side === "long" ? Side.Bid : Side.Ask;
    const limit = orderPriceUsdToTicksWithMarketParams(price * (1 + (o.side === "long" ? 1 : -1) * (o.slippageBps == null ? SLIPPAGE : o.slippageBps / 1e4)), params, side);
    const collateral = BigInt(Math.round(o.collateralUsd * USDC));
    // Use the Phoenix balance first; deposit only what's missing (with a cent of room for rounding).
    const have = BigInt(Math.max(0, Math.floor(o.balanceUsd * USDC) - 10_000));
    const deposit = collateral > have ? collateral - have : 0n;
    const ixs: Instruction[] = [];
    if (deposit > 0n) ixs.push(...((await this.client.ixs.buildDepositIxs({ authority: o.authority, traderPdaIndex: 0, traderSubaccountIndex: 0, amount: deposit } as never)) as { instructions: Instruction[] }).instructions);
    const flow = await (this.client.ixs as unknown as { buildPlaceMarketOrderFlow: (p: unknown) => Promise<{ instructions: Instruction[] }> }).buildPlaceMarketOrderFlow({
      authority: o.authority, symbol: m.symbol, side, numBaseLots, priceInTicksLimit: limit, marginType: MarginType.Isolated, transferAmount: collateral, skipTransferToParent: true });
    ixs.push(...flow.instructions);
    const built = await this.compile(o.authority, ixs, 600_000, true);
    const size = Number(numBaseLots) / 10 ** m.baseLotsDecimals;
    return { ...built, preview: { sizeUsd: size * price, size, price, feeUsd: size * price * m.takerFee, depositUsd: Number(deposit) / USDC } };
  }

  /** Close an isolated trade at market and put what's left back in the Phoenix balance. */
  async buildClose(authority: string, subaccountIndex: number, slippageBps = 0): Promise<Built & { symbol: string }> {
    const st = await this.state(authority);
    const pos = st.positions.find((p) => p.subaccountIndex === subaccountIndex);
    if (!pos) throw new PhoenixError("That trade isn't open any more", 404);
    if (subaccountIndex < 1) throw new PhoenixError("Maces only closes trades it opened. Close this one on Phoenix.");
    const m = await this.market(pos.symbol);
    const price = await this.markPrice(m.symbol);
    const params = { tickSize: m.tickSize, baseLotsDecimals: m.baseLotsDecimals };
    const side = pos.side === "long" ? Side.Ask : Side.Bid;
    // Getting out matters more than the last cent: closing always allows at least 4%, whatever Settings say.
    const room = Math.max(SLIPPAGE * 2, slippageBps / 1e4), limit = orderPriceUsdToTicksWithMarketParams(price * (pos.side === "long" ? 1 - room : 1 + room), params, side);
    const numBaseLots = baseUnitsToBaseLotsWithMarketParams(pos.size.toFixed(Math.max(0, m.baseLotsDecimals)), params);
    const flow = await (this.client.ixs as unknown as { buildCloseAndSweepIsolatedSubaccount: (p: unknown) => Promise<{ instructions: Instruction[] }> }).buildCloseAndSweepIsolatedSubaccount({
      authority, subaccountIndex, close: { symbol: m.symbol, side, numBaseLots, priceInTicksLimit: limit } });
    return { ...(await this.compile(authority, flow.instructions, 500_000, true)), symbol: m.symbol };
  }

  /**
   * Laddered exits on an open isolated trade, in one signature: take profit in steps ("at +50%
   * profit close half") and a stop loss on whatever is left. Percentages are profit or loss on the
   * money in the trade, so they are divided by the leverage to get the price move. Phoenix keeps
   * them on-chain and fires them itself. Checked on Solana first: a request Phoenix would refuse
   * never reaches the wallet.
   */
  async buildExits(authority: string, subaccountIndex: number, plan: { sells: { up: number; part: number }[]; stops: { down: number; part: number }[] }): Promise<Built & { prices: { tp: number[]; sl: number[] } }> {
    const st = await this.state(authority);
    const pos = st.positions.find((p) => p.subaccountIndex === subaccountIndex);
    if (!pos) throw new PhoenixError("That trade isn't open any more", 404);
    if (subaccountIndex < 1) throw new PhoenixError("Maces only sets exits on trades it opened.");
    const m = await this.market(pos.symbol);
    const lev = Math.max(1, pos.leverage ?? 1);
    const long = pos.side === "long";
    const at = (pnlPct: number) => pos.entryPrice * (1 + ((long ? 1 : -1) * pnlPct) / 100 / lev);
    const params = { tickSize: m.tickSize, baseLotsDecimals: m.baseLotsDecimals };
    const lots = baseUnitsToBaseLotsWithMarketParams(pos.size.toFixed(Math.max(0, m.baseLotsDecimals)), params);
    const side = long ? "ask" : "bid";
    // Fill at up to 2% past the trigger, so a fast move still closes.
    const trig = (price: number) => ({ side, triggerPrice: price, executionPrice: price * (long ? 1 - SLIPPAGE : 1 + SLIPPAGE), orderKind: "ioc" });
    const base = { authority, traderPdaIndex: 0, symbol: m.symbol, isIsolated: true, traderSubaccountIndex: subaccountIndex, feePayer: authority };
    const reqs: Record<string, unknown>[] = [];
    // Each step closes its share of the trade in exact lots. The last step of a set that adds up
    // to 100% closes whatever is left, so nothing is stranded once earlier steps have fired.
    const ladder = (steps: { pct: number; part: number }[], greater: boolean) => {
      const total = steps.reduce((t, x) => t + x.part, 0);
      const prices: number[] = [];
      steps.forEach((x, i) => {
        const price = at(x.pct); prices.push(price);
        const rest = i === steps.length - 1 && total === 100;
        const n = (lots * BigInt(x.part)) / 100n;
        if (!rest && n <= 0n) return;
        reqs.push({ ...base, ...(rest ? { sizePercent: 100 } : { numBaseLots: Number(n) }), [greater ? "greaterTrigger" : "lessTrigger"]: trig(price) });
      });
      return prices;
    };
    const tp = ladder(plan.sells.map((x) => ({ pct: x.up, part: x.part })), long);
    const deepest = plan.stops.length ? at(-plan.stops[plan.stops.length - 1]!.down) : null;
    if (deepest != null && pos.liquidationPrice != null && (long ? deepest <= pos.liquidationPrice : deepest >= pos.liquidationPrice)) {
      throw new PhoenixError(`At ${lev.toFixed(1)}x, a ${plan.stops[plan.stops.length - 1]!.down}% stop sits past your liquidation price. Use a smaller stop.`);
    }
    const sl = ladder(plan.stops.map((x) => ({ pct: -x.down, part: x.part })), !long);
    if (!reqs.length) throw new PhoenixError("Add a take profit or a stop loss");
    type Ix = { programId: string; data: number[]; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[] };
    const ixs: Instruction[] = [];
    for (const r of reqs) {
      const out = await this.post<Ix[]>("/v1/ix/place-position-conditional-order", r);
      ixs.push(...out.map((i) => ({ programAddress: address(i.programId), data: new Uint8Array(i.data),
        accounts: i.keys.map((k) => ({ address: address(k.pubkey), role: (k.isSigner ? 2 : 0) + (k.isWritable ? 1 : 0) })) })) as Instruction[]);
    }
    return { ...(await this.compile(authority, ixs, 400_000, true)), prices: { tp, sl } };
  }

  /** Move USDC from the Phoenix balance back to the wallet. */
  async buildWithdraw(authority: string, amountUsd: number): Promise<Built> {
    const amount = BigInt(Math.floor(amountUsd * USDC));
    if (amount <= 0n) throw new PhoenixError("Nothing to move");
    const w = (await this.client.ixs.buildWithdrawIxs({ authority, traderPdaIndex: 0, traderSubaccountIndex: 0, amount, withFee: true } as never)) as { instructions: Instruction[] };
    return this.compile(authority, w.instructions, 300_000, true);
  }

  /**
   * One transaction, paid by the wallet, with a fee setting; checked on Solana before the wallet
   * ever sees it, so a trade that would fail is refused with Phoenix's reason instead.
   */
  private async compile(payer: string, ixs: Instruction[], units: number, simulate: boolean): Promise<Built> {
    const budget = (n: number): Instruction[] => {
      const lim = new Uint8Array(5); lim[0] = 2; new DataView(lim.buffer).setUint32(1, n, true);
      const pr = new Uint8Array(9); pr[0] = 3; new DataView(pr.buffer).setBigUint64(1, PRIORITY_MICRO_LAMPORTS, true);
      return [{ programAddress: address(COMPUTE_BUDGET), data: lim }, { programAddress: address(COMPUTE_BUDGET), data: pr }] as Instruction[];
    };
    const bh = await this.rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>("getLatestBlockhash", [{ commitment: "confirmed" }]);
    const make = (n: number) => getBase64EncodedWireTransaction(compileTransaction(pipe(
      createTransactionMessage({ version: 0 }),
      (x) => setTransactionMessageFeePayer(address(payer), x),
      (x) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: bh.value.blockhash as Blockhash, lastValidBlockHeight: BigInt(bh.value.lastValidBlockHeight) }, x),
      (x) => appendTransactionMessageInstructions([...budget(n), ...ixs], x))));
    let tx = make(simulate ? 1_400_000 : units);
    if (Buffer.from(tx, "base64").length > 1232) throw new PhoenixError("This trade is too big for one Solana transaction. Try a smaller one.", 502);
    if (simulate) {
      const sim = await this.rpc<{ value: { err: unknown; logs?: string[]; unitsConsumed?: number } }>("simulateTransaction", [tx, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: false, commitment: "confirmed" }]);
      if (sim.value.err) throw new PhoenixError(simReason(sim.value.logs ?? [], sim.value.err));
      tx = make(sim.value.unitsConsumed ? Math.min(1_400_000, Math.ceil(sim.value.unitsConsumed * 1.25) + 20_000) : units);
    }
    return { tx, moves: movesOf(tx), lastValidBlockHeight: bh.value.lastValidBlockHeight, payer };
  }

  async send(signed: string): Promise<string> {
    return this.rpc<string>("sendTransaction", [signed, { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 3 }])
      .catch((e: PhoenixError) => { throw new PhoenixError("Solana refused it: " + e.message.replace(/^Solana didn't answer: /, ""), 400); });
  }
  /** "done", "failed", or null while still unknown (about 60 seconds). */
  async confirm(signature: string, lastValidBlockHeight: number): Promise<"done" | "failed" | null> {
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 2_000));
      const st = await this.rpc<{ value: ({ err: unknown; confirmationStatus?: string } | null)[] }>("getSignatureStatuses", [[signature]]).catch(() => null);
      const v = st?.value[0];
      if (v?.err) return "failed";
      if (v && (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized")) return "done";
      const h = await this.rpc<number>("getBlockHeight", [{ commitment: "confirmed" }]).catch(() => 0);
      if (h > lastValidBlockHeight) return "failed";
    }
    return null;
  }
}

/** Phoenix's and Solana's reasons, in plain words. */
export function simReason(logs: string[], err: unknown): string {
  const t = logs.join("\n");
  if (/insufficient funds|insufficient lamports|0x1\b/i.test(t)) return "Not enough USDC or SOL in that wallet for this trade and its network fee.";
  if (/Insufficient transferable|margin/i.test(t) && /insufficient|exceed/i.test(t)) return "Not enough collateral for that size. Lower the leverage or put in more.";
  if (/slippage|price.*limit|limit.*price/i.test(t)) return "The price moved too far. Try again.";
  if (/AccountNotFound|could not find account/i.test(t + String(err))) return "That wallet has no USDC account yet, or not enough SOL for fees.";
  const last = logs.filter((l) => /Error|failed/i.test(l)).pop();
  return "Phoenix would refuse this trade" + (last ? ": " + last.replace(/^Program log: /, "").slice(0, 140) : ".");
}
