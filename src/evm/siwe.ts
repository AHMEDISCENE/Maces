import { secp256k1 } from "@noble/curves/secp256k1";
import { hexToBytes } from "@noble/hashes/utils";
import { NONCE_TTL_MS } from "../auth/siws.js";
import { checksum, keccakHex } from "./chain.js";

/**
 * The standard allows only plain characters in the sentence, and Phantom refuses to show anything else
 * ("invalid formatting"). Accents are written without them, and what is left over is dropped.
 */
export const plain = (s: string) => s.normalize("NFKD").replace(/…/g, "...").replace(/[^A-Za-z0-9 :/?#[\]@!$&'()*+,;=\-._~]/g, "").replace(/ {2,}/g, " ").trim();

/** Sign-In With Ethereum (EIP-4361): the same idea as the Solana sign-in, in the wording these wallets recognise. */
export function buildEvmMessage(p: { domain: string; origin: string; address: string; nonce: string; issuedAt: Date; statement?: string }): string {
  return [
    `${p.domain} wants you to sign in with your Ethereum account:`,
    checksum(p.address),
    "",
    plain(p.statement ?? "Prove this wallet is yours to Maces. This is not a transaction, costs no fees and can't move money."),
    "",
    `URI: ${p.origin}`,
    "Version: 1",
    "Chain ID: 1",
    `Nonce: ${p.nonce}`,
    `Issued At: ${p.issuedAt.toISOString()}`,
    `Expiration Time: ${new Date(p.issuedAt.getTime() + NONCE_TTL_MS).toISOString()}`,
  ].join("\n");
}

/** Which address signed this text (personal_sign), or null when the signature is not a valid one. */
export function signerOf(message: string, signature: string): string | null {
  if (!/^0x[0-9a-f]{130}$/i.test(signature)) return null;
  try {
    const text = new TextEncoder().encode(message), head = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${text.length}`);
    const all = new Uint8Array(head.length + text.length);
    all.set(head); all.set(text, head.length);
    const v = parseInt(signature.slice(130), 16), bit = v >= 27 ? v - 27 : v;
    if (bit !== 0 && bit !== 1) return null;
    const point = secp256k1.Signature.fromCompact(signature.slice(2, 130)).addRecoveryBit(bit).recoverPublicKey(hexToBytes(keccakHex(all)));
    return "0x" + keccakHex(point.toRawBytes(false).slice(1)).slice(-40);
  } catch { return null; }
}
