import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";

// Loaded only when someone who can trade on Hyperliquid is about to. It runs in their own browser and talks to
// Hyperliquid directly: orders, the trading key and the location check never pass through Maces.
const API = "https://api.hyperliquid.xyz", ZERO = "0x" + "0".repeat(40), HEX = /^0x[0-9a-f]{40}$/;
/** Same source as Circle's own documentation. Money sent to a wrong address here can't be recovered, so these never come from outside. */
export const FORWARDER = "0xb21d281dedb17ae5b501f6aa8256fe38c4e45757", CORE_WALLET = "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24", MESSENGER = "0x28b5a0e9c621a5badaa536219b3a228c8168cf5d";
export const PAY = {
  base: { usdc: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", domain: 6 },
  ethereum: { usdc: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", domain: 0 },
  hyperevm: { usdc: "0xb88339cb7199b77e23db6e890353e22632ba630f", domain: 19 },
};
export const MIN_ORDER = 10, SLIP = .005, TRIGGER_SLIP = .1, KEY_DAYS = 7, TAKER = .00045, MAKER = .00015;
export class HlError extends Error { constructor(message, more) { super(message); Object.assign(this, more); } }

const enc = new TextEncoder(), hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""), bytes = (h) => Uint8Array.from(h.replace(/^0x/, "").match(/../g) ?? [], (x) => parseInt(x, 16));
const join = (...p) => { const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { out.set(x, i); i += x.length; } return out; };
const big = (v, n) => { const out = new Uint8Array(n); let x = BigInt(v); for (let i = n - 1; i >= 0; i--) { out[i] = Number(x & 255n); x >>= 8n; } return out; };
const word = (v) => big(v, 32), keccakText = (t) => keccak_256(enc.encode(t));

// ---- Where they are ----
// Hyperliquid's terms (1.6) leave out the US, Ontario, and places under sanctions. No answer means closed.
const CLOSED = new Set(["US", "PR", "GU", "VI", "AS", "MP", "UM", "CU", "IR", "KP", "SY", "MM", "RU", "BY"]);
const UA_CLOSED = new Set(["43", "40", "14", "09", "9"]);
export function closedAt({ country, region }) {
  if (!/^[A-Z]{2}$/.test(country || "") || CLOSED.has(country)) return true;
  if (country === "CA") return !/^[A-Z]{2}$/.test(region || "") || region === "ON";
  return country === "UA" && (!region || UA_CLOSED.has(String(region)));
}
export async function where() {
  let r; try { r = await fetch("https://polymarket.com/api/geoblock", { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(12_000) }); if (!r.ok) throw 0; r = await r.json(); } catch { throw new HlError("Couldn’t check your location, so trading stays closed. Turn off any ad blocker or VPN for this page, then try again."); }
  if (!/^[A-Z]{2}$/.test(r?.country || "")) throw new HlError("Couldn’t tell where you are, so trading stays closed. Try again without a VPN.");
  return { country: r.country, closed: closedAt(r) };
}

// ---- Signing ----
/** The compact form Hyperliquid hashes. Only what orders need: maps in the order written, lists, text, whole numbers, true and false. */
export function pack(v) {
  if (v === null) return Uint8Array.of(0xc0);
  if (typeof v === "boolean") return Uint8Array.of(v ? 0xc3 : 0xc2);
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) throw new HlError("Only whole numbers can be signed");
    if (v < 0) return v >= -32 ? Uint8Array.of(256 + v) : v >= -128 ? Uint8Array.of(0xd0, 256 + v) : v >= -32768 ? join([0xd1], big(BigInt.asUintN(16, BigInt(v)), 2)) : v >= -2147483648 ? join([0xd2], big(BigInt.asUintN(32, BigInt(v)), 4)) : join([0xd3], big(BigInt.asUintN(64, BigInt(v)), 8));
    return v < 128 ? Uint8Array.of(v) : v < 256 ? Uint8Array.of(0xcc, v) : v < 65536 ? join([0xcd], big(v, 2)) : v < 4294967296 ? join([0xce], big(v, 4)) : join([0xcf], big(v, 8));
  }
  if (typeof v === "string") { const b = enc.encode(v); if (b.length > 255) throw new HlError("Too long to sign"); return join(b.length < 32 ? [0xa0 | b.length] : [0xd9, b.length], b); }
  if (Array.isArray(v)) { if (v.length > 15) throw new HlError("Too many at once"); return join([0x90 | v.length], ...v.map(pack)); }
  const e = Object.entries(v); if (e.length > 15) throw new HlError("Too many at once");
  return join([0x80 | e.length], ...e.flatMap(([k, x]) => [pack(k), pack(x)]));
}
export const actionHash = (action, nonce, expires) => keccak_256(join(pack(action), big(nonce, 8), [0], expires == null ? [] : join([0], big(expires, 8))));
const DOMAIN = keccak_256(join(keccakText("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"), keccakText("Exchange"), keccakText("1"), word(1337), word(0)));
const AGENT = keccakText("Agent(string source,bytes32 connectionId)");
export function signAction(key, action, nonce, expires, net = "a") {
  const digest = keccak_256(join([0x19, 0x01], DOMAIN, keccak_256(join(AGENT, keccakText(net), actionHash(action, nonce, expires))))), s = secp256k1.sign(digest, bytes(key));
  return { r: "0x" + s.r.toString(16).padStart(64, "0"), s: "0x" + s.s.toString(16).padStart(64, "0"), v: 27 + s.recovery };
}
export const addressOf = (key) => "0x" + hex(keccak_256(secp256k1.getPublicKey(bytes(key), false).slice(1)).slice(-20));
export const newKey = () => "0x" + hex(secp256k1.utils.randomPrivateKey());
const splitSig = (s) => { if (!/^0x[0-9a-fA-F]{130}$/.test(s || "")) throw new HlError("Your wallet sent back something Maces can’t use. Try another wallet."); const v = parseInt(s.slice(130), 16); return { r: s.slice(0, 66).toLowerCase(), s: "0x" + s.slice(66, 130).toLowerCase(), v: v < 27 ? v + 27 : v }; };

// What the person's own wallet signs, readable there: approving a trading key, and taking money out. Signed on Base.
const SIGN_CHAIN = 8453, typed = (name, fields, message) => ({
  domain: { name: "HyperliquidSignTransaction", version: "1", chainId: SIGN_CHAIN, verifyingContract: ZERO }, primaryType: "HyperliquidTransaction:" + name,
  types: { EIP712Domain: [["name", "string"], ["version", "string"], ["chainId", "uint256"], ["verifyingContract", "address"]].map(([n, type]) => ({ name: n, type })), ["HyperliquidTransaction:" + name]: fields.map(([n, type]) => ({ name: n, type })) }, message,
});
const action = (type, message) => ({ type, signatureChainId: "0x" + SIGN_CHAIN.toString(16), ...message });
export function approveKey(agent, until, nonce) {
  const message = { hyperliquidChain: "Mainnet", agentAddress: agent, agentName: `Maces valid_until ${until}`, nonce };
  return { typed: typed("ApproveAgent", [["hyperliquidChain", "string"], ["agentAddress", "address"], ["agentName", "string"], ["nonce", "uint64"]], message), action: action("approveAgent", message) };
}
/** Out to the same wallet, on Base or Ethereum. There is no way to name another address. */
export function takeOut(user, net, usd, dex, nonce) {
  if (!["base", "ethereum"].includes(net) || !HEX.test(user)) throw new HlError("Money can only go to your own wallet on Base or Ethereum");
  const message = { hyperliquidChain: "Mainnet", token: "USDC", amount: String(usd), sourceDex: dex, destinationRecipient: user, addressEncoding: "hex", destinationChainId: PAY[net].domain, gasLimit: 200000, data: "0x", nonce };
  return { typed: typed("SendToEvmWithData", [["hyperliquidChain", "string"], ["token", "string"], ["amount", "string"], ["sourceDex", "string"], ["destinationRecipient", "string"], ["addressEncoding", "string"], ["destinationChainId", "uint32"], ["gasLimit", "uint64"], ["data", "bytes"], ["nonce", "uint64"]], message), action: action("sendToEvmWithData", message) };
}

// ---- Talking to Hyperliquid ----
let skew = 0, last = 0;
const now = () => Date.now() + skew, nonceNow = () => (last = Math.max(last + 1, now())), wait = (ms) => new Promise((r) => setTimeout(r, ms));
export async function ask(body) {
  let r; try { r = await fetch(API + "/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "omit", signal: AbortSignal.timeout(10_000) }); } catch { throw new HlError("Hyperliquid didn’t answer. Check your connection and try again."); }
  if (!r.ok) throw new HlError(r.status === 429 ? "Hyperliquid is busy right now. Try again in a minute." : "Hyperliquid didn’t answer. Try again in a moment.");
  return r.json();
}
/** A device clock that is off would make orders arrive "too late", so the time comes from Hyperliquid. */
export async function setClock() { const t = Number((await ask({ type: "exchangeStatus" }))?.time); if (t > 1.6e12) skew = t - Date.now(); }
async function post(act, nonce, signature, expiresAfter) {
  let r, j; const lost = () => new HlError("Hyperliquid didn’t answer", { lost: true });
  try { r = await fetch(API + "/exchange", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: act, nonce, signature, ...(expiresAfter ? { expiresAfter } : {}) }), credentials: "omit", signal: AbortSignal.timeout(15_000) }); } catch { throw lost(); }
  if (r.status === 429) throw new HlError("Hyperliquid is busy right now. Try again in a minute.");
  try { j = await r.json(); } catch { throw r.status >= 500 ? lost() : new HlError("Hyperliquid refused that. Nothing happened."); }
  if (j?.status !== "ok") throw new HlError(String(j?.response || "Hyperliquid refused that. Nothing happened.").slice(0, 300));
  return j.response;
}
/** Signed with this device's trading key. Worth nothing after 20 seconds, so a slow order can't land later. */
const LIFE = 20_000;
function act(key, a) { const n = nonceNow(), until = n + LIFE; return post(a, n, signAction(key, a, n, until), until); }
/** `sign(typedData)` is the person's wallet. */
export async function walletAct(sign, make) { await setClock(); const n = nonceNow(), m = make(n), s = splitSig(await sign(m.typed)); return post(m.action, n, s); }
export async function allowKey(sign, key) { let until; const agent = addressOf(key); await walletAct(sign, (n) => approveKey(agent, (until = n + KEY_DAYS * 864e5), n)); return { agent, until }; }

// ---- The trading key, kept on this device ----
// Stored scrambled with a second key the browser won't hand out, so copying the files doesn't give it away. Gone after 7 days.
const db = () => new Promise((ok, no) => { const r = indexedDB.open("maces-hl", 1); r.onupgradeneeded = () => r.result.createObjectStore("keys"); r.onsuccess = () => ok(r.result); r.onerror = () => no(new HlError("This browser won’t keep a trading key. Private windows often don’t.")); });
const store = async (mode, fn) => { const d = await db(); try { return await new Promise((ok, no) => { const t = d.transaction("keys", mode), q = fn(t.objectStore("keys")); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(new HlError("This browser couldn’t keep the trading key.")); }); } finally { d.close(); } };
export async function saveKey(id, key, more) {
  const lock = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, lock, bytes(key)); await store("readwrite", (s) => s.put({ lock, iv, data, ...more }, id));
}
export const dropKey = (id) => store("readwrite", (s) => s.delete(id));
export async function loadKey(id) {
  const k = await store("readonly", (s) => s.get(id)); if (!k) return null;
  if (!(k.until > now() + 60_000)) { await dropKey(id); return null; }
  try { return { key: "0x" + hex(new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: k.iv }, k.lock, k.data))), agent: k.agent, until: k.until }; } catch { await dropKey(id); return null; }
}

// ---- Numbers ----
const trim = (s) => (s.includes(".") ? s.replace(/\.?0+$/, "") : s);
/** Hyperliquid takes five meaningful digits, and fewer decimals for coins sold in small pieces. Whole numbers are always fine. */
export const pxText = (p, dec) => { if (!(p > 0)) throw new HlError("Check the price"); if (p >= 1e5) return String(Math.round(p)); const n = Number(p.toPrecision(5)), out = trim(n.toFixed(Math.max(0, 6 - dec))); if (!(Number(out) > 0)) throw new HlError("Check the price"); return out; };
/** Always rounded down, so an order is never bigger than what was typed. */
export const szText = (s, dec) => { const k = 10 ** dec; return trim((Math.floor(s * k + 1e-7) / k).toFixed(dec)); };
/** Half of what the highest leverage needs is kept back. Before funding and fees. Hyperliquid's published formula. */
export const liqAt = (entry, long, lev, max) => { const s = long ? 1 : -1, keep = 1 / (2 * max), at = entry - (s * (entry / lev - entry * keep)) / (1 - keep * s); return at > 0 ? at : null; };
/** What a size costs right now, walking the real offers, and whether there is enough inside the limit. */
export function walk(levels, size, limit, buy) {
  let left = size, paid = 0; for (const l of levels) { const p = Number(l.px), n = Math.min(left, Number(l.sz)); if (buy ? p > limit : p < limit) break; paid += n * p; left -= n; if (left <= size * 1e-9) return { avg: paid / size, enough: true }; }
  return { avg: size > left ? paid / (size - left) : null, enough: false };
}
/** One order, worked out. Throws in plain words when it can't be placed. */
export function plan({ m, book, long, usd, lev, limit = null, tp = null, sl = null, cap = Infinity, rate = TAKER }) {
  if (!(usd > 0)) throw new HlError("Type how much to put in");
  if (!Number.isInteger(lev) || lev < 1 || lev > m.max) throw new HlError(`Leverage on ${m.coin} goes from 1× to ${m.max}×`);
  const mark = m.mark, ref = limit ?? mark, dec = m.dec, size = Number(szText((usd * lev) / ref, dec)), px = limit ?? mark * (long ? 1 + SLIP : 1 - SLIP), notional = size * ref;
  if (!(notional >= MIN_ORDER)) throw new HlError(`The smallest trade is $${MIN_ORDER}. Put in more, or raise the leverage.`);
  if (notional > cap * 1.001) throw new HlError(`That’s a $${Math.round(notional).toLocaleString("en-US")} position, over your $${cap.toLocaleString("en-US")} limit.`);
  // A limit order that would fill at once is a market order in disguise, with no check on what it costs.
  if (limit && (long ? limit >= mark : limit <= mark)) throw new HlError(long ? "To buy lower, set a price under the price now. Or use Market." : "To sell higher, set a price over the price now. Or use Market.");
  const w = limit ? { avg: limit, enough: true } : walk(book[long ? 1 : 0], size, Number(pxText(px, dec)), long);
  if (!w.enough) throw new HlError("Not enough is on offer near this price. Try a smaller trade.");
  const liq = liqAt(w.avg, long, lev, m.max), s = long ? 1 : -1;
  if (tp != null && !((tp - ref) * s > 0)) throw new HlError(`Take profit must be ${long ? "above" : "below"} the price.`);
  if (sl != null && !((ref - sl) * s > 0)) throw new HlError(`Stop loss must be ${long ? "below" : "above"} the price.`);
  if (sl != null && liq && !((sl - liq) * s > 0)) throw new HlError("Your stop loss is past the liquidation price, so it would never help. Bring it closer.");
  return { coin: m.coin, asset: m.asset, dec, long, lev, size, sz: szText(size, dec), px: pxText(px, dec), limit, avg: w.avg, notional: size * w.avg, margin: (size * w.avg) / lev, fee: size * w.avg * (limit ? MAKER : rate), liq, tp, sl, gain: tp == null ? null : (tp - w.avg) * s * size, loss: sl == null ? null : (sl - w.avg) * s * size };
}
const trigger = (asset, dec, long, kind, at, sz) => ({ a: asset, b: !long, p: pxText(at * (long ? 1 - TRIGGER_SLIP : 1 + TRIGGER_SLIP), dec), s: sz, r: true, t: { trigger: { isMarket: true, triggerPx: pxText(at, dec), tpsl: kind } } });
const both = (p, sz) => [p.tp != null && trigger(p.asset, p.dec, p.long, "tp", p.tp, sz), p.sl != null && trigger(p.asset, p.dec, p.long, "sl", p.sl, sz)].filter(Boolean);
export function orderAction(p, cloid) {
  const main = { a: p.asset, b: p.long, p: p.px, s: p.sz, r: false, t: { limit: { tif: p.limit ? "Gtc" : "Ioc" } }, c: cloid }, exits = both(p, p.sz);
  return { type: "order", orders: [main, ...exits], grouping: exits.length ? "normalTpsl" : "na" };
}
/** On the whole position, whatever size it has when the price gets there. */
export const exitsAction = (p) => ({ type: "order", orders: both(p, "0"), grouping: "positionTpsl" });
export const closeAction = (p, sz, mark, cloid) => ({ type: "order", orders: [{ a: p.asset, b: !p.long, p: pxText(mark * (p.long ? 1 - CLOSE_SLIP : 1 + CLOSE_SLIP), p.dec), s: sz, r: true, t: { limit: { tif: "Ioc" } }, c: cloid }], grouping: "na" });
/** Getting out matters more than the last bit of price, so closing allows more than opening does. */
const CLOSE_SLIP = .03;

// ---- Reading ----
export async function market(coin) {
  const [[meta, ctx], book] = await Promise.all([ask({ type: "metaAndAssetCtxs" }), ask({ type: "l2Book", coin }), setClock()]), asset = meta.universe.findIndex((u) => u.name === coin), u = meta.universe[asset], c = ctx[asset];
  if (!u || u.isDelisted || !(Number(c?.markPx) > 0)) throw new HlError(`Hyperliquid isn’t taking trades on ${coin} right now.`);
  return { m: { coin, asset, dec: u.szDecimals, max: u.maxLeverage, mark: Number(c.markPx), funding: Number(c.funding) }, book: book.levels };
}
const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const known = async (user) => (await ask({ type: "userRole", user }))?.role !== "missing";
/** Everything about one account. `free` is what a new trade can use, `out` what can be taken out. */
export async function account(user) {
  const [perp, spot, mode, orders, meta, fees] = await Promise.all([ask({ type: "clearinghouseState", user }), ask({ type: "spotClearinghouseState", user }), ask({ type: "userAbstraction", user }), ask({ type: "frontendOpenOrders", user }), ask({ type: "metaAndAssetCtxs" }), ask({ type: "userFees", user }).catch(() => null)]);
  const one = mode === "unifiedAccount" || mode === "portfolioMargin", cash = (spot?.balances || []).find((b) => b.coin === "USDC"), free = Math.max(0, one ? n(cash?.total) - n(cash?.hold) : n(perp.withdrawable));
  if (!Array.isArray(orders)) throw new HlError("Couldn’t check your open orders. Try again.");
  const list = orders;
  const trades = (perp.assetPositions || []).map(({ position: p }) => {
    const asset = meta[0].universe.findIndex((u) => u.name === p.coin), u = meta[0].universe[asset], long = n(p.szi) > 0, size = Math.abs(n(p.szi)), mine = list.filter((o) => o.coin === p.coin && o.isTrigger && o.reduceOnly && o.side === (long ? "A" : "B")),
      covers = (o) => o.isPositionTpsl === true || (size > 0 && n(o.sz) >= size),
      limits = mine.filter(o => covers(o) && ["Take Profit Market", "Stop Market"].includes(o.orderType) && n(o.triggerPx) > 0),
      at = (t) => limits.find(o => o.orderType.startsWith(t));
    return { coin: p.coin, asset, dec: u?.szDecimals ?? 0, max: u?.maxLeverage ?? n(p.maxLeverage), long, size, lev: n(p.leverage?.value), cross: p.leverage?.type === "cross", entry: n(p.entryPx), mark: n(meta[1][asset]?.markPx), value: n(p.positionValue), pnl: n(p.unrealizedPnl), pct: n(p.returnOnEquity) * 100, liq: p.liquidationPx == null ? null : n(p.liquidationPx), margin: n(p.marginUsed), funding: n(p.cumFunding?.sinceOpen),
      tp: at("Take Profit") ? n(at("Take Profit").triggerPx) : null, sl: at("Stop") ? n(at("Stop").triggerPx) : null, exits: limits.map(o => o.oid), limits, otherLimits: mine.length !== limits.length };
  });
  return { free, out: free, spot: one ? 0 : Math.max(0, n(cash?.total) - n(cash?.hold)), dex: one ? "spot" : "", one, value: one ? null : n(perp.marginSummary?.accountValue), trades, rate: n(fees?.userCrossRate) || TAKER,
    waiting: list.filter((o) => !o.isTrigger && !o.reduceOnly).map((o) => ({ coin: o.coin, asset: meta[0].universe.findIndex((u) => u.name === o.coin), oid: o.oid, long: o.side === "B", price: n(o.limitPx), size: n(o.sz) })).filter((o) => o.asset >= 0) };
}

// ---- Doing ----
const newId = () => "0x" + hex(crypto.getRandomValues(new Uint8Array(16)));
/** No answer isn't a no. Ask what became of the order until it can't happen any more. */
async function settle(user, oid) {
  for (const end = Date.now() + LIFE + 6000; ; await wait(2500)) {
    const r = await ask({ type: "orderStatus", user, oid }).catch(() => null), o = r?.order;
    if (r?.status === "order") return o.status === "filled" ? { size: n(o.order.origSz), avg: null } : o.status === "open" ? { waiting: true } : { size: Math.max(0, n(o.order.origSz) - n(o.order.sz)), avg: null };
    if (Date.now() > end) { if (r?.status === "unknownOid") throw new HlError("It didn’t reach Hyperliquid, so nothing happened. Try again."); throw new HlError("Hyperliquid isn’t answering, so it isn’t clear if this went through. Look at your trades before you try again.", { unsure: true }); }
  }
}
async function send(key, user, a, cloid) {
  let r; try { r = await act(key, a); } catch (e) { if (e.lost) return settle(user, cloid); throw e; }
  const all = r?.data?.statuses || [], first = all[0], bad = all.find((x) => x?.error);
  if (first?.error) throw new HlError(first.error);
  if (first?.filled) return { size: n(first.filled.totalSz), avg: n(first.filled.avgPx), exitError: bad?.error };
  if (first?.resting) return { waiting: true, exitError: bad?.error };
  throw new HlError(bad?.error || "Hyperliquid sent something unreadable. Look at your trades before you try again.", { unsure: !bad });
}
/** Opens a trade with only its own money at risk, then makes sure the stop loss is really there. */
export async function place(key, user, p) {
  await act(key, { type: "updateLeverage", asset: p.asset, isCross: false, leverage: p.lev }).catch((e) => { throw e.lost ? new HlError("Hyperliquid didn’t answer. Nothing was bought. Try again.") : e; });
  const id = newId(), r = await send(key, user, orderAction(p, id), id);
  if (r.waiting) return r;
  if (!(r.size > 0)) throw new HlError("The price moved before your order got there, so nothing was bought. Try again.");
  if (p.tp == null && p.sl == null) return r;
  try {
    let t; for (let i = 0; i < 3 && !t; i++) { await wait(700); t = (await account(user)).trades.find((x) => x.coin === p.coin); }
    r.exits = false;
    if (t && t.long === p.long && t.asset === p.asset && !t.cross && t.size === r.size) {
      // Only add missing legs. Never cancel existing orders during automatic recovery.
      const tp = p.tp != null && t.tp == null ? p.tp : null;
      const sl = p.sl != null && t.sl == null ? p.sl : null;
      if (!t.otherLimits && (tp != null || sl != null)) {
        await exits(key, { ...t, exits: [] }, tp, sl, user);
        t = (await account(user)).trades.find(x => x.coin === p.coin);
      }
      r.exits = !!t && t.long === p.long && t.asset === p.asset && !t.cross && t.size === r.size &&
        matchesLimits(t, p.tp, p.sl);
      if (r.exits) delete r.exitError;
    }
  } catch { r.exits = false; }
  return r;
}
function matchesLimits(t, tp, sl, excluded = []) {
  return [[tp,"Take Profit Market"],[sl,"Stop Market"]].every(([value,type]) =>
    value == null || t.limits.some(o => !excluded.includes(o.oid) && o.orderType === type &&
      n(o.triggerPx) === Number(pxText(value,t.dec))));
}

// Keep the old limits until the exchange shows the replacement on this same position.
export async function exits(key, t, tp, sl, user) {
  const uncertain = () => new HlError("Check your open orders on Hyperliquid. The change could not be confirmed.", { unsure: true });
  if (!user || t.otherLimits || t.exits.length > 15 || t.exits.some(id => !Number.isSafeInteger(id))) throw uncertain();
  const check = async () => {
    const live = (await account(user)).trades.find(x => x.coin === t.coin);
    if (!live || live.asset !== t.asset || live.size !== t.size || live.long !== t.long || live.entry !== t.entry ||
        live.cross !== t.cross || !matchesLimits(live, tp, sl, t.exits)) throw uncertain();
    return live;
  };
  const s = t.long ? 1 : -1;
  if (tp != null && !((tp - t.mark) * s > 0)) throw new HlError(`Take profit must be ${t.long ? "above" : "below"} the price now.`);
  if (sl != null && !((t.mark - sl) * s > 0)) throw new HlError(`Stop loss must be ${t.long ? "below" : "above"} the price now.`);
  if (sl != null && t.liq && !((sl - t.liq) * s > 0)) throw new HlError("That stop loss is past the liquidation price, so it would never help. Bring it closer.");
  const unsure = (e) => { throw e.lost ? new HlError("Hyperliquid didn’t answer. Look at your trade again to see what is set.", { unsure: true }) : e; };
  if (tp != null || sl != null) { const r = await act(key, exitsAction({ asset: t.asset, dec: t.dec, long: t.long, tp, sl })).catch(unsure), bad = (r?.data?.statuses || []).find((x) => x?.error); if (bad) throw new HlError(bad.error); }
  if (tp != null || sl != null) await check();
  if (t.exits.length) {
    await cancel(key, t.exits.map(oid => ({ asset:t.asset, oid }))).catch(unsure);
    if ((await check()).exits.some(id => t.exits.includes(id))) throw uncertain();
  }
}
export const cancel = async (key, list) => { const r = await act(key, { type: "cancel", cancels: list.slice(0, 15).map((o) => ({ a: o.asset, o: o.oid })) }), bad = (r?.data?.statuses || []).find((x) => x?.error); if (bad && !/already canceled|filled/i.test(bad.error)) throw new HlError(bad.error); };
export async function close(key, user, t, part) {
  const sz = part >= 1 ? szText(t.size, t.dec) : szText(t.size * part, t.dec); if (!(Number(sz) > 0)) throw new HlError("That part is too small to close. Close all of it.");
  const { m } = await market(t.coin), id = newId(), r = await send(key, user, closeAction(t, sz, m.mark, id), id);
  if (!(r.size > 0)) throw new HlError("Nothing was closed. The price moved too fast, try again.");
  return { ...r, all: r.size >= t.size * .9999 };
}
export const addMargin = async (key, t, usd) => { const units = Math.floor(usd * 1e6); if (!(units > 0)) throw new HlError("Type how much to add"); await act(key, { type: "updateIsolatedMargin", asset: t.asset, isBuy: true, ntli: units }).catch((e) => { throw e.lost ? new HlError("Hyperliquid didn’t answer. Look at your trade before you try again.", { unsure: true }) : e; }); };

// ---- Money in and out ----
const cut = (h) => h.replace(/^0x/, "").toLowerCase(), pad = (v) => (typeof v === "string" ? cut(v) : v.toString(16)).padStart(64, "0");
export const units = (usd) => BigInt(Math.floor(usd * 1e6 + 1e-6));
export const reads = { balance: (net, user) => ({ to: PAY[net].usdc, data: "0x70a08231" + pad(user) }), allowed: (net, user) => ({ to: PAY[net].usdc, data: "0xdd62ed3e" + pad(user) + pad(spender(net)) }) };
const spender = (net) => (net === "hyperevm" ? CORE_WALLET : MESSENGER);
/** Circle's cost for bringing it over: a small part of the amount, and the delivery. What isn't used comes back with the money. */
// Compare transfer fees only. Wallet network costs are separate.
export async function fundingQuotes(nets, usd, quote = depositCost) {
  const results = await Promise.all(nets.map(async net => {
    try {
      const cost = await quote(net, usd);
      if (!Number.isFinite(cost.fee) || cost.fee < 0 || typeof cost.max !== "bigint" ||
          cost.max < 0n || Number(cost.max) < cost.fee * 1e6 - 1e-6) throw new Error("Check the fee again.");
      if (cost.max >= units(usd)) throw new Error("The fee could use the whole amount. Choose another network.");
      return { net, cost };
    } catch (error) { return { net, error }; }
  }));
  const valid = results.filter(r => r.cost).sort((a,b) => a.cost.fee - b.cost.fee);
  return { results, best: valid[0]?.net, compared: valid.length };
}

export async function depositCost(net, usd) {
  if (net === "hyperevm") return { fee: 0, max: 0n };
  let r; try { r = await fetch(`https://iris-api.circle.com/v2/burn/USDC/fees/${PAY[net].domain}/19?forward=true&hyperCoreDeposit=true`, { credentials: "omit", signal: AbortSignal.timeout(10_000) }).then((x) => x.json()); } catch { throw new HlError("Circle, which moves the money, didn’t answer. Try again in a moment."); }
  const f = Array.isArray(r) && r.find((x) => x.finalityThreshold === 1000), bps = Number(f?.minimumFee), go = Number(f?.forwardFee?.med), high = Number(f?.forwardFee?.high);
  if (!(bps >= 0 && bps < 50 && go > 0 && go < 20e6 && high >= go && high < 20e6)) throw new HlError("Circle, which moves the money, sent something unreadable. Try again in a moment.");
  const part = usd * 1e6 * (bps / 1e4); return { fee: (part + go) / 1e6, max: BigInt(Math.ceil(part * 1.2 + high)) };
}
export const approveTx = (net, amount) => ({ to: PAY[net].usdc, data: "0x095ea7b3" + pad(spender(net)) + pad(amount), value: "0x0" });
/** Lands in the sender's own Hyperliquid account. `one` accounts keep a single balance, which Hyperliquid files under spot. */
export function depositTx(net, user, amount, max, one) {
  if (!PAY[net] || !HEX.test(user) || !(amount > 0n) || max >= amount) throw new HlError("Check the amount");
  const dex = one ? "ffffffff" : "00000000";
  if (net === "hyperevm") return { to: CORE_WALLET, data: "0x2b2dfd2c" + pad(amount) + pad("0x" + dex), value: "0x0" };
  const hook = hex(enc.encode("cctp-forward")).padEnd(48, "0") + "00000000" + "00000018" + cut(user) + dex;
  return { to: MESSENGER, value: "0x0", data: "0x779b432d" + pad(amount) + pad(19n) + pad(FORWARDER) + pad(PAY[net].usdc) + pad(FORWARDER) + pad(max) + pad(1000n) + pad(256n) + pad(BigInt(hook.length / 2)) + hook.padEnd(Math.ceil(hook.length / 64) * 64, "0") };
}
/** What taking money out costs, asked from Circle's contract each time. */
export async function outCost(net) {
  let r; try { r = await fetch("https://rpc.hyperliquid.xyz/evm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: CORE_WALLET, data: "0xe26f7d23" + pad(1n) + pad(BigInt(PAY[net].domain)) }, "latest"] }), credentials: "omit", signal: AbortSignal.timeout(10_000) }).then((x) => x.json()); } catch { r = null; }
  const v = /^0x[0-9a-f]{64}$/i.test(r?.result || "") ? Number(BigInt(r.result)) / 1e6 : NaN; if (!(v >= 0 && v < 100)) throw new HlError("Couldn’t read the cost right now. Try again in a moment."); return v;
}

// Compare the same requested exposure against each book's midpoint. Indicative only.
export function openingCosts({ phoenix: p, plan: h, book, mark, usd, lev, long, free }) {
  const estimate = (bids, asks, avg, fee) => {
    const bid = Number(bids[0]?.px), ask = Number(asks[0]?.px), mid = (bid + ask) / 2;
    if (!(bid > 0 && ask >= bid && avg > 0 && fee >= 0) || !Number.isFinite(mid + avg + fee)) return null;
    const impact = Math.max(0, (long ? avg - mid : mid - avg) / mid) * usd * lev;
    return { fee, impact, total: fee + impact };
  };
  const hl = h && !h.limit && free >= usd + h.fee ? estimate(...book, h.avg, h.fee) : null;
  let phx = null;
  if (p?.registered && p.free >= usd && usd >= 1 && lev <= p.max && Math.abs(p.mark / mark - 1) < .03 &&
      Number.isInteger(p.decimals) && Math.abs(p.decimals) <= 12 && Number.isFinite(p.rate) && p.rate >= 0 && p.rate < 1) {
    const size = Math.round(usd * lev / p.mark * 10 ** p.decimals) / 10 ** p.decimals;
    const levels = p.levels.map(rows => rows.map(([px, sz]) => ({ px, sz })));
    const w = walk(levels[long ? 1 : 0], size, p.mark * (1 + (long ? 1 : -1) * p.slippage), long);
    if (size > 0 && Math.abs(size * p.mark / (usd * lev) - 1) < .02 && w.enough && p.free >= usd + size * w.avg * p.rate)
      phx = estimate(...levels, w.avg, size * w.avg * p.rate);
  }
  return { hl, phx, best: hl && phx && Math.round(hl.total * 100) !== Math.round(phx.total * 100) ? (hl.total < phx.total ? "hl" : "phx") : null };
}
