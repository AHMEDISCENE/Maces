import { describe, expect, it } from "vitest";
import { ComputeBudgetProgram, Keypair, Transaction } from "@solana/web3.js";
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
});
