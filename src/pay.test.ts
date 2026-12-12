import { describe, expect, it } from "vitest";
import { AddressLookupTableAccount, ComputeBudgetProgram, Keypair, PublicKey, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { fromBaseUnits, toBaseUnits } from "./routes/pay.js";
import { SOL_MINT, Transfers } from "./pay/transfer.js";

describe("payment amounts", () => {
  it("converts exactly, both ways", () => {
    expect(toBaseUnits("20.5", 6)).toBe(20_500_000n);
    expect(toBaseUnits("0.000000001", 9)).toBe(1n);
    expect(toBaseUnits("1.1234567", 6)).toBeNull();
    expect(fromBaseUnits("20500000", 6)).toBe("20.5");
    expect(fromBaseUnits("1", 9)).toBe("0.000000001");
  });
});

describe("transfer check", () => {
  it("accepts only the exact transaction that was built", async () => {
    const t = new Transfers("http://127.0.0.1:1");
    (t.conn as unknown as { getLatestBlockhash: () => Promise<unknown> }).getLatestBlockhash = async () => ({ blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 });
    const a = Keypair.generate(), b = Keypair.generate();
    const built = await t.build({ from: a.publicKey.toBase58(), to: b.publicKey.toBase58(), mint: SOL_MINT, amount: 1000n });
    expect(Transfers.messageOf(built.tx)?.equals(built.message)).toBe(true);
    const other = await t.build({ from: a.publicKey.toBase58(), to: Keypair.generate().publicKey.toBase58(), mint: SOL_MINT, amount: 1000n });
    expect(Transfers.messageOf(other.tx)?.equals(built.message)).toBe(false);
    await expect(t.build({ from: a.publicKey.toBase58(), to: a.publicKey.toBase58(), mint: SOL_MINT, amount: 1n })).rejects.toThrow();
  });

  it("allows a wallet to change the fee, but not where the money goes", async () => {
    const t = new Transfers("http://127.0.0.1:1");
    (t.conn as unknown as { getLatestBlockhash: () => Promise<unknown> }).getLatestBlockhash = async () => ({ blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 });
    const a = Keypair.generate(), b = Keypair.generate();
    const built = await t.build({ from: a.publicKey.toBase58(), to: b.publicKey.toBase58(), mint: SOL_MINT, amount: 1000n });
    const tx = Transaction.from(Buffer.from(built.tx, "base64"));
    tx.instructions[0] = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 99_999 }); // like Phantom
    tx.sign(a);
    expect(Transfers.matches(tx.serialize().toString("base64"), built.payer, built.moves)).toBe(true);
    const evil = await t.build({ from: a.publicKey.toBase58(), to: Keypair.generate().publicKey.toBase58(), mint: SOL_MINT, amount: 1000n });
    const e = Transaction.from(Buffer.from(evil.tx, "base64")); e.sign(a);
    expect(Transfers.matches(e.serialize().toString("base64"), built.payer, built.moves)).toBe(false);
    const unsigned = Transaction.from(Buffer.from(built.tx, "base64"));
    expect(Transfers.matches(unsigned.serialize({ requireAllSignatures: false }).toString("base64"), built.payer, built.moves)).toBe(false);
  });

  it("accepts a token (USDC) payment as built, and as a wallet re-wraps it with a safety check", async () => {
    const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // the public USDC mint address, used as test data
    const t = new Transfers("http://127.0.0.1:1");
    (t.conn as unknown as { getLatestBlockhash: () => Promise<unknown> }).getLatestBlockhash = async () => ({ blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 });
    (t as unknown as { mints: Map<string, unknown> }).mints.set(USDC, { decimals: 6, program: TOKEN_PROGRAM_ID });
    const a = Keypair.generate(), b = Keypair.generate();
    const built = await t.build({ from: a.publicKey.toBase58(), to: b.publicKey.toBase58(), mint: USDC, amount: 100_000n });
    const tx = Transaction.from(Buffer.from(built.tx, "base64")); tx.sign(a);
    expect(Transfers.check(tx.serialize().toString("base64"), built.payer, built.moves).ok).toBe(true);
    // Like Phantom: a v0 transaction with a Lighthouse assertion added.
    const lighthouse = new TransactionInstruction({ programId: new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95"), keys: [{ pubkey: a.publicKey, isSigner: false, isWritable: false }], data: Buffer.from([1]) });
    const v = new VersionedTransaction(new TransactionMessage({ payerKey: a.publicKey, recentBlockhash: tx.recentBlockhash!, instructions: [...tx.instructions, lighthouse] }).compileToV0Message());
    v.sign([a]);
    expect(Transfers.check(Buffer.from(v.serialize()).toString("base64"), built.payer, built.moves).ok).toBe(true);
    // Sending the same USDC to someone else is still refused.
    const evil = await t.build({ from: a.publicKey.toBase58(), to: Keypair.generate().publicKey.toBase58(), mint: USDC, amount: 100_000n });
    const e = Transaction.from(Buffer.from(evil.tx, "base64")); e.sign(a);
    expect(Transfers.check(e.serialize().toString("base64"), built.payer, built.moves).ok).toBe(false);
  });

  it("reads a wallet's re-packed transaction that uses a lookup table, and still checks every step", async () => {
    const t = new Transfers("http://127.0.0.1:1");
    (t.conn as unknown as { getLatestBlockhash: () => Promise<unknown> }).getLatestBlockhash = async () => ({ blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 });
    const a = Keypair.generate(), b = Keypair.generate();
    const built = await t.build({ from: a.publicKey.toBase58(), to: b.publicKey.toBase58(), mint: SOL_MINT, amount: 1000n });
    const tx = Transaction.from(Buffer.from(built.tx, "base64"));
    const table = new AddressLookupTableAccount({ key: Keypair.generate().publicKey, state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, authority: undefined, addresses: [b.publicKey] } });
    const v = new VersionedTransaction(new TransactionMessage({ payerKey: a.publicKey, recentBlockhash: tx.recentBlockhash!, instructions: tx.instructions }).compileToV0Message([table]));
    v.sign([a]);
    expect(v.message.addressTableLookups.length).toBe(1);
    const b64 = Buffer.from(v.serialize()).toString("base64");
    expect(Transfers.check(b64, built.payer, built.moves).ok).toBe(false); // can't read it without the table
    (t.conn as unknown as { getAddressLookupTable: () => Promise<unknown> }).getAddressLookupTable = async () => ({ value: table });
    expect((await t.checkSigned(b64, built.payer, built.moves)).ok).toBe(true);
    const evil = await t.build({ from: a.publicKey.toBase58(), to: Keypair.generate().publicKey.toBase58(), mint: SOL_MINT, amount: 1000n });
    expect((await t.checkSigned(b64, built.payer, evil.moves)).ok).toBe(false);
  });
});
