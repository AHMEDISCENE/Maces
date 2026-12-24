import type { Db } from "../db/pool.js";

/**
 * Tells the owner when Maces stops by itself. Each start leaves a mark with the deployment's id, and a clean stop clears it.
 * The same deployment starting again with the mark still there means it crashed. A new deployment never counts as one.
 */
export class Watchdog {
  constructor(private db: Db, private deployment: string | undefined) {}
  /** True when the last run of this same deployment ended without saying goodbye. */
  async start(): Promise<boolean> {
    if (!this.deployment) return false;
    const { rows } = await this.db.query<{ value: string }>("SELECT value FROM app_keys WHERE name = 'running'");
    await this.db.query("INSERT INTO app_keys (name, value) VALUES ('running',$1) ON CONFLICT (name) DO UPDATE SET value = excluded.value", [this.deployment]);
    return rows[0]?.value === this.deployment;
  }
  /** Only clears its own mark: during a deploy the new copy is already running. */
  async stop(): Promise<void> {
    if (this.deployment) await this.db.query("DELETE FROM app_keys WHERE name = 'running' AND value = $1", [this.deployment]);
  }
}
/** The accounts that hear about crashes: the ones that linked a wallet named in OWNER_WALLET. */
export async function owners(db: Db, wallets: string[]): Promise<number[]> {
  if (!wallets.length) return [];
  return (await db.query<{ u: number }>("SELECT DISTINCT user_id::int AS u FROM wallets WHERE address = ANY($1) OR lower(address) = ANY($1)", [wallets])).rows.map((r) => r.u);
}
