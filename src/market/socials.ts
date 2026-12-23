import { Connection, PublicKey } from "@solana/web3.js";
import { getHandleAndRegistryKey, getTwitterRegistry, getTwitterRegistryKey, getPrimaryDomain,
  InvalidReverseTwitterError, PrimaryDomainNotFoundError } from "@bonfida/spl-name-service";
import { isIP } from "node:net";
import type { Db } from "../db/pool.js";

type Link = { kind: "X" | "Telegram" | "Website"; label: string; url: string };
const reserved = /^(i|home|intent|share|joinchat|login|search|explore|settings|messages|compose|notifications|hashtag|proxy|addstickers|iv|socks|addlist|contact|privacy|tos|oauth|twitter|signup)$/i;

export function publicLink(kind: Link["kind"], raw: unknown): Link | null {
  if (typeof raw !== "string" || raw.length > 400 || /[\s\\\x00-\x1f]/.test(raw)) return null;
  let handle = raw.replace(/^@/, "");
  if (kind === "Website" || raw.includes("/")) {
    let u: URL;
    try { u = new URL(raw); } catch { return null; }
    if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
    const host = u.hostname.replace(/^www\./, "");
    if (kind === "Website") {
      if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(host) || isIP(host) || host.includes("xn--") ||
        /(^|\.)(localhost|internal|local|onion|test|t\.me|telegram\.me|x\.com|twitter\.com|bit\.ly|tinyurl\.com|t\.co)$/.test(host)) return null;
      if (!/^\/[a-z0-9._~/-]*$/i.test(u.pathname)) return null;
      const path = u.pathname.replace(/\/$/, "");
      return { kind, label: u.hostname + path, url: u.origin + path };
    }
    if (!(kind === "X" ? ["twitter.com","x.com"] : ["t.me","telegram.me"]).includes(host)) return null;
    handle = u.pathname.slice(1).replace(/\/$/, "");
  }
  if (reserved.test(handle) || !(kind === "X" ? /^[a-z0-9_]{1,15}$/i : /^[a-z][a-z0-9_]{4,31}$/i).test(handle)) return null;
  return { kind, label: "@" + handle, url: (kind === "X" ? "https://x.com/" : "https://t.me/") + handle.toLowerCase() };
}

type Metadata = { twitter_handle?: unknown; telegram_handle?: unknown; websites?: unknown; developer_address?: unknown };
export function projectLinks(data: Metadata) {
  const sites = Array.isArray(data.websites) ? data.websites.slice(0,3) : [];
  const links = [publicLink("X", data.twitter_handle), publicLink("Telegram", data.telegram_handle),
    ...sites.map(site => publicLink("Website",site))].filter((link): link is Link => !!link);
  return [...new Map(links.map(l => [l.url,l])).values()];
}

async function dexLinks(mint: string) {
  const result = await fetch("https://api.dexscreener.com/tokens/v1/solana/" + mint,
    { signal: AbortSignal.timeout(2500), redirect:"error" });
  if (!result.ok) throw Error("Unavailable");
  const pairs = await result.json();
  const info = pairs.find((p: any) => p?.chainId === "solana" && p.baseToken?.address === mint && p.info)?.info;
  return projectLinks({ twitter_handle: info?.socials?.find((s:any)=>s.type==="twitter")?.url,
    telegram_handle: info?.socials?.find((s:any)=>s.type==="telegram")?.url,
    websites: info?.websites?.map((w:any)=>w.url) });
}

export async function walletProfile(rpc: string, address: string) {
  const owner = new PublicKey(address);
  const conn = new Connection(rpc, { commitment:"confirmed", disableRetryOnRateLimit:true,
    fetch: (url, options) => fetch(url, { ...options, signal:AbortSignal.timeout(3000) }) });
  const [twitter, domain] = await Promise.allSettled([asyncHandle(), getPrimaryDomain(conn, owner)]);
  async function asyncHandle() {
    const [handle, key] = await getHandleAndRegistryKey(conn, owner);
    const link = publicLink("X", handle);
    if (!link || !key.equals(await getTwitterRegistryKey(handle))) return null;
    const record = await getTwitterRegistry(conn, handle);
    return record.owner.equals(owner) ? link : null;
  }
  return {
    x: twitter.status === "fulfilled" ? twitter.value : null,
    domain: domain.status === "fulfilled" && !domain.value.stale && /^[a-z0-9_-]+(\.[a-z0-9_-]+)?$/i.test(domain.value.reverse)
      ? domain.value.reverse + ".sol" : null,
    partial: (twitter.status === "rejected" && !(twitter.reason instanceof InvalidReverseTwitterError)) ||
      (domain.status === "rejected" && !(domain.reason instanceof PrimaryDomainNotFoundError)),
  };
}

type Snapshot = { mint: string; payload: Metadata };
export function sharedLinks(links: Link[], rows: Snapshot[], mint: string, developer: string | null) {
  const seen = new Set([mint]);
  const matches = [];
  for (const row of rows) {
    if (seen.has(row.mint) || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(row.mint)) continue;
    seen.add(row.mint);
    const overlap = projectLinks(row.payload).filter(x => links.some(l => l.url === x.url));
    if (!overlap.length) continue;
    const other = row.payload.developer_address;
    const distinct = typeof other === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(other) && developer && developer !== other;
    matches.push({ mint:row.mint, labels:overlap.map(l=>l.label), differentWallet:!!distinct });
    if (matches.length === 5) break;
  }
  return matches;
}

export async function socials(db: Db, rpc: string | undefined, mint: string, dev: string | null, info: Metadata | null) {
  const profile = dev && rpc ? walletProfile(rpc,dev).catch(()=>null) : null;
  const links = projectLinks(info ?? {});
  const extra = links.length ? [] : await dexLinks(mint).catch(()=>null);
  const project = links.length ? links : extra ?? [];
  const snapshots = project.length ? await db.query<Snapshot>(`
    SELECT token_address AS mint,
      jsonb_build_object('twitter_handle',payload->'twitter_handle','telegram_handle',payload->'telegram_handle',
        'websites',payload->'websites','developer_address',payload->'developer_address') AS payload
      FROM (SELECT DISTINCT ON(token_address) token_address, fetched_at, payload
      FROM risk_snapshots WHERE network='solana' AND token_address<>$1
      ORDER BY token_address,fetched_at DESC,id DESC) latest ORDER BY fetched_at DESC LIMIT 500`,[mint]).catch(()=>null) : null;
  return { developer:dev, profile:await profile, project, source: links.length ? "CoinGecko" : "DEX Screener",
    unavailable: extra === null, matches:sharedLinks(project,snapshots?.rows ?? [],mint,dev) };
}
