import { randomBytes } from "node:crypto";
import bs58 from "bs58";
import nacl from "tweetnacl";

/**
 * Sign in from a phone browser (Chrome, Safari) with the Phantom or Solflare app, then come back.
 * Phones have no wallet extensions, so the browser hands over to the wallet app with a link, and the
 * wallet app returns with a link. Both wallets speak the same protocol: an encrypted connect, then
 * an encrypted signMessage. The server holds the short-lived key for each attempt, so the browser
 * needs no crypto code. Docs: Phantom "Deeplinks" (docs.phantom.com) and Solflare "Deeplinks".
 */

export const MOBILE_WALLETS = {
  phantom: { name: "Phantom", base: "https://phantom.com/ul/v1", keyParam: "phantom_encryption_public_key" },
  solflare: { name: "Solflare", base: "https://solflare.com/ul/v1", keyParam: "solflare_encryption_public_key" },
} as const;
export type MobileWallet = keyof typeof MOBILE_WALLETS;
export const isMobileWallet = (w: unknown): w is MobileWallet => typeof w === "string" && Object.hasOwn(MOBILE_WALLETS, w);

export const HANDSHAKE_TTL_MS = 15 * 60_000;

export interface Handshake {
  id: string;
  secretKey: Uint8Array;
  publicKey: Uint8Array;
  created: number;
  wallet?: MobileWallet;
  shared?: Uint8Array;
  address?: string;
  authNonce?: string;
  signExpiresAt?: number;
  signUrl?: string;
  /** The signed-in browser that started this, if any. Only that same browser can finish it. */
  session?: string;
  /** That browser had confirmed a wallet just before, so it may add a new one when it comes back. */
  confirmed?: boolean;
}

/** Attempts in flight, kept in memory: each lasts 15 minutes at most and is used once. */
export class Handshakes {
  private all = new Map<string, Handshake>();
  constructor(private max = 5000) {}
  create(): Handshake {
    this.sweep();
    if (this.all.size >= this.max) this.all.delete(this.all.keys().next().value!);
    const kp = nacl.box.keyPair();
    const h: Handshake = { id: bs58.encode(randomBytes(18)), secretKey: kp.secretKey, publicKey: kp.publicKey, created: Date.now() };
    this.all.set(h.id, h);
    return h;
  }
  get(id: unknown): Handshake | null {
    if (typeof id !== "string") return null;
    const h = this.all.get(id);
    if (!h || Date.now() - h.created > HANDSHAKE_TTL_MS) { if (h) this.all.delete(id); return null; }
    return h;
  }
  drop(id: string) { this.all.delete(id); }
  private sweep() { const now = Date.now(); for (const [k, h] of this.all) if (now - h.created > HANDSHAKE_TTL_MS) this.all.delete(k); }
}

export function connectUrl(h: Handshake, wallet: MobileWallet, origin: string): string {
  const q = new URLSearchParams({
    app_url: origin,
    dapp_encryption_public_key: bs58.encode(h.publicKey),
    redirect_link: `${origin}/api/auth/mobile/connected?h=${h.id}&w=${wallet}`,
    cluster: "mainnet-beta",
  });
  return `${MOBILE_WALLETS[wallet].base}/connect?${q}`;
}

/** Opens what the wallet sent back. Null when it does not decrypt: wrong key, or tampered with. */
export function openReply(shared: Uint8Array, nonce: unknown, data: unknown): Record<string, unknown> | null {
  if (typeof nonce !== "string" || typeof data !== "string") return null;
  try {
    const plain = nacl.box.open.after(bs58.decode(data), bs58.decode(nonce), shared);
    if (!plain) return null;
    const v = JSON.parse(new TextDecoder().decode(plain));
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/** Step 1 back from the wallet: work out the shared key, then read the account and the wallet's session. */
export function readConnect(h: Handshake, wallet: MobileWallet, q: Record<string, unknown>): { shared: Uint8Array; address: string; session: string } | null {
  const pub = q[MOBILE_WALLETS[wallet].keyParam];
  if (typeof pub !== "string") return null;
  let shared: Uint8Array;
  try { shared = nacl.box.before(bs58.decode(pub), h.secretKey); } catch { return null; }
  const v = openReply(shared, q.nonce, q.data);
  if (!v || typeof v.public_key !== "string" || typeof v.session !== "string") return null;
  return { shared, address: v.public_key, session: v.session };
}

/** Step 2: ask the wallet to sign the Maces sign-in message, and come back to /signed. */
export function signMessageUrl(h: Handshake, wallet: MobileWallet, origin: string, session: string, message: string): string {
  const nonce = nacl.randomBytes(24);
  const payload = JSON.stringify({ message: bs58.encode(new TextEncoder().encode(message)), session, display: "utf8" });
  const sealed = nacl.box.after(new TextEncoder().encode(payload), nonce, h.shared!);
  const q = new URLSearchParams({
    dapp_encryption_public_key: bs58.encode(h.publicKey),
    nonce: bs58.encode(nonce),
    redirect_link: `${origin}/api/auth/mobile/signed?h=${h.id}`,
    payload: bs58.encode(sealed),
  });
  return `${MOBILE_WALLETS[wallet].base}/signMessage?${q}`;
}

/** A wallet's error, in plain words. 4001 is "the user said no". */
export function walletError(code: unknown): string {
  return String(code) === "4001" ? "You cancelled in the wallet. Try again when you're ready." : "The wallet couldn't finish. Try again.";
}
