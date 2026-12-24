import { describe, expect, it } from "vitest";
import { Keypair, SystemProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { simReason } from "./perps/phoenix.js";
import { movesOf, Transfers } from "./pay/transfer.js";

describe("phoenix reasons", () => {
  it("turns Solana and Phoenix logs into plain words", () => {
    expect(simReason(["Program log: Error: insufficient funds"], {})).toMatch(/Not enough USDC or SOL/);
    expect(simReason(["Program log: Insufficient transferable margin"], {})).toMatch(/Lower the leverage/);
    expect(simReason(["Program log: price limit exceeded slippage"], {})).toMatch(/price moved/);
    expect(simReason([], "AccountNotFound")).toMatch(/no USDC account/);
    expect(simReason(["Program X failed: custom program error: 0x1771"], {})).toMatch(/^Phoenix would refuse this trade: Program X failed/);
  });
});

describe("phoenix transaction check", () => {
  const build = (payer: Keypair, to: Keypair, lamports: number) => {
    const msg = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: "11111111111111111111111111111111",
      instructions: [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: to.publicKey, lamports })] }).compileToV0Message();
    return new VersionedTransaction(msg);
  };
  it("sends only the v0 transaction Maces built, signed by the wallet", () => {
    const a = Keypair.generate(), b = Keypair.generate();
    const built = build(a, b, 1000);
    const moves = movesOf(Buffer.from(built.serialize()).toString("base64"));
    const signed = build(a, b, 1000); signed.sign([a]);
    expect(Transfers.check(Buffer.from(signed.serialize()).toString("base64"), a.publicKey.toBase58(), moves).ok).toBe(true);
    const unsigned = build(a, b, 1000);
    expect(Transfers.check(Buffer.from(unsigned.serialize()).toString("base64"), a.publicKey.toBase58(), moves).ok).toBe(false);
    const evil = build(a, Keypair.generate(), 1000); evil.sign([a]);
    expect(Transfers.check(Buffer.from(evil.serialize()).toString("base64"), a.publicKey.toBase58(), moves).ok).toBe(false);
  });
});

describe("read-only exchange comparison", () => {
  it("requires an owned wallet and never asks Phoenix to build a transaction", async () => {
    const { default: fastify } = await import("fastify");
    const { registerPhoenixRoutes } = await import("./routes/phoenix.js");
    const app = fastify();
    let calls = 0;
    await registerPhoenixRoutes(app, {
      requireUser: () => 11,
      db: { query: async (sql: string, args: number[]) => {
        if (sql.includes("FROM users")) return { rows:[{s:100}] };
        expect(sql).toContain("network = 'solana'");
        expect(args[0]).toBe(11);
        return { rows: args[1] === 2 ? [{id:2,address:"owner"}] : [] };
      } } as never,
      phoenix: { comparison: async (coin: string, user: string) => {
        expect([coin,user]).toEqual(["ETH","owner"]); calls++; return { free:20 };
      } } as never,
    });
    try {
      const url = "/api/phoenix/comparison?symbol=ETH";
      expect((await app.inject(url)).statusCode).toBe(400);
      expect((await app.inject(url + "&walletId=3")).statusCode).toBe(404);
      const r = await app.inject(url + "&walletId=2");
      expect(r.json()).toEqual({free:20,slippage:.01});
      expect(r.headers["cache-control"]).toContain("no-store");
      expect(calls).toBe(1);
    } finally { await app.close(); }
  });
});
