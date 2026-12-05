import { describe, expect, it } from "vitest";
import { findTokenMentions, isSolanaKey } from "./detect.js";

const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const PUMP = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("token mentions in chat messages", () => {
  it("finds plain addresses and addresses inside links", () => {
    expect(findTokenMentions(`ape this ${WIF}`)).toEqual([WIF]);
    expect(findTokenMentions(`https://dexscreener.com/solana/${PUMP} sending`)).toEqual([PUMP]);
    expect(findTokenMentions(`https://pump.fun/coin/${PUMP}`)).toEqual([PUMP]);
  });

  it("resolves only well-known cashtags, since a bare ticker is ambiguous", () => {
    expect(findTokenMentions("$BONK to the moon, $RANDOMCOIN too")).toEqual([BONK]);
  });

  it("ignores SOL and stablecoins, duplicates, and text that is not a 32-byte key", () => {
    expect(findTokenMentions(`swap to ${USDC} then ${WIF} ${WIF} $wif`)).toEqual([WIF]);
    expect(findTokenMentions("call me on 2348012345678 or at abcdefghijkmnopqrstuvwxyz")).toEqual([]);
    expect(isSolanaKey("1".repeat(40))).toBe(false);
  });

  it("looks up at most three tokens per message", () => {
    expect(findTokenMentions(`${WIF} ${BONK} ${PUMP} $JUP`)).toHaveLength(3);
  });
});
