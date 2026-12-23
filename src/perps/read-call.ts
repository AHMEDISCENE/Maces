/**
 * Reads a perp call out of a chat message: "long ETH 5x, target 3800, stop 3200". It counts only
 * when the message names a side, one coin and a leverage or a target, so nobody can pin only their
 * winners afterwards. Questions, "don't", "if", old trades and other people's trades never count.
 */
export type Side = "long" | "short";
export interface PerpIdea { coin: string; side: Side; leverage: number | null; wanted: number | null; target: number | null; stop: number | null }
export interface Listed { coin: string; maxLeverage: number }

const NAMES: Record<string, string> = { bitcoin: "BTC", ethereum: "ETH", ether: "ETH", solana: "SOL", hyperliquid: "HYPE", dogecoin: "DOGE", ripple: "XRP" };
/** Safe in small letters: nobody means anything else by them. */
const ANY_CASE = new Set(["BTC", "ETH", "SOL", "HYPE", "BNB", "XRP", "DOGE", "AVAX", "ADA", "LTC"]);
/** A price as people type it: 3,800 or 3.8k or $0.0021. */
const NUM = String.raw`\$?\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(k)?(?![\d%x×.]|\s?%)`;
const SIDE = /(?<!\b(?:how|as|so|too|a|very|day|before|not|n't)\s)\b(long|short)(?:ing)?\b(?![\s-]*(?:term|time|run|story|way|ago|as|shot|squeeze|enough|sighted|list|lived)\b)/gi;
const NOT_A_CALL = /\?|\b(?:not|never|don'?t|dont|won'?t|wouldn'?t|didn'?t|can'?t|avoid|if|when|should(?:'ve| have)|would(?:'ve| have)?|closed|closing|exited|liquidated|was|were|had|yesterday|or|vs|versus|against|he|she|they|he's|she's|they're|everyone|people|whales?)\b/i;
const SKIP_LINE = /^\s*>/;

const value = (m: RegExpMatchArray | null, i = 1) => (m ? Number(m[i]!.replace(/,/g, "")) * (m[i + 1] ? 1000 : 1) : null);

/** Which listed coins a text names. "kPEPE" is Hyperliquid's name for 1,000 PEPE. */
function coinsIn(text: string, listed: Map<string, Listed>) {
  const out = new Map<string, number>();
  // In a message all in capitals, capitals say nothing: "LONG ME" is not the coin ME.
  const shouting = !/[a-z]/.test(text.replace(/https?:\S+/g, "").replace(/\b\d+x\b/g, ""));
  for (const m of text.matchAll(/(\$?)\b([A-Za-z0-9]{1,12})((?:[-/]?(?:PERP|USDC?|USDT))?)\b/gi)) {
    const raw = m[2]!, marked = !!m[1] || /perp/i.test(m[3]!), up = raw.toUpperCase();
    if (/^\d+$/.test(raw) || /^(long|short)(ing)?$/i.test(raw)) continue;
    const name = NAMES[raw.toLowerCase()] ?? up, thousand = !listed.has(name) && listed.has("k" + name);
    const coin = thousand ? "k" + name : /^k[A-Z]/.test(raw) && listed.has(raw) ? raw : name;
    if (!listed.has(coin)) continue;
    if (marked || NAMES[raw.toLowerCase()] || ANY_CASE.has(name) || raw === coin || (raw === up && raw.length > 1 && !shouting)) {
      // One capital letter, or a whole message in capitals, needs a $ or "-PERP" to be a coin.
      if (!marked && !NAMES[raw.toLowerCase()] && !ANY_CASE.has(name) && (raw.length < 2 || shouting)) continue;
      out.set(coin, thousand ? 1000 : 1);
    }
  }
  return out;
}

/** What a text says about one perp. `loose` also takes a side and coin alone, to fill in the form. */
function readOne(text: string, listed: Map<string, Listed>, loose: boolean): PerpIdea | null {
  const coins = coinsIn(text, listed);
  if (coins.size !== 1) return null;
  const [coin, scale] = [...coins][0]!;
  const lines = text.split("\n"), said = lines.filter((l) => [...l.matchAll(SIDE)].length);
  const sides = new Set([...text.matchAll(SIDE)].map((m) => m[1]!.toLowerCase() as Side));
  if (sides.size !== 1) return null;
  if (!loose && said.some((l) => NOT_A_CALL.test(l))) return null;
  // "ETH will 2x" is a hope, not a leverage.
  const lev = [...text.matchAll(/(?<!\b(?:easy|will|gonna|going|could|can|to|do|a|another|next|for)\s)(?<![\d.])(?:(\d{1,3}(?:\.\d)?)\s?[x×](?![a-z0-9])|\b[x×](\d{1,3})\b)/gi)].map((m) => Number(m[1] ?? m[2])).filter((n) => n >= 1 && n <= 200);
  const level = (words: string) => { const v = value(text.match(new RegExp(String.raw`\b(?:${words})\b\s*(?:\d\s*[:=-]\s*)?(?:is|at|of|to|:|=|@|-|,)?\s*(?:is|at|around)?\s*` + NUM, "i"))); return v ? v * scale : null; };
  const idea: PerpIdea = { coin, side: [...sides][0]!, leverage: new Set(lev).size === 1 ? lev[0]! : null, wanted: level("entry|entries|enter|limit"),
    target: level("targets?|targeting|tps?1?|take[ -]?profits?1?"), stop: level("stop[ -]?loss|stops?|sl|invalidation") };
  return loose || idea.leverage != null || idea.target != null ? idea : null;
}

/** Keeps only the levels that make sense for this side at this price. */
export function sensible(i: PerpIdea, price: number): PerpIdea {
  const up = i.side === "long" ? 1 : -1, near = (v: number | null) => (v != null && v > price / 20 && v < price * 20 ? v : null);
  // Within 0.3% of the price now is simply "now".
  const wanted = near(i.wanted), entry = wanted != null && Math.abs(wanted / price - 1) > 0.003 ? wanted : null, from = entry ?? price;
  const target = near(i.target), stop = near(i.stop);
  return { ...i, wanted: entry, target: target != null && (target - from) * up > 0 ? target : null, stop: stop != null && (stop - from) * up < 0 ? stop : null };
}

export const maybePerp = (text: string) => /\b(?:long|short)/i.test(text);

export function readPerps(text: string, markets: Listed[], loose = false): PerpIdea[] {
  const clean = text.slice(0, 4000).split("\n").filter((l) => !SKIP_LINE.test(l)).join("\n").replace(/https?:\/\/\S+/g, " ").replace(/[’‘]/g, "'");
  if (!maybePerp(clean)) return [];
  const listed = new Map(markets.map((m) => [m.coin, m]));
  if (coinsIn(clean, listed).size <= 1) { const one = readOne(clean, listed, loose); return one ? [one] : []; }
  const out = new Map<string, PerpIdea>();
  for (const line of clean.split(/\n|;/)) { const one = readOne(line, listed, loose); if (one && !out.has(one.coin)) out.set(one.coin, one); }
  return [...out.values()].slice(0, 3);
}
