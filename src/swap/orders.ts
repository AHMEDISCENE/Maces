import type { Db } from "../db/pool.js";
import type { WalletRef, WalletSync } from "../trades/sync.js";
import { JupiterError, type Jupiter, type SwapOrder, type SwapResult } from "./jupiter.js";

/** How long an order can wait for its signature before it must be fetched again. */
const ORDER_TTL_MS = 2 * 60_000;
export interface HeldOrder { uid: number; wallet: WalletRef; inputMint: string; outputMint: string; inAmount: string; outAmount: string; at: number; tag: string | null }

/**
 * Jupiter orders waiting for a signature. An order can only be sent by the person it was made for,
 * once, in time, and from the place it was made: a copy's order (`tag`) can't be sent as a plain swap,
 * which would step around that copy's limits.
 */
export class Orders {
  private readonly held = new Map<string, HeldOrder>();
  constructor(private readonly db: Db, private readonly sync: WalletSync, private readonly now: () => number = Date.now) {}

  hold(uid: number, wallet: WalletRef | null, o: SwapOrder, tag: string | null = null) {
    for (const [k, x] of this.held) if (this.now() - x.at > ORDER_TTL_MS) this.held.delete(k);
    if (o.transaction && o.requestId && wallet) this.held.set(o.requestId, { uid, wallet, inputMint: o.inputMint, outputMint: o.outputMint, inAmount: o.inAmount, outAmount: o.outAmount, at: this.now(), tag });
  }
  peek(uid: number, requestId: string, tag: string | null = null): HeldOrder | null {
    const o = this.held.get(requestId);
    return o && o.uid === uid && o.tag === tag && this.now() - o.at <= ORDER_TTL_MS ? o : null;
  }

  /** Null when there is no such order waiting. Throws JupiterError when Jupiter gave no clear answer. */
  async send(jup: Jupiter, uid: number, requestId: string, signedTransaction: string, tag: string | null = null): Promise<SwapResult | null> {
    const o = this.peek(uid, requestId, tag);
    if (!o) return null;
    this.held.delete(requestId); // one try per order
    let result: SwapResult;
    try { result = await jup.execute({ requestId, signedTransaction }); }
    catch (e) {
      if (e instanceof JupiterError) await this.record(uid, o, { status: "failed", signature: null, out: null, error: e.message });
      throw e;
    }
    const ok = result.status === "Success";
    await this.record(uid, o, { status: ok ? "success" : "failed", signature: result.signature, out: result.outputAmount, error: result.error });
    // The swap shows up in the portfolio once it is indexed; nudge a refresh shortly after.
    if (ok) setTimeout(() => { this.sync.syncNow(o.wallet).catch(() => {}); }, 15_000).unref?.();
    return result;
  }

  private async record(uid: number, o: HeldOrder, r: { status: "success" | "failed"; signature: string | null; out: string | null; error: string | null }) {
    await this.db.query(
      `INSERT INTO swaps (user_id, wallet_address, input_mint, output_mint, in_amount, quoted_out_amount, out_amount, status, signature, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [uid, o.wallet.address, o.inputMint, o.outputMint, o.inAmount, o.outAmount, r.out, r.status, r.signature, r.error]);
  }
}
