/**
 * Helius sends an array of transactions for the wallets we watch. Maces only needs to know
 * WHICH wallets were involved and the transaction signature; the priced trade details come
 * from CoinGecko afterwards, or from the transaction itself when CoinGecko does not list it. Supports Helius "enhanced" and "raw" webhook formats.
 */
export interface ChainSignal {
  signature: string | null;
  accounts: Set<string>;
  /** The transaction as Helius sent it. Enhanced transactions let Maces read swaps CoinGecko misses. */
  tx: unknown;
}

export function parseHeliusPayload(body: unknown): ChainSignal[] {
  const items = Array.isArray(body) ? body : [body];
  const out: ChainSignal[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const tx = raw as Record<string, any>;
    const accounts = new Set<string>();
    const add = (v: unknown) => {
      if (typeof v === "string" && v.length >= 32 && v.length <= 44) accounts.add(v);
    };
    // Enhanced format
    add(tx.feePayer);
    for (const a of tx.accountData ?? []) add(a?.account);
    for (const t of tx.tokenTransfers ?? []) {
      add(t?.fromUserAccount);
      add(t?.toUserAccount);
    }
    for (const t of tx.nativeTransfers ?? []) {
      add(t?.fromUserAccount);
      add(t?.toUserAccount);
    }
    // Raw format
    for (const k of tx.transaction?.message?.accountKeys ?? []) add(typeof k === "string" ? k : k?.pubkey);
    const signature =
      (typeof tx.signature === "string" && tx.signature) ||
      (Array.isArray(tx.transaction?.signatures) && typeof tx.transaction.signatures[0] === "string" && tx.transaction.signatures[0]) ||
      null;
    if (accounts.size) out.push({ signature, accounts, tx });
  }
  return out;
}
