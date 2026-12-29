import { canTrade } from "../market/networks.js";
import { secp256k1 } from "@noble/curves/secp256k1";
import { hexToBytes } from "@noble/hashes/utils";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { CoinGecko } from "../coingecko/client.js";
import { loadConfig } from "../config.js";
import { migrate } from "../db/migrate.js";
import { createPool, type Db } from "../db/pool.js";
import { hiddenFor } from "../sharing/permissions.js";
import { coinChecks } from "../risk/coins.js";
import { WalletSync } from "../trades/sync.js";
import { call, ChainError, coinKey, keccakHex, NATIVE, packCalls, units, unpackCalls, type Receipt } from "./chain.js";
import { Kyber, readResult, ROUTER } from "./kyber.js";
import { newNonce } from "../auth/siws.js";
import { buildEvmMessage, plain, signerOf } from "./siwe.js";
import { EvmSwaps } from "./swaps.js";
import { EvmWallets } from "./wallets.js";

const key = "11".repeat(32), stranger = "22".repeat(32);
const addressOf = (k: string) => "0x" + keccakHex(secp256k1.getPublicKey(k, false).slice(1)).slice(-40);
const sign = (k: string, message: string) => {
  const t = new TextEncoder().encode(message), h = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${t.length}`), s = secp256k1.sign(hexToBytes(keccakHex(new Uint8Array([...h, ...t]))), k);
  return "0x" + s.toCompactHex() + (27 + s.recovery).toString(16);
};
const ME = addressOf(key), USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", WETH = "0x4200000000000000000000000000000000000006", MEME = "0x" + "ab".repeat(20), USDT = "0xdac17f958d2ee523a2206206994597c13d831ec7";
const w = (v: bigint | string | number) => (typeof v === "string" ? v.replace("0x", "") : v.toString(16)).padStart(64, "0");
const transfer = (token: string, from: string, to: string, v: bigint) => ({ address: token, topics: ["0x" + keccakHex("Transfer(address,address,uint256)"), "0x" + w(from), "0x" + w(to)], data: "0x" + w(v) });
const swapped = (a: bigint, b: bigint) => ({ address: ROUTER, topics: ["0x" + keccakHex("Swapped(address,address,address,address,uint256,uint256)")], data: "0x" + w(ME) + w(NATIVE) + w(MEME) + w(ME) + w(a) + w(b) });
/** Router calldata with just the fields Maces checks. */
const swapData = (p: { tokenIn: string; tokenOut: string; receiver: string; amountIn: bigint; minOut: bigint; fees?: number; flags?: number }) => {
  const desc = [w(p.tokenIn), w(p.tokenOut), w(320), w(352), w(384), w(416), w(p.receiver), w(p.amountIn), w(p.minOut), w(p.flags ?? 0), w(0), w(0), w(p.fees ?? 0), w(0)].join("");
  return "0xe21fd0e9" + w(32) + w(ROUTER) + w(ROUTER) + w(0) + w(160) + w(0) + desc;
};

/** The message grammar from EIP-4361: the sentence may only use URL characters and spaces. */
const EIP4361 = /^[a-z0-9.:-]+ wants you to sign in with your Ethereum account:\n0x[0-9a-fA-F]{40}\n\n[A-Za-z0-9 :/?#[\]@!$&'()*+,;=\-._~]+\n\nURI: https?:\/\/[^\s]+\nVersion: 1\nChain ID: [0-9]+\nNonce: [a-zA-Z0-9]{8,}\nIssued At: \d{4}-\d\d-\d\dT[\d:.]+Z\nExpiration Time: \d{4}-\d\d-\d\dT[\d:.]+Z$/;

describe("Ethereum-style wallets", () => {
  it("knows which wallet signed, and only accepts a plain signature", () => {
    const m = buildEvmMessage({ domain: "maces.test", origin: "https://maces.test", address: ME, nonce: "abcdefgh1234", issuedAt: new Date("2026-12-23T00:00:00Z") });
    expect(m.split("\n")[1]).toBe("0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A"); // the published address of this test key
    expect(signerOf(m, sign(key, m))).toBe(ME);
    expect(signerOf(m + " ", sign(key, m))).not.toBe(ME);
    expect(signerOf(m, sign(key, m) + "00")).toBeNull();
  });
  it("writes the message exactly as the standard says, or Phantom refuses to show it", () => {
    for (const who of ["Ada, FuMm…9xQz", "Adébáyọ̀ 🚀, 7abc...9xyz", "Zoë\nURI: https://evil.test"]) {
      const m = buildEvmMessage({ domain: "maces.test", origin: "https://maces.test", address: ME, nonce: newNonce(), issuedAt: new Date(), statement: `Prove this wallet is yours, for the Maces account ${who}. This is not a transaction, costs no fees and can't move money.` });
      expect(m).toMatch(EIP4361);
    }
    expect(plain("Adébáyọ̀…")).toBe("Adebayo...");
  });
  it("packs many reads into one and keeps a failed one apart", () => {
    const d = packCalls([{ to: USDC, data: call.balanceOf(ME) }]);
    expect(d.startsWith("0x82ad56cb")).toBe(true);
    const answer = "0x" + w(32) + w(2) + w(64) + w(192) + w(1) + w(64) + w(32) + w(500n) + w(0) + w(64) + w(0);
    expect(unpackCalls(answer, 2)).toEqual([500n, null]);
    expect(units(1500000n, 6)).toBe("1.5");
    expect(units(1n, 18)).toBe("0.000000000000000001");
  });
  it("refuses a KyberSwap transaction that isn't the swap shown", async () => {
    const good = { tokenIn: USDC, tokenOut: MEME, receiver: ME, amountIn: 100n, minOut: 90n };
    const build = (over: object, value = "0", router = ROUTER) => new Kyber((async () => new Response(JSON.stringify({ code: 0, data: { routerAddress: router, transactionValue: value, data: swapData({ ...good, ...over }) } }))) as typeof fetch)
      .build("base", { summary: {} } as never, { wallet: ME, tokenIn: USDC, tokenOut: MEME, amountIn: 100n, minOut: 90n, slippageBps: 100 });
    await expect(build({})).resolves.toMatchObject({ to: ROUTER, value: "0x0", minOut: 90n });
    for (const bad of [{ receiver: addressOf(stranger) }, { amountIn: 101n }, { tokenOut: WETH }, { fees: 1 }, { flags: 1 }, { minOut: 89n }]) await expect(build(bad)).rejects.toThrow();
    await expect(build({}, "5")).rejects.toThrow();
    await expect(build({}, "0", MEME)).rejects.toThrow();
  });
  it("reads what the wallet really received, even when a coin takes a cut", () => {
    const r: Receipt = { ok: true, from: ME, to: ROUTER, block: 1, logs: [transfer(MEME, ROUTER, ME, 95n), swapped(10n, 100n)] };
    expect(readResult(r, ME, NATIVE, MEME)).toEqual({ spent: 10n, got: 95n });
  });
  it("judges coins by their own chain", () => {
    const eth = coinChecks(coinKey("base", NATIVE), { priceUsd: "3000", priceFetchedAt: new Date() });
    expect(eth.some((c) => c.level === "danger")).toBe(false);
    expect(JSON.stringify(eth)).not.toMatch(/SOL/);
    expect(coinChecks(coinKey("base", MEME), { symbol: "USDC" }).some((c) => c.level === "danger")).toBe(true);
    expect(coinChecks(coinKey("base", USDC), { symbol: "USDC", totalReserveUsd: "10", priceUsd: "1", priceFetchedAt: new Date() }).some((c) => c.level === "danger")).toBe(false);
  });
  it("hides ETH trades when ETH is hidden", () => {
    const h = hiddenFor([{ tokenAddress: coinKey("base", NATIVE), conversationId: null }], 1);
    expect(h.has(coinKey("base", WETH))).toBe(true);
    expect(h.has(coinKey("ethereum", NATIVE))).toBe(false);
  });
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("an account with wallets on four chains", () => {
  const schema = "evm_" + Date.now(); let admin: Db, db: Db, app: Awaited<ReturnType<typeof buildApp>>, sync: WalletSync, swaps: EvmSwaps, wallets: EvmWallets;
  const quiet = { info() {}, warn() {}, error() {} } as any, sol = nacl.sign.keyPair(), SOLADDR = bs58.encode(sol.publicKey);
  // The chain, as the tests set it.
  const held: Record<string, bigint> = {}, allowed: Record<string, bigint> = {}, receipts: Record<string, Receipt> = {};
  let down = new Set<string>(), estimate: () => string = () => "0x30d40", route = 1000n, built: any = null, cookie = "";
  const chains = {
    read: async (n: string, calls: { to: string; data: string }[]) => {
      if (down.has(n)) throw new ChainError("down");
      return calls.map((c) => c.data === call.decimals() ? 18n : c.data.startsWith("0xdd62ed3e") ? allowed[n + ":" + c.to] ?? 0n : c.data.endsWith(ME.slice(2)) ? held[n + ":" + c.to] ?? 0n : 0n);
    },
    native: async (n: string) => { if (down.has(n)) throw new ChainError("down"); return held[n + ":" + NATIVE] ?? 0n; },
    balance: async (n: string, t: string) => held[n + ":" + t] ?? 0n,
    receipt: async (_n: string, h: string) => receipts[h] ?? null,
    rpc: async (_n: string, m: string) => m === "eth_estimateGas" ? estimate() : { timestamp: "0x" + Math.floor(Date.now() / 1000).toString(16) },
  };
  const PRICE: Record<string, string> = { [WETH]: "3000", [USDC]: "1", [MEME]: "0.5", "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2": "3000", "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c": "600", "0x5555555555555555555555555555555555555555": "60" };
  const market = {
    coinList: async (n: string) => (n === "base" ? { [USDC]: { decimals: 6, symbol: "USDC", name: "USD Coin" } } : {}) as Record<string, { decimals: number; symbol: string; name: string }>, coinsSeen: async () => [],
    evmCoins: async (_n: string, a: string[]) => new Map(a.map((x) => [x, { address: x, symbol: x === MEME ? "MEME" : null, name: null, image: null, price: PRICE[x] ?? null, liquidity: "50000", change24h: null }])),
  };
  const kyber = { route: async () => ({ summary: {}, amountOut: route, gas: 200000n, gasPrice: 1n, gasUsd: 0.02, inUsd: 1, outUsd: 1, venues: ["uniswap"] }), build: async (_n: string, _r: unknown, p: any) => { built = p; return { to: ROUTER, data: "0xe21fd0e9", value: "0x0", minOut: p.minOut }; } };
  const hit = async (method: string, path: string, payload?: object, as = cookie) => {
    const r = await app.inject({ method: method as "GET", url: path, headers: as ? { cookie: as } : {}, ...(payload ? { payload } : {}) });
    return { code: r.statusCode, body: r.json(), set: r.cookies.map((c) => `${c.name}=${c.value}`).filter((c) => c.startsWith("maces_session=") || !c.endsWith("=")).join("; ") };
  };
  const evmSign = async (k: string, extra: object = {}, as = cookie) => {
    const n = await hit("POST", "/api/auth/evm/nonce", { address: addressOf(k), ...extra }, as);
    return { message: n.body.message as string, r: await hit("POST", "/api/auth/evm/verify", { address: addressOf(k), nonce: n.body.nonce, signature: sign(k, n.body.message) }, as) };
  };
  beforeAll(async () => {
    admin = createPool(url!); await admin.query(`CREATE SCHEMA ${schema}`);
    db = createPool(`${url}?options=-csearch_path%3D${schema}`); await migrate(db);
    const cg = new CoinGecko({ apiKey: "x", fetchImpl: (async () => new Response("{}", { status: 404 })) as typeof fetch } as any);
    sync = new WalletSync(db, cg, quiet, async () => {});
    wallets = new EvmWallets(db, chains as any, market); sync.evm = wallets;
    swaps = new EvmSwaps(db, wallets, kyber as any, sync, async () => null, quiet, Date.now, async () => {});
    app = await buildApp({ config: loadConfig({ DATABASE_URL: url, SESSION_SECRET: "s".repeat(40), APP_ORIGIN: "https://maces.test", NODE_ENV: "test", COINGECKO_API_KEY: "x" } as any), db, sync, evm: { wallets, swaps } });
    const n = await hit("POST", "/api/auth/nonce", { address: SOLADDR }, "");
    const v = await hit("POST", "/api/auth/verify", { address: SOLADDR, nonce: n.body.nonce, signature: bs58.encode(nacl.sign.detached(new TextEncoder().encode(n.body.message), sol.secretKey)) }, "");
    cookie = v.set;
  });
  afterAll(async () => { await app.close(); await new Promise((r) => setTimeout(r, 50)); await db.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });

  it("adds a wallet to an account, and signs in with it only after that", async () => {
    expect((await evmSign(key, {}, "")).r.code).toBe(404);
    held["base:" + USDC] = 200_000_000n; held["base:" + NATIVE] = 10n ** 18n;
    const link = await evmSign(key);
    expect(link.message).toContain("for the Maces account");
    expect(link.message).toMatch(EIP4361);
    expect(link.r.body.added).toBe(true);
    const me = await hit("GET", "/api/me");
    expect(me.body.wallets.map((x: any) => [x.network, x.canReceive])).toEqual([["solana", true], ["evm", false]]);
    const back = await evmSign(key, {}, "");
    expect(back.r.body).toMatchObject({ userId: me.body.userId, added: false });
    expect(back.r.set).toContain("=");
  });
  it("a one-time link adds a wallet without signing that browser in, once", async () => {
    expect((await hit("POST", "/api/auth/evm/link", {}, "")).code).toBe(401);
    const token = new URL((await hit("POST", "/api/auth/evm/link", {})).body.url).pathname.split("/").pop()!;
    expect((await hit("GET", "/api/auth/evm/link/" + token, undefined, "")).body.account).toContain(SOLADDR.slice(0, 4));
    const { r } = await evmSign(stranger, { link: token }, "");
    expect(r.body).toEqual({ userId: null, added: true });
    expect(r.set).toBe("");
    expect((await hit("POST", "/api/auth/evm/nonce", { address: ME, link: token }, "")).code).toBe(404);
    const { rows } = await db.query("SELECT id::int AS id FROM wallets WHERE address = $1", [addressOf(stranger)]);
    expect((await hit("DELETE", "/api/wallets/" + rows[0].id)).code).toBe(200);
  });
  it("the one-time link adds a Solana wallet too, once, without signing that browser in", async () => {
    const kp = nacl.sign.keyPair(), address = bs58.encode(kp.publicKey), sig = (m: string) => bs58.encode(nacl.sign.detached(new TextEncoder().encode(m), kp.secretKey));
    const token = new URL((await hit("POST", "/api/auth/evm/link", {})).body.url).pathname.split("/").pop()!;
    const n = await hit("POST", "/api/auth/nonce", { address, link: token }, ""), twin = await hit("POST", "/api/auth/nonce", { address, link: token }, "");
    expect(n.body.message).toContain("for the Maces account");
    const v = await hit("POST", "/api/auth/verify", { address, nonce: n.body.nonce, signature: sig(n.body.message) }, "");
    expect(v.body).toEqual({ userId: null, added: true }); expect(v.set).toBe("");
    // Used up: neither a second signature nor a new request works.
    expect((await hit("POST", "/api/auth/verify", { address, nonce: twin.body.nonce, signature: sig(twin.body.message) }, "")).code).toBe(400);
    expect((await hit("POST", "/api/auth/nonce", { address, link: token }, "")).code).toBe(404);
    const w = (await hit("GET", "/api/me")).body.wallets.find((x: any) => x.address === address);
    expect((await hit("DELETE", "/api/wallets/" + w.id)).code).toBe(200);
  });
  it("keeps the last Solana wallet", async () => {
    const id = (await db.query("SELECT id::int AS id FROM wallets WHERE address = $1", [SOLADDR])).rows[0].id;
    expect((await hit("DELETE", "/api/wallets/" + id)).code).toBe(409);
  });

  const wallet = async () => ({ id: (await db.query("SELECT id::int AS id FROM wallets WHERE network = 'evm'")).rows[0].id as number, address: ME, network: "evm" });
  it("counts every chain, and keeps the last amounts when a chain is down", async () => {
    const me = await wallet();
    await sync.refreshSnapshots(me, true);
    let p = (await sync.portfolio(me))!;
    expect(p.holdings.map((h) => [h.symbol, h.network, h.address, h.key, h.valueUsd])).toEqual([["ETH", "base", NATIVE, "base:" + NATIVE, expect.stringMatching(/^3000/)], ["USDC", "base", USDC, "base:" + USDC, expect.stringMatching(/^200/)]]);
    down = new Set(["base"]);
    await sync.refreshSnapshots(me);
    p = (await sync.portfolio(me))!;
    expect(p.missing).toEqual(["base"]);
    expect(Number(p.totalValueUsd)).toBe(3200);
    down = new Set();
  });
  it("swaps: allows the exact amount, then swaps, then records what arrived", async () => {
    const me = await wallet(), swap = `network=base&tokenIn=${USDC}&tokenOut=${MEME}&amount=100000000&walletId=${me.id}`;
    const q = (await hit("GET", "/api/evm/quote?" + swap)).body.quote;
    expect(q).toMatchObject({ amountOut: "1000", minOut: "990", steps: 2, enough: true, enoughGas: true });
    const one = (await hit("POST", "/api/evm/next", { quoteId: q.id })).body;
    expect(one).toMatchObject({ step: "allow", chainId: 8453, from: ME, tx: { to: USDC, data: call.approve(ROUTER, 100_000_000n) } });
    allowed["base:" + USDC] = 100_000_000n;
    route = 989n; // moved below what the person agreed to
    expect((await hit("POST", "/api/evm/next", { quoteId: q.id })).code).toBe(409);
    route = 200n * 10n ** 18n;
    const two = (await hit("POST", "/api/evm/next", { quoteId: q.id })).body;
    expect(two).toMatchObject({ step: "swap", tx: { to: ROUTER } });
    expect(built.minOut).toBe(990n);
    const hash = "0x" + "9".repeat(64), got = 200n * 10n ** 18n;
    receipts[hash] = { ok: true, from: ME, to: ROUTER, block: 5, logs: [transfer(USDC, ME, ROUTER, 100_000_000n), transfer(MEME, ROUTER, ME, got)] };
    held["base:" + USDC] = 100_000_000n; held["base:" + MEME] = got;
    expect((await hit("POST", "/api/evm/sent", { swapId: two.swapId, hash })).code).toBe(200);
    expect((await hit("POST", "/api/evm/sent", { swapId: two.swapId, hash })).code).toBe(409);
    for (let i = 0; i < 40 && (await hit("GET", "/api/evm/swaps/" + two.swapId)).body.swap.status === "sent"; i++) await new Promise((r) => setTimeout(r, 25));
    expect((await hit("GET", "/api/evm/swaps/" + two.swapId)).body.swap).toMatchObject({ status: "success", out: String(got) });
    const p = (await hit("GET", "/api/me/portfolio")).body.portfolio, meme = p.holdings.find((h: any) => h.symbol === "MEME");
    expect(Number(meme.avgBuyUsd)).toBeCloseTo(0.5);
    const act = JSON.stringify((await hit("GET", "/api/me/activity")).body);
    expect(act).toContain(MEME);
  });
  it("swaps on HyperEVM the same way, and never offers it for copying", async () => {
    const me = await wallet(); held["hyperevm:" + NATIVE] = 10n ** 18n; allowed["hyperevm:" + NATIVE] = 0n;
    const q = (await hit("GET", `/api/evm/quote?network=hyperevm&tokenIn=${NATIVE}&tokenOut=${MEME}&amount=1000&walletId=${me.id}`)).body.quote;
    expect(q).toMatchObject({ steps: 1, gasCoin: "HYPE", enough: true });
    expect((await hit("POST", "/api/evm/next", { quoteId: q.id })).body).toMatchObject({ step: "swap", chainId: 999, tx: { to: ROUTER } });
    expect(canTrade("hyperevm")).toBe(false);
  });
  it("keeps unrecognised HyperEVM controls unknown", async () => {
    const path="/api/evm/hyperevm/controls?token="+MEME;
    expect((await hit("GET",path,undefined,"")).code).toBe(401);
    expect((await hit("GET",path)).body).toEqual({paused:null,owner:null});
    const rpc=chains.rpc;
    try {
      Object.assign(chains,{rpc:async (_n:string,_m:string,[tx]:[{data:string}])=>"0x"+(tx.data==="0x5c975abb"?"1":ME.slice(2)).padStart(64,"0")});
      expect((await hit("GET",path)).body).toEqual({paused:true,owner:ME});
    } finally {chains.rpc=rpc;}
  });
  it("checks a linked wallet sale without sending or requesting an approval", async () => {
    const me = await wallet(), body = {network:"hyperevm",token:MEME,walletId:me.id};
    const check = () => hit("POST","/api/evm/check-sale",body);
    expect((await hit("POST","/api/evm/check-sale", {...body,walletId:99999})).code).toBe(404);
    expect((await hit("POST","/api/evm/check-sale", {...body,amount:100})).code).toBe(400);
    const k = "hyperevm:"+MEME, old = estimate;
    try {
      held[k]=0n;
      expect((await check()).body.status).toBe("empty");
      held[k]=10n**18n;
      expect((await check()).body).toEqual({status:"quote"});
      allowed[k]=held[k];
      expect((await check()).body).toEqual({status:"simulated"});
      expect(built.amountIn).toBe(2n*10n**17n);
      estimate=()=>{throw new ChainError("reverted",true)};
      expect((await check()).body.status).toBe("failed");
      estimate=()=>{throw new ChainError("offline")};
      expect((await check()).body.status).toBe("unknown");
    } finally {delete held[k]; delete allowed[k]; estimate=old;}
  });
  it("reads the CoW approval only for a linked wallet on the chosen chain", async () => {
    const me = await wallet();
    const url = "/api/evm/limits/balance?net=base&token="+USDT+"&walletId=";
    expect((await hit("GET",url+me.id,undefined,"")).code).toBe(401);
    expect((await hit("GET",url+"9999999")).code).toBe(404);
    expect((await hit("GET",url.replace("base","hyperevm")+me.id)).code).toBe(400);
    expect((await hit("GET",url+me.id)).body).toMatchObject({owner:ME.toLowerCase(),relayer:"0xc92e8bdf79f0507f65a392b0ab4667716bfe0110"});
  });
  it("doesn't record another transaction as a swap, and explains a failed test run", async () => {
    const me = await wallet(), q = (await hit("GET", `/api/evm/quote?network=base&tokenIn=${USDC}&tokenOut=${MEME}&amount=1000&walletId=${me.id}`)).body.quote;
    estimate = () => { throw new ChainError("execution reverted", true); };
    const no = await hit("POST", "/api/evm/next", { quoteId: q.id });
    expect([no.code, no.body.error]).toEqual([409, expect.stringContaining("nothing was sent")]);
    estimate = () => "0x5208";
    const s = (await hit("POST", "/api/evm/next", { quoteId: q.id })).body, hash = "0x" + "8".repeat(64);
    receipts[hash] = { ok: true, from: addressOf(stranger), to: ROUTER, block: 5, logs: [] };
    await db.query("UPDATE evm_swaps SET status = 'sent', tx_hash = $2 WHERE id = $1", [s.swapId, hash]);
    expect(await swaps.settle(s.swapId)).toBe(true);
    expect((await swaps.status(1, s.swapId))?.status).toBe("unread");
    expect((await db.query("SELECT count(*)::int AS n FROM trades")).rows[0].n).toBe(1);
  });
  it("clears Tether's old allowance first on Ethereum", async () => {
    const me = await wallet(); allowed["ethereum:" + USDT] = 5n;
    const q = (await hit("GET", `/api/evm/quote?network=ethereum&tokenIn=${USDT}&tokenOut=${NATIVE}&amount=1000&walletId=${me.id}`)).body.quote;
    expect((await hit("POST", "/api/evm/next", { quoteId: q.id })).body).toMatchObject({ step: "clear", tx: { data: call.approve(ROUTER, 0n) } });
  });
  it("adds an unlisted coin only when your wallet holds it", async () => {
    const coin = "0x" + "cd".repeat(20);
    expect((await hit("POST", "/api/evm/coins", { network: "bsc", address: coin })).code).toBe(404);
    held["bsc:" + coin] = 5n * 10n ** 18n;
    expect((await hit("POST", "/api/evm/coins", { network: "bsc", address: coin })).body.amount).toBe("5");
    const p = (await hit("GET", "/api/me/portfolio")).body.portfolio, all = [...p.holdings, ...p.spam];
    expect(all.some((h: any) => h.address === coin && h.valueUsd === null)).toBe(true);
  });
  it("hides an Ethereum coin in shared views", async () => {
    const at = { tokenAddress: "base:" + USDC, conversationId: null }, stored = async () => (await db.query("SELECT network, token_address FROM hidden_tokens")).rows;
    expect((await hit("POST", "/api/sharing/hidden", at)).code).toBe(200);
    expect(await stored()).toEqual([{ network: "base", token_address: "base:" + USDC }]);
    await hit("DELETE", "/api/sharing/hidden", at);
    expect(await stored()).toEqual([]);
  });
});
