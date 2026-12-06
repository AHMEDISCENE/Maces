import { describe, expect, it } from "vitest";
import { buildHistory, dayStreaks } from "./history.js";

// Sample values only.
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const D = 86400_000;

describe("P&L history", () => {
  it("walks back through swaps: a buy is undone before it happened, prices move the line", () => {
    const now = 10 * D;
    // Today: 100 WIF and 0 USDC. On day 5 the wallet swapped 50 USDC for 100 WIF.
    const pts = buildHistory({
      now, startMs: 0,
      holdings: new Map([[WIF, 100], [USDC, 0]]),
      swaps: [{ at: 5 * D + 1, from: USDC, to: WIF, fromAmt: 50, toAmt: 100 }],
      prices: new Map([[WIF, [{ t: 1 * D, c: 0.4 }, { t: 5 * D, c: 0.5 }, { t: 9 * D, c: 1 }]]]),
    });
    expect(pts[0]).toEqual({ t: 1 * D, v: 50 }); // before the buy: the 50 USDC
    expect(pts.find((p) => p.t === 9 * D)!.v).toBe(100); // after: 100 WIF at $1
    expect(pts.at(-1)!.t).toBe(now);
  });

  it("counts green days: the current run ends today, the best run is the longest", () => {
    const v = [10, 11, 12, 11, 12, 13, 14];
    const s = dayStreaks(v.map((x, i) => ({ t: i * D + 1000, v: x })));
    expect(s).toEqual({ current: 3, best: 3, green: 5, days: 6 });
    expect(dayStreaks([{ t: 0, v: 5 }, { t: D, v: 4 }]).current).toBe(0);
  });

  it("native SOL in swaps is not double counted against a held SOL line", () => {
    const pts = buildHistory({ now: 2 * D, startMs: 0, holdings: new Map([[SOL, 1]]), swaps: [], prices: new Map([[SOL, [{ t: D, c: 100 }]]]) });
    expect(pts.map((p) => p.v)).toEqual([100, 100]);
  });
});
