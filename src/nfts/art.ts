import { spawn } from "node:child_process";
import { createHmac, timingSafeEqual } from "node:crypto";
import { lookup as dnsLookup } from "node:dns";
import { get as httpsGet } from "node:https";
import { BlockList, isIP } from "node:net";
import ffmpeg from "ffmpeg-static";

/**
 * NFT artwork comes from strangers. People's browsers never load it directly (that would hand their IP
 * address to whoever made the NFT): it comes through here, only for addresses Maces itself signed, only
 * as a real picture, and never from a private address.
 */
const MAX = 12 * 1024 * 1024, WAIT = 12_000;
const priv = new BlockList();
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) priv.addSubnet(a, n, "ipv4");
for (const [a, n] of [["::", 96], ["64:ff9b::", 96], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) priv.addSubnet(a, n, "ipv6");
export function isPrivate(ip: string): boolean {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (/^::ffff:/i.test(ip) && !v4) return true;
  return priv.check(v4 ?? ip, v4 || isIP(ip) === 4 ? "ipv4" : "ipv6");
}

/** ipfs:// and ar:// to a public gateway; anything that isn't plain https is dropped. */
export function artUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 1500) return null;
  let s = raw.trim();
  if (/^ipfs:\/\//i.test(s)) s = "https://ipfs.io/ipfs/" + s.slice(7).replace(/^ipfs\//, "");
  else if (/^ar:\/\//i.test(s)) s = "https://arweave.net/" + s.slice(5);
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443") || /\.svg$/i.test(u.pathname)) return null;
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) ? isPrivate(host) : !host.includes(".") || /\.(local|internal|localhost)$/i.test(host)) return null;
    return u.href;
  } catch { return null; }
}
const sig = (secret: string, url: string) => createHmac("sha256", secret).update("nft-art:" + url).digest("base64url").slice(0, 22);
/** The address of a picture inside Maces, or null when it can't be shown. */
export function artPath(secret: string, raw: unknown): string | null {
  const url = artUrl(raw);
  return url && `/api/nft-art?m=${sig(secret, url)}&u=${Buffer.from(url).toString("base64url")}`;
}
export function openArt(secret: string, mac: string, b64: string): string | null {
  const url = Buffer.from(b64, "base64url").toString("utf8"), want = Buffer.from(sig(secret, url)), got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got) ? artUrl(url) : null;
}
/** What the bytes are, whatever the server called them. SVG and web pages are not on the list. */
export function pictureType(b: Buffer): string | null {
  if (b.length < 12) return null;
  if (b.subarray(0, 4).toString("hex") === "89504e47") return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (/^GIF8[79]a/.test(b.subarray(0, 6).toString("latin1"))) return "image/gif";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (/^ftyp(avif|avis)/.test(b.subarray(4, 12).toString("latin1"))) return "image/avif";
  return null;
}
type Got = { type: string; body: Buffer };
/** Every hop is checked, and the address that was checked is the one connected to. */
export function fetchArt(url: string, hops = 3): Promise<Got | null> {
  if (!artUrl(url)) return Promise.resolve(null);
  return new Promise((done) => {
    const req = httpsGet(url, { timeout: WAIT, headers: { accept: "image/avif,image/webp,image/png,image/jpeg,image/gif" },
      lookup: (host, o, cb) => dnsLookup(host, { ...o, all: true }, (err, all) => {
        const list = (all as unknown as { address: string; family: number }[] | undefined) ?? [];
        if (err || !list.length || list.some((x) => isPrivate(x.address))) return cb(err ?? (new Error("refused address") as NodeJS.ErrnoException), "", 4);
        return (o as { all?: boolean }).all ? (cb as unknown as (e: null, l: unknown) => void)(null, list) : cb(null, list[0]!.address, list[0]!.family);
      }) }, (res) => {
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location && hops > 0) {
        res.resume();
        let next: string | null = null; try { next = artUrl(new URL(res.headers.location, url).href); } catch { /* not an address */ }
        return void (next ? fetchArt(next, hops - 1).then(done) : done(null));
      }
      if (code !== 200 || Number(res.headers["content-length"] ?? 0) > MAX) { req.destroy(); return done(null); }
      const parts: Buffer[] = []; let size = 0;
      res.on("data", (d: Buffer) => { size += d.length; if (size > MAX) { req.destroy(); done(null); } else parts.push(d); });
      res.on("end", () => { const body = Buffer.concat(parts), type = pictureType(body); done(type ? { type, body } : null); });
      res.on("error", () => done(null));
    });
    const stop = setTimeout(() => { req.destroy(); done(null); }, WAIT * 1.5); stop.unref?.();
    req.on("timeout", () => req.destroy()); req.on("close", () => clearTimeout(stop)); req.on("error", () => done(null));
  });
}

/** Originals can be 9 MB each. Anything heavy becomes one still, 640 pixels wide, or isn't shown at all. */
const LIGHT = 350_000;
const FIT = "scale=w='min(640,iw)':h=-2,format=yuvj420p";
/** A 256 pixel square from the middle, for a profile picture. */
export const square = (body: Buffer) => shrink(body, "scale=256:256:force_original_aspect_ratio=increase,crop=256:256,format=yuvj420p");
function shrink(body: Buffer, how = FIT): Promise<Buffer | null> {
  return new Promise((done) => {
    if (!ffmpeg) return done(null);
    const p = spawn(ffmpeg as unknown as string, ["-v", "error", "-threads", "1", "-protocol_whitelist", "pipe", "-i", "pipe:0", "-frames:v", "1", "-vf", how, "-f", "mjpeg", "-q:v", "4", "pipe:1"], { stdio: ["pipe", "pipe", "ignore"] });
    const parts: Buffer[] = [], stop = setTimeout(() => p.kill("SIGKILL"), 10_000); let size = 0;
    p.stdout.on("data", (d: Buffer) => { size += d.length; if (size > 2_000_000) p.kill("SIGKILL"); else parts.push(d); });
    p.on("error", () => { clearTimeout(stop); done(null); });
    p.on("close", (code) => { clearTimeout(stop); const out = Buffer.concat(parts); done(code === 0 && pictureType(out) ? out : null); });
    p.stdin.on("error", () => {}); p.stdin.end(body);
  });
}
const shelf = new Map<string, Got>(), going = new Map<string, Promise<Got | null>>();
let held = 0, busy = 0; const line: (() => void)[] = [];
/** One picture, ready to show: fetched once, shrunk two at a time, and kept while there's room (40 MB). */
export function art(url: string, get: (u: string) => Promise<Got | null> = fetchArt): Promise<Got | null> {
  const had = shelf.get(url);
  if (had) { shelf.delete(url); shelf.set(url, had); return Promise.resolve(had); }
  const now = going.get(url);
  if (now) return now;
  const work = (async () => {
    if (busy >= 4) await new Promise<void>((go) => line.push(go));
    busy++;
    try {
      let got = await get(url);
      if (got && got.body.length > LIGHT) { const small = await shrink(got.body); got = small ? { type: "image/jpeg", body: small } : got.body.length < 2_000_000 ? got : null; }
      if (got) { shelf.set(url, got); held += got.body.length; for (const [k, v] of shelf) { if (held <= 40_000_000) break; shelf.delete(k); held -= v.body.length; } }
      return got;
    } finally { busy--; line.shift()?.(); }
  })().finally(() => going.delete(url));
  going.set(url, work);
  return work;
}
