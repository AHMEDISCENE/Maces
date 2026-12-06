/**
 * GIF search through Giphy. The key stays on the server; the browser only gets picture links,
 * and only links on Giphy's own media servers are passed on.
 */
export interface Gif {
  id: string;
  title: string;
  /** Small animated preview for the picker. */
  preview: string;
  width: number;
  height: number;
  /** The MP4 WhatsApp gets when the GIF is sent. */
  mp4: string | null;
  mp4Size: number;
}

const MEDIA = /^https:\/\/media[0-9]?\.giphy\.com\/[^\s"'<>]+$/;
export const isGiphyMedia = (u: unknown): u is string => typeof u === "string" && MEDIA.test(u);

function toGif(g: any): Gif | null {
  const im = g?.images ?? {};
  const prev = im.fixed_width?.webp || im.fixed_width?.url;
  if (typeof g?.id !== "string" || !/^[A-Za-z0-9]{4,40}$/.test(g.id) || !isGiphyMedia(prev)) return null;
  // The smaller fixed-height MP4 when there is one, else the original.
  const pick = [im.fixed_height, im.original].find((x) => isGiphyMedia(x?.mp4));
  return {
    id: g.id, title: String(g.title ?? "").slice(0, 80), preview: prev,
    width: Number(im.fixed_width?.width) || 200, height: Number(im.fixed_width?.height) || 200,
    mp4: pick ? pick.mp4 : null, mp4Size: Number(pick?.mp4_size) || 0,
  };
}

export class Giphy {
  private cache = new Map<string, { at: number; gifs: Gif[] }>();
  constructor(private opts: { apiKey: string; fetchImpl?: typeof fetch; baseUrl?: string }) {}
  private get f() { return this.opts.fetchImpl ?? fetch; }
  private get base() { return this.opts.baseUrl ?? "https://api.giphy.com/v1"; }

  private async get(path: string, q: Record<string, string>): Promise<any> {
    const u = new URL(this.base + path);
    for (const [k, v] of Object.entries({ ...q, api_key: this.opts.apiKey })) u.searchParams.set(k, v);
    const r = await this.f(u, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`Giphy answered ${r.status}`);
    return r.json();
  }

  /** Search, or what is trending when the search is empty. Each result is kept 10 minutes. */
  async search(query: string): Promise<Gif[]> {
    const q = query.trim().toLowerCase().slice(0, 50);
    const hit = this.cache.get(q);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.gifs;
    const body = q
      ? await this.get("/gifs/search", { q, limit: "24", rating: "pg-13", lang: "en" })
      : await this.get("/gifs/trending", { limit: "24", rating: "pg-13" });
    const gifs = (Array.isArray(body?.data) ? body.data : []).map(toGif).filter((g: Gif | null): g is Gif => !!g);
    if (this.cache.size > 300) this.cache.clear();
    this.cache.set(q, { at: Date.now(), gifs });
    return gifs;
  }

  /** One GIF by id, read fresh from Giphy (never from a link the browser sent). */
  async byId(id: string): Promise<Gif | null> {
    if (!/^[A-Za-z0-9]{4,40}$/.test(id)) return null;
    const body = await this.get(`/gifs/${id}`, {});
    return toGif(body?.data);
  }
}
