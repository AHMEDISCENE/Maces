import { randomBytes } from "node:crypto";
import bs58 from "bs58";
import nacl from "tweetnacl";

/**
 * Sign-In With Solana. The user signs a plain-text message with their wallet.
 * Signing a message is not a transaction: it costs nothing and moves nothing.
 * The server then checks the signature against the wallet's public key.
 */

export const NONCE_TTL_MS = 10 * 60_000;

export function newNonce(): string {
  return bs58.encode(randomBytes(16));
}

export function isSolanaAddress(address: string): boolean {
  try {
    return bs58.decode(address).length === 32;
  } catch {
    return false;
  }
}

export function buildMessage(p: { domain: string; origin: string; address: string; nonce: string; issuedAt: Date; statement?: string }): string {
  const expires = new Date(p.issuedAt.getTime() + NONCE_TTL_MS);
  return [
    `${p.domain} wants you to sign in with your Solana account:`,
    p.address,
    "",
    p.statement ?? "Sign in to Maces to prove you own this wallet. This is not a transaction and costs no fees.",
    "",
    `URI: ${p.origin}`,
    "Version: 1",
    "Chain ID: mainnet",
    `Nonce: ${p.nonce}`,
    `Issued At: ${p.issuedAt.toISOString()}`,
    `Expiration Time: ${expires.toISOString()}`,
  ].join("\n");
}

/** Signature may be base58 (Phantom's default when encoded) or base64. */
export function decodeSignature(sig: string): Uint8Array | null {
  try {
    const b58 = bs58.decode(sig);
    if (b58.length === 64) return b58;
  } catch {
    /* not base58 */
  }
  const b64 = Buffer.from(sig, "base64");
  return b64.length === 64 ? new Uint8Array(b64) : null;
}

export function verifySignature(message: string, signature: string, address: string): boolean {
  if (!isSolanaAddress(address)) return false;
  const sig = decodeSignature(signature);
  if (!sig) return false;
  return nacl.sign.detached.verify(new TextEncoder().encode(message), sig, bs58.decode(address));
}
