import { Decimal } from "decimal.js";
import type { CgTokenInfo, TriState } from "../coingecko/types.js";

/**
 * Maces risk rules. These thresholds are Maces' own rules, documented in the README,
 * never presented as CoinGecko's verdict. CoinGecko supplies the facts; we grade them.
 */
export const THRESHOLDS = {
  top10HoldersPct: { caution: 50, danger: 80 },
  poolLiquidityUsd: { caution: 50_000, danger: 10_000 },
  exitRiskPct: { caution: 1, danger: 5 },
  concentrationPct: { caution: 40, danger: 70 },
  priceAgeMinutes: { caution: 5 },
  /** Share of a portfolio held in danger-rated tokens. */
  dangerExposurePct: { caution: 5, danger: 25 },
} as const;

/** Majors are exempt from the concentration rule: holding mostly SOL or USDC is not a risk signal. */
export const CONCENTRATION_EXEMPT = new Set([
  "11111111111111111111111111111111",
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

export type Level = "ok" | "caution" | "danger" | "not_checked";

export interface Check {
  id:
    | "transfer_fee"
    | "honeypot"
    | "freeze_authority"
    | "mint_authority"
    | "top10_holders"
    | "pool_liquidity"
    | "price_age"
    | "lookalike"
    | "hidden_characters"
    | "exit_risk"
    | "concentration"
    | "sell_tax"
    | "blacklist"
    | "proxy";
  level: Level;
  /** Plain words, shown on the badge. */
  reason: string;
}

export interface RiskResult {
  level: Level;
  checks: Check[];
  /** Only the reasons that raised the level, worst first, for compact badges. */
  reasons: string[];
}

const RANK: Record<Level, number> = { not_checked: 0, ok: 1, caution: 2, danger: 3 };

/**
 * Overall level: the worst known check. If no security fact could be checked at all,
 * the token is "not checked": unknown is never shown as safe.
 */
export function combine(checks: Check[]): RiskResult {
  const known = checks.filter((c) => c.level !== "not_checked");
  const securityKnown = known.some((c) =>
    ["honeypot", "freeze_authority", "mint_authority", "top10_holders"].includes(c.id),
  );
  let level: Level = known.reduce<Level>((acc, c) => (RANK[c.level] > RANK[acc] ? c.level : acc), "ok");
  if (level === "ok" && (!securityKnown || checks.some(c => c.id === "honeypot" && c.level === "not_checked"))) level = "not_checked";
  const reasons = [...known]
    .filter((c) => c.level === "danger" || c.level === "caution")
    .sort((a, b) => RANK[b.level] - RANK[a.level])
    .map((c) => c.reason);
  return { level, checks, reasons };
}

function tri(v: TriState | null | undefined): TriState {
  return v === "yes" || v === "no" ? v : "unknown";
}

const fmtUsd = (d: Decimal) =>
  "$" + d.toDecimalPlaces(0).toNumber().toLocaleString("en-US", { maximumFractionDigits: 0 });
const fmtPct = (d: Decimal) => d.toDecimalPlaces(d.lt(10) ? 1 : 0).toString() + "%";

/**
 * Well-known Solana tokens. A token using one of these symbols at a different contract is a copy.
 * Real wallets hold fake "USDC" tokens (seen in day-1 tests), so this check is required.
 */
export const KNOWN_TOKENS: Record<string, string> = {
  SOL: "So11111111111111111111111111111111111111112",
  WSOL: "So11111111111111111111111111111111111111112",
  USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  USDT: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  BONK: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  JUP: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  WIF: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
};

/**
 * Regulated stablecoins whose issuer keeps freeze and mint authority by design (to meet legal
 * orders and to issue new coins against deposits). For these exact contracts the authorities are
 * expected, so they are shown as a fact, not graded as danger. Copies at other contracts still are.
 */
export const ISSUER_CONTROLLED: Record<string, string> = {
  [KNOWN_TOKENS.USDC!]: "Circle",
  [KNOWN_TOKENS.USDT!]: "Tether",
};

/**
 * Invisible and direction-changing characters. Scam tokens use them so a name like "CDSU" with a
 * right-to-left override displays as "USDC" (seen on a real mainnet wallet on 5 Dec).
 */
const HIDDEN_CHARS = /[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/g;

export function hasHiddenCharacters(text: string | null | undefined): boolean {
  return !!text && new RegExp(HIDDEN_CHARS.source).test(text);
}

/** Text safe to display: hidden characters removed and length capped. Never render token names as links. */
export function cleanTokenText(text: string | null | undefined, max = 32): string | null {
  if (text == null) return null;
  const cleaned = text.replace(HIDDEN_CHARS, "").trim();
  return cleaned.length > max ? cleaned.slice(0, max - 1) + "…" : cleaned;
}

/** The native SOL "address" CoinGecko uses in wallet balances (the system program). */
export const NATIVE_SOL = "11111111111111111111111111111111";

export interface TokenRiskInput {
  address: string;
  symbol: string | null;
  name?: string | null;
  info: CgTokenInfo | null; // null when CoinGecko token info could not be fetched
  totalReserveUsd: string | null;
  priceUsd: string | null;
  priceFetchedAt: Date | null;
  now?: Date;
  /** On other chains: that chain's own well-known contracts. Solana's list applies when left out. */
  known?: Record<string, string>;
  /** The chain's own coin (ETH, BNB), which has no contract to check. */
  native?: string;
}

/** Risk of the token itself, the same for everyone who holds it. */
export function tokenChecks(input: TokenRiskInput): Check[] {
  const checks: Check[] = [];
  const now = input.now ?? new Date();
  const known = input.known ?? KNOWN_TOKENS;
  const isNative = !!input.native || input.address === NATIVE_SOL || input.address === KNOWN_TOKENS.SOL;

  // Hidden characters in the name or symbol are a deliberate disguise.
  if (hasHiddenCharacters(input.symbol) || hasHiddenCharacters(input.name)) {
    checks.push({ id: "hidden_characters", level: "danger", reason: "Name contains hidden characters to look like another token" });
  }

  // Copies of well-known names, also after removing hidden characters and reversing a reversed name
  const sym = (cleanTokenText(input.symbol) ?? "").toUpperCase();
  const reversed = [...sym].reverse().join("");
  const copied = known[sym] ? sym : hasHiddenCharacters(input.symbol) && known[reversed] ? reversed : null;
  if (copied && !isNative && input.address !== known[copied]) {
    checks.push({ id: "lookalike", level: "danger", reason: `Copies the name ${copied}, but it is not the real ${copied} contract` });
  }

  if (isNative) {
    // Native SOL has no mint, freeze or honeypot risk; it is the chain's own coin.
    checks.push({ id: "honeypot", level: "ok", reason: `Native ${input.native ?? "SOL"}` });
  } else if (!input.info) {
    checks.push({ id: "honeypot", level: "not_checked", reason: "No security data yet" });
  } else {
    const flag = input.info.is_honeypot;
    const hp = flag === true ? "yes" : flag === false ? "no" : tri(flag);
    checks.push(
      hp === "yes"
        ? { id: "honeypot", level: "danger", reason: "Honeypot: you may not be able to sell" }
        : hp === "no"
          ? { id: "honeypot", level: "ok", reason: input.info.source === "free" ? "No sell block found" : "CoinGecko did not flag a honeypot" }
          : { id: "honeypot", level: "not_checked", reason: input.info.source === "free" ? "Could not check for a sell block" : "CoinGecko has no honeypot result" },
    );
    const issuer = ISSUER_CONTROLLED[input.address];
    const fz = tri(input.info.freeze_authority);
    const mt = tri(input.info.mint_authority);
    if (issuer) {
      checks.push(
        { id: "freeze_authority", level: "ok", reason: fz === "yes" ? `${issuer} can freeze, normal for a regulated stablecoin` : "Freeze authority revoked" },
        { id: "mint_authority", level: "ok", reason: mt === "yes" ? `${issuer} issues new coins against deposits` : "Mint authority revoked" },
      );
    } else {
    checks.push(
      fz === "yes"
        ? { id: "freeze_authority", level: "danger", reason: "Creator can freeze tokens" }
        : fz === "no"
          ? { id: "freeze_authority", level: "ok", reason: "Freeze authority revoked" }
          : { id: "freeze_authority", level: "not_checked", reason: "Freeze authority not checked" },
    );
    checks.push(
      mt === "yes"
        ? { id: "mint_authority", level: "caution", reason: "Creator can create more tokens" }
        : mt === "no"
          ? { id: "mint_authority", level: "ok", reason: "Mint authority revoked" }
          : { id: "mint_authority", level: "not_checked", reason: "Mint authority not checked" },
    );
    }
    const top10Raw = input.info.holders?.distribution_percentage?.top_10;
    if (top10Raw != null && top10Raw !== "") {
      const top10 = new Decimal(top10Raw);
      const t = THRESHOLDS.top10HoldersPct;
      const level: Level = top10.gt(t.danger) ? "danger" : top10.gt(t.caution) ? "caution" : "ok";
      checks.push({ id: "top10_holders", level, reason: `Top 10 wallets hold ${fmtPct(top10)}` });
    } else {
      checks.push({ id: "top10_holders", level: "not_checked", reason: "Holder spread not checked" });
    }
  }

  // Liquidity
  if (input.totalReserveUsd != null && input.totalReserveUsd !== "") {
    const r = new Decimal(input.totalReserveUsd);
    const t = THRESHOLDS.poolLiquidityUsd;
    const level: Level = r.lt(t.danger) ? "danger" : r.lt(t.caution) ? "caution" : "ok";
    checks.push({ id: "pool_liquidity", level, reason: level === "ok" ? `Liquidity ${fmtUsd(r)}` : `Pool only ${fmtUsd(r)}` });
  } else {
    checks.push({ id: "pool_liquidity", level: "not_checked", reason: "Liquidity unknown" });
  }

  // Price freshness
  if (input.priceUsd == null || input.priceUsd === "") {
    checks.push({ id: "price_age", level: "danger", reason: "No price available" });
  } else if (input.priceFetchedAt) {
    const minutes = (now.getTime() - input.priceFetchedAt.getTime()) / 60_000;
    if (minutes > THRESHOLDS.priceAgeMinutes.caution) {
      checks.push({ id: "price_age", level: "caution", reason: `Price ${Math.floor(minutes)} min old` });
    } else {
      checks.push({ id: "price_age", level: "ok", reason: "Price fresh" });
    }
  }
  return checks;
}

export function tokenRisk(input: TokenRiskInput): RiskResult {
  return combine(tokenChecks(input));
}

/** Position value as a share of the token's liquidity: how hard it would be to sell. */
export function exitRiskCheck(valueUsd: Decimal, totalReserveUsd: Decimal | null): Check | null {
  if (!totalReserveUsd || totalReserveUsd.lte(0) || valueUsd.lte(0)) return null;
  const pct = valueUsd.div(totalReserveUsd).mul(100);
  const t = THRESHOLDS.exitRiskPct;
  const level: Level = pct.gt(t.danger) ? "danger" : pct.gt(t.caution) ? "caution" : "ok";
  const shown = pct.lt(0.1) ? "<0.1%" : fmtPct(pct);
  return { id: "exit_risk", level, reason: `Position is ${shown} of the pool` };
}

/** One token's share of the whole portfolio. */
export function concentrationCheck(valueUsd: Decimal, portfolioUsd: Decimal, symbol: string): Check | null {
  if (portfolioUsd.lte(0)) return null;
  const pct = valueUsd.div(portfolioUsd).mul(100);
  const t = THRESHOLDS.concentrationPct;
  const level: Level = pct.gt(t.danger) ? "danger" : pct.gt(t.caution) ? "caution" : "ok";
  return { id: "concentration", level, reason: `${fmtPct(pct)} in ${symbol}` };
}
