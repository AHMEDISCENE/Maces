import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import { priceMove, priceMoveMessage, riskWorse, riskWorseMessage } from "./rules.js";

const at = new Date("2026-12-05T12:00:00Z");

describe("alert rules", () => {
  it("a move counts only when it reaches the threshold, either way", () => {
    expect(priceMove({ price: "2", at }, "2.29", 15)).toBeNull();
    expect(priceMove({ price: "2", at }, "2.30", 15)!.toString()).toBe("15");
    expect(priceMove({ price: "2", at }, "1.6", 15)!.toString()).toBe("-20");
    expect(priceMove(null, "5", 15)).toBeNull();
    expect(priceMove({ price: "2", at }, null, 15)).toBeNull();
  });

  it("risk alerts only when a known level gets worse", () => {
    expect(riskWorse("ok", "danger")).toBe(true);
    expect(riskWorse("caution", "danger")).toBe(true);
    expect(riskWorse("danger", "caution")).toBe(false);
    expect(riskWorse(null, "danger")).toBe(false); // first time seen: no alert, just remembered
    expect(riskWorse("not_checked", "danger")).toBe(false);
  });

  it("messages are plain text, with no wallet address", () => {
    const m = priceMoveMessage({ symbol: "WIF", pct: new Decimal(-20), from: "2", to: "1.6", since: at, now: new Date(at.getTime() + 3 * 3600_000), amount: "40" });
    expect(m).toBe("Maces alert: WIF is down 20.0% in 3 h ($2.00 → $1.60).\nYou hold 40 WIF, now about $64.00.\nData by Jupiter, DEX Screener and others. Not financial advice.");
    expect(riskWorseMessage({ symbol: "WIF", from: "ok", to: "danger", reasons: ["Creator can freeze tokens"] })).toContain("from OK to Danger");
  });
});
