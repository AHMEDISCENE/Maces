import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The Maces avatar packs, in the order the picker shows them. Files: src/web/avatars/<pack>-NN.webp */
export const AVATAR_PACKS = [
  { id: "bubblegum", name: "Bubblegum" },
  { id: "block-party", name: "Block Party" },
  { id: "colourblock", name: "Colourblock" },
  { id: "original-circle", name: "Original Circle" },
  { id: "soft-signal", name: "Soft Signal" },
] as const;

export const avatarDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "web", "avatars");

/** Every avatar id, e.g. "bubblegum-03", read once from disk. */
export const AVATAR_IDS: ReadonlySet<string> = new Set(
  readdirSync(avatarDir).filter((f) => f.endsWith(".webp")).map((f) => f.slice(0, -5)),
);

/** An NFT someone set as their picture (nft_pictures). */
export const NFT_PICTURE = /^nft-[\w-]{22}$/;

/** Picture order: the Maces avatar the person picked, then their WhatsApp picture, then none (the app's default). */
export function picFor(avatar: string | null | undefined, jid: string | null | undefined): string | null {
  if (avatar && NFT_PICTURE.test(avatar)) return `/assets/av/${avatar}.jpg`;
  if (avatar && AVATAR_IDS.has(avatar)) return `/assets/av/${avatar}.webp`;
  if (jid) return `/api/wa-pic/${encodeURIComponent(jid)}`;
  return null;
}
