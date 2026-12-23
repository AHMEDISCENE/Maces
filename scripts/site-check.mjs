// The owner's pre-release checklist (docs/CHECKS.md), the parts a script can check.
// Run: npm run check:site            checks the live site
//      npm run check:site -- http://localhost:3000
import { readFileSync } from "node:fs";
const site = (process.argv[2] || "https://maces-production.up.railway.app").replace(/\/$/, ""), local = /localhost/.test(site);
const results = [];
const check = async (name, fn) => { try { const note = await fn(); results.push([true, name, note || ""]); } catch (e) { results.push([false, name, e.message]); } };
const need = (ok, why) => { if (!ok) throw new Error(why); };
const get = async (path, opts) => { const t = Date.now(), r = await fetch(path.startsWith("http") ? path : site + path, opts); const body = await r.text(); return { status: r.status, headers: r.headers, body, ms: Date.now() - t }; };
const home = await get("/"), js = await get("/assets/app.js"), src = readFileSync(new URL("../src/web/app.js", import.meta.url), "utf8");

for (const [name, path] of [["Privacy policy", "/privacy"], ["Terms & conditions", "/terms"]]) await check(name, async () => { const r = await get(path); need(r.status === 200 && r.body.length > 800, `${path} answered ${r.status}`); });
await check("Remove frontend secrets", async () => {
  const sw = await get("/sw.js");
  const bad = /(sk_live|AKIA[0-9A-Z]{16}|CG-[A-Za-z0-9]{20,}|api-key=[\w-]{12,}|helius-rpc\.com\/\?|postgres(ql)?:\/\/\w|-----BEGIN [A-Z ]*PRIVATE KEY|SESSION_SECRET|ghp_[A-Za-z0-9]{20,}|\d{8,10}:AA[\w-]{30,})/;
  for (const [n, t] of [["page", home.body], ["app.js", js.body], ["sw.js", sw.body]]) { const m = bad.exec(t); need(!m, `${n} contains something like a key: ${m?.[0].slice(0, 8)}…`); }
});
await check("Enforce HTTPS", async () => {
  if (local) return "skipped on localhost";
  need(/max-age=\d{7,}/.test(home.headers.get("strict-transport-security") || ""), "no HSTS header");
  const r = await fetch(site.replace("https:", "http:"), { redirect: "manual" }); need(r.status >= 300 && r.status < 400 && (r.headers.get("location") || "").startsWith("https:"), `http answered ${r.status}`);
});
await check("Cookie consent banner", async () => { const c = home.headers.get("set-cookie"); need(!c, "a cookie is set before sign-in, so a banner may be needed"); need(!/googletagmanager|google-analytics|facebook\.net|hotjar/.test(home.body + js.body), "a tracker was found"); return "not needed: no tracking, no cookie before sign-in"; });
await check("Meta titles/descriptions", async () => { need(/<title>[^<]{5,70}<\/title>/.test(home.body), "title missing or too long"); need(/<meta name="description" content="[^"]{40,}/.test(home.body), "description missing"); });
await check("Social preview image", async () => { const u = /property="og:image" content="([^"]+)/.exec(home.body)?.[1]; need(u, "no og:image"); const r = await fetch(u); need(r.ok, `image answered ${r.status}`); });
await check("Favicon", async () => { need((await get("/favicon.ico")).status === 200, "favicon missing"); });
await check("Sitemap and robots.txt", async () => { need(/Disallow: \/api\//.test((await get("/robots.txt")).body), "robots.txt doesn't hide /api/"); need(/<loc>/.test((await get("/sitemap.xml")).body), "sitemap empty"); });
await check("Image alt text", async () => {
  const html = [...home.body.matchAll(/<img\b[^>]*>/g)].filter((m) => !/\balt=/.test(m[0])).length, code = [...src.replace(/\$\{[^{}]*\}/g, "").matchAll(/el\("img",\s*\{[^}]*\}/g)].filter((m) => !/\balt\b/.test(m[0])).length;
  need(!html && !code, `${html} in the page and ${code} images in app.js have no alt text`);
});
await check("Page load speed check", async () => { const r = await fetch(site + "/assets/app.js", { headers: { "accept-encoding": "gzip" } }); need(home.ms < 2500, `the page took ${home.ms} ms`); need(r.headers.get("content-encoding"), "app.js isn't compressed"); return `page ${home.ms} ms`; });
await check("Custom 404 page", async () => { const r = await get("/no-such-page", { headers: { accept: "text/html" } }); need(r.status === 404 && /isn't here/.test(r.body), `answered ${r.status}`); });
await check("Broken link fixes", async () => {
  const seen = new Set();
  for (const p of ["/", "/privacy", "/terms"]) for (const m of (await get(p)).body.matchAll(/(?:href|src)="(\/[^"#]*)"/g)) seen.add(m[1].replaceAll("&amp;", "&"));
  const bad = (await Promise.all([...seen].map(async (u) => [(await get(u)).status, u]))).filter(([s]) => s >= 400);
  need(!bad.length, bad.map((b) => b.join(" ")).join(", ")); return `${seen.size} links on our own pages`;
});
await check("Form validation", async () => { const r = await get("/api/auth/nonce", { method: "POST", headers: { "content-type": "application/json" }, body: '{"address":"<script>"}' }); need(r.status === 400, `a bad address answered ${r.status}`); });
await check("Extra: private data needs sign-in", async () => { for (const p of ["/api/me", "/api/me/portfolio", "/api/conversations", "/api/me/activity"]) { const s = (await get(p)).status; need(s === 401, `${p} answered ${s}`); } });
await check("Extra: browser protections", async () => { const csp = home.headers.get("content-security-policy") || ""; need(/script-src 'self'/.test(csp) && !/script-src[^;]*unsafe-inline/.test(csp), "script rules are loose"); need(/frame-ancestors/.test(csp) || home.headers.get("x-frame-options"), "the page can be put in a frame"); need(home.headers.get("x-content-type-options") === "nosniff", "nosniff missing"); });

for (const [ok, name, note] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}${note ? "  (" + note + ")" : ""}`);
console.log("\nCheck by eye: image compression, color contrast, mobile responsiveness, spam protection, single clear CTA. Analytics: left out on purpose.");
if (results.some(([ok]) => !ok)) process.exitCode = 1;
