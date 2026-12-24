import type { PricedNet } from "./sources.js";
export const SUI_ADDRESS = /^0x[0-9a-f]{64}$/;
export type NftRef = { network: PricedNet; key: string } | { mint: string } | { slug: string };
const NAME = "[A-Za-z0-9][\\w.-]{0,119}", MINT = "[1-9A-HJ-NP-Za-km-z]{32,44}", at = (re: string) => new RegExp(re, "i");
/** The first marketplace link in a message, read as text. Nothing from a chat is ever opened. */
export function nftLink(body: string | null | undefined): NftRef | null {
  for (const m of String(body ?? "").slice(0, 4000).matchAll(/(?:https?:\/\/)?(?:www\.)?((?:magiceden\.(?:io|us)|opensea\.io|tensor\.trade)\/[^\s<>"')\]]{1,300})/gi)) {
    const i = m[1]!.indexOf("/"), host = m[1]!.slice(0, i).toLowerCase(), path = decode(m[1]!.slice(i)).split(/[?#]/)[0]!.replace(/[.,!/]+$/, "");
    if (m.index && /[\w.@-]/.test(String(body)[m.index - 1]!)) continue; // evil-opensea.io
    let g: RegExpExecArray | null;
    if (host.startsWith("magiceden")) {
      if ((g = at(`^(?:/en)?/item-details/(?:solana/)?(${MINT})$`).exec(path))) return { mint: g[1]! };
      if ((g = at(`^(?:/en)?/(?:marketplace|collections/solana)/(${NAME})$`).exec(path))) return { network: "solana", key: g[1]! };
      if ((g = at("^(?:/en)?/(?:collections|item-details)/(ethereum|base)/(0x[0-9a-f]{40})(?:/\\d+)?$").exec(path))) return { network: g[1]!.toLowerCase() as PricedNet, key: g[2]!.toLowerCase() };
    } else if (host === "opensea.io") {
      if ((g = at(`^/(?:[a-z]{2}/)?collection/([a-z0-9][a-z0-9-]{0,119})(?:/\\w+)?$`).exec(path))) return { slug: g[1]!.toLowerCase() };
      if ((g = at("^/(?:[a-z]{2}/)?(?:assets|item)/(ethereum|base)/(0x[0-9a-f]{40})(?:/\\d+)?$").exec(path))) return { network: g[1]!.toLowerCase() as PricedNet, key: g[2]!.toLowerCase() };
      if ((g = at(`^/(?:[a-z]{2}/)?(?:assets|item)/solana/(${MINT})$`).exec(path))) return { mint: g[1]! };
    } else {
      if ((g = at(`^/item/(${MINT})$`).exec(path))) return { mint: g[1]! };
      if ((g = at(`^/trade/(${NAME})$`).exec(path))) return { network: "solana", key: g[1]! };
    }
  }
  return null;
}
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
