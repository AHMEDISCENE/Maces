import { createHmac } from "node:crypto";
import { call, keccakHex, word } from "../evm/chain.js";
import { type Choice, PolyError } from "./polymarket.js";

/**
 * Buying predictions with real money. The person's own browser signs in to Polymarket and sends every
 * order there itself, so Polymarket sees where they really are and Maces never holds money, keys or
 * orders. This file does the four things a browser can't: prove to Polymarket's relayer that the
 * request came through Maces (that key stays here), quote a price, read a balance, and get the
 * addresses money goes to.
 */
export interface BuilderKey { key: string; secret: string; passphrase: string; code: string }
/** Bump when the text people agree to changes: everyone is asked again before their next buy. */
export const NOTICE = 1;
/** Polymarket asks apps like Maces to keep these closed too, though its own check answers "fine". */
export const ALSO_CLOSED = new Set(["IE", "JP", "KR", "MT", "NL"]);

const lower = (s: string) => s.toLowerCase(), ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const FACTORY = "0x00000000000fb5c9adea0298d729a0cb3823cc07", BEACON = "0x7a18edfe055488a3128f01f563e5b479d92ffc3a", LOGIC = "0x58ca52ebe0dadfdf531cde7062e76746de4db1eb";
export const PUSD = "0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb";
/** The Polymarket contracts a wallet may be asked to act on: its dollar, its shares, and the ones that collect a win. */
const TARGETS = new Set([PUSD, "0x4d97dcd97ec945f40cf65f87097ace5ea0476045", "0xd91e80cf2e7be2e162c6513ced06f1dd0da35296", "0xada100db00ca00073811820692005400218fce1f", "0xada2005600dec949baf300f4c6120000bdb6eaab", "0x12121212006e4cd160d18e3f00711da5c3372600", "0x006f54f7f9a22e0000cc2ab60031000000ae9fef"]);

/** The two addresses Polymarket can give a wallet (its newer and older kind). They follow from the wallet alone, so nobody can slip in another. */
export function polyWallets(signer: string): [string, string] {
  const args = word(FACTORY) + word(signer), at = (code: string) => "0x" + keccakHex(Buffer.from("ff" + FACTORY.slice(2) + keccakHex(Buffer.from(args, "hex")) + keccakHex(Buffer.from(code + args, "hex")), "hex")).slice(-40);
  const size = BigInt(args.length / 2) << 56n, prefix = (n: bigint) => (n + size).toString(16).padStart(20, "0");
  return [
    at(prefix(0x6100523d8160233d3973n) + BEACON.slice(2) + "60195155f3363d3d373d3d363d602036600436635c60da" + "1b60e01b36527fa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6c" + "b3582b35133d50545afa5036515af43d6000803e604d573d6000fd5b3d6000f3"),
    at(prefix(0x61003d3d8160233d3973n) + LOGIC.slice(2) + "6009" + "5155f3363d3d373d3d363d7f360894a13ba1a3210667c828492db98dca3e2076" + "cc3735a920a3ca505d382bbc545af43d6000803e6038573d6000fd5b3d6000f3"),
  ];
}

/**
 * The key only ever signs these five questions to Polymarket's relayer, and a transaction only when it
 * is for this person's own Polymarket wallet and touches nothing but Polymarket's contracts. Anything
 * else, above all managing the key itself, is refused.
 */
export function maySign(r: { method: string; path: string; body?: string }, signers: string[]): "read" | "send" | null {
  if (r.method === "GET") return !r.body && (/^\/(deployed|v1\/account\/transactions\/params)$/.test(r.path) || /^\/v1\/account\/transactions\/[A-Za-z0-9-]{8,80}$/.test(r.path)) ? "read" : null;
  if (r.method !== "POST" || r.path !== "/submit" || !r.body) return null;
  let b: any; try { b = JSON.parse(r.body); } catch { return null; }
  const from = lower(String(b?.from ?? "")), str = (v: unknown) => lower(String(v ?? ""));
  if (!signers.includes(from) || str(b.to) !== FACTORY) return null;
  if (b.type === "WALLET-CREATE") return "send";
  const p = b.depositWalletParams, calls = p?.calls;
  return b.type === "WALLET" && polyWallets(from).includes(str(p?.depositWallet)) && Array.isArray(calls) && calls.length > 0 && calls.length <= 30 && calls.every((c: any) => TARGETS.has(str(c?.target)) && String(c?.value) === "0") ? "send" : null;
}
export function sign(k: BuilderKey, r: { method: string; path: string; body?: string }, seconds: number) {
  const mac = createHmac("sha256", Buffer.from(k.secret.replace(/-/g, "+").replace(/_/g, "/"), "base64")).update(`${seconds}${r.method}${r.path}${r.body ?? ""}`).digest("base64");
  return { POLY_BUILDER_API_KEY: k.key, POLY_BUILDER_TIMESTAMP: String(seconds), POLY_BUILDER_PASSPHRASE: k.passphrase, POLY_BUILDER_SIGNATURE: mac.replace(/\+/g, "-").replace(/\//g, "_") };
}

export interface Level { price: number; size: number }
export interface Quote { token: string; /** Average price paid or got per share. */ price: number; /** The worst price allowed: beyond it, nothing goes through. */ limit: number; shares: number; /** Dollars in or out, fee included. */ total: number; fee: number }
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
const feeOf = (rate: number, exp: number, shares: number, p: number) => shares * rate * (p * (1 - p)) ** exp;
/** What an amount of dollars buys right now, fee included, walking the real offers. Null when there isn't enough on offer. */
export function quoteBuy(asks: Level[], usd: number, tick: number, fee: { r: number; e: number }): Omit<Quote, "token"> | null {
  let left = usd, shares = 0, paid = 0, worst = 0;
  for (const l of [...asks].sort((a, b) => a.price - b.price)) {
    const each = l.price + feeOf(fee.r, fee.e, 1, l.price), n = Math.min(l.size, left / each);
    shares += n; paid += n * l.price; left -= n * each; worst = l.price;
    if (left < 1e-6) return { price: paid / shares, limit: round(Math.min(1 - tick, worst + tick), 4), shares: Math.floor(shares * 100) / 100, total: usd, fee: usd - paid };
  }
  return null;
}
export function quoteSell(bids: Level[], shares: number, tick: number, fee: { r: number; e: number }): Omit<Quote, "token"> | null {
  let left = shares, got = 0, cost = 0, worst = 0;
  for (const l of [...bids].sort((a, b) => b.price - a.price)) {
    const n = Math.min(l.size, left); got += n * l.price; cost += feeOf(fee.r, fee.e, n, l.price); left -= n; worst = l.price;
    if (left < 1e-9) return { price: got / shares, limit: round(Math.max(tick, worst - tick), 4), shares, total: got - cost, fee: cost };
  }
  return null;
}

export interface Trade { token: string; condition: string; event: string | null; title: string; said: string; shares: number; bought: number; now: number; value: number; cost: number; pnl: number; ends: string | null; collect: boolean }
export const SOLANA_ID = "1151111081099710";
/** What Maces offers to add money with. Everything else on the bridge's list is left out on purpose: a coin it doesn't know can be lost. */
export const ASSETS = {
  "solana:SOL": { chain: SOLANA_ID, symbol: "SOL", decimals: 9, address: "So11111111111111111111111111111111111111112" },
  "solana:USDC": { chain: SOLANA_ID, symbol: "USDC", decimals: 6, address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" },
  "base:USDC": { chain: "8453", symbol: "USDC", decimals: 6, address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
  "base:ETH": { chain: "8453", symbol: "ETH", decimals: 18, address: null },
  "ethereum:USDC": { chain: "1", symbol: "USDC", decimals: 6, address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" },
  "ethereum:ETH": { chain: "1", symbol: "ETH", decimals: 18, address: null },
  "bsc:USDC": { chain: "56", symbol: "USDC", decimals: 18, address: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d" },
  "bsc:BNB": { chain: "56", symbol: "BNB", decimals: 18, address: null },
} as const;
export type AssetKey = keyof typeof ASSETS;
export const ASSET_KEYS = Object.keys(ASSETS) as [AssetKey, ...AssetKey[]];
/** How the bridge writes that a transfer is going, in the words the app shows. */
const MOVES: Record<string, "coming" | "done" | "failed"> = { DEPOSIT_DETECTED: "coming", PROCESSING: "coming", ORIGIN_TX_CONFIRMED: "coming", SUBMITTED: "coming", COMPLETED: "done", FAILED: "failed" };

export class PolyTrading {
  private kept = new Map<string, { at: number; value: unknown }>();
  constructor(readonly builder: BuilderKey, private readonly o: { fetchImpl?: typeof fetch; now?: () => number } = {}) {}
  now() { return this.o.now?.() ?? Date.now(); }

  private async ask(url: string, body?: unknown): Promise<any> {
    let res: Response;
    try { res = await (this.o.fetchImpl ?? fetch)(url, { method: body ? "POST" : "GET", headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}), ...(url.startsWith("https://bridge.") && this.builder.code ? { "X-Builder-Code": this.builder.code } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12_000), redirect: "error" }); }
    catch { throw new PolyError("Polymarket didn't answer. Try again in a moment."); }
    if (!res.ok) throw new PolyError(res.status === 429 ? "Polymarket is busy right now. Try again in a minute." : "Polymarket didn't answer. Try again in a moment.", res.status === 429 ? 503 : 502);
    return res.json().catch(() => { throw new PolyError("Polymarket sent something unreadable."); });
  }
  private async keep<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const hit = this.kept.get(key); if (hit && this.now() - hit.at < ttl) return hit.value as T;
    const value = await load(); if (this.kept.size > 500) this.kept.clear(); this.kept.set(key, { at: this.now(), value }); return value;
  }

  async quote(c: Pick<Choice, "condition">, token: string, side: "buy" | "sell", amount: number): Promise<Quote | null> {
    if (!c.condition) throw new PolyError("That market can't be traded here", 409);
    const [book, m] = await Promise.all([this.ask("https://clob.polymarket.com/book?token_id=" + token), this.keep("m" + c.condition, 60_000, () => this.ask("https://clob.polymarket.com/clob-markets/" + c.condition))]);
    const levels = (v: unknown): Level[] => (Array.isArray(v) ? v : []).map((x: any) => ({ price: Number(x?.price), size: Number(x?.size) })).filter((l) => l.price > 0 && l.price < 1 && l.size > 0);
    const tick = Number(m?.mts), fd = m?.fd, fee = fd == null ? { r: 0, e: 0 } : { r: Number(fd.r), e: Number(fd.e) };
    if (book?.asset_id !== token || !(tick > 0 && tick <= .1) || !(fee.r >= 0 && fee.r < .5 && fee.e >= 0) || !(Array.isArray(m?.t) && m.t.some((t: any) => t?.t === token))) throw new PolyError("Polymarket sent something unreadable.");
    if (m.ao === false) throw new PolyError("Polymarket isn't taking trades on this one right now", 409);
    const q = side === "buy" ? quoteBuy(levels(book.asks), amount, tick, fee) : quoteSell(levels(book.bids), amount, tick, fee);
    return q && { token, ...q };
  }

  /** Dollars waiting in someone's Polymarket wallet, read from the chain itself. */
  async balance(wallet: string): Promise<number> {
    for (const url of ["https://polygon.drpc.org", "https://polygon-bor-rpc.publicnode.com"]) {
      const r = await this.ask(url, { jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: PUSD, data: call.balanceOf(wallet) }, "latest"] }).catch(() => null);
      if (/^0x[0-9a-f]{64}$/i.test(r?.result ?? "")) return Number(BigInt(r.result)) / 1e6;
    }
    throw new PolyError("Couldn't read your Polymarket balance. Try again in a moment.");
  }
  async trades(wallet: string): Promise<Trade[]> {
    const d = await this.ask(`https://data-api.polymarket.com/v2/positions?user=${wallet}&status=OPEN&limit=100`), n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0), text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").slice(0, max) : "");
    if (!Array.isArray(d?.data)) throw new PolyError("Polymarket sent something unreadable.");
    return d.data.filter((p: any) => lower(String(p?.proxy_wallet)) === wallet && /^\d{1,90}$/.test(String(p?.token_id)) && /^0x[0-9a-f]{64}$/i.test(String(p?.condition_id)) && n(p.current_size) >= .01).map((p: any): Trade => ({
      token: String(p.token_id), condition: String(p.condition_id), event: /^\d{1,12}$/.test(String(p.event_id)) ? String(p.event_id) : null, title: text(p.title, 300) || "A market", said: text(p.outcome, 60) || "Yes",
      shares: n(p.current_size), bought: n(p.avg_price), now: n(p.current_price), value: n(p.current_value), cost: n(p.current_size) * n(p.avg_price), pnl: n(p.current_value) - n(p.current_size) * n(p.avg_price), ends: /^\d{4}-\d\d-\d\d/.test(String(p.end_date)) ? String(p.end_date).slice(0, 10) : null, collect: p.redeemable === true && n(p.current_value) > 0,
    }));
  }

  /** The addresses that turn what's sent to them into Polymarket dollars for this one wallet. */
  /** Whether Polymarket accepts the builder key: asked in the background, so a health check never waits for it. Only a fixed word leaves here. */
  private key: { state: "checking" | "on" | "key refused" | "no answer"; at: number } = { state: "checking", at: 0 };
  keyState() {
    const now = Date.now();
    if (now - this.key.at > (this.key.state === "on" ? 3_600_000 : 60_000)) { this.key.at = now; void this.checkKey(); }
    return this.key.state;
  }
  async checkKey() {
    const r = { method: "GET", path: "/transactions" };
    const status = await (this.o.fetchImpl ?? fetch)("https://relayer-v2.polymarket.com" + r.path, { headers: { ...sign(this.builder, r, Math.floor(Date.now() / 1000)) }, signal: AbortSignal.timeout(12_000), redirect: "error" }).then(async (x) => { await x.body?.cancel(); return x.status; }).catch(() => 0);
    return (this.key.state = status === 200 ? "on" : status === 401 || status === 403 ? "key refused" : "no answer");
  }
  async into(wallet: string): Promise<{ solana: string; evm: string }> {
    return this.keep("in" + wallet, 10 * 60_000, async () => {
      const a = (await this.ask("https://bridge.polymarket.com/deposit", { address: wallet }))?.address;
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a?.svm ?? "") || !ADDRESS.test(a?.evm ?? "")) throw new PolyError("Polymarket sent something unreadable.");
      return { solana: a.svm, evm: lower(a.evm) };
    });
  }
  private assets() { return this.keep("assets", 10 * 60_000, async () => { const l = (await this.ask("https://bridge.polymarket.com/supported-assets"))?.supportedAssets; if (!Array.isArray(l)) throw new PolyError("Polymarket sent something unreadable."); return l as any[]; }); }
  /** The bridge's own entry for a coin Maces offers. A contract that doesn't match the one Maces knows is treated as not supported. */
  async asset(key: AssetKey): Promise<{ token: string; min: number } | null> {
    const a = ASSETS[key], hit = (await this.assets()).find((x) => String(x?.chainId) === a.chain && x?.token?.symbol === a.symbol && Number(x.token.decimals) === a.decimals), at = String(hit?.token?.address ?? "");
    const same = a.address == null || key === "solana:SOL" || (a.chain === SOLANA_ID ? at === a.address : lower(at) === a.address), min = Number(hit?.minCheckoutUsd);
    return hit && at && same && min > 0 ? { token: at, min } : null;
  }
  async mins(): Promise<Partial<Record<AssetKey, number>>> { const out: Partial<Record<AssetKey, number>> = {}; for (const k of ASSET_KEYS) { const a = await this.asset(k); if (a) out[k] = a.min; } return out; }
  /** What arrives when this much is sent, in dollars. */
  async arrives(key: AssetKey, token: string, amount: bigint, wallet: string): Promise<{ sent: number; gets: number; seconds: number }> {
    const q = await this.ask("https://bridge.polymarket.com/quote", { fromAmountBaseUnit: String(amount), fromChainId: ASSETS[key].chain, fromTokenAddress: token, recipientAddress: wallet, toChainId: "137", toTokenAddress: PUSD });
    const sent = Number(q?.estInputUsd), gets = Number(q?.estOutputUsd);
    if (!(sent > 0) || !(gets >= 0)) throw new PolyError("Polymarket couldn't price that. Try again in a moment.");
    return { sent, gets, seconds: Math.max(10, Math.round(Number(q.estCheckoutTimeMs) / 1000) || 60) };
  }
  /** Where to send Polymarket dollars so they come out as USDC in this wallet. Asked for fresh every time: each address is for one withdrawal route. */
  async out(wallet: string, key: AssetKey, to: string): Promise<string> {
    const a = await this.asset(key); if (!a) throw new PolyError("Polymarket can't send there right now", 409);
    const evm = (await this.ask("https://bridge.polymarket.com/withdraw", { address: wallet, toChainId: ASSETS[key].chain, toTokenAddress: a.token, recipientAddr: to }))?.address?.evm;
    if (!ADDRESS.test(evm ?? "")) throw new PolyError("Polymarket sent something unreadable.");
    return lower(evm);
  }
  async moves(address: string): Promise<{ state: "coming" | "done" | "failed"; at: number | null; coin: string | null }[]> {
    const d = await this.ask("https://bridge.polymarket.com/status/" + address);
    return (Array.isArray(d?.transactions) ? d.transactions : []).slice(0, 5).map((t: any) => ({ state: MOVES[t?.status] ?? "coming", at: Number.isFinite(t?.createdTimeMs) ? t.createdTimeMs : null, coin: null }));
  }
}
/** transfer(address,uint256) */
export const transferData = (to: string, amount: bigint) => "0xa9059cbb" + word(to) + word(amount);
