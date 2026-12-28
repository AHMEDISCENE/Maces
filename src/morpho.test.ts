import { describe, expect, it } from "vitest";
import { keccakHex } from "./evm/chain.js";
import {
  borrowedNow, borrowFor, closeSell, coinUsd, colToLoan, encodeApprove, encodeAuthorize, encodeClose, encodeLever, liquidationUsd, marketId,
  maxLeverage, MORPHO, MorphoError, planOpen, SIG, toAssetsUp, TOKENS, zeroExQuote, type Market,
} from "./perps/morpho.js";
import { toUnits } from "./routes/morpho.js";

const IRM = MORPHO.irm;
// Sample market numbers only, shaped like Morpho's. ETH at $3,000: 3000 USDC (6 decimals) per WETH (18 decimals), times 1e36.
const ethPrice = 3000n * 10n ** 6n * 10n ** 36n / 10n ** 18n;
const long: Market = {
  id: "0x" + "1".repeat(64), coin: "ETH", side: "long",
  params: { loanToken: TOKENS.USDC.address, collateralToken: TOKENS.WETH.address, oracle: "0x" + "a".repeat(40), irm: IRM, lltv: 860000000000000000n },
  collateral: TOKENS.WETH, loan: TOKENS.USDC,
  totalSupplyAssets: 10_000_000n * 10n ** 6n, totalSupplyShares: 10n ** 24n, totalBorrowAssets: 6_000_000n * 10n ** 6n, totalBorrowShares: 6n * 10n ** 18n,
  lastUpdate: 1_000n, fee: 0n, price: ethPrice, ratePerSecond: 1_585_489_599n, // about 5% a year
};
// The same coin the other way round: WETH per USDC.
const short: Market = { ...long, side: "short", params: { ...long.params, loanToken: TOKENS.WETH.address, collateralToken: TOKENS.USDC.address }, collateral: TOKENS.USDC, loan: TOKENS.WETH,
  totalSupplyAssets: 5_000n * 10n ** 18n, totalBorrowAssets: 1_000n * 10n ** 18n, price: 10n ** 18n * 10n ** 36n / (3000n * 10n ** 6n) };

describe("Morpho encoding", () => {
  it("computes Morpho's own market ids", () => {
    // Both ids as Morpho's public list gives them for these exact parameters.
    expect(marketId({ loanToken: TOKENS.USDC.address, collateralToken: TOKENS.cbBTC.address, oracle: "0xdddd770badd886df3864029e4b377b5f6a2b6b83", irm: IRM, lltv: 860000000000000000n }))
      .toBe("0x055e1e84856c5749b90a8dd326b94562dff88ab693f6b8dda8c05087143c1031");
    expect(marketId({ loanToken: TOKENS.USDC.address, collateralToken: TOKENS.WBTC.address, oracle: "0xf1561bc4b3d1ba49053986fb9ee88d4fe22d0cf4", irm: IRM, lltv: 860000000000000000n }))
      .toBe("0x09dc9e7eb5d8fc54b2bc41d1135fd4e99057a580f680321faeb90c7a21e631c1");
  });
  it("uses Morpho Blue's known selectors", () => {
    expect(encodeAuthorize(true)).toBe("0xeecea000" + MORPHO.bundle.slice(2).padStart(64, "0") + "1".padStart(64, "0"));
    expect(encodeAuthorize(false).endsWith("0".repeat(64))).toBe(true);
    expect("0x" + keccakHex(SIG.position).slice(0, 8)).toBe("0x93c52062");
    expect("0x" + keccakHex(SIG.market).slice(0, 8)).toBe("0x5c60e39a");
    expect(encodeApprove(MORPHO.bundle, 5n).slice(0, 10)).toBe("0x095ea7b3");
  });
  it("lays out Lever with the swap bytes and an empty reallocation list", () => {
    const swap = "0x" + "ab".repeat(37);
    const d = encodeLever({ params: long.params, collateralAssets: 7n, loanAssets: 0n, minReceived: 9n, maxBorrowAssets: 11n, swapData: swap, maxLtv: 5n, deadline: 99n, wrappedNative: TOKENS.WETH.address });
    const w = (d.slice(10).match(/.{64}/g) ?? []).map((x) => BigInt("0x" + x));
    expect(d.slice(0, 10)).toBe("0x" + keccakHex(SIG.lever).slice(0, 8));
    expect(w.slice(5, 9)).toEqual([7n, 0n, 9n, 11n]);
    expect(w[9]).toBe(480n); // the bytes start right after the 15 head words
    expect(w[10]).toBe(5n);
    expect(w[11]).toBe(480n + 32n + 64n); // then the list, after the 37 bytes padded to 64
    expect(w.slice(12, 15)).toEqual([0n, 99n, BigInt(TOKENS.WETH.address)]);
    expect(w[15]).toBe(37n);
    expect(d.slice(10 + 16 * 64, 10 + 16 * 64 + 74)).toBe("ab".repeat(37));
    expect(w[w.length - 1]).toBe(0n); // no reallocations
    expect((d.length - 10) / 64).toBe(15 + 1 + 2 + 1);
  });
  it("lays out Close", () => {
    const d = encodeClose({ params: long.params, maxSpent: 3n, minReceived: 4n, swapData: "0x1234", deadline: 5n });
    const w = (d.slice(10).match(/.{64}/g) ?? []).map((x) => BigInt("0x" + x));
    expect(d.slice(0, 10)).toBe("0x" + keccakHex(SIG.close).slice(0, 8));
    expect(w.slice(5, 9)).toEqual([3n, 4n, 288n, 5n]);
    expect(w[9]).toBe(2n);
  });
});

describe("Morpho maths", () => {
  it("prices both directions from the oracle", () => {
    expect(coinUsd(long)).toBeCloseTo(3000, 6);
    expect(coinUsd(short)).toBeCloseTo(3000, 6);
    expect(colToLoan(10n ** 18n, ethPrice)).toBe(3000n * 10n ** 6n);
  });
  it("keeps leverage under Morpho's line", () => {
    expect(maxLeverage(860000000000000000n)).toBe(4.1);
    expect(() => borrowFor(long, 10n ** 16n, 5)).toThrow(MorphoError);
    expect(() => borrowFor(long, 10n ** 16n, 1)).toThrow(MorphoError);
    expect(borrowFor(long, 10n ** 16n, 3)).toBe(60n * 10n ** 6n); // 0.01 ETH = $30, borrow $60 more
  });
  it("plans a long and checks the swap against the oracle", () => {
    const margin = 10n ** 16n, borrow = borrowFor(long, margin, 3);
    const good = { sellAmount: borrow, buyAmount: 2n * 10n ** 16n, minBuyAmount: 199n * 10n ** 14n, data: "0x" };
    const p = planOpen(long, margin, 3, good, 250);
    expect(p.sizeUsd).toBeCloseTo(90, 6);
    expect(p.ltv).toBeLessThan(0.7);
    expect(p.liquidationUsd!).toBeGreaterThan(2000);
    expect(p.liquidationUsd!).toBeLessThan(3000);
    expect(p.maxLtv).toBe(810000000000000000n);
    expect(() => planOpen(long, margin, 3, { ...good, buyAmount: 19n * 10n ** 15n, minBuyAmount: 18n * 10n ** 15n }, 250)).toThrow(/3% worse/);
    expect(() => planOpen(long, margin, 3, { ...good, sellAmount: borrow + 1n }, 250)).toThrow(/another amount/);
    expect(() => planOpen(long, 10n ** 18n, 3, { ...good, sellAmount: borrowFor(long, 10n ** 18n, 3), buyAmount: 2n * 10n ** 18n, minBuyAmount: 199n * 10n ** 16n }, 250)).toThrow(/capped at \$250/);
  });
  it("plans a short in USDC", () => {
    const margin = 50n * 10n ** 6n, borrow = borrowFor(short, margin, 2);
    expect(borrow).toBe(50n * 10n ** 18n / 3000n); // $50 of WETH
    const p = planOpen(short, margin, 2, { sellAmount: borrow, buyAmount: 50n * 10n ** 6n, minBuyAmount: 4975n * 10n ** 4n, data: "0x" }, 250);
    expect(p.marginUsd).toBeCloseTo(50, 6);
    expect(p.liquidationUsd!).toBeGreaterThan(3000); // a short is liquidated if the price rises
  });
  it("sells enough collateral to repay a close, with room for interest", () => {
    const s = closeSell(long, 3n * 10n ** 16n, 60n * 10n ** 6n);
    expect(s.minReceived).toBe(60n * 10n ** 6n + 120_000n + 1n);
    expect(colToLoan(s.sell, ethPrice)).toBeGreaterThan(s.minReceived);
    expect(s.sell).toBeLessThan(3n * 10n ** 16n);
    expect(closeSell(long, 205n * 10n ** 14n, 60n * 10n ** 6n).sell).toBe(205n * 10n ** 14n); // not enough room: sell all of it
    expect(() => closeSell(long, 10n ** 16n, 60n * 10n ** 6n)).toThrow(/owes more/);
  });
  it("rounds debt up like Morpho and adds interest since the last update", () => {
    expect(toAssetsUp(10n ** 6n, 10n, 10n ** 6n)).toBe(6n);
    expect(borrowedNow(long, 1_000n)).toBe(long.totalBorrowAssets);
    expect(borrowedNow(long, 1_000n + 31_536_000n)).toBeGreaterThan(long.totalBorrowAssets * 105n / 100n - 1n);
    expect(liquidationUsd(long, 0n, 1n)).toBeNull();
  });
  it("reads amounts exactly", () => {
    expect(toUnits("0.05", 18)).toBe(5n * 10n ** 16n);
    expect(toUnits("12", 6)).toBe(12n * 10n ** 6n);
    expect(() => toUnits("0.0000001", 6)).toThrow(MorphoError);
  });
});

describe("0x quotes", () => {
  const reply = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  const ok = { liquidityAvailable: true, sellAmount: "100", buyAmount: "50", minBuyAmount: "49", sellToken: TOKENS.USDC.address, buyToken: TOKENS.WETH.address, transaction: { to: MORPHO.allowanceHolder, data: "0xdeadbeef00" } };
  it("asks for the bundle as taker and keeps only AllowanceHolder swaps", async () => {
    let asked = "";
    const f = (async (u: string, init: RequestInit) => { asked = u; expect((init.headers as Record<string, string>)["0x-api-key"]).toBe("k"); return new Response(JSON.stringify(ok)); }) as unknown as typeof fetch;
    const q = await zeroExQuote("k", TOKENS.USDC.address, TOKENS.WETH.address, 100n, f);
    expect(q).toEqual({ sellAmount: 100n, buyAmount: 50n, minBuyAmount: 49n, data: "0xdeadbeef00" });
    expect(new URL(asked).searchParams.get("taker")).toBe(MORPHO.bundle);
    await expect(zeroExQuote("k", TOKENS.USDC.address, TOKENS.WETH.address, 100n, reply({ ...ok, transaction: { to: "0x" + "9".repeat(40), data: "0x00000000" } }))).rejects.toThrow(/didn't match/);
    await expect(zeroExQuote("k", TOKENS.USDC.address, TOKENS.WETH.address, 100n, reply({ ...ok, sellAmount: "99" }))).rejects.toThrow(/didn't match/);
    await expect(zeroExQuote("k", TOKENS.USDC.address, TOKENS.WETH.address, 100n, reply({ ...ok, minBuyAmount: "51" }))).rejects.toThrow(/look right/);
    await expect(zeroExQuote("k", TOKENS.USDC.address, TOKENS.WETH.address, 100n, reply({ liquidityAvailable: false }))).rejects.toThrow(/enough to swap/);
    await expect(zeroExQuote("", TOKENS.USDC.address, TOKENS.WETH.address, 100n, reply(ok))).rejects.toThrow(/aren't set up/);
  });
});
