import type { CgBalance, CgBalancesResponse } from "../coingecko/types.js";
import type { Db } from "../db/pool.js";
import { EVM_KEY, EVM_MAJORS, type EvmNetwork } from "../market/networks.js";
import { call, CHAINS, type Chains, coinKey, EVM_NETWORKS, NATIVE, splitKey, units } from "./chain.js";

export interface EvmCoin { address: string; symbol: string | null; name: string | null; image: string | null; price: string | null; liquidity: string | null; change24h: string | null }
/** What the reader needs from the free market data. */
export interface EvmMarket {
  /** Every listed coin on a chain: contract to its decimals. */
  coinList(n: EvmNetwork): Promise<Record<string, { decimals: number; symbol: string; name: string }>>;
  coinsSeen(n: EvmNetwork): Promise<string[]>;
  evmCoins(n: EvmNetwork, addresses: string[]): Promise<Map<string, EvmCoin>>;
}
type Held = Omit<CgBalance, "network"> & { network: string; image_url?: string; read_at?: string };
export type EvmBalances = CgBalancesResponse & { missing?: string[] };

/**
 * What an Ethereum-style wallet holds on Ethereum, Base and BNB Chain.
 *
 * No free service lists a wallet's coins, so Maces asks the chains about every coin it knows: the
 * public lists (about 13,000 coins) plus every coin met in a call, a search or a swap. A brand new
 * coin nobody has mentioned here can be added by its contract. A chain that doesn't answer keeps its
 * last known coins, marked with their age: a wallet never shows $0 because a server was busy.
 */
export class EvmWallets {
  constructor(private readonly db: Db, readonly chains: Chains, readonly market: EvmMarket, private readonly now: () => number = Date.now) {}

  async balances(address: string, last: EvmBalances | null, full: boolean): Promise<EvmBalances> {
    const before = (last?.data.attributes.balances ?? []) as Held[], seenAt = last?.data.attributes.networks ?? [];
    const got = await Promise.all(EVM_NETWORKS.map((n) => this.chain(n, address, before.filter((b) => b.network === n).map((b) => splitKey(b.address)!.address), full).then((rows) => ({ n, rows })).catch(() => ({ n, rows: null }))));
    const missing = got.filter((g) => !g.rows).map((g) => g.n as string);
    if (missing.length === EVM_NETWORKS.length) throw new Error("No chain answered");
    const at = new Date(this.now()).toISOString(), balances: Held[] = [], networks = [];
    for (const { n, rows } of got) {
      const old = seenAt.find((x) => x.network === n)?.last_updated_at ?? null;
      const list = rows ?? before.filter((b) => b.network === n).map((b) => ({ ...b, read_at: b.read_at ?? old ?? at }));
      balances.push(...list);
      if (rows || old) networks.push({ network: n, value_usd: total(list), holdings: list.length, last_updated_at: rows ? at : old! });
    }
    balances.sort((a, b) => Number(b.value_usd ?? 0) - Number(a.value_usd ?? 0));
    return { data: { id: address, type: "wallet_balance", attributes: { wallet_address: address, total_value_usd: total(balances), total_holdings: balances.length, networks, balances } }, ...(missing.length ? { missing } : {}) };
  }

  private async chain(n: EvmNetwork, who: string, held: string[], full: boolean): Promise<Held[]> {
    const [met, list] = await Promise.all([this.met(n), this.market.coinList(n)]);
    const coins = [...new Set([...EVM_MAJORS.filter((m) => m.network === n).map((m) => m.address), ...held, ...met, ...(full ? Object.keys(list) : [])])].filter((a) => EVM_KEY.test(a) && a !== NATIVE);
    const [native, raw] = await Promise.all([this.chains.native(n, who), this.chains.read(n, coins.map((to) => ({ to, data: call.balanceOf(who) })))]);
    const mine = coins.map((address, i) => ({ address, raw: raw[i] ?? 0n })).filter((c) => c.raw > 0n);
    const [facts, priced] = await Promise.all([this.facts(n, mine.map((c) => c.address)), this.market.evmCoins(n, [CHAINS[n].wrapped, ...mine.map((c) => c.address)])]);
    const base = priced.get(CHAINS[n].wrapped);
    // Without the chain's own price nothing here can be valued: better the last good answer than a wrong one.
    if (!base?.price) throw new Error("No prices for " + n);
    const row = (address: string, amount: bigint, decimals: number, c: EvmCoin | undefined, own?: { symbol: string; name: string }): Held => {
      const balance = units(amount, decimals);
      return { network: n, address: coinKey(n, address), token_type: address === NATIVE ? "native" : "erc20", symbol: own?.symbol ?? c?.symbol ?? null, name: own?.name ?? c?.name ?? null, decimals,
        coingecko_coin_id: null, balance_raw: String(amount), balance, price_usd: c?.price ?? null, value_usd: c?.price ? plain(Number(balance) * Number(c.price)) : null,
        h24_price_change_percentage: c?.change24h ?? null, total_reserve_in_usd: c?.liquidity ?? null, ...(c?.image ? { image_url: c.image } : {}) };
    };
    const out = native > 0n ? [row(NATIVE, native, 18, base, { symbol: CHAINS[n].coin, name: CHAINS[n].coinName })] : [];
    for (const c of mine) {
      const f = facts.get(c.address), p = priced.get(c.address);
      // An unlisted coin "worth" more than all the money in its pools can't be sold for that: usually a fake airdrop.
      const fake = !!f && !!p?.price && !list[c.address] && !EVM_MAJORS.some((m) => m.network === n && m.address === c.address) && Number(units(c.raw, f.decimals)) * Number(p.price) > Number(p.liquidity ?? 0);
      if (f) out.push(row(c.address, c.raw, f.decimals, fake ? { ...p!, price: null } : p, f.symbol ? { symbol: f.symbol, name: f.name ?? f.symbol } : undefined));
    }
    return out;
  }

  /** Coins Maces has met on this chain, outside the public lists. */
  private async met(n: EvmNetwork): Promise<string[]> {
    const { rows } = await this.db.query<{ address: string }>(
      `(SELECT address FROM evm_tokens WHERE network = $1 ORDER BY seen_at DESC LIMIT 1500) UNION (SELECT address FROM evm_quotes WHERE network = $1 ORDER BY observed DESC LIMIT 500)`, [n]);
    return [...rows.map((r) => r.address), ...(await this.market.coinsSeen(n).catch(() => []))];
  }

  /** Decimals and names: from the public list, then what Maces stored, then the contract itself. */
  async facts(n: EvmNetwork, addresses: string[]): Promise<Map<string, { decimals: number; symbol: string | null; name: string | null }>> {
    const out = new Map<string, { decimals: number; symbol: string | null; name: string | null }>();
    if (!addresses.length) return out;
    const list = await this.market.coinList(n).catch(() => ({}) as Awaited<ReturnType<EvmMarket["coinList"]>>);
    const { rows } = await this.db.query<{ address: string; decimals: number; symbol: string | null; name: string | null }>("SELECT address, decimals, symbol, name FROM evm_tokens WHERE network = $1 AND address = ANY($2)", [n, addresses]);
    for (const r of rows) out.set(r.address, r);
    for (const a of addresses) if (list[a]) out.set(a, list[a]!);
    const ask = addresses.filter((a) => a !== NATIVE && !out.has(a));
    if (addresses.includes(NATIVE)) out.set(NATIVE, { decimals: 18, symbol: CHAINS[n].coin, name: CHAINS[n].coinName });
    if (!ask.length) return out;
    const [decimals, named] = await Promise.all([this.chains.read(n, ask.map((to) => ({ to, data: call.decimals() }))), this.market.evmCoins(n, ask).catch(() => new Map<string, EvmCoin>())]);
    for (const [i, a] of ask.entries()) {
      const d = decimals[i];
      if (d == null || d > 36n) continue;
      const f = { decimals: Number(d), symbol: named.get(a)?.symbol ?? null, name: named.get(a)?.name ?? null };
      out.set(a, f);
      await this.db.query("INSERT INTO evm_tokens (network, address, symbol, name, decimals) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (network, address) DO NOTHING", [n, a, f.symbol?.slice(0, 64) ?? null, f.name?.slice(0, 128) ?? null, f.decimals]);
    }
    return out;
  }
}

const plain = (v: number) => (v < 1e-6 ? "0" : v.toFixed(v < 1 ? 8 : 4));
const total = (rows: { value_usd: string | null }[]) => plain(rows.reduce((s, b) => s + Number(b.value_usd ?? 0), 0));
