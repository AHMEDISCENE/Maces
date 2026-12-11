import { z } from "zod";

/**
 * A trade plan, written in percent so it fits any amount: the caller's $50 and a follower's $500
 * run the same plan.
 *
 *   buys:  how the money goes in. buys[0] (at 0) is "now". at -10 buys if the price drops 10% from
 *          the start price; at +20 buys more if it rises 20%. parts add up to 100.
 *   sells: take profit in steps, from the average entry: "at +50% sell 50% of the coins".
 *   stops: stop loss in steps, from the average entry: "at -40% sell 50%, at -60% the rest".
 *          sells and stops each add up to 100 at most.
 *
 * Steps are measured from the plan's start price, and the targets follow the average entry
 * after each extra buy (decided 11 Dec 2026).
 */
export const PlanSchema = z.object({
  buys: z.array(z.object({ at: z.number().min(-90).max(1000), part: z.number().int().min(1).max(100) })).min(1).max(5),
  sells: z.array(z.object({ up: z.number().min(1).max(10_000), part: z.number().int().min(1).max(100) })).max(4),
  stops: z.array(z.object({ down: z.number().min(1).max(99), part: z.number().int().min(1).max(100) })).max(3),
}).strict();
export type Plan = z.infer<typeof PlanSchema>;

/** Plans saved before 12 Dec 2026 had `down` buy steps and one `stop`. */
export function upgradePlan(raw: unknown): Plan {
  const p = raw as { buys?: { at?: number; down?: number; part: number }[]; sells?: Plan["sells"]; stops?: Plan["stops"]; stop?: number | null };
  return {
    buys: (p.buys ?? [{ at: 0, part: 100 }]).map((b) => ({ at: b.at ?? (b.down ? -b.down : 0), part: b.part })),
    sells: p.sells ?? [],
    stops: p.stops ?? (p.stop != null ? [{ down: p.stop, part: 100 }] : []),
  };
}

/** Jupiter's smallest order. */
export const MIN_ORDER_USD = 10;
const sum = (a: { part: number }[]) => a.reduce((s, x) => s + x.part, 0);

/** Plain reasons a plan can't run, or null when it can. */
export function planProblem(p: Plan): string | null {
  if (p.buys[0]!.at !== 0) return "A plan starts with a buy now";
  if (sum(p.buys) !== 100) return "Buy steps must add up to 100%";
  const ats = p.buys.slice(1).map((b) => b.at);
  if (ats.some((a) => a === 0) || new Set(ats).size !== ats.length) return "Each extra buy needs its own price move";
  if (sum(p.sells) > 100) return "You can't sell more than 100% at take profit";
  if (sum(p.stops) > 100) return "You can't sell more than 100% at stop loss";
  for (let i = 1; i < p.sells.length; i++) if (p.sells[i]!.up <= p.sells[i - 1]!.up) return "Each take profit must be higher than the one before";
  for (let i = 1; i < p.stops.length; i++) if (p.stops[i]!.down <= p.stops[i - 1]!.down) return "Each stop loss must be deeper than the one before";
  if (!p.sells.length && !p.stops.length) return "Add a take profit or a stop loss";
  const deepest = Math.min(0, ...ats);
  if (p.stops.length && deepest < 0 && -p.stops[0]!.down >= deepest) return "Stop loss must sit below your deepest dip buy";
  return null;
}

/** The price a buy step fires at. */
export const buyPrice = (start: number, at: number) => start * (1 + at / 100);

/** The average entry once the buy steps in `filled` (indexes into buys; 0 is "now") have filled. */
export function averageOf(p: Plan, start: number, filled: number[]): number {
  const steps = [...new Set([0, ...filled])].map((i) => p.buys[i]).filter((b): b is Plan["buys"][number] => !!b);
  return sum(steps) / steps.reduce((s, b) => s + b.part / buyPrice(start, b.at), 0);
}

/** Jupiter takes up to about 9 significant digits for a USD price; tiny memecoin prices need them. */
const px = (n: number) => Number(n.toPrecision(9));

export interface ExitOrder { kind: "exit"; orderType: "oco" | "single"; amount: bigint; tp: number | null; sl: number | null; tpStep: number | null; slStep: number | null }
export interface BuyOrder { kind: "dip"; orderType: "single"; amount: bigint; price: number; step: number; above: boolean }

/** Where each step's share ends, out of 100: parts 50, 50 -> [50, 100]. */
const ends = (a: { part: number }[]) => a.reduce<number[]>((o, x) => [...o, (o[o.length - 1] ?? 0) + x.part], []);

/** Exit prices for a step, from the average entry. */
export const tpPrice = (p: Plan, i: number, avg: number) => px(avg * (1 + p.sells[i]!.up / 100));
export const slPrice = (p: Plan, i: number, avg: number) => px(avg * (1 - p.stops[i]!.down / 100));

/**
 * Orders that protect `coins` (raw units) bought at average `avg`. The coins are cut into slices so
 * every slice has at most one take profit and one stop loss (one OCO order, or a single order when
 * it has only one). Take-profit steps and stop steps each walk the slices from the first:
 * sells 50/50 and stops 50/50 make two slices, (tp1, sl1) and (tp2, sl2).
 */
export function exitOrders(p: Plan, coins: bigint, avg: number): ExitOrder[] {
  const te = ends(p.sells), se = ends(p.stops);
  const cuts = [...new Set([0, ...te, ...se, 100])].sort((a, b) => a - b);
  const at = (c: number) => (coins * BigInt(c)) / 100n;
  const out: ExitOrder[] = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const a = cuts[k]!, b = cuts[k + 1]!;
    const ti = te.findIndex((e) => e > a), si = se.findIndex((e) => e > a);
    if (ti < 0 && si < 0) continue; // a share the plan never sells stays in the wallet
    const amount = at(b) - at(a);
    if (amount <= 0n) continue;
    const tp = ti >= 0 ? tpPrice(p, ti, avg) : null, sl = si >= 0 ? slPrice(p, si, avg) : null;
    out.push({ kind: "exit", orderType: tp != null && sl != null ? "oco" : "single", amount, tp, sl, tpStep: ti >= 0 ? ti : null, slStep: si >= 0 ? si : null });
  }
  return out;
}

/** One trigger order per extra buy step. `budget` is the money kept for them (raw units), shared by their parts. */
export function buyOrders(p: Plan, budget: bigint, start: number): BuyOrder[] {
  const extra = p.buys.slice(1);
  const total = BigInt(sum(extra) || 1);
  return extra.map((b, i) => ({ kind: "dip" as const, orderType: "single" as const, amount: (budget * BigInt(b.part)) / total, price: px(buyPrice(start, b.at)), step: i + 1, above: b.at > 0 }));
}

/** "75% now, 25% at -15% · Sell 50% at +100% · Stop 50% at -40%, rest at -60%" */
export function planText(p: Plan): string {
  const steps = <T extends { part: number }>(a: T[], word: (x: T) => string) =>
    a.map((x, i) => (i === a.length - 1 && sum(a) === 100 && a.length > 1 ? `rest at ${word(x)}` : `${x.part}% at ${word(x)}`)).join(", ");
  const buys = p.buys.length === 1 ? "Buy now" : p.buys.map((b) => (b.at ? `${b.part}% at ${b.at > 0 ? "+" : ""}${b.at}%` : `${b.part}% now`)).join(", ");
  const sells = steps(p.sells, (x) => `+${x.up}%`);
  const stops = p.stops.length === 1 && p.stops[0]!.part === 100 ? `-${p.stops[0]!.down}%` : steps(p.stops, (x) => `-${x.down}%`);
  return [buys, sells && `Sell ${sells}`, stops && `Stop ${stops}`].filter(Boolean).join(" · ");
}
