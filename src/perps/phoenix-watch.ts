import type { Db } from "../db/pool.js";
import { awayPct, NEAR_PCT, nearPct } from "./calls.js";
import type { PhxState } from "./phoenix.js";

type Notify = (userId: number, token: string, text: string) => Promise<void>;
const HOUR = 3_600_000, PER_ROUND = 30;
const usd = (n: number) => "$" + n.toLocaleString("en-US", n >= 100 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 });

/** Warns people once when a trade of theirs on Phoenix comes near its liquidation price. Phoenix itself only shows it. */
export class PhoenixWatch {
  private busy = false;
  private round = 0;
  constructor(private db: Db, private phoenix: { state(address: string): Promise<PhxState> }, private now: () => number = Date.now) {}

  async tick(notify: Notify): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const { rows } = await this.db.query<{ id: number; u: number; address: string; warned: string[] }>(
        `SELECT w.id::int AS id, w.user_id::int AS u, w.address, x.warned FROM phoenix_wallets x JOIN wallets w ON w.id = x.wallet_id LEFT JOIN perp_prefs p ON p.user_id = w.user_id
         WHERE w.enabled AND COALESCE(p.warn, true) AND (x.open > 0 OR x.read_at < $1) ORDER BY w.id`, [new Date(this.now() - HOUR)]);
      const from = rows.length ? (this.round++ * PER_ROUND) % rows.length : 0;
      for (const w of [...rows.slice(from), ...rows.slice(0, from)].slice(0, PER_ROUND)) {
        const s = await this.phoenix.state(w.address).catch(() => null);
        if (!s) continue; // no answer is not "no trades"
        const was = new Set(w.warned), seen = new Set<string>();
        for (const p of s.positions) {
          if (p.markPrice == null || p.liquidationPrice == null) continue;
          const id = `${p.symbol}:${p.subaccountIndex}:${p.side}`, near = nearPct(p.entryPrice, p.liquidationPrice) || NEAR_PCT, away = awayPct(p.markPrice, p.liquidationPrice);
          if (away <= near) {
            seen.add(id);
            if (!was.has(id)) await notify(w.u, "phoenix:" + p.symbol, `Maces alert · Your ${p.symbol} ${p.side} on Phoenix is ${away.toFixed(1)}% from liquidation at ${usd(p.liquidationPrice)}. ${p.symbol} is ${usd(p.markPrice)}. Open Maces to add a stop loss or close it.`);
          } else if (was.has(id) && away <= near * 1.5) seen.add(id); // only warn again after it has moved well clear
        }
        await this.db.query("UPDATE phoenix_wallets SET read_at = $2, open = $3, warned = $4 WHERE wallet_id = $1", [w.id, new Date(this.now()), s.positions.length, [...seen]]);
      }
    } finally { this.busy = false; }
  }
}
