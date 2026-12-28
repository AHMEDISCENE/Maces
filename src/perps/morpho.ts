import { ChainError, keccakHex, word, type Chains } from "../evm/chain.js";

/**
 * Leverage on Ethereum itself, through Morpho's lending markets. The person's own wallet supplies the coin,
 * Morpho lends against it, and Morpho's audited leverage contract buys more of the coin in the same transaction.
 * The position lives in Morpho under the person's own address. Maces builds the transactions and never signs.
 *
 * Long ETH: collateral WETH, borrow USDC, buy WETH. Short ETH: collateral USDC, borrow WETH, sell it for USDC.
 */
export const MORPHO = {
  blue: "0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb",
  /** ZeroExLeverageBundlesV1, labelled "Morpho: ZeroEx Leverage Bundles V1" on Etherscan, verified source. */
  bundle: "0x6e9ad40d9340b6115354b219eb77e438b9f48d60",
  /** 0x AllowanceHolder, hardcoded in the bundle. A quote whose transaction goes anywhere else is refused. */
  allowanceHolder: "0x0000000000001ff3684f28c67538d4d072c22734",
  irm: "0x870ac11d48b15db9a138cf899d20f13f79ba00bc",
} as const;

export const TOKENS = {
  WETH: { address: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", decimals: 18, symbol: "WETH" },
  USDC: { address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", decimals: 6, symbol: "USDC" },
  WBTC: { address: "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599", decimals: 8, symbol: "WBTC" },
  cbBTC: { address: "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf", decimals: 8, symbol: "cbBTC" },
} as const;
type Token = (typeof TOKENS)[keyof typeof TOKENS];
const byAddress = new Map<string, Token>(Object.values(TOKENS).map((t) => [t.address, t]));

/** The only pairs offered: a coin against USDC, both ways. Nothing else is ever traded here. */
const PAIRS: { coin: "ETH" | "BTC"; side: "long" | "short"; collateral: string[]; loan: string[] }[] = [
  { coin: "ETH", side: "long", collateral: [TOKENS.WETH.address], loan: [TOKENS.USDC.address] },
  { coin: "ETH", side: "short", collateral: [TOKENS.USDC.address], loan: [TOKENS.WETH.address] },
  { coin: "BTC", side: "long", collateral: [TOKENS.cbBTC.address, TOKENS.WBTC.address], loan: [TOKENS.USDC.address] },
  { coin: "BTC", side: "short", collateral: [TOKENS.USDC.address], loan: [TOKENS.cbBTC.address, TOKENS.WBTC.address] },
];
/** LLTVs Morpho governance has enabled for these pairs. Anything else is left out. */
const LLTVS = new Set(["770000000000000000", "860000000000000000", "915000000000000000"]);
/** Least spare liquidity worth showing, in the loan coin's own units. */
const MIN_LIQUIDITY: Record<string, bigint> = { [TOKENS.USDC.address]: 25_000n * 10n ** 6n, [TOKENS.WETH.address]: 10n * 10n ** 18n, [TOKENS.WBTC.address]: 3n * 10n ** 7n, [TOKENS.cbBTC.address]: 3n * 10n ** 7n };

export const WAD = 10n ** 18n, SCALE = 10n ** 36n, VIRTUAL_SHARES = 10n ** 6n, VIRTUAL_ASSETS = 1n;
/** How far below Morpho's liquidation line Maces lets a new position start. */
export const SAFETY = 10n ** 17n; // 0.10
export const SLIPPAGE_BPS = 50;

export class MorphoError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

export interface MarketParams { loanToken: string; collateralToken: string; oracle: string; irm: string; lltv: bigint }
export interface Market {
  id: string; coin: "ETH" | "BTC"; side: "long" | "short"; params: MarketParams;
  collateral: Token; loan: Token;
  totalSupplyAssets: bigint; totalSupplyShares: bigint; totalBorrowAssets: bigint; totalBorrowShares: bigint; lastUpdate: bigint; fee: bigint;
  /** Morpho's oracle: loan units per collateral unit, times 1e36. */
  price: bigint; ratePerSecond: bigint;
}

// ---- Encoding ----
const sel = (sig: string) => "0x" + keccakHex(sig).slice(0, 8);
const MP = "(address,address,address,address,uint256)";
const PA = `(address,address,${MP},bool,address,${MP},uint128,uint64)`;
export const SIG = {
  lever: `zeroExLeverageBundlesV1Lever(${MP},uint256,uint256,uint256,uint256,bytes,uint256,${PA}[],uint256,uint256,address)`,
  close: `zeroExLeverageBundlesV1Close(${MP},uint256,uint256,bytes,uint256)`,
  setAuthorization: "setAuthorization(address,bool)",
  isAuthorized: "isAuthorized(address,address)",
  position: "position(bytes32,address)",
  market: "market(bytes32)",
  idToMarketParams: "idToMarketParams(bytes32)",
  price: "price()",
  borrowRateView: `borrowRateView(${MP},(uint128,uint128,uint128,uint128,uint128,uint128))`,
};
const strip = (h: string) => h.replace(/^0x/, "").toLowerCase();
const paramsWords = (p: MarketParams) => word(p.loanToken) + word(p.collateralToken) + word(p.oracle) + word(p.irm) + word(p.lltv);
const bytesTail = (hex: string) => { const d = strip(hex), n = d.length / 2; return word(n) + d.padEnd(Math.ceil(n / 32) * 64, "0"); };

/** Morpho's market id: keccak256 of the five parameters, as Morpho itself computes it. */
export const marketId = (p: MarketParams) => "0x" + keccakHex(Uint8Array.from(Buffer.from(paramsWords(p), "hex")));

export function encodeLever(a: { params: MarketParams; collateralAssets: bigint; loanAssets: bigint; minReceived: bigint; maxBorrowAssets: bigint; swapData: string; maxLtv: bigint; deadline: bigint; wrappedNative: string }): string {
  const heads = 15 * 32, bytes = bytesTail(a.swapData), arrayAt = heads + bytes.length / 2;
  return sel(SIG.lever) + paramsWords(a.params) + word(a.collateralAssets) + word(a.loanAssets) + word(a.minReceived) + word(a.maxBorrowAssets)
    + word(heads) + word(a.maxLtv) + word(arrayAt) + word(0n) + word(a.deadline) + word(a.wrappedNative) + bytes + word(0n);
}
export function encodeClose(a: { params: MarketParams; maxSpent: bigint; minReceived: bigint; swapData: string; deadline: bigint }): string {
  return sel(SIG.close) + paramsWords(a.params) + word(a.maxSpent) + word(a.minReceived) + word(9 * 32) + word(a.deadline) + bytesTail(a.swapData);
}
export const encodeAuthorize = (on: boolean) => sel(SIG.setAuthorization) + word(MORPHO.bundle) + word(on ? 1n : 0n);
export const encodeApprove = (spender: string, amount: bigint) => "0x095ea7b3" + word(spender) + word(amount);

const words = (hex: string) => (strip(hex).match(/.{64}/g) ?? []).map((w) => BigInt("0x" + w));
const addr = (v: bigint) => "0x" + v.toString(16).padStart(40, "0");

// ---- Maths, the same rounding as Morpho ----
const divUp = (a: bigint, b: bigint) => (a + b - 1n) / b;
export const toAssetsUp = (shares: bigint, totalAssets: bigint, totalShares: bigint) => divUp(shares * (totalAssets + VIRTUAL_ASSETS), totalShares + VIRTUAL_SHARES);
export const colToLoan = (collateral: bigint, price: bigint) => (collateral * price) / SCALE;
export const loanToColUp = (loan: bigint, price: bigint) => divUp(loan * SCALE, price);
/** Interest owed since the market last updated, so a close repays enough. */
export function borrowedNow(m: Market, nowSec: bigint): bigint {
  const dt = nowSec > m.lastUpdate ? nowSec - m.lastUpdate : 0n, r = m.ratePerSecond * dt;
  const growth = r + (r * r) / (2n * WAD) + (r * r * r) / (6n * WAD * WAD); // e^x - 1, as Morpho's wTaylorCompounded
  return m.totalBorrowAssets + (m.totalBorrowAssets * growth) / WAD;
}
export const apy = (ratePerSecond: bigint) => Math.expm1((Number(ratePerSecond) / 1e18) * 31_536_000);
/** One whole coin in US dollars, from Morpho's own oracle. */
export function coinUsd(m: Pick<Market, "side" | "price" | "collateral" | "loan">): number {
  const perCol = Number(m.price) / 1e36 * 10 ** (m.collateral.decimals - m.loan.decimals); // loan coins per collateral coin
  return m.side === "long" ? perCol : 1 / perCol;
}
/** The highest leverage Maces opens at, keeping SAFETY below Morpho's liquidation line. */
export const maxLeverage = (lltv: bigint) => Math.floor((1 / (1 - Number(lltv - SAFETY) / 1e18)) * 10) / 10;

/** Where the coin's price would have to go for Morpho to liquidate. */
export function liquidationUsd(m: Market, collateral: bigint, debt: bigint): number | null {
  if (collateral === 0n || debt === 0n) return null;
  const at = (debt * SCALE * WAD) / (collateral * m.params.lltv); // oracle price at the line
  return coinUsd({ ...m, price: at });
}

// ---- Reading Ethereum ----
export class MorphoMarkets {
  private cache: { at: number; markets: Market[] } | null = null;
  private ids: { at: number; ids: string[] } | null = null;
  constructor(private readonly chains: Chains, private readonly fetchImpl: typeof fetch = fetch, private readonly api = "https://api.morpho.org") {}

  private async ethCall(to: string, data: string): Promise<string> { return String(await this.chains.rpc("ethereum", "eth_call", [{ to, data }, "latest"])); }

  /** Market ids from Morpho's public list, for the pairs above. Every one is checked on Ethereum before use. */
  async candidateIds(): Promise<string[]> {
    if (this.ids && Date.now() - this.ids.at < 6 * 3600_000) return this.ids.ids;
    const want = (c: string, l: string) => PAIRS.some((p) => p.collateral.includes(c) && p.loan.includes(l));
    const ids: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const url = `${this.api}/v0/blue/markets?limit=1000&chain_id=1${cursor ? "&cursor=" + encodeURIComponent(cursor) : ""}`;
      const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } });
      if (!res.ok) throw new MorphoError("Morpho's market list didn't answer. Try again in a moment.", 502);
      const body = (await res.json()) as { data?: { chain_id?: number; market_id?: string; loan_token?: string; collateral_token?: string }[]; cursor?: string | null };
      for (const r of body.data ?? []) {
        const id = String(r.market_id ?? "").toLowerCase(), c = String(r.collateral_token ?? "").toLowerCase(), l = String(r.loan_token ?? "").toLowerCase();
        if (r.chain_id === 1 && /^0x[0-9a-f]{64}$/.test(id) && want(c, l)) ids.push(id);
      }
      cursor = body.cursor ?? null;
      if (!cursor) break;
    }
    this.ids = { at: Date.now(), ids: [...new Set(ids)] };
    return this.ids.ids;
  }

  /** Reads one market from Morpho itself. The list only suggests ids; these numbers are the chain's. */
  async read(id: string): Promise<Market | null> {
    const pw = words(await this.ethCall(MORPHO.blue, sel(SIG.idToMarketParams) + strip(id)));
    if (pw.length < 5) return null;
    const params: MarketParams = { loanToken: addr(pw[0]!), collateralToken: addr(pw[1]!), oracle: addr(pw[2]!), irm: addr(pw[3]!), lltv: pw[4]! };
    if (marketId(params) !== id) return null;
    const pair = PAIRS.find((p) => p.collateral.includes(params.collateralToken) && p.loan.includes(params.loanToken));
    const collateral = byAddress.get(params.collateralToken), loan = byAddress.get(params.loanToken);
    if (!pair || !collateral || !loan || params.irm !== MORPHO.irm || !LLTVS.has(String(params.lltv))) return null;
    const mw = words(await this.ethCall(MORPHO.blue, sel(SIG.market) + strip(id)));
    if (mw.length < 6) return null;
    const [totalSupplyAssets, totalSupplyShares, totalBorrowAssets, totalBorrowShares, lastUpdate, fee] = mw as [bigint, bigint, bigint, bigint, bigint, bigint];
    const [price] = words(await this.ethCall(params.oracle, sel(SIG.price)));
    if (!price) return null;
    const [ratePerSecond] = words(await this.ethCall(params.irm, sel(SIG.borrowRateView) + paramsWords(params) + mw.slice(0, 6).map((v) => word(v)).join("")));
    return { id, coin: pair.coin, side: pair.side, params, collateral, loan, totalSupplyAssets, totalSupplyShares, totalBorrowAssets, totalBorrowShares, lastUpdate, fee, price, ratePerSecond: ratePerSecond ?? 0n };
  }

  /** The deepest market for each coin and side, with enough spare money to borrow. Refreshed every minute. */
  async markets(): Promise<Market[]> {
    if (this.cache && Date.now() - this.cache.at < 60_000) return this.cache.markets;
    const all = (await Promise.all((await this.candidateIds()).map((id) => this.read(id).catch(() => null)))).filter((m): m is Market => !!m);
    const spare = (m: Market) => m.totalSupplyAssets - m.totalBorrowAssets;
    const best = new Map<string, Market>();
    for (const m of all) {
      if (spare(m) < (MIN_LIQUIDITY[m.loan.address] ?? 0n)) continue;
      const k = m.coin + ":" + m.side, b = best.get(k);
      // Compare spare money in dollars, so WBTC and cbBTC markets can be weighed against each other.
      const usd = (x: Market) => Number(spare(x)) / 10 ** x.loan.decimals * (x.loan.address === TOKENS.USDC.address ? 1 : coinUsd(x));
      if (!b || usd(m) > usd(b)) best.set(k, m);
    }
    if (!all.length) throw new ChainError("Couldn't read Morpho's markets on Ethereum");
    this.cache = { at: Date.now(), markets: [...best.values()] };
    return this.cache.markets;
  }

  async market(id: string): Promise<Market> {
    const m = (await this.markets()).find((x) => x.id === id);
    if (!m) throw new MorphoError("That market isn't offered here.", 404);
    return (await this.read(id)) ?? m; // fresh numbers for anything that moves money
  }

  async position(m: Market, owner: string): Promise<{ borrowShares: bigint; collateral: bigint; debt: bigint }> {
    const w = words(await this.ethCall(MORPHO.blue, sel(SIG.position) + strip(m.id) + word(owner)));
    if (w.length < 3) throw new ChainError("Couldn't read your Morpho position");
    const borrowShares = w[1]!, collateral = w[2]!;
    const debt = borrowShares ? toAssetsUp(borrowShares, borrowedNow(m, BigInt(Math.floor(Date.now() / 1000))), m.totalBorrowShares) : 0n;
    return { borrowShares, collateral, debt };
  }
  async authorized(owner: string): Promise<boolean> {
    const [v] = words(await this.ethCall(MORPHO.blue, sel(SIG.isAuthorized) + word(owner) + word(MORPHO.bundle)));
    return v === 1n;
  }
}

// ---- 0x quotes, asked for the bundle, which is the one that swaps ----
export interface Quote { sellAmount: bigint; buyAmount: bigint; minBuyAmount: bigint; data: string }
export async function zeroExQuote(key: string, sellToken: string, buyToken: string, sellAmount: bigint, fetchImpl: typeof fetch = fetch): Promise<Quote> {
  if (!key) throw new MorphoError("Swaps for Morpho leverage aren't set up on this server yet.", 503);
  const q = new URLSearchParams({ chainId: "1", sellToken, buyToken, sellAmount: String(sellAmount), taker: MORPHO.bundle, slippageBps: String(SLIPPAGE_BPS) });
  const res = await fetchImpl("https://api.0x.org/swap/allowance-holder/quote?" + q, { headers: { "0x-api-key": key, "0x-version": "v2" }, signal: AbortSignal.timeout(15_000) });
  const j = (await res.json().catch(() => null)) as { liquidityAvailable?: boolean; sellAmount?: string; buyAmount?: string; minBuyAmount?: string; sellToken?: string; buyToken?: string; transaction?: { to?: string; data?: string } } | null;
  if (!res.ok || !j) throw new MorphoError(res.status === 429 ? "The swap service is busy. Wait a few seconds and try again." : "Couldn't get a swap price. Try again in a moment.", 502);
  if (j.liquidityAvailable === false) throw new MorphoError("There isn't enough to swap at that size right now. Try a smaller amount.", 409);
  const to = String(j.transaction?.to ?? "").toLowerCase(), data = String(j.transaction?.data ?? "");
  // The bundle only ever calls AllowanceHolder, but check what came back anyway, and that it's the swap asked for.
  if (to !== MORPHO.allowanceHolder || !/^0x[0-9a-fA-F]{8,}$/.test(data) || String(j.sellAmount) !== String(sellAmount)
    || (j.sellToken && j.sellToken.toLowerCase() !== sellToken) || (j.buyToken && j.buyToken.toLowerCase() !== buyToken)) throw new MorphoError("The swap price didn't match what was asked. Nothing was sent.", 502);
  const quote = { sellAmount, buyAmount: BigInt(j.buyAmount ?? "0"), minBuyAmount: BigInt(j.minBuyAmount ?? "0"), data };
  if (quote.minBuyAmount <= 0n || quote.minBuyAmount > quote.buyAmount) throw new MorphoError("The swap price didn't look right. Nothing was sent.", 502);
  return quote;
}

// ---- Plans ----
export interface OpenPlan { collateralAssets: bigint; borrow: bigint; minReceived: bigint; ltv: number; maxLtv: bigint; liquidationUsd: number | null; sizeUsd: number; marginUsd: number }

/** How much to borrow for a leverage, before any swap price: the margin's worth in the loan coin, times leverage minus one. */
export function borrowFor(m: Market, margin: bigint, leverage: number): bigint {
  if (!(leverage > 1) || leverage > maxLeverage(m.params.lltv) + 1e-9) throw new MorphoError(`Pick a leverage between 1.1× and ${maxLeverage(m.params.lltv)}×.`);
  const tenths = BigInt(Math.round((leverage - 1) * 1000));
  return (colToLoan(margin, m.price) * tenths) / 1000n;
}

/** Checks a quote against Morpho's own numbers before anything is built. */
export function planOpen(m: Market, margin: bigint, leverage: number, q: Quote, maxUsd: number): OpenPlan {
  const borrow = borrowFor(m, margin, leverage);
  if (q.sellAmount !== borrow) throw new MorphoError("The swap price was for another amount. Try again.");
  const total = margin + q.minBuyAmount, value = colToLoan(total, m.price);
  if (value === 0n) throw new MorphoError("Enter a larger amount.");
  const ltvWad = (borrow * WAD) / value, maxLtv = m.params.lltv - SAFETY / 2n;
  if (ltvWad > m.params.lltv - SAFETY) throw new MorphoError("At this price, the trade would start too close to liquidation. Lower the leverage.");
  if (borrow > m.totalSupplyAssets - m.totalBorrowAssets) throw new MorphoError("Morpho doesn't have that much to lend right now. Try a smaller amount.", 409);
  // The swap's own price must be within 3% of Morpho's oracle, or the oracle and the market disagree.
  const fair = loanToColUp(borrow, m.price);
  if (q.buyAmount * 100n < fair * 97n) throw new MorphoError("The swap price is more than 3% worse than Morpho's price. Nothing was sent. Try again later.", 409);
  const unit = 10 ** m.collateral.decimals, px = coinUsd(m), colUsd = m.side === "long" ? px : 1;
  const marginUsd = (Number(margin) / unit) * colUsd, sizeUsd = marginUsd * leverage;
  if (sizeUsd > maxUsd + 1e-6) throw new MorphoError(`Positions here are capped at $${maxUsd} for now. Lower the amount or the leverage.`);
  return { collateralAssets: margin, borrow, minReceived: q.minBuyAmount, ltv: Number(ltvWad) / 1e18, maxLtv, liquidationUsd: liquidationUsd(m, total, borrow), sizeUsd, marginUsd };
}

/** How much collateral to sell so the swap repays everything owed, with room for interest and the swap's own slippage. */
export function closeSell(m: Market, collateral: bigint, debt: bigint, headroomBps = 300n): { sell: bigint; minReceived: bigint } {
  const minReceived = debt + debt / 500n + 1n; // 0.2% for interest until it lands; the extra comes back to the wallet
  const sell = loanToColUp((minReceived * (10_000n + headroomBps)) / 10_000n, m.price);
  if (sell > collateral) {
    if (colToLoan(collateral, m.price) < minReceived) throw new MorphoError("This position owes more than its collateral is worth at Morpho's price. Add collateral on Morpho to close it.", 409);
    return { sell: collateral, minReceived };
  }
  return { sell, minReceived };
}

export const morphoLink = (id: string) => `https://app.morpho.org/ethereum/market/${id}`;
