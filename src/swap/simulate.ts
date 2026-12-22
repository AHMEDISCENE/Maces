import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { KNOWN_TOKENS } from "../risk/rules.js";
import type { Jupiter } from "./jupiter.js";

// This path never registers an executable order. Only a server-built, unsigned
// transaction reaches the RPC. No wallet signature or broadcast is requested.
export async function simulateSale(url: string, jup: Pick<Jupiter,"order">, wallet: string,
  mint: string, cap: string, request = fetch) {
  async function rpc(method: string, params: unknown[]) {
    const res = await request(url, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc:"2.0", id:1, method, params }), signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw Error("RPC unavailable");
    const body = await res.json();
    if (body.error || body.result?.value == null) throw Error("No simulation data");
    return body.result.value;
  }
  try {
    const owner = new PublicKey(wallet);
    const token = new PublicKey(mint);
    const accounts = await rpc("getTokenAccountsByOwner", [wallet, { mint }, { encoding:"jsonParsed", commitment:"confirmed" }]);
    if (!Array.isArray(accounts)) return { status:"unavailable" };
    const account = accounts.find(a => {
      const program = new PublicKey(a.account.owner);
      return (program.equals(TOKEN_PROGRAM_ID) || program.equals(TOKEN_2022_PROGRAM_ID)) &&
        getAssociatedTokenAddressSync(token, owner, false, program).toBase58() === a.pubkey;
    });
    if (!account) return { status:"no_balance" };
    const info = account.account.data.parsed.info;
    if (info.owner !== wallet || info.mint !== mint) return { status:"unavailable" };
    if (info.state === "frozen") return { status:"frozen" };
    const balance = BigInt(info.tokenAmount.amount);
    if (balance <= 0n) return { status:"no_balance" };
    const amount = balance < BigInt(cap) ? String(balance) : cap;
    const order = await jup.order({ inputMint: mint, outputMint: KNOWN_TOKENS.SOL!, amount, taker: wallet });
    if (order.errorMessage || !order.transaction || !(Number(order.outAmount) > 0)) return { status:"no_order" };
    if (order.inputMint !== mint || order.outputMint !== KNOWN_TOKENS.SOL || order.inAmount !== amount) return { status:"unavailable" };
    const tx = VersionedTransaction.deserialize(Buffer.from(order.transaction, "base64"));
    const keys = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures);
    if (!keys.some(k => k.equals(owner)) || !tx.message.compiledInstructions.length) return { status:"unavailable" };
    for (const signature of tx.signatures) signature.fill(0);
    const sim = await rpc("simulateTransaction", [Buffer.from(tx.serialize()).toString("base64"),
      { encoding:"base64", commitment:"confirmed", sigVerify:false, replaceRecentBlockhash:true }]);
    if (sim.err === null) return { status:"passed", amount };
    if (sim.err == null || sim.err === "BlockhashNotFound") return { status:"unavailable" };
    if (sim.err === "InsufficientFundsForFee") return { status:"fees" };
    return { status:"failed", amount };
  } catch { return { status:"unavailable" }; }
}
