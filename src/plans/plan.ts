import { z } from "zod";

/**
 * A trade plan, written in percent so it fits any amount: the caller's $50 and a follower's $500
 * run the same plan.
 *
 *   buys:  how the money goes in. down 0 is "now"; down 10 is "if it drops 10% from the start price".
 *          parts add up to 100.
 *   sells: take profit in steps, measured from the average entry: "at +50% sell 50% of the coins".
 *          parts add up to 100 at most.
 *   stop:  sell what is left if the price falls this far below the average entry.
 *
 * Steps are measured from the plan's start price, and the targets follow the average entry
 * after each dip buy (decided 11 Dec 2026).
 */
export const PlanSchema = z.object({
  buys: z.array(z.object({ down: z.number().min(0).max(90), part: z.number().int().min(1).max(100) })).min(1).max(5),
  sells: z.array(z.object({ up: z.number().min(1).max(10_000), part: z.number().int().min(1).max(100) })).max(4),
  stop: z.number().min(1).max(95).nullable(),
}).strict();
export type Plan = z.infer<typeof PlanSchema>;

/** Jupiter's smallest order. */
export const MIN_ORDER_USD = 10;

/** Plain reasons a plan can't run, or null when it can. */
export function planProblem(p: Plan): string | null {
  if (p.buys[0]!.down !== 0) return "A plan starts with a buy now";
  if (p.buys.reduce((s, b) => s + b.part, 0) !== 100) return "Buy steps must add up to 100%";
  for (let i = 1; i < p.buys.length; i++) if (p.buys[i]!.down <= p.buys[i - 1]!.down) return "Each dip step must be deeper than the one before";
  if (p.sells.reduce((s, x) => s + x.part, 0) > 100) return "You can't sell more than 100%";
  for (let i = 1; i < p.sells.length; i++) if (p.sells[i]!.up <= p.sells[i - 1]!.up) return "Each take profit must be higher than the one before";
  if (!p.sells.length && p.stop == null) return "Add a take profit or a stop loss";
  const deepest = p.buys[p.buys.length - 1]!.down;
  if (p.stop != null && p.stop <= deepest) return "The stop loss must sit below your deepest dip buy";
  return null;
}

/** The price a dip step buys at. */
export const dipPrice = (start: number, down: number) => start * (1 - down / 100);

/**
 * The average entry once the first `filled` buy steps have filled. Dips fill in order (the price
 * passes -10% on its way to -20%), so this is known from the plan alone.
 */
export function averageAfter(p: Plan, start: number, filled: number): number {
  const steps = p.buys.slice(0, Math.max(1, filled));
  const usd = steps.reduce((s, b) => s + b.part, 0);
  const coins = steps.reduce((s, b) => s + b.part / dipPrice(start, b.down), 0);
  return usd / coins;
}

/** Jupiter takes up to about 9 significant digits for a USD price; tiny memecoin prices need them. */
const px = (n: number) => Number(n.toPrecision(9));

export interface ExitOrder { kind: "exit"; orderType: "oco" | "single"; amount: bigint; tp: number | null; sl: number | null; step: number | null }
export interface DipOrder { kind: "dip"; orderType: "single"; amount: bigint; price: number; step: number }

/**
 * Orders that protect `coins` (raw units) bought at average `avg`: one take-profit/stop-loss pair
 * per take-profit step, then a stop loss on whatever no step sells.
 */
export function exitOrders(p: Plan, coins: bigint, avg: number): ExitOrder[] {
  const out: ExitOrder[] = [];
  const sl = p.stop != null ? px(avg * (1 - p.stop / 100)) : null;
  let used = 0n;
  const total = p.sells.reduce((s, x) => s + x.part, 0);
  p.sells.forEach((s, i) => {
    // The last step of a plan that sells everything takes the remainder, so no dust is left.
    const amount = i === p.sells.length - 1 && total === 100 ? coins - used : (coins * BigInt(s.part)) / 100n;
    used += amount;
    if (amount > 0n) out.push({ kind: "exit", orderType: sl != null ? "oco" : "single", amount, tp: px(avg * (1 + s.up / 100)), sl, step: i });
  });
  const rest = coins - used;
  if (sl != null && rest > 0n) out.push({ kind: "exit", orderType: "single", amount: rest, tp: null, sl, step: null });
  return out;
}

/** One buy-below order per dip step. `budget` is the money kept for dips (raw units of what you pay with), shared by their parts. */
export function dipOrders(p: Plan, budget: bigint, start: number): DipOrder[] {
  const dips = p.buys.slice(1);
  const total = BigInt(dips.reduce((s, b) => s + b.part, 0) || 1);
  return dips.map((b, i) => ({ kind: "dip" as const, orderType: "single" as const, amount: (budget * BigInt(b.part)) / total, price: px(dipPrice(start, b.down)), step: i + 1 }));
}

/** "Buy 50% now, 25% at -10% · Sell 50% at +50%, rest at +100% · Stop -40%" */
export function planText(p: Plan): string {
  const buys = p.buys.length === 1 ? "Buy now" : p.buys.map((b) => (b.down ? `${b.part}% at -${b.down}%` : `${b.part}% now`)).join(", ");
  const total = p.sells.reduce((s, x) => s + x.part, 0);
  const sells = p.sells.map((s, i) => (i === p.sells.length - 1 && total === 100 && p.sells.length > 1 ? `rest at +${s.up}%` : `${s.part}% at +${s.up}%`)).join(", ");
  return [buys, sells && `Sell ${sells}`, p.stop != null && `Stop -${p.stop}%`].filter(Boolean).join(" · ");
}
