import { gains, gainsRequest } from "../evm/gains.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../db/pool.js";
import { word, call, ChainError, CHAINS, EVM_NETWORKS, NATIVE, units, wrappedOf } from "../evm/chain.js";
import { SwapError } from "../evm/kyber.js";
import type { EvmSwaps } from "../evm/swaps.js";
import type { EvmWallets } from "../evm/wallets.js";
import { EVM_MAJORS, type EvmNetwork } from "../market/networks.js";
import { accounts } from "./synthetix.js";
import type { WalletRef, WalletSync } from "../trades/sync.js";

const ADDRESS = z.string().transform((a) => a.toLowerCase()).pipe(z.string().regex(/^0x[0-9a-f]{40}$/));
const HASH = z.string().transform((a) => a.toLowerCase()).pipe(z.string().regex(/^0x[0-9a-f]{64}$/));
const NET = z.enum(EVM_NETWORKS);
const USDT="0xdac17f958d2ee523a2206206994597c13d831ec7";
const DEPOSIT="0xd62595c3c23b690baee0935e107a209cb1dbd37b";
// One USDT deposit to the caller's own master account, no permit.
// https://developers.synthetix.io/deposits
export function depositData(who:string,amount:bigint){
  return "0xb5e45738"+[32,1,32,USDT,amount,who,0,160,0,0,0,0,160,0].map(word).join("");
}
const PER_MINUTE = 40;

/** Coins, quotes and swaps on Ethereum-style chains. */
export async function registerEvmRoutes(app: FastifyInstance, ctx: { db: Db; sync: WalletSync; wallets: EvmWallets | null; swaps: EvmSwaps | null; requireUser: (req: FastifyRequest, reply: FastifyReply) => number | null }) {
  const { db, sync, wallets, swaps } = ctx, asked = new Map<number, number[]>();
  function user(req: FastifyRequest, reply: FastifyReply, limited = true): number | null {
    const uid = ctx.requireUser(req, reply);
    if (uid == null) return null;
    if (!wallets) { void reply.code(503).send({ error: "Ethereum-style chains are not set up on this server" }); return null; }
    if (!limited) return uid;
    const recent = (asked.get(uid) ?? []).filter((t) => t > Date.now() - 60_000);
    if (recent.length >= PER_MINUTE) { void reply.code(429).send({ error: "Too many requests, wait a few seconds" }); return null; }
    recent.push(Date.now()); asked.set(uid, recent);
    return uid;
  }
  const own = async (uid: number, id: number): Promise<WalletRef | null> =>
    (await db.query<WalletRef>("SELECT id::int AS id, address, network FROM wallets WHERE id = $1 AND user_id = $2 AND network = 'evm'", [id, uid])).rows[0] ?? null;
  const refuse = (reply: FastifyReply, e: unknown) => {
    if (e instanceof SwapError) return reply.code(e.status).send({ error: e.message });
    if (e instanceof ChainError) return reply.code(502).send({ error: e.message + ". Try again in a moment." });
    throw e;
  };

  // WalletConnect does not grant arbitrary RPC reads. Check only the linked wallet
  // and CoW's production Vault Relayer. No transaction or signing data here.
  app.get("/api/evm/limits/balance", async (req, reply) => {
    const uid = user(req,reply);
    if (uid == null) return;
    const q = z.object({net:NET,venue:z.enum(["cow","orbs"]).default("cow"),token:ADDRESS,walletId:z.coerce.number().int().positive()}).safeParse(req.query);
    if (!q.success) return reply.code(400).send({error:"Check the network and wallet."});
    const {net, token, walletId} = q.data;
    const w = await own(uid,walletId);
    if (!w) return reply.code(404).send({error:"Link this wallet first."});
    if(net==="hyperevm" && q.data.venue==="cow")return reply.code(400).send({error:"CoW unavailable"});
    const relayer = q.data.venue==="orbs"?"0x00002a9c4d9497df5bd31768ec5d30eef5405000":"0xc92e8bdf79f0507f65a392b0ab4667716bfe0110";
    try {
      const [balance,allowed] = await wallets!.chains.read(net, [
        {to:token,data:call.balanceOf(w.address)}, {to:token,data:call.allowance(w.address,relayer)}
      ]);
      if (balance == null || allowed == null) return reply.code(502).send({error:"Could not verify your balance and approval."});
      return {owner:w.address.toLowerCase(),relayer,balance:String(balance),allowed:String(allowed)};
    } catch(e){ return refuse(reply,e); }
  });

  /** One coin as the swap box needs it. */
  async function coin(n: EvmNetwork, address: string) {
    const at = wrappedOf(n, address);
    const [facts, priced] = await Promise.all([wallets!.facts(n, [address]), wallets!.market.evmCoins(n, [at]).catch(() => null)]);
    const f = facts.get(address), p = priced?.get(at);
    return f ? { network: n, address, isNative: address === NATIVE, symbol: f.symbol ?? p?.symbol ?? null, name: f.name ?? p?.name ?? null, decimals: f.decimals, priceUsd: p?.price ?? null, imageUrl: p?.image ?? null } : null;
  }

  app.post("/api/evm/gains",async(req,reply)=>{
    const uid=user(req,reply);
    if(uid==null)return;
    const parsed=gainsRequest.safeParse(req.body);
    if(!parsed.success || !swaps)return reply.code(400).send({error:"Check your Base trade."});
    const w=await own(uid,parsed.data.walletId);
    if(!w)return reply.code(403).send({error:"Choose a linked wallet."});
    reply.header("cache-control","no-store");
    try{return await gains(wallets!.chains,w.address.toLowerCase(),parsed.data);}
    catch{return reply.code(502).send({error:"Could not verify this Base request. Check your funds and the market on Gains."});}
  });
  app.post("/api/evm/synthetix-deposit",async(req,reply)=>{
    const uid=user(req,reply);
    if(uid==null)return;
    const q=z.object({walletId:z.number().int().positive(),amount:z.string().regex(/^[1-9]\d{0,15}$/)}).strict().safeParse(req.body);
    if(!q.success)return reply.code(400).send({error:"Check the deposit amount."});
    const w=await own(uid,q.data.walletId);
    if(!w)return reply.code(403).send({error:"Choose a linked wallet."});
    try {
      if(!(await accounts(w.address)).allowed)return reply.code(403).send({error:"Deposits unavailable."});
      const amount=BigInt(q.data.amount);
      const [balance,allowance]=await wallets!.chains.read("ethereum",[
        {to:USDT,data:call.balanceOf(w.address)},{to:USDT,data:call.allowance(w.address,DEPOSIT)}]);
      if(balance==null||allowance==null)throw Error();
      if(balance<amount)return reply.code(400).send({error:"Not enough USDT on Ethereum."});
      const step=allowance>=amount?"deposit":allowance>0n?"clear":"approve";
      const tx=step==="deposit"?{to:DEPOSIT,data:depositData(w.address,amount),value:"0x0"}:
        {to:USDT,data:call.approve(DEPOSIT,step==="clear"?0n:amount),value:"0x0"};
      const gas=await wallets!.chains.rpc("ethereum","eth_estimateGas",[{from:w.address,...tx}]);
      if(typeof gas!=="string"||!/^0x[0-9a-f]+$/i.test(gas)||BigInt(gas)<=0n)throw Error();
      return {step,tx};
    }catch{return reply.code(502).send({error:"Could not check this step. Check your balance and deposit limits."});}
  });

  // Standard read methods are optional. Silence never means an unrestricted token.
  app.get("/api/evm/hyperevm/controls", async (req, reply) => {
    if (user(req, reply) == null) return;
    const q = z.object({token:ADDRESS}).safeParse(req.query);
    if (!q.success || q.data.token === NATIVE) return reply.code(400).send({error:"Choose a token"});
    const read = async (data:string) => {
      try {
        const value = await wallets!.chains.rpc("hyperevm","eth_call",[{to:q.data.token,data},"latest"]);
        return typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value) ? value : null;
      } catch { return null; }
    };
    const [pause,owner] = await Promise.all([read("0x5c975abb"),read("0x8da5cb5b")]);
    return {
      paused: pause && BigInt(pause)<=1n ? BigInt(pause)===1n : null,
      owner: owner && /^0x0{24}/.test(owner) ? "0x"+owner.slice(-40) : null,
    };
  });

  app.post("/api/evm/check-sale", async (req, reply) => {
    const uid = user(req, reply);
    if (uid == null) return;
    if (!swaps) return reply.code(503).send({error:"Sale checks unavailable"});
    const q = z.object({network:NET,token:ADDRESS,walletId:z.number().int().positive()}).strict().safeParse(req.body);
    if (!q.success || q.data.token === NATIVE) return reply.code(400).send({error:"Choose a token and wallet"});
    const w = await own(uid,q.data.walletId);
    if (!w) return reply.code(404).send({error:"Wallet not found"});
    try { return await swaps.checkSale(q.data.network,q.data.token,w.address); }
    catch { return {status:"unknown"}; }
  });

  // The coins a swap usually starts from on a chain: its own coin and the big stablecoins.
  app.get<{ Params: { net: string } }>("/api/evm/:net/coins", async (req, reply) => {
    if (user(req, reply) == null) return;
    const n = NET.safeParse(req.params.net);
    if (!n.success) return reply.code(400).send({ error: "Pick a chain" });
    try { return { coins: (await Promise.all([NATIVE, ...EVM_MAJORS.filter((m) => m.network === n.data).map((m) => m.address)].map((a) => coin(n.data, a)))).filter(Boolean) }; }
    catch (e) { return refuse(reply, e); }
  });
  app.get<{ Params: { net: string; address: string } }>("/api/evm/:net/coins/:address", async (req, reply) => {
    if (user(req, reply) == null) return;
    const n = NET.safeParse(req.params.net), a = ADDRESS.safeParse(req.params.address);
    if (!n.success || !a.success) return reply.code(400).send({ error: "Not a contract address" });
    try { const c = await coin(n.data, a.data); return c ? { coin: c } : reply.code(404).send({ error: `No coin at that address on ${CHAINS[n.data].name}` }); }
    catch (e) { return refuse(reply, e); }
  });

  // A coin missing from your portfolio: checked in your own wallets, on the chain you name, then kept.
  app.post("/api/evm/coins", async (req, reply) => {
    const uid = user(req, reply);
    if (uid == null) return;
    const b = z.object({ network: NET, address: ADDRESS }).strict().safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Paste the coin's contract address, 0x and 40 characters" });
    const { network: n, address } = b.data;
    const { rows } = await db.query<WalletRef>("SELECT id::int AS id, address, network FROM wallets WHERE user_id = $1 AND network = 'evm' ORDER BY id", [uid]);
    if (!rows.length) return reply.code(409).send({ error: "Add a wallet for this chain first" });
    try {
      const held = await wallets!.chains.read(n, rows.map((w) => ({ to: address, data: call.balanceOf(w.address) })));
      if (!held.some((v) => v && v > 0n)) return reply.code(404).send({ error: `None of your wallets hold that coin on ${CHAINS[n].name}` });
      const c = await coin(n, address);
      if (!c) return reply.code(404).send({ error: `No coin at that address on ${CHAINS[n].name}` });
      await db.query("INSERT INTO evm_tokens (network, address, symbol, name, decimals) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (network, address) DO UPDATE SET seen_at = now()", [n, address, c.symbol?.slice(0, 64) ?? null, c.name?.slice(0, 128) ?? null, c.decimals]);
      for (const [i, w] of rows.entries()) if (held[i]) await sync.refreshSnapshots(w);
      return { coin: c, amount: units(held.reduce<bigint>((s, v) => s + (v ?? 0n), 0n), c.decimals) };
    } catch (e) { return refuse(reply, e); }
  });

  app.get<{ Querystring: Record<string, string | undefined> }>("/api/evm/quote", async (req, reply) => {
    const uid = user(req, reply);
    if (uid == null) return;
    if (!swaps) return reply.code(503).send({ error: "Swaps are not set up on this server" });
    const q = z.object({ network: NET, tokenIn: ADDRESS, tokenOut: ADDRESS, amount: z.string().regex(/^[1-9]\d{0,59}$/), walletId: z.coerce.number().int().positive().optional(), slippage: z.coerce.number().int().min(10).max(1000).default(100) }).safeParse(req.query);
    if (!q.success || q.data.tokenIn === q.data.tokenOut) return reply.code(400).send({ error: "Pick two different coins and an amount above zero" });
    const { network, tokenIn, tokenOut, amount, walletId, slippage } = q.data, wallet = walletId ? await own(uid, walletId) : null;
    if (walletId && !wallet) return reply.code(404).send({ error: "Wallet not found" });
    try { return { quote: await swaps.quote(uid, wallet, { network, tokenIn, tokenOut, amountIn: BigInt(amount), slippageBps: slippage }), via: "KyberSwap" }; }
    catch (e) { return refuse(reply, e); }
  });
  app.post("/api/evm/next", async (req, reply) => {
    const uid = user(req, reply);
    if (uid == null) return;
    if (!swaps) return reply.code(503).send({ error: "Swaps are not set up on this server" });
    const b = z.object({ quoteId: z.uuid() }).strict().safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Get a quote first" });
    try { return await swaps.next(uid, b.data.quoteId); } catch (e) { return refuse(reply, e); }
  });
  app.post("/api/evm/sent", async (req, reply) => {
    const uid = user(req, reply, false);
    if (uid == null) return;
    const b = z.object({ swapId: z.uuid(), hash: HASH }).strict().safeParse(req.body);
    if (!b.success || !swaps) return reply.code(400).send({ error: "Missing the transaction" });
    return (await swaps.sent(uid, b.data.swapId, b.data.hash)) ? { ok: true } : reply.code(409).send({ error: "That swap was already recorded" });
  });
  app.get<{ Params: { id: string } }>("/api/evm/swaps/:id", async (req, reply) => {
    const uid = user(req, reply, false);
    if (uid == null) return;
    const s = z.uuid().safeParse(req.params.id).success && swaps ? await swaps.status(uid, req.params.id) : null;
    return s ? { swap: s } : reply.code(404).send({ error: "Swap not found" });
  });
  // Has an approval gone through? Asked every few seconds while the person waits.
  app.get<{ Params: { net: string; hash: string } }>("/api/evm/:net/tx/:hash", async (req, reply) => {
    if (user(req, reply, false) == null) return;
    const n = NET.safeParse(req.params.net), h = HASH.safeParse(req.params.hash);
    if (!n.success || !h.success) return reply.code(400).send({ error: "Bad transaction" });
    try { const r = await wallets!.chains.receipt(n.data, h.data); return { done: !!r, ok: r?.ok ?? null }; } catch (e) { return refuse(reply, e); }
  });
}
