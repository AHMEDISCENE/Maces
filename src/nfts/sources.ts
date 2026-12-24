import { cleanTokenText } from "../risk/rules.js";
import { SUI_ADDRESS } from "./links.js";

/**
 * Where NFT facts come from. Magic Eden (Solana) needs no key. OpenSea (Ethereum, Base, and lists) and Helius
 * (what a Solana wallet holds) use the owner's keys. CoinGecko's public endpoints are the spare. Sui is read
 * from the chain, which knows who owns what but not what it sells for. Any one of them can be missing.
 */
export const NFT_NETS = ["solana", "ethereum", "base", "sui"] as const;
export type NftNet = (typeof NFT_NETS)[number];
export type PricedNet = Exclude<NftNet, "sui">;
export interface Collection {
  network: PricedNet; key: string; slug: string | null; name: string; about: string | null; image: string | null; art: string[]; verified: boolean | null; coin: string;
  floor: number | null; floorUsd: number | null; volume24h: number | null; /** A normal day's volume, from the last week. */ usual24h: number | null; change24h: number | null;
  owners: number | null; supply: number | null; listed: number | null; topHolder: number | null; born: Date | null; url: string; source: string;
}
export interface Piece {
  id: string; network: NftNet; wallet: string; name: string; image: string | null; /** Collection as the source names it. */ group: string | null; groupName: string | null; known: boolean;
  kind: string; quantity: number; /** Why Maces can't send it, if it can't. */ stuck: string | null; spam: boolean;
}
export class NftError extends Error { constructor(message: string, readonly status = 502) { super(message); } }

const n = (v: unknown): number | null => { const x = typeof v === "string" && v.trim() ? Number(v) : typeof v === "number" ? v : NaN; return Number.isFinite(x) && x >= 0 ? x : null; };
const whole = (v: unknown) => { const x = n(v); return x == null || x > 2_000_000_000 ? null : Math.round(x); };
const text = (v: unknown, max = 80) => cleanTokenText(typeof v === "string" ? v : null, max) || null;
const same = (a: string | null, b: string | null) => !!a && !!b && a.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") === b.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const SPAM = /https?:|www\.|\.(com|io|xyz|net|org|app|fun|gg|top|site|live|pro|claims?)\b|\b(claim|reward|airdrop|voucher|visit|redeem|giveaway|free mint|bonus)\b|[$]\s?\d/i;
export const looksLikeSpam = (...t: (string | null | undefined)[]) => t.some((x) => !!x && SPAM.test(x));

type Host = "me" | "os" | "cg" | "das" | "sui";
const HOSTS: Record<Host, { name: string; gap: number; wait: number }> = {
  me: { name: "Magic Eden", gap: 600, wait: 9000 }, os: { name: "OpenSea", gap: 300, wait: 12_000 }, cg: { name: "CoinGecko", gap: 2600, wait: 16_000 }, das: { name: "Helius", gap: 550, wait: 8000 }, sui: { name: "Sui", gap: 150, wait: 8000 },
};
const OS = "https://api.opensea.io/api/v2", ME = "https://api-mainnet.magiceden.dev/v2", CG = "https://api.coingecko.com/api/v3", SUI = "https://graphql.mainnet.sui.io/graphql";
const MIN = 60_000, HOUR = 60 * MIN;

export class NftSources {
  private readonly next: Record<Host, number> = { me: 0, os: 0, cg: 0, das: 0, sui: 0 };
  private readonly kept = new Map<string, { at: number; ttl: number; v: Promise<any> }>();
  private osOff = 0;
  constructor(private readonly o: { opensea?: string; helius?: string; coinUsd?: (coin: string) => Promise<number | null>; fetchImpl?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<unknown> } = {}) {}
  private get now() { return (this.o.now ?? Date.now)(); }
  /** For the health page: whether OpenSea takes the key, never the key. */
  get keyState() { return !this.o.opensea ? "missing" : this.osOff > this.now ? "refused" : "on"; }
  get keys() { return { opensea: !!this.o.opensea && this.osOff < this.now, helius: !!this.o.helius }; }

  /** One polite line per source, a time limit, and the same question asked once. A 404 is an answer: null. */
  private ask(host: Host, url: string, ttl: number, init: RequestInit = {}): Promise<any> {
    const id = host + url + (init.body ?? ""), had = this.kept.get(id);
    if (had && this.now - had.at < had.ttl) return had.v;
    const v = this.fetch(host, url, init);
    this.kept.set(id, { at: this.now, ttl, v });
    v.catch(() => { if (this.kept.get(id)?.v === v) this.kept.delete(id); });
    if (this.kept.size > 1500) for (const [k, x] of this.kept) if (this.now - x.at > x.ttl) this.kept.delete(k);
    return v;
  }
  private async fetch(host: Host, url: string, init: RequestInit): Promise<any> {
    const h = HOSTS[host], at = Math.max(this.now, this.next[host]), wait = at - this.now, busy = () => new NftError(`${h.name} is busy. Try again in a moment.`, 503);
    if (wait > h.wait) throw busy();
    this.next[host] = at + h.gap;
    if (wait > 0) await (this.o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(wait);
    let res: Response;
    try { res = await (this.o.fetchImpl ?? fetch)(url, { ...init, redirect: "error", headers: { accept: "application/json", ...init.headers }, signal: AbortSignal.timeout(9000) }); }
    catch { throw new NftError(`${h.name} isn't answering right now`); }
    if (res.status === 404 || (host === "os" && res.status === 400)) return null;
    if (res.status === 429) { this.next[host] = Math.max(this.next[host], this.now + (host === "me" ? 5000 : 10_000)); throw busy(); }
    // A key that ended must not take the rest down with it: go without for a while.
    if (host === "os" && (res.status === 401 || res.status === 403)) { if (this.o.opensea) this.osOff = this.now + 10 * MIN; throw new NftError("OpenSea refused the key", 503); }
    if (!res.ok) throw new NftError(`${h.name} isn't answering right now`);
    return res.json().catch(() => { throw new NftError(`${h.name} sent something Maces can't read`); });
  }
  private os(path: string, ttl: number) { if (!this.keys.opensea) return Promise.reject(new NftError("OpenSea is off on this server", 503)); return this.ask("os", OS + path, ttl, { headers: { "x-api-key": this.o.opensea! } }); }
  private me(path: string, ttl: number) { return this.ask("me", ME + path, ttl); }
  private cg(path: string, ttl: number) { return this.ask("cg", CG + path, ttl); }

  // ---- One collection ----
  /** `ref` is a Magic Eden name on Solana, a contract on Ethereum and Base, or "os:name" / "cg:name". */
  async collection(network: PricedNet, ref: string): Promise<Collection | null> {
    if (ref.startsWith("cg:")) return this.fromCg(network, await this.cg(`/nfts/${encodeURIComponent(ref.slice(3))}`, 10 * MIN));
    if (ref.startsWith("os:")) return this.fromOs(network, ref.slice(3));
    return network === "solana" ? this.fromMe(ref) : this.fromContract(network, ref);
  }
  private async fromContract(network: PricedNet, address: string): Promise<Collection | null> {
    let failed: unknown;
    if (this.keys.opensea) try {
      const c = await this.os(`/chain/${network}/contract/${address}`, 24 * HOUR), got = c?.collection ? await this.fromOs(network, String(c.collection)) : null;
      if (got) return { ...got, key: address };
    } catch (e) { failed = e; }
    const d = await this.cg(`/nfts/${network}/contract/${address}`, 10 * MIN).catch((e) => { throw failed ?? e; }), got = this.fromCg(network, d);
    if (!got && failed) throw failed;
    return got && { ...got, key: address };
  }
  private async fromOs(network: PricedNet, slug: string): Promise<Collection | null> {
    const s = encodeURIComponent(slug), [c, stats] = await Promise.all([this.os(`/collections/${s}`, HOUR), this.os(`/collections/${s}/stats`, 5 * MIN)]);
    const name = text(c?.name), here = (Array.isArray(c?.contracts) ? c.contracts : []).filter((x: any) => x?.chain === network);
    if (!c || !name || c.is_disabled || c.is_nsfw || !here.length) return null;
    const soft = <T>(p: Promise<T>) => p.catch(() => null), [floors, pieces, holders] = await Promise.all([soft(this.os(`/collections/${s}/floor_prices?timeframe=one_day`, 15 * MIN)), soft(this.os(`/collection/${s}/nfts?limit=6`, 24 * HOUR)), soft(this.os(`/collections/${s}/holders?limit=1`, 6 * HOUR))]);
    const day = (k: string) => (stats?.intervals ?? []).find((x: any) => x?.interval === k), floor = n(stats?.total?.floor_price) || null, coin = text(stats?.total?.floor_price_symbol, 12) || text(c.pricing_currencies?.listing_currency?.symbol, 12) || (network === "solana" ? "SOL" : "ETH");
    const pts = this.points(floors), first = pts[0]?.v, usd = n(c.pricing_currencies?.listing_currency?.usd_price), born = new Date(c.created_date ?? NaN), week = n(day("seven_day")?.volume ?? day("seven_days")?.volume);
    // An address can cover one collection (its key) or be shared by many (then the name is the key).
    const address = network !== "solana" && here.length === 1 && c.contracts.length === 1 ? String(here[0].address).toLowerCase() : null;
    return { network, key: address && /^0x[0-9a-f]{40}$/.test(address) ? address : "os:" + slug, slug, name, about: text(c.description, 400), image: str(c.image_url), art: (pieces?.nfts ?? []).map((x: any) => str(x?.display_image_url ?? x?.image_url)).filter(Boolean).slice(0, 5),
      verified: c.safelist_status === "verified" || c.safelist_status === "approved", coin, floor, floorUsd: floor != null && usd != null && coin === c.pricing_currencies?.listing_currency?.symbol ? floor * usd : await this.usd(floor, coin),
      volume24h: n(day("one_day")?.volume), usual24h: week == null ? null : week / 7, change24h: first && floor && pts.length > 1 ? (floor / first - 1) * 100 : null, owners: whole(stats?.total?.num_owners), supply: whole(c.unique_item_count ?? c.total_supply), listed: null,
      topHolder: share(holders?.holders?.[0], whole(c.unique_item_count ?? c.total_supply)), born: isNaN(born.getTime()) ? null : born, url: `https://opensea.io/collection/${s}`, source: "OpenSea" };
  }
  /** An OpenSea link names a collection but not its chain. */
  async bySlug(slug: string): Promise<Collection | null> {
    const c = await this.os(`/collections/${encodeURIComponent(slug)}`, HOUR), chain = (["ethereum", "base", "solana"] as const).find((x) => (c?.contracts ?? []).some((k: any) => k?.chain === x));
    return chain ? this.fromOs(chain, slug) : null;
  }
  private points(d: any) { return (Array.isArray(d?.floor_prices) ? d.floor_prices : []).map((p: any) => ({ t: Number(p?.time) > 1e12 ? Number(p.time) / 1000 : Number(p?.time), v: n(p?.token_unit) })).filter((p: any) => Number.isFinite(p.t) && p.v).sort((a: any, b: any) => a.t - b.t) as { t: number; v: number }[]; }
  /** Floor history from the marketplace, or null when it has none for us. */
  async history(c: Pick<Collection, "slug">, span: "24h" | "7d" | "30d"): Promise<{ t: number; v: number }[] | null> {
    if (!c.slug || !this.keys.opensea) return null;
    const pts = this.points(await this.os(`/collections/${encodeURIComponent(c.slug)}/floor_prices?timeframe=${{ "24h": "one_day", "7d": "seven_days", "30d": "thirty_days" }[span]}`, 10 * MIN).catch(() => null));
    return pts.length > 1 ? pts : null;
  }
  private async fromMe(symbol: string): Promise<Collection | null> {
    const s = encodeURIComponent(symbol), info = await this.me(`/collections/${s}`, 6 * HOUR).catch(() => undefined), stats = await this.me(`/collections/${s}/stats`, 2 * MIN);
    const list = await this.me(`/collections/${s}/listings?offset=0&limit=5`, HOUR).catch(() => null), items = (Array.isArray(list) ? list : []).map((x: any) => x?.token ?? {});
    const name = text(info?.name) ?? text(items[0]?.collectionName);
    if (info === null || !stats || !name || info?.isFlagged) return null;
    const cg = await this.cgNamed("solana", name).catch(() => null), sol = n(stats.floorPrice), floor = sol ? sol / 1e9 : null, week = n(stats.volume7d);
    return { network: "solana", key: symbol, slug: null, name, about: text(info?.description, 400), image: str(info?.image) ?? cg?.image ?? str(items[0]?.image), art: (Array.isArray(list) ? list : []).map((x: any) => str(x?.token?.image ?? x?.extra?.img)).filter(Boolean).slice(0, 5) as string[],
      verified: typeof info?.isBadged === "boolean" ? info.isBadged : null, coin: "SOL", floor, floorUsd: await this.usd(floor, "SOL"), volume24h: cg?.volume24h ?? null, usual24h: week == null ? null : week / 1e9 / 7, change24h: cg?.change24h ?? null,
      owners: cg?.owners ?? null, supply: cg?.supply ?? null, listed: whole(stats.listedCount), topHolder: null, born: null, url: `https://magiceden.io/marketplace/${s}`, source: "Magic Eden" };
  }
  private fromCg(network: PricedNet, d: any): Collection | null {
    const name = text(d?.name), coin = text(d?.native_currency_symbol, 12)?.toUpperCase() ?? null;
    if (!name || !coin || d.asset_platform_id !== network) return null;
    const signed = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null), a = String(d.contract_address ?? "").toLowerCase();
    return { network, key: /^0x[0-9a-f]{40}$/.test(a) ? a : "cg:" + d.id, slug: null, name, about: null, image: str(d.image?.small_2x ?? d.image?.small), art: [], verified: null, coin, floor: n(d.floor_price?.native_currency) || null, floorUsd: n(d.floor_price?.usd) || null,
      volume24h: n(d.volume_24h?.native_currency), usual24h: null, change24h: signed(d.floor_price_24h_percentage_change?.native_currency), owners: whole(d.number_of_unique_addresses), supply: whole(d.total_supply), listed: null, topHolder: null, born: null,
      url: network === "solana" ? "https://www.coingecko.com/en/nft/" + encodeURIComponent(String(d.id)) : `https://opensea.io/assets/${network}/${a}`, source: "CoinGecko" };
  }
  private async cgNamed(network: PricedNet, name: string): Promise<Collection | null> {
    const hits = ((await this.cg("/search?query=" + encodeURIComponent(name), 24 * HOUR))?.nfts ?? []).filter((x: any) => same(text(x?.name), name)).slice(0, 2);
    for (const h of hits) { const c = this.fromCg(network, await this.cg(`/nfts/${encodeURIComponent(String(h.id))}`, 30 * MIN)); if (c) return c; }
    return null;
  }
  private async usd(v: number | null, coin: string): Promise<number | null> { const p = v == null ? null : await this.o.coinUsd?.(coin).catch(() => null); return p ? v! * p : null; }

  // ---- Lists ----
  /** Names to look up for Market: what is trading most today. */
  async top(network: PricedNet): Promise<string[]> {
    if (this.keys.opensea) {
      const d = await this.os(`/collections/trending?timeframe=one_day&chains=${network}&limit=15`, 30 * MIN).catch(() => null), refs = (d?.collections ?? []).filter((c: any) => c?.collection && !c.is_disabled && !c.is_nsfw).map((c: any) => "os:" + c.collection);
      if (refs.length) return refs;
    }
    const out: string[] = [];
    for (let page = 1; page <= 3 && out.length < 8; page++) for (const x of (await this.cg(`/nfts/list?order=h24_volume_usd_desc&per_page=250&page=${page}`, 3 * HOUR)) ?? []) if (x?.asset_platform_id === network && out.length < 8) out.push("cg:" + x.id);
    return out;
  }
  async search(q: string, nets: PricedNet[]): Promise<{ network: PricedNet; key: string; name: string; image: string | null }[]> {
    if (this.keys.opensea) {
      const got = await Promise.all(nets.map(async (network) => ((await this.os(`/search?query=${encodeURIComponent(q)}&chains=${network}&asset_types=collection&limit=8`, 10 * MIN).catch(() => null))?.results ?? [])
        .map((x: any) => x?.collection).filter((c: any) => c?.collection && !c.is_disabled && !c.is_nsfw && text(c.name)).map((c: any) => ({ network, key: "os:" + c.collection, name: text(c.name)!, image: str(c.image_url) }))));
      if (got.some((g) => g.length)) return got.flat();
    }
    const hits = ((await this.cg("/search?query=" + encodeURIComponent(q), HOUR).catch(() => null))?.nfts ?? []).slice(0, 4);
    const all = await Promise.all(hits.map((h: any) => this.cg(`/nfts/${encodeURIComponent(String(h.id))}`, HOUR).catch(() => null)));
    return all.flatMap((d) => { const c = d && nets.includes(d.asset_platform_id) ? this.fromCg(d.asset_platform_id, d) : null; return c ? [{ network: c.network, key: c.key, name: c.name, image: c.image }] : []; });
  }

  // ---- What a wallet holds ----
  async wallet(network: NftNet, address: string): Promise<{ pieces: Piece[]; more: boolean }> {
    return network === "solana" ? this.solana(address) : network === "sui" ? this.sui(address) : this.evm(network, address);
  }
  private das(method: string, params: object, ttl: number) {
    if (!this.o.helius) return Promise.reject(new NftError("Helius is off on this server", 503));
    return this.ask("das", `https://mainnet.helius-rpc.com/?api-key=${this.o.helius}`, ttl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: "maces", method, params }) }).then((r) => { if (r?.error) throw new NftError("Helius couldn't read that wallet"); return r?.result; });
  }
  private async solana(address: string) {
    const r = await this.das("getAssetsByOwner", { ownerAddress: address, page: 1, limit: 1000, options: { showCollectionMetadata: true, showFungible: false, showUnverifiedCollections: true } }, MIN), items: any[] = r?.items ?? [];
    return { pieces: items.flatMap((x) => this.das1(x, address) ?? []), more: items.length >= 1000 };
  }
  private das1(x: any, wallet: string): Piece | null {
    if (!x?.id || x.burnt || /fungible/i.test(String(x.interface)) && x.interface !== "ProgrammableNFT") return null;
    const m = x.content?.metadata ?? {}, g = (x.grouping ?? []).find((y: any) => y?.group_key === "collection"), known = !!g && g.verified !== false, file = (x.content?.files ?? []).find((f: any) => /^image\//.test(f?.mime ?? "") && f.cdn_uri), name = text(m.name) ?? "Unnamed NFT", groupName = text(g?.collection_metadata?.name);
    const stuck = x.compression?.compressed ? "This is a compressed NFT. Send it from your wallet app for now." : x.ownership?.frozen && x.interface !== "ProgrammableNFT" ? "It's locked, for example staked or listed for sale. Unlock it first." : null;
    return { id: x.id, network: "solana", wallet, name, image: str(file?.cdn_uri) ?? str(x.content?.links?.image), group: g?.group_value ?? null, groupName, known, kind: String(x.interface ?? ""), quantity: 1, stuck, spam: looksLikeSpam(name, groupName, text(m.symbol)) || (!!x.compression?.compressed && !known) };
  }
  private async evm(network: "ethereum" | "base", address: string) {
    const d = await this.os(`/chain/${network}/account/${address}/nfts?limit=100`, MIN);
    return { more: !!d?.next, pieces: (d?.nfts ?? []).flatMap((x: any): Piece[] => {
      const contract = String(x?.contract ?? "").toLowerCase(), id = String(x?.identifier ?? "");
      if (!/^0x[0-9a-f]{40}$/.test(contract) || !/^\d{1,78}$/.test(id) || x.is_disabled || x.is_nsfw) return [];
      const kind = String(x.token_standard ?? "").toLowerCase(), name = text(x.name) ?? "#" + (id.length > 12 ? id.slice(0, 6) + "…" : id);
      return [{ id: contract + ":" + id, network, wallet: address, name, image: str(x.display_image_url ?? x.image_url), group: x.collection ? "os:" + x.collection : contract, groupName: null, known: true, kind, quantity: whole(x.quantity) ?? 1,
        stuck: kind === "erc721" || kind === "erc1155" ? null : "Maces can't send this kind yet. Use your wallet app.", spam: looksLikeSpam(name) }];
    }) };
  }
  private async sui(address: string) {
    const pieces: Piece[] = []; let after: string | null = null, more = false;
    for (let i = 0; i < 4; i++) {
      const r: any = await this.suiAsk(`query($a:SuiAddress!,$c:String){address(address:$a){objects(first:50,after:$c){pageInfo{hasNextPage endCursor} nodes{address hasPublicTransfer contents{type{repr} display{output}}}}}}`, { a: address, c: after }, MIN), page: any = r?.address?.objects;
      for (const o of page?.nodes ?? []) {
        const type = String(o?.contents?.type?.repr ?? ""), show = o?.contents?.display?.output, image = str(show?.image_url ?? show?.img_url ?? show?.image);
        // Coins, and the keys and caps apps leave in wallets, have no picture to show.
        if (!SUI_ADDRESS.test(String(o?.address)) || /^0x0*2::coin::/.test(type) || !show || typeof show !== "object" || !image) continue;
        const name = text(show.name) ?? "Unnamed NFT", groupName = text(show.collection_name ?? show.collection) ?? text(type.split("<")[0]!.split("::").at(-1));
        pieces.push({ id: o.address, network: "sui", wallet: address, name, image, group: type.slice(0, 300), groupName, known: true, kind: "sui", quantity: 1, stuck: o.hasPublicTransfer ? null : "Its maker doesn't allow plain transfers. Use the app it came from.", spam: looksLikeSpam(name, groupName, text(show.description, 200)) });
      }
      more = !!page?.pageInfo?.hasNextPage; after = page?.pageInfo?.endCursor ?? null;
      if (!more) break;
    }
    return { pieces, more };
  }
  async suiAsk(query: string, variables: object, ttl = 0): Promise<any> {
    const r = await this.ask("sui", SUI, ttl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query, variables }) });
    if (r?.errors?.length && !r.data) throw new NftError("Sui couldn't answer that");
    return r?.data;
  }
  /** The Magic Eden name of the collection a Solana NFT is in. */
  async meOf(mint: string): Promise<string | null> { const t = await this.me(`/tokens/${encodeURIComponent(mint)}`, 24 * HOUR); return typeof t?.collection === "string" && /^[\w.-]{1,120}$/.test(t.collection) ? t.collection : null; }
  /** The best offer someone has made on this one, in its own coin. */
  async offer(p: Pick<Piece, "network" | "id" | "group">): Promise<{ price: number; coin: string } | null> {
    if (p.network === "sui") return null;
    if (p.network === "solana") { const l = await this.me(`/tokens/${encodeURIComponent(p.id)}/offers_received?offset=0&limit=20`, 2 * MIN), best = Math.max(0, ...(Array.isArray(l) ? l : []).map((x: any) => n(x?.price) ?? 0)); return best ? { price: best, coin: "SOL" } : null; }
    if (!p.group?.startsWith("os:")) return null;
    const d = await this.os(`/offers/collection/${encodeURIComponent(p.group.slice(3))}/nfts/${p.id.split(":")[1]}/best`, 2 * MIN), x = d?.price_per_item ?? d?.price, v = n(x?.value), dec = n(x?.decimals);
    return v && dec != null && dec <= 36 ? { price: v / 10 ** dec, coin: text(x.currency, 12) ?? "WETH" } : null;
  }
  forget(address: string) { for (const k of this.kept.keys()) if (k.includes(address)) this.kept.delete(k); }
}
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 5 && v.length < 1500 ? v : null);
const share = (h: any, supply: number | null) => { const q = whole(h?.quantity); return q != null && supply ? (q / supply) * 100 : null; };
