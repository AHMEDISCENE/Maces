import { type AddressLookupTableAccount, ComputeBudgetProgram, Connection, PublicKey, SystemProgram, Transaction, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID,
} from "@solana/spl-token";

/**
 * Plain Solana transfers between two people's own wallets. Maces builds the transaction, the
 * payer's wallet signs it in the browser, and Maces sends it only if it is byte for byte the one
 * it built. Maces never holds keys or funds.
 */
export const SOL_MINT = "So11111111111111111111111111111111111111112";

export class TransferError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export interface MintInfo { decimals: number; program: PublicKey }

export class Transfers {
  readonly conn: Connection;
  private mints = new Map<string, MintInfo>();
  constructor(rpcUrl: string) { this.conn = new Connection(rpcUrl, "confirmed"); }

  async mintInfo(mint: string): Promise<MintInfo> {
    if (mint === SOL_MINT) return { decimals: 9, program: SystemProgram.programId };
    const hit = this.mints.get(mint);
    if (hit) return hit;
    const acc = await this.conn.getParsedAccountInfo(new PublicKey(mint)).catch(() => null);
    const v = acc?.value;
    const data = v && "parsed" in (v.data as object) ? (v.data as { parsed: { type: string; info: { decimals: number } } }).parsed : null;
    if (!v || !data || data.type !== "mint") throw new TransferError("That is not a token Maces can send");
    const program = v.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
    const info = { decimals: data.info.decimals, program };
    this.mints.set(mint, info);
    return info;
  }

  /** Spendable balance of the account the payment actually debits. */
  async balance(wallet: string, mint: string): Promise<bigint> {
    const owner = new PublicKey(wallet);
    if (mint === SOL_MINT) return BigInt(await this.conn.getBalance(owner, "confirmed"));
    const token = new PublicKey(mint);
    const { program } = await this.mintInfo(mint);
    const account = getAssociatedTokenAddressSync(token, owner, true, program);
    const { value } = await this.conn.getParsedAccountInfo(account, "confirmed");
    if (!value) return 0n;
    const amount = "parsed" in value.data ? value.data.parsed?.info?.tokenAmount?.amount : null;
    if (!value.owner.equals(program) || typeof amount !== "string" || !/^\d+$/.test(amount)) {
      throw new TransferError("Could not read that wallet's token balance. Try again.", 502);
    }
    return BigInt(amount);
  }

  /** An unsigned transfer, base64, and its message bytes for the later check. */
  async build(o: { from: string; to: string; mint: string; amount: bigint }): Promise<{ tx: string; message: Buffer; lastValidBlockHeight: number; minContextSlot: number; payer: string; moves: string[] }> {
    const from = new PublicKey(o.from), to = new PublicKey(o.to);
    if (from.equals(to)) throw new TransferError("That is the same wallet");
    const t = new Transaction();
    t.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }));
    if (o.mint === SOL_MINT) {
      t.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000 + 450 }));
      t.add(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: o.amount }));
    } else {
      const mint = new PublicKey(o.mint);
      const { decimals, program } = await this.mintInfo(o.mint);
      const src = getAssociatedTokenAddressSync(mint, from, true, program);
      const dst = getAssociatedTokenAddressSync(mint, to, true, program);
      t.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 60_000 }));
      // Creates the friend's token account if they never held this token (the payer covers the small rent).
      t.add(createAssociatedTokenAccountIdempotentInstruction(from, dst, to, mint, program));
      t.add(createTransferCheckedInstruction(src, mint, dst, from, o.amount, decimals, [], program));
    }
    return this.finish(t, o.from);
  }

  /** Adds the time limit and the payer, and notes exactly what the steps are for the check after signing. */
  async finish(t: Transaction, payer: string): Promise<{ tx: string; message: Buffer; lastValidBlockHeight: number; minContextSlot: number; payer: string; moves: string[] }> {
    const from = new PublicKey(payer);
    const { context, value: { blockhash, lastValidBlockHeight } } = await this.conn.getLatestBlockhashAndContext("confirmed");
    t.recentBlockhash = blockhash;
    t.feePayer = from;
    const message = t.serializeMessage();
    const moves = t.instructions.filter((i) => !i.programId.equals(ComputeBudgetProgram.programId)).map(ixKey);
    return { tx: t.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"), message, lastValidBlockHeight, minContextSlot: context.slot, payer, moves };
  }

  /**
   * Wallets such as Phantom may change the network-fee settings (compute budget) before signing, so
   * the bytes can differ. What must not change: who pays, and every instruction that moves money,
   * exactly as built. Anything else added is refused. The payer's signature must be valid.
   */
  static matches(b64: string, payer: string, moves: string[]): boolean {
    return Transfers.check(b64, payer, moves).ok;
  }

  /**
   * Wallets may add harmless steps before signing: fee settings (Compute Budget), Phantom's safety
   * assertions (Lighthouse) and memos. Those are allowed. Everything that moves money must be exactly
   * what Maces built, in order, with nothing extra; the payer must pay the fee and have signed.
   */
  /**
   * Like check, but first fetches any address lookup tables the signed transaction uses. Wallets such
   * as Phantom can re-pack a transaction that way when they add their own safety checks; the payment
   * steps inside must still match exactly.
   */
  async checkSigned(b64: string, payer: string, moves: string[]): Promise<{ ok: boolean; why?: string; programs?: string[] }> {
    let tables: AddressLookupTableAccount[] | undefined;
    try {
      const raw = Buffer.from(b64, "base64");
      let v: VersionedTransaction | null = null;
      try { Transaction.from(raw); } catch { v = VersionedTransaction.deserialize(raw); }
      if (v?.message.addressTableLookups.length) {
        tables = [];
        for (const l of v.message.addressTableLookups) {
          const t = (await this.conn.getAddressLookupTable(l.accountKey)).value;
          if (!t) return { ok: false, why: "lookup table not found" };
          tables.push(t);
        }
      }
    } catch (e) { return { ok: false, why: "unreadable: " + String((e as Error).message).slice(0, 80) }; }
    return Transfers.check(b64, payer, moves, tables);
  }

  static check(b64: string, payer: string, moves: string[], tables?: AddressLookupTableAccount[]): { ok: boolean; why?: string; programs?: string[] } {
    try {
      const raw = Buffer.from(b64, "base64");
      let ixs: TransactionInstruction[], feePayer: PublicKey | undefined, signed = false;
      try {
        const t = Transaction.from(raw);
        ixs = t.instructions; feePayer = t.feePayer; signed = t.verifySignatures(true);
      } catch {
        const v = VersionedTransaction.deserialize(raw);
        if (v.message.addressTableLookups.length && !tables) return { ok: false, why: "uses lookup tables" };
        const m = TransactionMessage.decompile(v.message, tables ? { addressLookupTableAccounts: tables } : undefined);
        ixs = m.instructions; feePayer = m.payerKey;
        signed = v.message.staticAccountKeys[0]?.toBase58() === payer && !!v.signatures[0] && v.signatures[0].some((b) => b !== 0);
      }
      const programs = ixs.map((i) => i.programId.toBase58());
      if (feePayer?.toBase58() !== payer) return { ok: false, why: "different fee payer", programs };
      if (!signed) return { ok: false, why: "not signed by the payer", programs };
      const rest = ixs.filter((i) => !HARMLESS.has(i.programId.toBase58()));
      const got = rest.map(ixKey);
      if (got.length !== moves.length || !got.every((k, i) => k === moves[i])) return { ok: false, why: "payment steps changed", programs };
      return { ok: true, programs };
    } catch (e) { return { ok: false, why: "unreadable: " + String((e as Error).message).slice(0, 80) }; }
  }

  /** The message bytes inside a signed transaction, or null if it is not one Maces can read. */
  static messageOf(b64: string): Buffer | null {
    try { return Transaction.from(Buffer.from(b64, "base64")).serializeMessage(); } catch { return null; }
  }

  async send(b64: string, minContextSlot: number): Promise<string> {
    try { return await this.conn.sendRawTransaction(Buffer.from(b64, "base64"), { skipPreflight: false, preflightCommitment: "confirmed", minContextSlot, maxRetries: 3 }); }
    catch (e) {
      const m = String((e as Error).message || e);
      if (/blockhash not found|blockhash.*expired/i.test(m)) throw new TransferError("The payment expired before Solana could accept it. Tap Pay to sign a fresh transfer.", 409);
      if (/minimum context slot/i.test(m)) throw new TransferError("Solana’s payment node is catching up. Tap Pay to try again.", 409);
      if (/insufficient|0x1\b/i.test(m)) throw new TransferError("Not enough in that wallet for this payment and its fee");
      throw new TransferError("Solana refused the payment: " + m.slice(0, 140), 502);
    }
  }

  /** Waits up to about 90 seconds for Solana to confirm: "paid", "failed", or null if still unknown. */
  async confirm(signature: string, lastValidBlockHeight: number): Promise<"paid" | "failed" | null> {
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 2_000));
      const st = await this.conn.getSignatureStatuses([signature]).catch(() => null);
      const v = st?.value[0];
      if (v?.err) return "failed";
      if (v && (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized")) return "paid";
      const h = await this.conn.getBlockHeight("confirmed").catch(() => 0);
      if (h > lastValidBlockHeight) return "failed";
    }
    return null;
  }
}

/** The money-moving steps of a transaction Maces built (everything but fee settings, safety checks and memos). */
export function movesOf(b64: string): string[] {
  const v = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
  return TransactionMessage.decompile(v.message).instructions.filter((i) => !HARMLESS.has(i.programId.toBase58())).map(ixKey);
}

/**
 * One instruction as text: program, every account in order, and the data. That is everything that
 * decides where money goes and how much. Account roles (signer, writable) are left out on purpose:
 * once a transaction is signed they are stored per transaction, not per step, so the payer reads as
 * "writable" in every step and a token payment would never match. Roles cannot redirect money, and
 * the payer's signature and fee payer are checked separately.
 */
function ixKey(i: TransactionInstruction): string {
  return [i.programId.toBase58(), ...i.keys.map((k) => k.pubkey.toBase58()), i.data.toString("hex")].join("|");
}

/** Programs a wallet may add that cannot move the payer's money. */
const HARMLESS = new Set([
  ComputeBudgetProgram.programId.toBase58(),
  "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95", // Lighthouse: Phantom's "this must still be true" checks
  "MemoSq4gqABAXKb96qnH8TuCTyR4sgg6d4kYVvYm3G1q2", // Memo v2
  "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo",  // Memo v1
]);
