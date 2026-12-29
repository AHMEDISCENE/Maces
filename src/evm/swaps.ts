import { randomUUID } from "node:crypto";
import { Decimal } from "decimal.js";
import type { CgTrade } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { CG_ID, type EvmNetwork } from "../market/networks.js";
import { isMajor } from "../risk/coins.js";
import type { WalletRef, WalletSync } from "../trades/sync.js";
import { call, ChainError, CHAINS, coinKey, NATIVE, units, wrappedOf } from "./chain.js";
import { allowTx, type Kyber, readResult, ROUTER, SwapError, type Route } from "./kyber.js";
import type { EvmWallets } from "./wallets.js";

/** How long a reviewed swap can wait for its signatures. The least amount you were shown always holds. */
const QUOTE_TTL_MS = 10 * 60_000;
/** Tether on Ethereum refuses to change an allowance that isn't zero: it must be cleared first. */
const CLEAR_FIRST = new Set(["ethereum:0xdac17f958d2ee523a2206206994597c13d831ec7"]);
interface Quote { uid: number; wallet: WalletRef; network: EvmNetwork; tokenIn: string; tokenOut: string; amountIn: bigint; minOut: bigint; slippageBps: number; at: number }
export type Priced = (network: string, unix: number, address: string) => Promise<string | null>;
type Log = { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void };

/**
 * A swap on Ethereum, Base or BNB Chain, from quote to portfolio. The person's own wallet signs and
 * sends everything; Maces prepares each step, checks it, and records the result from the chain.
 */
export class EvmSwaps {
  private readonly quotes = new Map<string, Quote>();
  private readonly watching = new Set<string>();
  constructor(private readonly db: Db, private readonly wallets: EvmWallets, private readonly kyber: Kyber, private readonly sync: WalletSync, private readonly pastPrice: Priced, private readonly log: Log,
    private readonly now: () => number = Date.now, private readonly sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms).unref?.())) {}

  // Read only. Never create a quote id, approval, pending swap or signature request.
  async checkSale(n: EvmNetwork, token: string, who: string) {
    const chains = this.wallets.chains;
    const [facts, prices, balance, allowed] = await Promise.all([
      this.wallets.facts(n, [token]), this.wallets.market.evmCoins(n, [token]),
      chains.balance(n, token, who), this.allowance(n, token, who),
    ]);
    if (!balance) return { status: "empty" };
    const decimals = facts.get(token)?.decimals, price = prices.get(token)?.price;
    if (decimals == null || !price || !(Number(price) > 0) || !Number.isFinite(Number(price))) return { status: "unknown" };
    const cap = BigInt(new Decimal("0.10").mul(new Decimal(10).pow(decimals)).div(price).floor().toFixed(0));
    const amountIn = balance < cap ? balance : cap;
    if (amountIn <= 0n) return { status: "small" };
    const route = await this.kyber.route(n, token, NATIVE, amountIn);
    const minOut = route.amountOut * 99n / 100n;
    if (!minOut) return { status: "small" };
    if (allowed == null || allowed < amountIn) return { status: "quote" };
    const tx = await this.kyber.build(n, route, { wallet: who, tokenIn: token, tokenOut: NATIVE, amountIn, minOut, slippageBps: 100 });
    try {
      const gas = await chains.rpc(n, "eth_estimateGas", [{ from: who, to: tx.to, data: tx.data, value: tx.value }]);
      return { status: typeof gas === "string" && /^0x[0-9a-f]+$/i.test(gas) && BigInt(gas)>0n ? "simulated" : "unknown" };
    } catch (e) {
      if (e instanceof ChainError && e.reverted) return {status: /insufficient funds/i.test(e.message) ? "gas" : "failed"};
      throw e;
    }
  }

  async quote(uid: number, wallet: WalletRef | null, p: { network: EvmNetwork; tokenIn: string; tokenOut: string; amountIn: bigint; slippageBps: number }) {
    const { network: n, tokenIn, tokenOut, amountIn } = p, chains = this.wallets.chains;
    const route = await this.kyber.route(n, tokenIn, tokenOut, amountIn);
    const minOut = (route.amountOut * BigInt(10_000 - p.slippageBps)) / 10_000n;
    const [coin, native, allowed] = wallet ? await Promise.all([chains.balance(n, tokenIn, wallet.address), tokenIn === NATIVE ? null : chains.native(n, wallet.address), this.allowance(n, tokenIn, wallet.address)]) : [null, null, null];
    // The fee at today's gas price, twice when the coin must be allowed first.
    const steps = wallet && allowed != null && allowed < amountIn ? 2 : 1, fee = route.gasPrice * (route.gas + (steps === 2 ? 60_000n : 0n));
    const cash = tokenIn === NATIVE ? (coin == null ? null : coin - amountIn) : native;
    for (const [k, q] of this.quotes) if (this.now() - q.at > QUOTE_TTL_MS) this.quotes.delete(k);
    const id = randomUUID();
    if (wallet) this.quotes.set(id, { uid, wallet, ...p, minOut, at: this.now() });
    return { id: wallet ? id : null, network: n, amountIn: String(amountIn), amountOut: String(route.amountOut), minOut: String(minOut), slippageBps: p.slippageBps, inUsd: route.inUsd, outUsd: route.outUsd,
      gasUsd: route.gasUsd, gasCoin: CHAINS[n].coin, venues: route.venues, steps, balance: coin == null ? null : String(coin), enough: coin == null ? null : coin >= amountIn, enoughGas: cash == null ? null : cash >= fee };
  }

  private async allowance(n: EvmNetwork, token: string, who: string): Promise<bigint | null> {
    if (token === NATIVE) return null;
    const [v] = await this.wallets.chains.read(n, [{ to: token, data: call.allowance(who, ROUTER) }]);
    if (v == null) throw new ChainError("Couldn't read that coin on " + CHAINS[n].name);
    return v;
  }

  /** The next thing to sign: clear an old allowance, allow this exact amount, or the swap itself. */
  async next(uid: number, id: string) {
    const q = this.quotes.get(id);
    if (!q || q.uid !== uid || this.now() - q.at > QUOTE_TTL_MS) throw new SwapError("This quote expired. Get a fresh one and try again.", 409);
    const n = q.network, common = { chainId: CHAINS[n].id, from: q.wallet.address };
    const allowed = await this.allowance(n, q.tokenIn, q.wallet.address);
    if (allowed != null && allowed < q.amountIn) {
      const clear = allowed > 0n && CLEAR_FIRST.has(coinKey(n, q.tokenIn));
      return { step: clear ? ("clear" as const) : ("allow" as const), ...common, tx: allowTx(q.tokenIn, clear ? 0n : q.amountIn) };
    }
    const route: Route = await this.kyber.route(n, q.tokenIn, q.tokenOut, q.amountIn);
    // A new route each time, but never less than the amount on the review screen.
    // One step tighter than the room there is: KyberSwap rounds its own minimum down.
    const room = Number(((route.amountOut - q.minOut) * 10_000n) / route.amountOut) - 1;
    if (route.amountOut <= q.minOut || room < 5) throw new SwapError("The price moved. Check the new amount and try again.", 409);
    const tx = await this.kyber.build(n, route, { wallet: q.wallet.address, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, minOut: q.minOut, slippageBps: Math.min(q.slippageBps - 1, room) });
    let gas: bigint;
    try { gas = BigInt(await this.wallets.chains.rpc(n, "eth_estimateGas", [{ from: q.wallet.address, to: tx.to, data: tx.data, value: tx.value }])); }
    catch (e) {
      if (!(e instanceof ChainError && e.reverted)) throw e;
      if (/insufficient funds/i.test(e.message)) throw new SwapError(`Not enough ${CHAINS[n].coin} for the network fee on ${CHAINS[n].name}.`, 400);
      throw new SwapError("A test run of this swap failed, so nothing was sent. The price may have moved, or this coin takes a cut of each trade. Try a smaller amount or allow more price movement.", 409);
    }
    const swap = randomUUID();
    await this.db.query("INSERT INTO evm_swaps (id, user_id, wallet_id, network, token_in, token_out, amount_in, min_out) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [swap, uid, q.wallet.id, n, q.tokenIn, q.tokenOut, String(q.amountIn), String(tx.minOut)]);
    return { step: "swap" as const, ...common, swapId: swap, tx: { to: tx.to, data: tx.data, value: tx.value, gas: "0x" + ((gas * 125n) / 100n).toString(16) } };
  }

  /** The wallet sent it. One transaction per prepared swap. */
  async sent(uid: number, id: string, hash: string): Promise<boolean> {
    const r = await this.db.query("UPDATE evm_swaps SET status = 'sent', tx_hash = $3 WHERE id = $1 AND user_id = $2 AND status = 'built' AND NOT EXISTS (SELECT 1 FROM evm_swaps o WHERE o.tx_hash = $3 AND o.network = evm_swaps.network)", [id, uid, hash]);
    if (r.rowCount) void this.watch(id);
    return !!r.rowCount;
  }
  async status(uid: number, id: string) {
    const { rows } = await this.db.query<{ status: string; hash: string | null; out: string | null }>("SELECT status, tx_hash AS hash, amount_out::text AS out FROM evm_swaps WHERE id = $1 AND user_id = $2", [id, uid]);
    return rows[0] ?? null;
  }
  /** Swaps still in flight when the server restarted. */
  async resume() {
    const { rows } = await this.db.query<{ id: string }>("SELECT id FROM evm_swaps WHERE status = 'sent' AND created_at > now() - interval '1 day'");
    for (const r of rows) void this.watch(r.id);
  }

  async watch(id: string): Promise<void> {
    if (this.watching.has(id)) return;
    this.watching.add(id);
    try {
      for (let i = 0; i < 200; i++) {
        if (await this.settle(id).catch((e) => { this.log.warn({ err: String(e) }, "swap receipt not read yet"); return false; })) return;
        await this.sleep(i < 20 ? 3000 : 15_000);
      }
    } finally { this.watching.delete(id); }
  }

  /** Reads the finished transaction and records what really changed hands. True once there is nothing left to wait for. */
  async settle(id: string): Promise<boolean> {
    const { rows } = await this.db.query<{ user_id: number; wallet_id: number; address: string; network: EvmNetwork; token_in: string; token_out: string; tx_hash: string; status: string }>(
      "SELECT s.user_id::int AS user_id, s.wallet_id::int AS wallet_id, w.address, s.network, s.token_in, s.token_out, s.tx_hash, s.status FROM evm_swaps s JOIN wallets w ON w.id = s.wallet_id WHERE s.id = $1", [id]);
    const s = rows[0], chains = this.wallets.chains;
    if (!s || s.status !== "sent") return true;
    const r = await chains.receipt(s.network, s.tx_hash);
    if (!r) return false;
    const { spent, got } = readResult(r, s.address, s.token_in, s.token_out);
    // Only this wallet's own swap through the router counts; any other transaction is not this swap.
    const wallet: WalletRef = { id: s.wallet_id, address: s.address, network: "evm" };
    if (!r.ok || r.from !== s.address || r.to !== ROUTER || !spent || !got) {
      // Some wallets send through a helper contract: it finished, but Maces can't vouch for the amounts.
      await this.db.query("UPDATE evm_swaps SET status = $2 WHERE id = $1", [id, r.ok ? "unread" : "failed"]);
      await this.sync.refreshSnapshots(wallet).catch(() => {});
      return true;
    }
    const block = await chains.rpc(s.network, "eth_getBlockByNumber", ["0x" + r.block.toString(16), false]);
    const at = new Date(Number(block.timestamp) * 1000);
    if (!Number.isFinite(at.getTime())) throw new Error("no block time");
    const trade = await this.record(wallet, s, spent, got, r.block, at);
    // Balances first: once it says success, the portfolio already shows the new coin.
    await this.sync.refreshSnapshots(wallet).catch((e) => this.log.warn({ err: String(e), walletId: wallet.id }, "refresh after swap failed"));
    await this.db.query("UPDATE evm_swaps SET status = 'success', amount_out = $2 WHERE id = $1", [id, String(got)]);
    if (trade) this.sync.emit("trade", { walletId: wallet.id, trade });
    return true;
  }

  private async record(w: WalletRef, s: { network: EvmNetwork; token_in: string; token_out: string; tx_hash: string }, spent: bigint, got: bigint, blockNo: number, at: Date): Promise<CgTrade | null> {
    const n = s.network, facts = await this.wallets.facts(n, [s.token_in, s.token_out]);
    const fi = facts.get(s.token_in), fo = facts.get(s.token_out);
    if (!fi || !fo) throw new Error("coin details unavailable");
    // ETH and BNB are recorded in their wrapped form, like SOL: one coin, one history.
    const from = coinKey(n, wrappedOf(n, s.token_in)), to = coinKey(n, wrappedOf(n, s.token_out));
    const a = new Decimal(units(spent, fi.decimals)), b = new Decimal(units(got, fo.decimals));
    const { volume, note } = await this.value(n, from, to, a, b, at);
    const pf = volume ? volume.div(a).toString() : null, pt = volume ? volume.div(b).toString() : null, kind = isMajor(to) && !isMajor(from) ? "sell" : "buy", id = `evm:${n}:${s.tx_hash}`;
    const ins = await this.db.query(
      `INSERT INTO trades (id, wallet_id, network, tx_hash, block_number, block_time, pool_address, pool_dex, kind, from_token, to_token, from_amount, to_amount, price_from_usd, price_to_usd, volume_usd, source, price_note)
       VALUES ($1,$2,$3,$4,$5,$6,NULL,'kyberswap',$7,$8,$9,$10,$11,$12,$13,$14,'maces',$15) ON CONFLICT (id) DO NOTHING`,
      [id, w.id, n, s.tx_hash, blockNo, at, kind, from, to, a.toString(), b.toString(), pf, pt, volume?.toString() ?? null, note]);
    if (!ins.rowCount) return null;
    return { id, type: "trade", attributes: { block_number: blockNo, block_timestamp: at.toISOString(), tx_hash: s.tx_hash, pool_address: null, pool_dex: "kyberswap", kind, from_token_address: from, to_token_address: to,
      from_token_amount: a.toString(), to_token_amount: b.toString(), price_from_in_usd: pf, price_to_in_usd: pt, volume_in_usd: volume?.toString() ?? null, is_anomalous: false } } as unknown as CgTrade;
  }

  /** The swap's dollar value, from its best-known side: ETH, BNB or a stablecoin before anything else. */
  private async value(n: EvmNetwork, from: string, to: string, a: Decimal, b: Decimal, at: Date): Promise<{ volume: Decimal | null; note: string }> {
    const sides = ([[from, a], [to, b]] as [string, Decimal][]).sort((x, y) => Number(isMajor(y[0])) - Number(isMajor(x[0])));
    const fresh = this.now() - at.getTime() < 10 * 60_000;
    for (const [key, amount] of sides) {
      const address = key.slice(n.length + 1);
      const price = fresh ? (await this.wallets.market.evmCoins(n, [address]).catch(() => null))?.get(address)?.price : await this.pastPrice(CG_ID[n], Math.floor(at.getTime() / 1000), address).catch(() => null);
      if (price && Number(price) > 0) return { volume: amount.mul(price), note: "Read from the transaction and priced at the time of the swap" };
    }
    return { volume: null, note: "Read from the transaction; no reliable price was found, so it has no price" };
  }
}
