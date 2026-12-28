import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, unpackMint, AccountState, getDefaultAccountState, getTransferFeeConfig, getTransferHook, getPausableConfig, getNonTransferable } from "@solana/spl-token";
import type { Check } from "../risk/rules.js";

// Read the public mint only. No user account, signature or trade is involved.
export async function inspectMint(rpc: string, address: string, request = fetch) {
  try {
    const key = new PublicKey(address);
    const response = await request(rpc, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [key.toBase58(), { encoding: "base64", commitment: "confirmed" }] }),
      signal: AbortSignal.timeout(2000) });
    if (!response.ok) return null;
    const account = (await response.json()).result?.value;
    if (!account || account.data?.[1] !== "base64") return null;
    const owner = new PublicKey(account.owner);
    if (!owner.equals(TOKEN_PROGRAM_ID) && !owner.equals(TOKEN_2022_PROGRAM_ID)) return null;
    const mint = unpackMint(key, { ...account, owner, data: Buffer.from(account.data[0], "base64") }, owner);
    if (!mint.isInitialized) return null;
    const fee = getTransferFeeConfig(mint);
    const maxBps = fee ? Math.max(...[fee.olderTransferFee, fee.newerTransferFee].map(f => f.maximumFee > 0n ? f.transferFeeBasisPoints : 0)) : 0;
    const transfer = (): Check => {
      if (getNonTransferable(mint)) return { id: "honeypot", level: "danger", reason: "This mint blocks transfers" };
      if (getPausableConfig(mint)?.paused) return { id: "honeypot", level: "danger", reason: "Token transfers are paused" };
      if (getDefaultAccountState(mint)?.state === AccountState.Frozen)
        return { id: "honeypot", level: "danger", reason: "New token accounts start frozen. Transfers require a thaw." };
      const hook = getTransferHook(mint);
      if (hook && !hook.programId.equals(PublicKey.default)) return { id: "honeypot", level: "caution", reason: "A custom transfer rule can restrict sales" };
      return { id: "honeypot", level: "not_checked", reason: "No transfer block detected on the mint. Honeypot unverified" };
    };
    return { check: transfer(), maxBps, decimals: mint.decimals,
      freeze: !!mint.freezeAuthority, issue: !!mint.mintAuthority };
  } catch { return null; }
}

export async function transferCheck(rpc: string, address: string, request = fetch) {
  return (await inspectMint(rpc, address, request))?.check ?? null;
}
