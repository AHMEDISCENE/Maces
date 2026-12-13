import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { AddressLookupTableAccount, ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { AccountLayout, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { fromBaseUnits, registerPayRoutes, toBaseUnits } from "./routes/pay.js";
import { Jupiter } from "./swap/jupiter.js";
import { SOL_MINT, Transfers } from "./pay/transfer.js";

describe("Solana dependency compatibility", () => {
  it("preserves every bit in unsigned token amounts", () => {
    for (const amount of [0n, 1n, (1n << 53n) + 1n, (1n << 64n) - 1n]) {
      const bytes = Buffer.alloc(AccountLayout.span);
      bytes.writeBigUInt64LE(amount, 64);
      const account = AccountLayout.decode(bytes);
      expect(account.amount).toBe(amount);
      const result = Buffer.alloc(bytes.length);
      AccountLayout.encode(account, result);
      expect(result).toEqual(bytes);
    }
  });

  it("reads balances through the RPC client using a local response", async () => {
    const connection = new Connection("https://sample.invalid", { fetch: async (_, init) => {
      const { id, method } = JSON.parse(String(init?.body));
      expect(method).toBe("getBalance");
      return new Response(JSON.stringify({ id, jsonrpc: "2.0", result: { context: { slot: 42 }, value: 123 } }));
    } });
    expect(await connection.getBalance(PublicKey.default)).toBe(123);
  });
});

describe("payment amounts", () => {
  it("converts exactly, both ways", () => {
    expect(toBaseUnits("20.5", 6)).toBe(20_500_000n);
    expect(toBaseUnits("0.000000001", 9)).toBe(1n);
    expect(toBaseUnits("1.1234567", 6)).toBeNull();
    expect(fromBaseUnits("20500000", 6)).toBe("20.5");
    expect(fromBaseUnits("1", 9)).toBe("0.000000001");
  });
});

it("reports an unavailable payment chat without posting the request", async () => {
  const app = Fastify();
  const query = vi.fn().mockResolvedValue({ rows: [] });
  const mintInfo = vi.fn();
  try {
    await registerPayRoutes(app, { db: { query } as never, transfers: { mintInfo } as never, requireUser: () => 1 });
    const people = await app.inject({ url: "/api/pay/people?conversationId=11" });
    const post = await app.inject({
      method: "POST", url: "/api/pay/request",
      payload: { conversationId: 11, walletId: 2, mint: SOL_MINT, amount: "1" },
    });
    for (const reply of [people, post]) {
      expect(reply.statusCode).toBe(409);
      expect(reply.json().code).toBe("payment_chat_unavailable");
    }
    expect(query.mock.calls).toEqual([
      ["SELECT 1 FROM follows WHERE user_id = $1 AND conversation_id = $2", [1, 11]],
      ["SELECT 1 FROM follows WHERE user_id = $1 AND conversation_id = $2", [1, 11]],
    ]);
    expect(mintInfo).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});

describe("request funding", () => {
  it("uses Jupiter’s minimum output only for a quoted exact-input swap", async () => {
    const get = (swapMode: string, otherAmountThreshold?: string) =>
      new Jupiter({ fetchImpl: async () => Response.json({ outAmount: "200", swapMode, otherAmountThreshold }) })
        .order({ inputMint: SOL_MINT, outputMint: "sample-token", amount: "1000" });
    expect((await get("ExactIn", "185")).minimumOutputAmount).toBe("185");
    expect((await get("ExactIn")).minimumOutputAmount).toBeNull();
    expect((await get("ExactOut", "1000")).minimumOutputAmount).toBeNull();
  });

  it("sizes an exact-input quote for the requested minimum and rejects an unbuildable order", async () => {
    const calls: { input: string; amount: bigint; taker: string | null }[] = [];
    let available = true;
    const jup = new Jupiter({ fetchImpl: async (input) => {
      const q = new URL(String(input)).searchParams;
      const amount = BigInt(q.get("amount")!);
      const taker = q.get("taker");
      calls.push({ input: q.get("inputMint")!, amount, taker });
      const forward = q.get("inputMint") === SOL_MINT;
      return Response.json({
        outAmount: forward ? String(amount / 2n) : "200",
        otherAmountThreshold: forward ? String(amount * 48n / 100n) : "190",
        swapMode: "ExactIn", requestId: taker ? "sample-quote" : "",
        transaction: taker && available ? "sample-transaction" : null,
        errorMessage: taker && !available ? "Insufficient balance" : null,
      });
    } });
    const target = { inputMint: SOL_MINT, outputMint: "sample-token", minimumOutput: "100", taker: "sample-wallet" };
    const quote = await jup.orderForMinimum(target);
    expect(calls).toEqual([
      { input: "sample-token", amount: 100n, taker: null },
      { input: SOL_MINT, amount: 201n, taker: "sample-wallet" },
      { input: SOL_MINT, amount: 210n, taker: "sample-wallet" },
    ]);
    expect(quote).toMatchObject({ inAmount: "210", minimumOutputAmount: "100", transaction: "sample-transaction" });
    available = false;
    await expect(jup.orderForMinimum(target)).rejects.toThrow("Insufficient balance");
  });

  it("reads the payer's native or SPL balance from the actual transfer account", async () => {
    const t = new Transfers("http://127.0.0.1:1");
    const owner = Keypair.generate().publicKey;
    const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    t.mintInfo = async () => ({ decimals: 6, program: TOKEN_PROGRAM_ID });
    t.conn.getBalance = vi.fn().mockResolvedValue(48);
    const read = vi.fn().mockResolvedValueOnce({ value: null }).mockResolvedValueOnce({
      value: { owner: TOKEN_PROGRAM_ID, data: { parsed: { info: { tokenAmount: { amount: "2500000" } } } } },
    });
    t.conn.getParsedAccountInfo = read;
    expect(await t.balance(owner.toBase58(), SOL_MINT)).toBe(48n);
    expect(await t.balance(owner.toBase58(), mint)).toBe(0n);
    expect(await t.balance(owner.toBase58(), mint)).toBe(2_500_000n);
    expect(read).toHaveBeenCalledWith(getAssociatedTokenAddressSync(new PublicKey(mint), owner), "confirmed");
  });

  it("keeps preflight at the blockhash commitment and gives expired payments a retryable message", async () => {
    const t = new Transfers("http://127.0.0.1:1");
    const send = vi.fn().mockRejectedValue(new Error("Transaction simulation failed: Blockhash not found"));
    t.conn.sendRawTransaction = send;
    await expect(t.send("AA==", 123)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Tap Pay") });
    expect(send).toHaveBeenCalledWith(expect.any(Buffer), expect.objectContaining({
      skipPreflight: false, preflightCommitment: "confirmed", minContextSlot: 123,
    }));
  });
});

describe("transfer check", () => {
  it("accepts only the exact transaction that was built", async () => {
    const t = new Transfers("http://127.0.0.1:1");
    t.conn.getLatestBlockhashAndContext = async () => ({ context: { slot: 20 }, value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 } });
    const a = Keypair.generate(), b = Keypair.generate();
    const built = await t.build({ from: a.publicKey.toBase58(), to: b.publicKey.toBase58(), mint: SOL_MINT, amount: 1000n });
    expect(Transfers.messageOf(built.tx)?.equals(built.message)).toBe(true);
    const other = await t.build({ from: a.publicKey.toBase58(), to: Keypair.generate().publicKey.toBase58(), mint: SOL_MINT, amount: 1000n });
    expect(Transfers.messageOf(other.tx)?.equals(built.message)).toBe(false);
    await expect(t.build({ from: a.publicKey.toBase58(), to: a.publicKey.toBase58(), mint: SOL_MINT, amount: 1n })).rejects.toThrow();
  });

  it("allows a wallet to change the fee, but not where the money goes", async () => {
    const t = new Transfers("http://127.0.0.1:1");
    t.conn.getLatestBlockhashAndContext = async () => ({ context: { slot: 20 }, value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 } });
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
    t.conn.getLatestBlockhashAndContext = async () => ({ context: { slot: 20 }, value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 } });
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
    t.conn.getLatestBlockhashAndContext = async () => ({ context: { slot: 20 }, value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 } });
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
