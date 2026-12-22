import { Decimal } from "decimal.js";
import { describe, expect, it } from "vitest";
import type { CgTokenInfo } from "../coingecko/types.js";
import { concentrationCheck, exitRiskCheck, tokenRisk } from "./rules.js";

const now = new Date("2026-12-05T12:00:00Z");
const info = (over: Partial<CgTokenInfo> = {}): CgTokenInfo => ({
  address: "TokenAddr1111111111111111111111111111111111",
  name: "Test",
  symbol: "TEST",
  gt_score: 50,
  holders: { count: 100, distribution_percentage: { top_10: "30" } },
  mint_authority: "no",
  freeze_authority: "no",
  is_honeypot: "no",
  ...over,
});
const base = {
  address: "TokenAddr1111111111111111111111111111111111",
  symbol: "TEST",
  totalReserveUsd: "250000",
  priceUsd: "0.01",
  priceFetchedAt: new Date("2026-12-05T11:59:00Z"),
  now,
};

describe("token risk", () => {
  it("is ok when every check passes", () => {
    const r = tokenRisk({ ...base, info: info() });
    expect(r.level).toBe("ok");
    expect(r.reasons).toEqual([]);
  });

  it("real USDC and USDT keep issuer authorities without being graded as danger", () => {
    const usdc = tokenRisk({ ...base, address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", info: info({ freeze_authority: "yes", mint_authority: "yes" }) });
    expect(usdc.level).toBe("ok");
    expect(usdc.checks.find((c) => c.id === "freeze_authority")?.reason).toContain("Circle");
    // A different contract with the same authorities is still danger.
    const other = tokenRisk({ ...base, info: info({ freeze_authority: "yes", mint_authority: "yes" }) });
    expect(other.level).toBe("danger");
  });

  it("freeze authority is danger, mint authority is caution", () => {
    expect(tokenRisk({ ...base, info: info({ freeze_authority: "yes" }) }).level).toBe("danger");
    const m = tokenRisk({ ...base, info: info({ mint_authority: "yes" }) });
    expect(m.level).toBe("caution");
    expect(m.reasons).toContain("Creator can create more tokens");
  });

  it.each([[true, "danger"], [false, "ok"]] as const)("reads boolean honeypot %s", (value, level) => {
    const risk = tokenRisk({ ...base, info: info({ is_honeypot: value }) });
    expect(risk.checks.find(c => c.id === "honeypot")?.level).toBe(level);
  });

  it("honeypot yes is danger", () => {
    expect(tokenRisk({ ...base, info: info({ is_honeypot: "yes" }) }).level).toBe("danger");
  });

  it("unknown values are 'not checked', never safe", () => {
    const r = tokenRisk({ ...base, info: info({ is_honeypot: "unknown" }) });
    expect(r.checks.find((c) => c.id === "honeypot")?.level).toBe("not_checked");
    expect(r.level).toBe("not_checked");
    expect(tokenRisk({ ...base, info: info({ is_honeypot: null, freeze_authority: "yes" }) }).level).toBe("danger");
  });

  it("no security data at all makes the whole token 'not checked'", () => {
    const r = tokenRisk({ ...base, info: null });
    expect(r.level).toBe("not_checked");
  });

  it("top 10 holder cut-offs: >50 caution, >80 danger, 50 exactly is ok", () => {
    const at = (v: string) => tokenRisk({ ...base, info: info({ holders: { count: 1, distribution_percentage: { top_10: v } } }) }).level;
    expect(at("50")).toBe("ok");
    expect(at("50.1")).toBe("caution");
    expect(at("81")).toBe("danger");
  });

  it("liquidity cut-offs: under $50k caution, under $10k danger", () => {
    expect(tokenRisk({ ...base, info: info(), totalReserveUsd: "49999" }).level).toBe("caution");
    const r = tokenRisk({ ...base, info: info(), totalReserveUsd: "1598.45" });
    expect(r.level).toBe("danger");
    expect(r.reasons).toContain("Pool only $1,598");
  });

  it("price older than 5 minutes is caution; no price is danger", () => {
    const old = tokenRisk({ ...base, info: info(), priceFetchedAt: new Date("2026-12-05T11:53:00Z") });
    expect(old.level).toBe("caution");
    expect(old.reasons).toContain("Price 7 min old");
    expect(tokenRisk({ ...base, info: info(), priceUsd: null }).level).toBe("danger");
  });

  it("flags copies of well-known names", () => {
    const r = tokenRisk({ ...base, symbol: "USDC", info: info() });
    expect(r.level).toBe("danger");
    expect(r.reasons[0]).toMatch(/not the real USDC/);
    const real = tokenRisk({ ...base, address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", info: info() });
    expect(real.level).toBe("ok");
  });

  it("native SOL needs no token info", () => {
    const r = tokenRisk({ ...base, address: "11111111111111111111111111111111", symbol: "SOL", info: null });
    expect(r.level).toBe("ok");
  });
});

describe("position risk", () => {
  it("exit risk: >1% caution, >5% danger", () => {
    expect(exitRiskCheck(new Decimal(210), new Decimal(1598))?.level).toBe("danger"); // 13.1%
    expect(exitRiskCheck(new Decimal(210), new Decimal(1598))?.reason).toBe("Position is 13% of the pool");
    expect(exitRiskCheck(new Decimal(30), new Decimal(1000))?.level).toBe("caution");
    expect(exitRiskCheck(new Decimal(5), new Decimal(1_000_000))?.reason).toBe("Position is <0.1% of the pool");
  });

  it("concentration: >40% caution, >70% danger", () => {
    expect(concentrationCheck(new Decimal(54), new Decimal(100), "BONK")?.reason).toBe("54% in BONK");
    expect(concentrationCheck(new Decimal(54), new Decimal(100), "BONK")?.level).toBe("caution");
    expect(concentrationCheck(new Decimal(71), new Decimal(100), "BONK")?.level).toBe("danger");
    expect(concentrationCheck(new Decimal(40), new Decimal(100), "BONK")?.level).toBe("ok");
  });
});

describe("disguised names", () => {
  it("catches a right-to-left override that makes CDSU display as USDC", () => {
    const r = tokenRisk({ ...base, symbol: "‮CDSU", info: info() });
    expect(r.level).toBe("danger");
    expect(r.reasons).toEqual(
      expect.arrayContaining(["Name contains hidden characters to look like another token", "Copies the name USDC, but it is not the real USDC contract"]),
    );
  });
  it("strips hidden characters for display", async () => {
    const { cleanTokenText } = await import("./rules.js");
    expect(cleanTokenText("‮CDSU")).toBe("CDSU");
    expect(cleanTokenText("A​B")).toBe("AB");
  });
});
