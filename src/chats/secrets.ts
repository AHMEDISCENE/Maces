/**
 * Wallet secrets never get stored. Trading bots show a wallet's private key on request ("Export
 * private key") and delete it a minute later in Telegram; Maces would otherwise keep a copy. Each
 * secret is swapped for a note before the message reaches the database. The rest of the message stays.
 */
export type App = "telegram" | "whatsapp";
const APP_NAME: Record<App, string> = { telegram: "Telegram", whatsapp: "WhatsApp" };
export const hiddenKey = (app: App = "telegram") => `[private key hidden by Maces, open ${APP_NAME[app]} to see it]`;
export const hiddenSeed = (app: App = "telegram") => `[secret phrase hidden by Maces, open ${APP_NAME[app]} to see it]`;
export const HIDDEN = hiddenKey();
export const HIDDEN_SEED = hiddenSeed();

const B58 = "1-9A-HJ-NP-Za-km-z";
// A Solana private key: 64 bytes in base58, 85 to 88 characters. Same length as a transaction
// signature, but those come inside links (solscan.io/tx/...), so a run after / or = is left alone.
const SOL_KEY = new RegExp(`(?<![${B58}/=])[${B58}]{80,90}(?![${B58}])`, "g");
// The same key as a list of 64 numbers, the form Solana's own tools save it in.
const BYTE_KEY = /\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/g;
// An Ethereum-style key: 64 hex characters. Transaction hashes look the same, so only when the message talks about a key.
const HEX_KEY = /(?<![0-9a-fA-Fx])(?:0x)?[0-9a-fA-F]{64}(?![0-9a-fA-F])/g;
const TALKS_KEY = /private\s*key|secret|export|\bpk\b/i;
// A 12 to 24 word recovery phrase, plain or numbered, when the message says it is one.
const TALKS_SEED = /seed|recovery|mnemonic|secret\s*phrase|passphrase/i;
const SEED = /(?:(?:\b\d{1,2}[.)]\s*)?\b[a-z]{3,8}\b[ \t,]*\n?[ \t]*){12,24}/g;

/** `app` is where the message came from, so the note points to the right app. */
export function hideSecrets(body: string, app: App = "telegram"): string {
  const HIDDEN = hiddenKey(app), HIDDEN_SEED = hiddenSeed(app);
  if (body.length < 60 && !TALKS_SEED.test(body)) return body;
  let out = body.replace(SOL_KEY, HIDDEN).replace(BYTE_KEY, HIDDEN);
  if (TALKS_KEY.test(out)) out = out.replace(HEX_KEY, HIDDEN);
  if (TALKS_SEED.test(out)) out = out.replace(SEED, (m) => (m.trim().split(/[\s,]+/).filter((w) => /^[a-z]+$/.test(w)).length >= 12 ? HIDDEN_SEED + " " : m));
  return out;
}
