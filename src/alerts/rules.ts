import { credit } from "../market/credit.js";
import { Decimal } from "decimal.js";
import type { Level } from "../risk/rules.js";

/** A move is measured within this window; an older baseline rolls forward to the current price. */
export const MOVE_WINDOW_MS = 24 * 60 * 60_000;
/** Holdings worth less than this are not watched (dust and airdrops). */
export const MIN_VALUE_USD = 1;
/** At most this many alerts per person per check, so a market-wide crash is one burst, not a flood. */
export const MAX_ALERTS_PER_RUN = 3;

const RANK: Record<string, number> = { ok: 1, caution: 2, danger: 3 };

export interface Baseline {
  price: string;
  at: Date;
}

/**
 * The % move from the baseline to now, when it reaches the threshold. Null otherwise.
 * Unknown prices never produce an alert.
 */
export function priceMove(baseline: Baseline | null, nowPrice: string | null, thresholdPct: Decimal.Value): Decimal | null {
  if (!baseline || nowPrice == null) return null;
  const from = new Decimal(baseline.price);
  if (from.lte(0)) return null;
  const pct = new Decimal(nowPrice).minus(from).div(from).mul(100);
  return pct.abs().gte(thresholdPct) ? pct : null;
}

/** True when risk got worse between two known levels. "Not checked" never counts as better or worse. */
export function riskWorse(prev: Level | null, next: Level): boolean {
  const a = prev ? RANK[prev] : undefined;
  const b = RANK[next];
  return a != null && b != null && b > a;
}

const LABEL: Record<string, string> = { ok: "OK", caution: "Caution", danger: "Danger", not_checked: "Not checked" };

function fmtPrice(p: Decimal.Value): string {
  const d = new Decimal(p);
  if (d.gte(1)) return "$" + d.toFixed(2);
  return "$" + d.toSignificantDigits(4).toString();
}
function fmtUsd(d: Decimal): string {
  return "$" + d.toFixed(2);
}
function since(at: Date, now: Date): string {
  const mins = Math.max(1, Math.round((now.getTime() - at.getTime()) / 60_000));
  return mins < 60 ? `${mins} min` : `${Math.round(mins / 60)} h`;
}

/** Plain-text WhatsApp message. No wallet address, no links: token names are untrusted text. */
export function priceMoveMessage(a: { symbol: string; pct: Decimal; from: string; to: string; since: Date; now: Date; amount: string }): string {
  const dir = a.pct.isNegative() ? "down" : "up";
  const value = new Decimal(a.amount).mul(a.to);
  return [
    `Maces alert: ${a.symbol} is ${dir} ${a.pct.abs().toFixed(1)}% in ${since(a.since, a.now)} (${fmtPrice(a.from)} → ${fmtPrice(a.to)}).`,
    `You hold ${new Decimal(a.amount).toSignificantDigits(6).toString()} ${a.symbol}, now about ${fmtUsd(value)}.`,
    credit() + ". Not financial advice.",
  ].join("\n");
}

export function riskWorseMessage(a: { symbol: string; from: Level; to: Level; reasons: string[] }): string {
  return [
    `Maces alert: ${a.symbol} risk went from ${LABEL[a.from]} to ${LABEL[a.to]}.`,
    a.reasons.length ? `Why: ${a.reasons.slice(0, 3).join("; ")}.` : "",
    "Risk thresholds are Maces' own rules, facts from " + credit().replace("Data by ", "") + ". Not financial advice.",
  ].filter(Boolean).join("\n");
}
