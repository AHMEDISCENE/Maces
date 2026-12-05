import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * AES-256-GCM for data at rest (WhatsApp login keys). Output: 12-byte IV, 16-byte tag, ciphertext.
 * The key is 32 bytes given as 64 hex characters (WA_SESSION_KEY). Losing the key only means users
 * scan the QR code again; leaking it, together with the database, would expose WhatsApp sessions.
 */
export class Sealer {
  private readonly key: Buffer;
  constructor(hexKey: string) {
    if (!/^[0-9a-fA-F]{64}$/.test(hexKey)) throw new Error("WA_SESSION_KEY must be 64 hex characters (32 bytes)");
    this.key = Buffer.from(hexKey, "hex");
  }
  seal(plain: string): Buffer {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]);
  }
  open(sealed: Buffer): string {
    const iv = sealed.subarray(0, 12);
    const tag = sealed.subarray(12, 28);
    const d = createDecipheriv("aes-256-gcm", this.key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(sealed.subarray(28)), d.final()]).toString("utf8");
  }
}
