import { describe, expect, it } from "vitest";
import { swapFromEnhancedTx, WSOL } from "./onchain.js";

// Fixtures follow Helius' enhanced transaction format. Amounts are test values.
const W = "2juQGKF8N9nZN5tEsTGiPGujdYxadyTPVWDy9SpkZhGM";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const FRIEND = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const tba = (account: string, mint: string, raw: string, decimals: number, user = W) => ({
  account, nativeBalanceChange: 0, tokenBalanceChanges: [{ userAccount: user, tokenAccount: account, mint, rawTokenAmount: { tokenAmount: raw, decimals } }],
});
const tx = (accountData: object[], over: object = {}) => ({ signature: "sig1", timestamp: 1796400000, slot: 1, fee: 5000, feePayer: W, source: "UNKNOWN", accountData, ...over });

describe("reading a swap from the transaction", () => {
  it("SOL to USDC filled by a market maker: exact amounts, network fee excluded", () => {
    const s = swapFromEnhancedTx(tx([{ account: W, nativeBalanceChange: -(50_000_000 + 5000), tokenBalanceChanges: [] }, tba("UsdcAta1111111111111111111111111111111111111", USDC, "4473713", 6)]), W)!;
    expect(s.sold.mint).toBe(WSOL);
    expect(s.sold.amount.toString()).toBe("0.05");
    expect(s.bought).toMatchObject({ mint: USDC });
    expect(s.bought.amount.toString()).toBe("4.473713");
    expect(s.timestamp.toISOString()).toBe(new Date(1796400000 * 1000).toISOString());
  });

  it("rent for a new token account is not counted as money spent", () => {
    const ata = { ...tba("WifAta11111111111111111111111111111111111111", WIF, "1000000000", 6), nativeBalanceChange: 2_039_280 };
    const s = swapFromEnhancedTx(tx([{ account: W, nativeBalanceChange: -(1_000_000_000 + 2_039_280 + 5000), tokenBalanceChanges: [] }, ata]), W)!;
    expect(s.sold.amount.toString()).toBe("1");
    expect(s.bought.amount.toString()).toBe("1000");
  });

  it("token for token: SOL tips and priority fees are not a side of the swap", () => {
    const s = swapFromEnhancedTx(tx([
      { account: W, nativeBalanceChange: -(5000 + 100_000), tokenBalanceChanges: [] },
      tba("WifAta11111111111111111111111111111111111111", WIF, "-10000000", 6),
      tba("BonkAta1111111111111111111111111111111111111", BONK, "50000000", 5),
    ]), W)!;
    expect(s.sold).toMatchObject({ mint: WIF });
    expect(s.bought).toMatchObject({ mint: BONK });
    expect(s.bought.amount.toString()).toBe("500");
  });

  it("transfers, sends to a friend and failed transactions are not swaps", () => {
    const received = tx([{ account: W, nativeBalanceChange: 0, tokenBalanceChanges: [] }, tba("WifAta11111111111111111111111111111111111111", WIF, "5000000", 6)], { feePayer: FRIEND });
    expect(swapFromEnhancedTx(received, W)).toBeNull();
    const sent = tx([
      { account: W, nativeBalanceChange: -(5000 + 2_039_280), tokenBalanceChanges: [] },
      tba("WifAta11111111111111111111111111111111111111", WIF, "-5000000", 6),
      { ...tba("FriendAta111111111111111111111111111111111111", WIF, "5000000", 6, FRIEND), nativeBalanceChange: 2_039_280 },
    ]);
    expect(swapFromEnhancedTx(sent, W)).toBeNull();
    expect(swapFromEnhancedTx({ ...tx([]), transactionError: { error: "x" } }, W)).toBeNull();
    expect(swapFromEnhancedTx({ signature: "raw" }, W)).toBeNull();
  });
});
