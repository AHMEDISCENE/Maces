import { describe, expect, it } from "vitest";
import { Keypair } from "@solana/web3.js";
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
});
