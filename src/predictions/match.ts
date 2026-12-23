import type { Choice, PolyEvent } from "./polymarket.js";

/**
 * Reads a chat message and finds the one market it is clearly about, or nothing. It only ever
 * suggests: what someone wrote is never counted as a prediction. Everything here runs inside Maces.
 */
export interface Match { event: PolyEvent; choice: Choice | null }

const LINK = /(?:https?:\/\/)?(?:www\.)?polymarket\.com\/(?:[a-z]{2}\/)?event\/([a-z0-9-]{1,200})(?:\/([a-z0-9-]{1,200}))?/i;
export const marketLink = (body: string) => { const m = LINK.exec(body); return m ? { event: m[1]!.toLowerCase(), market: m[2]?.toLowerCase() ?? null } : null; };

const FUTURE = /\b(will|won't|wont|gonna|going to|is about to|'ll|to (?:hit|reach|win|cross|break|beat)|(?:hits|reaches|crosses|breaks|wins|beats|flips)\b.*\b(?:by|before|in|this|next|tonight|tomorrow))\b/i;
/** Asking, joking, supposing, hoping, retelling or already over: not someone's view of what will happen. */
const NOT_A_VIEW = /\?|^\s*>|\b(if|unless|would|could|should|might|may|maybe|wish|hope|hoping|imagine|what if|lol|lmao|lmfao|jk|kidding|joking|said|says|asked|heard|told|according|rumou?rs?|news|odds|polymarket|kalshi|whether|when will|used to|would've|supposed)\b/i;
export const maybeView = (body: string) => body.length >= 12 && body.length <= 280 && !/https?:\/\//i.test(body) && FUTURE.test(body) && !NOT_A_VIEW.test(body);

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthOf = (w: string) => { const i = MONTHS.findIndex((m) => m === w || (w.length >= 3 && m.slice(0, 3) === w) || (w === "sept" && m === "september")); return i; };
const M = "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)";
const NAMES: Record<string, string> = { btc: "bitcoin", bitcoins: "bitcoin", eth: "ethereum", ether: "ethereum", sol: "solana", doge: "dogecoin", ripple: "xrp", hype: "hyperliquid", bnb: "bnb", usa: "us", "u.s.": "us", "u.s": "us", america: "us", american: "us", federal: "fed", powell: "fed", jd: "jd", decrease: "cut", increase: "hike", "interest": "rate", epl: "premier", winner: "win", wins: "win", winning: "win", victory: "win", champion: "champions", championship: "champions", elections: "election", elected: "election", presidential: "president", presidency: "president", invades: "invade", invasion: "invade", cuts: "cut", hikes: "hike", rates: "rate", launches: "launch", resigns: "resign", movie: "movies", french: "france", german: "germany", british: "uk", russian: "russia", ukrainian: "ukraine", chinese: "china", iranian: "iran", israeli: "israel", beats: "beat", token: "token", coin: "token", leaves: "out", leave: "out", nominee: "nomination", nominated: "nomination" };
const STOP = new Set(("a an the of in on at by to for from with and or be is are was were it its this that these those i im we you they he she my your our their think believe bet reckon guess sure pretty really definitely surely certainly probably just will wont gonna going about ll not no never dont doesnt isnt before after until end start year month week day today tonight tomorrow next soon calling mark words prediction guarantee guaranteed trust me imo tbh bro guys man fr ngl honestly still again even all any more than least most new first who which what how many when where there here as so too very up down over price market get gets have has had do does did than between during within s t re ve d hit hits reach reaches cross crosses break breaks above below under dip dips drop drops fall falls touch touches make makes").split(" "));
const AMOUNT = /\$?\s?(\d[\d,]*(?:\.\d+)?)\s?(k|m|mn|b|bn|t|tn|thousand|million|billion|trillion)?(?![\w%])/gi;
const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, tn: 1e12, trillion: 1e12 };

interface Span { from: number; to: number }
interface Read { words: string[]; level: number | null; down: boolean; up: boolean; due: Span | null; /** It names a year or month at all. */ dated: boolean }
const utc = (y: number, m: number, d: number) => Date.UTC(y, m, d);
/** The time a sentence gives, as the days it could end on: "before December" can be read two ways, and both are allowed. */
function readDue(s: string, now: Date): { due: Span | null; rest: string } {
  const y = now.getUTCFullYear(), m0 = now.getUTCMonth(), D = 86_400_000; let rest = s; const cut = (r: string) => { rest = rest.replace(r, " "); };
  let x: RegExpExecArray | null;
  const year = (m: number, said?: string) => said ? Number(said) : m < m0 ? y + 1 : y;
  if ((x = new RegExp(`\\b(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${M}|${M}\\s+(\\d{1,2})(?:st|nd|rd|th)?)\\b(?:,?\\s+(20\\d\\d))?`, "i").exec(s))) {
    const m = monthOf((x[2] ?? x[3])!.toLowerCase()), d = Number(x[1] ?? x[4]), at = utc(year(m, x[5]), m, d); cut(x[0]);
    if (d >= 1 && d <= 31) return { due: { from: at - D, to: at + 2 * D }, rest };
  }
  if ((x = new RegExp(`\\b(by|before|in|until|this|end of|during|for|through)?\\s*(?:the end of\\s+)?${M}\\b(?:,?\\s+(20\\d\\d))?`, "i").exec(s)) && (x[2]!.toLowerCase() !== "may" || x[1])) {
    const m = monthOf(x[2]!.toLowerCase()), yy = year(m, x[3]); cut(x[0]);
    return { due: { from: /before|by|until/i.test(x[1] ?? "") ? utc(yy, m, 0) - D : utc(yy, m, 1), to: utc(yy, m + 1, 1) + 2 * D }, rest };
  }
  if ((x = /\b(before|by|in|end of|during|until|through)?\s*(?:the end of\s+)?(20[2-4]\d)\b/i.exec(s))) {
    const yy = Number(x[2]), before = /before/i.test(x[1] ?? ""); cut(x[0]);
    return { due: before ? { from: utc(yy - 1, 11, 28), to: utc(yy, 0, 3) } : { from: /by|until/i.test(x[1] ?? "") ? utc(yy - 1, 11, 28) : utc(yy, 0, 4), to: utc(yy + 1, 0, 3) }, rest };
  }
  if ((x = /\b(this year|year[- ]?end|end of (?:the )?year|eoy)\b/i.exec(s))) { cut(x[0]); return { due: { from: utc(y, 11, 28), to: utc(y + 1, 0, 3) }, rest }; }
  if ((x = /\b(next year)\b/i.exec(s))) { cut(x[0]); return { due: { from: utc(y + 1, 0, 4), to: utc(y + 2, 0, 3) }, rest }; }
  if ((x = /\b(this month|end of (?:the )?month|eom)\b/i.exec(s))) { cut(x[0]); return { due: { from: utc(y, m0 + 1, 0) - D, to: utc(y, m0 + 1, 1) + 2 * D }, rest }; }
  if ((x = /\b(today|tonight|tomorrow|this week|this weekend)\b/i.exec(s))) { cut(x[0]); const t = now.getTime(); return { due: { from: t - D, to: t + (/week/i.test(x[0]) ? 8 : 3) * D }, rest }; }
  return { due: null, rest };
}
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'");
export function readSentence(s: string, now: Date): Read {
  const { due, rest } = readDue(plain(s), now);
  let level: number | null = null, left = rest;
  // A price needs a dollar sign or a "k"; a bare number is a level only when it is a big one.
  for (const a of rest.matchAll(AMOUNT)) {
    const v = Number(a[1]!.replace(/,/g, "")) * (SCALE[a[2]?.toLowerCase() ?? ""] ?? 1);
    if ((a[0].includes("$") || a[2] || v >= 1000) && v > 0) { if (level == null) level = v; left = left.replace(a[0], " "); }
  }
  const words = [...new Set((left.toLowerCase().replace(/'(s|ll|re|ve|d|m)\b/g, "").replace(/n't\b/g, "nt").match(/[a-z0-9.&-]+/g) ?? []).map((w) => w.replace(/^[.&-]+|[.&-]+$/g, "").replace(/(?<=\b[a-z])\.(?=[a-z]\b)/g, "")).map((w) => NAMES[w] ?? w).filter((w) => w && !STOP.has(w)))];
  return { words, level, down: /\b(dips?|drops?|falls?|below|under|less than|crash(?:es)?|down to|low(?:er)?)\b|↓/i.test(rest), up: /\b(reach(?:es)?|hits?|cross(?:es)?|breaks?|above|over|touch(?:es)?|high(?:er)?)\b|↑/i.test(rest), due, dated: !!due };
}
/** Markets are read once and kept while they are in the list; only messages are read each time. */
const seen = new WeakMap<object, { day: number; q: Read }>();
function readOnce(key: object, s: string, now: Date): Read {
  const day = Math.floor(now.getTime() / 86_400_000), had = seen.get(key);
  if (had?.day === day) return had.q;
  const q = readSentence(s, now); seen.set(key, { day, q }); return q;
}
const LEVEL_Q = /\b(reach|hit|dip to|above|below|less than|greater than|over|under|exceed|cross|between)\b/i;

/** The one market a message is clearly about. Two that fit equally well mean it isn't clear, so nothing is suggested. */
export function matchMessage(body: string, events: PolyEvent[], now = new Date()): Match | null {
  if (!maybeView(body)) return null;
  const said = readSentence(body, now), have = new Set(said.words);
  if (said.words.length < 1) return null;
  // How common each word is among all markets: "win" says little, "Taiwan" says a lot.
  const df = new Map<string, number>(), read = events.map((e) => ({ e, title: readOnce(e, e.title, now).words }));
  for (const r of read) for (const w of new Set(r.title)) df.set(w, (df.get(w) ?? 0) + 1);
  const rare = (w: string) => Math.log((events.length + 1) / ((df.get(w) ?? 0) + 1)) + 1;
  const found: { m: Match; score: number; gap: number }[] = [];
  for (const { e, title } of read) {
    const fits: { c: Choice; score: number; gap: number }[] = [];
    for (const c of e.choices) {
      if (c.status !== "open" || c.odds <= .005 || c.odds >= .995) continue;
      const q = readOnce(c, c.question, now), ends = c.ends ? Date.parse(c.ends) : NaN;
      const game = c.a !== "Yes";
      if (said.due) { if (!Number.isFinite(ends) || ends < said.due.from || ends > said.due.to) continue; }
      else if (Number.isFinite(ends) && ends - now.getTime() < (game ? 0 : 5 * 86_400_000)) continue;
      const wants = q.words.filter((w) => !/^[\d-]+$/.test(w)), hits = wants.filter((w) => have.has(w));
      if (LEVEL_Q.test(c.question) && q.level != null) {
        // A price market: the same thing, the same number, the same direction.
        if (said.level == null || Math.abs(said.level / q.level - 1) > .001 || q.down !== said.down || /\bbetween\b/i.test(c.question)) continue;
        if (!wants.length || hits.length !== wants.length) continue;
        fits.push({ c, score: 10, gap: said.due ? 0 : -c.volumeUsd }); continue;
      }
      // A level was named and this market has none, so it isn't the same claim.
      if (said.level != null) continue;
      if (game) {
        const side = (s: string) => readSentence(s, now).words.some((w) => w.length > 2 && have.has(w));
        if (side(c.a) && side(c.b) && have.size && /\b(beat|win|wins|beats|winning|smash|destroy|cook)\b/i.test(body) && ends - now.getTime() < 8 * 86_400_000) fits.push({ c, score: 9, gap: ends });
        continue;
      }
      if (wants.length < 2) continue;
      // "Win the league" is the one at home, not the Champions League.
      if (/champions league/i.test(c.question) && !/champions league|\bucl\b/i.test(body)) continue;
      // The subject of this choice must be named: its surname, team or company.
      const subject = e.choices.length > 1 && c.name ? readSentence(c.name, now).words.filter((w) => !/^[\d-]+$/.test(w)) : [];
      if (subject.length && !have.has(subject.at(-1)!)) continue;
      const total = wants.reduce((a, w) => a + rare(w), 0), got = hits.reduce((a, w) => a + rare(w), 0);
      // Words of theirs that the market doesn't have, when they're names of something: it's about something else.
      const strange = said.words.filter((w) => !q.words.includes(w) && !title.includes(w) && ((df.get(w) ?? 0) > 0 || /\d/.test(w)));
      const share = got / total;
      if (hits.length >= 2 && share >= (subject.length ? .5 : .74) && !strange.length) fits.push({ c, score: share * 8, gap: said.due ? 0 : ends });
    }
    if (!fits.length) continue;
    fits.sort((a, b) => b.score - a.score || a.gap - b.gap);
    // "Fed will cut" fits both a small and a big cut: the event is clear and the choice isn't, so the person picks.
    const same = fits.filter((f) => f.score >= fits[0]!.score - .3).length;
    found.push({ m: { event: e, choice: same > 1 && fits[0]!.score < 9 ? null : fits[0]!.c }, score: fits[0]!.score, gap: -fits[0]!.c.volumeUsd });
  }
  found.sort((a, b) => b.score - a.score || a.gap - b.gap);
  const [best, next] = found;
  if (!best) return null;
  // Same price, same date in two events is the same question; anything else that close is a coin toss.
  if (next && best.score - next.score < .5 && !(best.score === 10 && next.score === 10)) return null;
  return best.m;
}
