import bs58 from "bs58";
import nacl from "tweetnacl";
import { describe, expect, it } from "vitest";
import { readSession, safeEqual, signSession } from "./session.js";
import { buildMessage, isSolanaAddress, newNonce, verifySignature } from "./siws.js";

describe("sign-in with Solana", () => {
  const kp = nacl.sign.keyPair();
  const address = bs58.encode(kp.publicKey);
  const message = buildMessage({ domain: "maces.app", origin: "https://maces.app", address, nonce: newNonce(), issuedAt: new Date() });
  const sign = (m: string, k = kp.secretKey) => bs58.encode(nacl.sign.detached(new TextEncoder().encode(m), k));

  it("accepts a valid signature (base58 or base64)", () => {
    const sig = sign(message);
    expect(verifySignature(message, sig, address)).toBe(true);
    expect(verifySignature(message, Buffer.from(bs58.decode(sig)).toString("base64"), address)).toBe(true);
  });

  it("rejects an edited message", () => {
    expect(verifySignature(message.replace("Nonce", "Nonce "), sign(message), address)).toBe(false);
  });

  it("rejects another wallet's signature", () => {
    const other = nacl.sign.keyPair();
    expect(verifySignature(message, sign(message, other.secretKey), address)).toBe(false);
  });

  it("rejects junk", () => {
    expect(verifySignature(message, "not-a-signature", address)).toBe(false);
    expect(isSolanaAddress("hello")).toBe(false);
    expect(isSolanaAddress(address)).toBe(true);
  });

  it("states plainly that signing costs nothing", () => {
    expect(message).toContain("This is not a transaction and costs no fees.");
  });
});

describe("session cookie", () => {
  const secret = "x".repeat(40);
  it("round-trips and expires", () => {
    const t = signSession(secret, 42, 1000);
    expect(readSession(secret, t, 2000)).toBe(42);
    expect(readSession(secret, t, 1000 + 31 * 24 * 3600_000)).toBeNull();
  });
  it("rejects tampering and other secrets", () => {
    const t = signSession(secret, 42);
    expect(readSession(secret, t.replace(/^42/, "43"))).toBeNull();
    expect(readSession("y".repeat(40), t)).toBeNull();
  });
  it("safeEqual", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});
