import { cleanTokenText } from "../risk/rules.js";

/**
 * Polymarket's public information, free and without a key: markets, odds, history and answers. Only
 * reads, and never tells Polymarket who is asking. Buying lives apart, in trading.ts.
 */
export class PolyError extends Error { constructor(message: string, readonly status = 502) { super(message); } }

export const TOPICS = { crypto: ["Crypto", "21"], sports: ["Sports", "1"], politics: ["Politics", "2"], tech: ["Technology", "1401"], economics: ["Economics", "100328"], entertainment: ["Entertainment", "596"] } as const;
export type Topic = keyof typeof TOPICS;
export const TOPIC_KEYS = Object.keys(TOPICS) as [Topic, ...Topic[]];
/** A market often carries several of Polymarket's labels. The first of these it has is the one shown. */
const ORDER: Topic[] = ["sports", "crypto", "economics", "politics", "tech", "entertainment"];
const GAMES = "100639", GEOPOLITICS = "100265";
const MONEY = new Set(["finance", "business", "stocks", "equities"]);

/** open: odds are live. checking: over, or an answer was proposed. disputed: someone challenged it. split: 50/50. */
export type Status = "open" | "checking" | "disputed" | "decided" | "split";
export interface Choice {
  id: string; slug: string | null; question: string; /** Its name among several choices, like a date or a team. */ name: string | null;
  /** The two sides, normally Yes and No. Odds are always for the first. */
  a: string; b: string; odds: number; change24h: number | null; volumeUsd: number; ends: string | null; starts: string | null;
  status: Status; /** 1: side a was right. 0: side b. */ result: number | null; token: string; /** Side b's token, and the market's own id on the chain. Only needed to trade. */ tokenB?: string; condition?: string; /** Polymarket's own fee for buying: rate, and how sharply it falls away from 50/50. */ fee: { r: number; e: number } | null; rules: string;
}
export interface PolyEvent { id: string; slug: string; title: string; topic: Topic | null; volumeUsd: number; volume24hUsd: number; ends: string | null; created: string | null; /** Only one choice can win. */ exclusive: boolean; /** Matches only: when it starts, and the league. */ kickoff?: string | null; league?: string | null; choices: Choice[] }
export type Sort = "popular" | "new" | "ending";
export const SPANS = { "24h": [1, 900], "7d": [7, 3600], "30d": [30, 14_400], all: [450, 86_400] } as const;
export type Span = keyof typeof SPANS;

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, WINDOW = 14 * 86_400;
const num = (v: unknown) => { const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
const list = (v: unknown): string[] => { try { const x = typeof v === "string" ? JSON.parse(v) : v; return Array.isArray(x) ? x.map(String) : []; } catch { return []; } };
const when = (v: unknown) => { const t = typeof v === "string" ? Date.parse(v) : NaN; return Number.isFinite(t) ? new Date(t).toISOString() : null; };
const text = (v: unknown, max: number) => cleanTokenText(typeof v === "string" ? v : null, max) ?? "";
/** Rules keep their line breaks and lose anything invisible. */
const prose = (v: unknown) => (typeof v === "string" ? v : "").split(/\r?\n/).map((l) => text(l, 2000)).join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 6000);
const ID = /^\d{1,12}$/, TOKEN = /^\d{1,90}$/, SLUG = /^[a-z0-9-]{1,200}$/;

/** Null when Polymarket doesn't say, so nobody is promised a payout from a guessed fee. */
function readFee(m: any): Choice["fee"] {
  if (m?.feesEnabled === false) return { r: 0, e: 1 };
  const r = num(m?.feeSchedule?.rate), e = num(m?.feeSchedule?.exponent);
  return r != null && e != null && r >= 0 && r < .5 && e >= 0 && e <= 5 ? { r, e } : null;
}
export function readChoice(m: any): Choice | null {
  const sides = list(m?.outcomes), prices = list(m?.outcomePrices).map(num), [token = "", tokenB = ""] = list(m?.clobTokenIds), odds = prices[0];
  if (!ID.test(String(m?.id ?? "")) || sides.length !== 2 || odds == null || odds < 0 || odds > 1 || !TOKEN.test(token)) return null;
  const uma = String(m.umaResolutionStatus ?? ""), over = m.closed === true, sum = odds + (prices[1] ?? 0);
  const final = over && uma !== "disputed" && uma !== "proposed" && Math.abs(sum - 1) < 1e-6;
  const status: Status = final && (odds === 0 || odds === 1) ? "decided" : final && odds === 0.5 && uma === "resolved" ? "split" : uma === "disputed" ? "disputed" : over || uma === "proposed" || m.acceptingOrders === false ? "checking" : "open";
  const change = num(m.oneDayPriceChange);
  return { id: String(m.id), slug: SLUG.test(m.slug ?? "") ? m.slug : null, question: text(m.question, 300), name: text(m.groupItemTitle, 80) || null, a: text(sides[0], 60) || "Yes", b: text(sides[1], 60) || "No", odds, change24h: change, volumeUsd: num(m.volumeNum ?? m.volume) ?? 0,
    ends: when(m.endDate), starts: when(m.startDate ?? m.createdAt), status, result: status === "decided" ? odds : status === "split" ? 0.5 : null, token, ...(TOKEN.test(tokenB) && /^0x[0-9a-f]{64}$/i.test(m.conditionId ?? "") ? { tokenB, condition: m.conditionId } : {}), fee: readFee(m), rules: prose(m.description) };
}
export function readEvent(e: any): PolyEvent | null {
  if (!ID.test(String(e?.id ?? "")) || !SLUG.test(e?.slug ?? "")) return null;
  const tags = new Set<string>((Array.isArray(e.tags) ? e.tags : []).map((t: any) => String(t?.id)));
  // A match has hundreds of side markets (spreads, player points). Only who wins is worth showing.
  const all = (Array.isArray(e.markets) ? e.markets : []).filter((m: any) => m?.active !== false && !m?.archived && (!m?.sportsMarketType || m.sportsMarketType === "moneyline"));
  const choices = all.map(readChoice).filter((c: Choice | null): c is Choice => !!c), title = text(e.title, 200);
  if (!choices.length || !title) return null;
  const exclusive = e.negRisk === true, at = new Map<string, number>(all.map((m: any) => [String(m.id), num(m.groupItemThreshold) ?? 0]));
  choices.sort((x: Choice, y: Choice) => exclusive ? y.odds - x.odds : at.get(x.id)! - at.get(y.id)!);
  const match = all.find((m: any) => m.sportsMarketType === "moneyline"), kickoff = match ? when(match.gameStartTime ?? e.startTime) : null;
  return { id: String(e.id), slug: e.slug, title, kickoff, league: kickoff ? text(e.series?.[0]?.title, 40).replace(/\s*20\d\d(?:[-/]\d+)?$/, "") || null : null, topic: ORDER.find((t) => tags.has(TOPICS[t][1])) ?? (tags.has(GEOPOLITICS) ? "politics" : (e.tags ?? []).some((t: any) => MONEY.has(t?.slug)) ? "economics" : null), volumeUsd: num(e.volume) ?? 0, volume24hUsd: num(e.volume24hr) ?? 0, ends: when(e.endDate), created: when(e.startDate ?? e.createdAt), exclusive, choices };
}
/** One side of a match: which market and side to buy, and the chance it wins. */
export interface Team { market: string; side: "a" | "b"; name: string; odds: number; fee: Choice["fee"]; tradable: boolean; status: Status }
/** A match with exactly two teams, home side first, plus the draw where there is one. Anything else is shown as a normal list of choices. */
export function matchOf(e: PolyEvent): { league: string | null; kickoff: string; teams: [Team, Team]; draw: Team | null } | null {
  if (!e.kickoff) return null;
  const side = (c: Choice, s: "a" | "b", name: string): Team => ({ market: c.id, side: s, name, odds: s === "a" ? c.odds : 1 - c.odds, fee: c.fee, tradable: !!c.tokenB, status: c.status }), base = { league: e.league ?? null, kickoff: e.kickoff };
  const one = e.choices[0]!;
  if (e.choices.length === 1) return one.a === "Yes" ? null : { ...base, teams: [side(one, "a", one.a), side(one, "b", one.b)], draw: null };
  if (!e.exclusive || e.choices.some((c) => c.a !== "Yes" || !c.name)) return null;
  const even = e.choices.filter((c) => /^draw\b/i.test(c.name!)), teams = e.choices.filter((c) => !even.includes(c)), at = (c: Choice) => { const i = e.title.toLowerCase().indexOf(c.name!.toLowerCase()); return i < 0 ? 999 : i; };
  if (teams.length !== 2 || even.length > 1) return null;
  const [x, y] = teams.sort((p, q) => at(p) - at(q)) as [Choice, Choice];
  return { ...base, teams: [side(x, "a", x.name!), side(y, "a", y.name!)], draw: even[0] ? side(even[0], "a", "Draw") : null };
}
/** The choice a list shows. With one winner it's the favourite; otherwise the busiest one that isn't settled in all but name. */
export function lead(e: PolyEvent, now = Date.now()): Choice {
  const open = e.choices.filter((c) => c.status === "open"), ahead = open.filter((c) => !c.ends || Date.parse(c.ends) > now), from = ahead.length ? ahead : open.length ? open : e.choices;
  if (e.exclusive) return from.reduce((a, b) => (b.odds > a.odds ? b : a));
  const alive = from.filter((c) => c.odds > .03 && c.odds < .97);
  return (alive.length ? alive : from).reduce((a, b) => (b.volumeUsd > a.volumeUsd ? b : a));
}
/** Something is still undecided: a list of markets at 99.9% is no use to anyone. */
export const alive = (e: PolyEvent) => e.choices.some((c) => c.status === "open" && c.odds > .01 && c.odds < .99);
/** Worth someone's time in a list: still undecided, not started or about to close, and with enough money in it for the odds to mean something. */
export function worth(e: PolyEvent, now: number, sort: Sort = "popular"): boolean {
  const c = lead(e, now), end = Date.parse(e.kickoff ?? c.ends ?? e.ends ?? "");
  return c.status === "open" && c.odds >= .04 && c.odds <= .96 && !(end < now + (e.kickoff ? 0 : HOUR)) && e.volumeUsd >= (sort === "new" ? 10_000 : 25_000);
}
/** What a question is about without its dates and numbers, so "Bitcoin in December" and "Bitcoin in 2026" sit together. */
export const alike = (e: PolyEvent) => e.kickoff ? null : e.title.toLowerCase().replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(?:christmas|new year'?s?) (?:eve|day)\b|\d+(?:st|nd|rd|th)?/g, " ").replace(/\b(?:on|in|by|before|between|end|of|week|the|and)\b|[^\p{L}#]+/gu, " ").replace(/\s+/g, " ").trim() || null;
/** Five-minute coin flips and the extra markets of a match only bury the real questions. */
const noise = (e: PolyEvent) => /\bup or down\b/i.test(e.title) || /-more-markets$/.test(e.slug);

export class Polymarket {
  private kept = new Map<string, { at: number; value: unknown }>();
  private flying = new Map<string, Promise<unknown>>();
  private asked: number[] = [];
  /** Choices seen lately, so small charts for a list don't ask for each event again. */
  readonly known = new Map<string, Choice>();
  constructor(private readonly o: { fetchImpl?: typeof fetch; now?: () => number } = {}) {}
  private now() { return this.o.now?.() ?? Date.now(); }

  private async ask(url: string, body?: unknown): Promise<any> {
    const t = this.now();
    this.asked = this.asked.filter((x) => x > t - 10_000);
    if (this.asked.length >= 120) throw new PolyError("Polymarket is busy right now. Try again in a minute.", 503);
    this.asked.push(t);
    let res: Response;
    try { res = await (this.o.fetchImpl ?? fetch)(url, { method: body ? "POST" : "GET", headers: { accept: "application/json", "accept-encoding": "gzip", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12_000), redirect: "error" }); }
    catch { throw new PolyError("Polymarket didn't answer. Try again in a moment."); }
    if (res.status === 404) return null;
    if (!res.ok) throw new PolyError(res.status === 429 ? "Polymarket is busy right now. Try again in a minute." : "Polymarket didn't answer. Try again in a moment.", res.status === 429 ? 503 : 502);
    return res.json().catch(() => { throw new PolyError("Polymarket sent something unreadable."); });
  }
  private gamma(path: string) { return this.ask("https://gamma-api.polymarket.com" + path); }
  /** One question at a time for everyone asking the same thing. `stale` keeps the last answer usable when a new one fails. */
  private async keep<T>(key: string, ttl: number, load: () => Promise<T>, stale = 0): Promise<T> {
    const hit = this.kept.get(key), age = hit ? this.now() - hit.at : Infinity;
    if (hit && age < ttl) return hit.value as T;
    let run = this.flying.get(key) as Promise<T> | undefined;
    if (!run) {
      run = load().then((value) => { if (this.kept.size > 800) this.kept.delete(this.kept.keys().next().value!); this.kept.delete(key); this.kept.set(key, { at: this.now(), value }); return value; }).finally(() => this.flying.delete(key));
      this.flying.set(key, run);
    }
    return run.catch((e) => { if (hit && age < stale) return hit.value as T; throw e; });
  }

  private read(list: unknown): PolyEvent[] {
    const out = (Array.isArray(list) ? list : []).map(readEvent).filter((e): e is PolyEvent => !!e && !noise(e) && e.choices.some((c) => c.status === "open"));
    for (const e of out) { const c = lead(e); this.known.delete(c.id); this.known.set(c.id, c); }
    while (this.known.size > 2000) this.known.delete(this.known.keys().next().value!);
    return out;
  }
  private async events(query: string): Promise<PolyEvent[]> {
    const d = await this.gamma("/events/keyset?closed=false&" + query);
    if (!Array.isArray(d?.events)) throw new PolyError("Polymarket sent something unreadable.");
    return this.read(d.events);
  }
  /** Matches come from a lighter list: an event for one basketball game is a third of a megabyte. */
  private games(sort: Sort): Promise<PolyEvent[]> {
    return this.keep("games|" + sort, 3 * MIN, async () => {
      const order = sort === "popular" ? "order=volume24hr&ascending=false" : sort === "new" ? "order=startDate&ascending=false&volume_num_min=5000" : `order=endDate&ascending=true&volume_num_min=5000&end_date_min=${new Date(this.now()).toISOString()}`;
      const d = await this.gamma(`/markets/keyset?limit=60&closed=false&tag_id=1&sports_market_types=moneyline&${order}`), by = new Map<string, any>();
      for (const m of Array.isArray(d?.markets) ? d.markets : []) { const e = m?.events?.[0]; if (!e?.id) continue; const x = by.get(String(e.id)) ?? { ...e, tags: [{ id: "1" }], markets: [] }; x.markets.push(m); by.set(String(e.id), x); }
      return this.read([...by.values()]);
    }, 30 * MIN);
  }
  /** One topic, or all six. Weather and the rest of what Polymarket has can still be searched for. */
  async markets(sort: Sort, topic: Topic | null): Promise<PolyEvent[]> { return (await this.sorted(sort, topic)).filter((e) => e.topic && worth(e, this.now(), sort)); }
  /** Matches still to start, the busiest first. */
  async matches(): Promise<PolyEvent[]> { return (await this.games("popular")).filter((e) => matchOf(e) && worth(e, this.now())); }
  private async sorted(sort: Sort, topic: Topic | null): Promise<PolyEvent[]> {
    const order = sort === "popular" ? "order=volume24hr&ascending=false" : sort === "new" ? "order=startDate&ascending=false&volume_min=5000" : `order=endDate&ascending=true&volume_min=5000&end_date_min=${new Date(this.now()).toISOString()}`;
    const plain = this.keep(`l|${sort}|${topic}`, 3 * MIN, () => this.events(`limit=${topic ? 50 : 100}&exclude_tag_id=${GAMES}&${order}${topic ? "&tag_id=" + TOPICS[topic][1] : ""}`), 30 * MIN);
    if (topic && topic !== "sports") return plain;
    const [a, b] = await Promise.all([plain, this.games(sort).catch(() => [])]), seen = new Set(a.map((e) => e.id));
    const all = [...a, ...b.filter((e) => !seen.has(e.id))], t = (v: string | null) => (v ? Date.parse(v) : 0);
    return sort === "popular" ? all.sort((x, y) => y.volume24hUsd - x.volume24hUsd) : sort === "new" ? all.sort((x, y) => t(y.created) - t(x.created)) : all.sort((x, y) => (t(x.ends) || Infinity) - (t(y.ends) || Infinity));
  }
  /** The busiest open markets of every topic. Messages are compared with this here, so nothing anyone writes leaves Maces. */
  index(): Promise<PolyEvent[]> {
    return this.keep("index", 15 * MIN, async () => {
      const parts = await Promise.all(TOPIC_KEYS.map((t) => this.sorted("popular", t).then((l) => l.filter((e) => e.topic && alive(e))).catch(() => [] as PolyEvent[])));
      const all = new Map(parts.flat().map((e) => [e.id, e]));
      if (!all.size) throw new PolyError("Polymarket didn't answer. Try again in a moment.");
      return [...all.values()];
    }, 6 * HOUR);
  }
  /** What someone typed in the search box, and nothing else, goes to Polymarket. */
  search(q: string): Promise<PolyEvent[]> {
    const k = q.trim().toLowerCase().slice(0, 80);
    return this.keep("s|" + k, 2 * MIN, async () => {
      const d = await this.gamma(`/public-search?q=${encodeURIComponent(k)}&events_status=active&keep_closed_markets=0&limit_per_type=25`), now = this.now();
      return this.read(d?.events).filter((e) => alive(e) && !(Date.parse(e.kickoff ?? lead(e, now).ends ?? "") < now));
    });
  }
  event(id: string): Promise<PolyEvent | null> {
    if (!ID.test(id)) return Promise.resolve(null);
    return this.keep("e|" + id, 45_000, async () => { const e = await this.gamma("/events/" + id); return e ? readEvent(e) : null; }, 10 * MIN);
  }
  bySlug(slug: string): Promise<PolyEvent | null> {
    if (!SLUG.test(slug)) return Promise.resolve(null);
    return this.keep("u|" + slug, 5 * MIN, async () => { const e = await this.gamma("/events/slug/" + slug); return e ? readEvent(e) : null; });
  }
  /** Markets by id, open or finished. */
  async byIds(ids: string[]): Promise<Choice[]> {
    const out: Choice[] = [], ok = ids.filter((i) => ID.test(i));
    for (let i = 0; i < ok.length; i += 50) {
      const q = ok.slice(i, i + 50).map((x) => "id=" + x).join("&");
      for (const closed of [false, true]) for (const m of (await this.gamma(`/markets/keyset?limit=100&closed=${closed}&${q}`))?.markets ?? []) { const c = readChoice(m); if (c) out.push(c); }
    }
    return out;
  }
  /** Odds straight from the order book, seconds old: the lists can be five minutes behind. Leaves out markets with nobody really trading. */
  async live(tokens: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (let i = 0; i < tokens.length; i += 200) {
      const body = tokens.slice(i, i + 200).filter((t) => TOKEN.test(t)).map((token_id) => ({ token_id }));
      if (!body.length) continue;
      const [mid, gap] = await Promise.all([this.ask("https://clob.polymarket.com/midpoints", body), this.ask("https://clob.polymarket.com/spreads", body)]);
      for (const { token_id: t } of body) { const p = num(mid?.[t]), s = num(gap?.[t]); if (p != null && p > 0 && p < 1 && s != null && s <= 0.1) out.set(t, p); }
    }
    return out;
  }
  /** Past odds. Polymarket gives at most 15 days at a time, so longer spans are put together from fixed pieces that stay kept. */
  async history(c: Choice, span: Span): Promise<{ t: number; odds: number }[]> {
    const [days, step] = SPANS[span], now = Math.floor(this.now() / 1000), born = c.starts ? Math.floor(Date.parse(c.starts) / 1000) : 0, over = c.status === "decided" || c.status === "split" ? Math.min(now, c.ends ? Date.parse(c.ends) / 1000 + 2 * 86_400 : now) : now;
    const from = Math.max(over - days * 86_400, born, now - 450 * 86_400), pieces: number[] = [];
    for (let w = Math.floor(from / WINDOW); w <= Math.floor(over / WINDOW); w++) pieces.push(w);
    const parts = await Promise.all(pieces.map((w) => this.keep(`h|${c.token}|${step}|${w}`, (w + 1) * WINDOW < now ? DAY : Math.max(MIN, step * 100), async () => {
      const d = await this.ask(`https://data-api.polymarket.com/v2/prices-history?token_id=${c.token}&start=${w * WINDOW}&end=${Math.min(now, (w + 1) * WINDOW)}&bucket_seconds=${step}`);
      return (Array.isArray(d?.data) ? d.data : []).flatMap((r: any) => { const t = num(r?.timestamp), odds = num(r?.price); return t && odds != null && odds >= 0 && odds <= 1 ? [{ t, odds }] : []; }) as { t: number; odds: number }[];
    }, DAY)));
    return parts.flat().filter((p) => p.t >= from).sort((x, y) => x.t - y.t);
  }
}
