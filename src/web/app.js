"use strict";
// Maces workspace. Every value from the server is added with textContent, never as HTML:
// token names and chat messages can be hostile. Token names are never links.

const $ = (id) => document.getElementById(id);
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}
const svgEl = (tag, attrs) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
// Who the market data comes from. The server says so with every answer, so the credit stays true.
let credit = document.documentElement.dataset.credit || "Data by Jupiter, DEX Screener and others";
const dataSrc = () => credit.replace("Data by ", "");
async function api(method, url, body) {
  const res = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, credentials: "same-origin" });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.error === "Sign in first" && S.me) location.reload();
  if (typeof data.attribution === "string" && data.attribution.startsWith("Data by ")) credit = data.attribution;
  if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status})`); e.status = res.status; e.data = data; throw e; }
  return data;
}
// ---- Motion: one set of rules for everything that opens and closes ----
// Things grow from where you tapped and leave the same way, a little quicker. It never blocks a tap,
// and it's off when the device asks for less motion. Most of it is CSS ("Motion" in app.css).
const EASE = "cubic-bezier(.32,.72,0,1)";
const motionOk = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;
const tapAt = { x: 0, y: 0, t: -1e9, box: null };
addEventListener("pointerdown", (ev) => { tapAt.x = ev.clientX; tapAt.y = ev.clientY; tapAt.t = performance.now(); tapAt.box = ev.target.closest?.("button, a, label, [role=button]")?.getBoundingClientRect() || null; }, true);
/** Makes a panel grow from the last tap, or from its middle when it wasn't a tap that opened it. */
function growFrom(node) {
  if (performance.now() - tapAt.t > 1500) return node.style.removeProperty("--from");
  const w = node.offsetWidth, h = node.offsetHeight; let x = 0, y = 0;
  for (let n = node; n; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; }
  node.style.setProperty("--from", `${Math.max(0, Math.min(w, tapAt.x - x))}px ${Math.max(0, Math.min(h, tapAt.y - y))}px`);
}
/** A big panel unfolds out of the button that opened it, solid all the way, and folds back into it. */
function unfold(node) {
  if (!motionOk()) return;
  const r = node.getBoundingClientRect(), fresh = performance.now() - tapAt.t < 1500, b = (fresh && tapAt.box) || { left: r.right - 60, top: r.top + 10, width: 44, height: 44 };
  const w = Math.min(b.width, r.width), h = Math.min(b.height, 120), x = Math.max(0, Math.min(r.width - w, b.left - r.left)), y = Math.max(0, Math.min(r.height - h, b.top - r.top));
  node._fold = `inset(${y}px ${r.width - x - w}px ${r.height - y - h}px ${x}px round 18px)`;
  node.animate([{ clipPath: node._fold, opacity: 0 }, { opacity: 1, offset: .16 }, { clipPath: "inset(0px 0px 0px 0px round 0px)", opacity: 1 }], { duration: 360, easing: EASE });
}
const foldBack = (node) => [{ clipPath: "inset(0px 0px 0px 0px round 18px)", opacity: 1 }, { opacity: 1, offset: .7 }, { clipPath: node._fold || "inset(0px 0px 100% 0px round 18px)", opacity: 0 }];
/** Plays a short way out, then removes the node. It stops reacting at once, so nothing waits for it. */
function leave(node, frames, duration = 170, easing = "ease-out") {
  if (!node.animate || !motionOk()) return node.remove();
  node.inert = true; node.style.pointerEvents = "none"; node.classList.add("leaving");
  const a = node.animate(frames, { duration, easing, fill: "forwards" }); a.onfinish = a.oncancel = () => node.remove();
  setTimeout(() => node.remove(), duration + 120);
}
/** Cards of a page rise in one after another. Only the ones you can see, and only when the page changes. */
function riseIn(panel) {
  if (!motionOk()) return;
  let i = 0;
  for (const c of panel.children) { const r = c.getBoundingClientRect(); if (!r.height || r.top > innerHeight) continue; if (i > 5) break;
    c.animate([{ opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "none" }], { duration: 280, delay: 24 * i++, easing: EASE, fill: "backwards" }); }
}
// Feedback never delays an action or changes its outcome.
function feedback(node, frames, duration = 220) {
  if (!node?.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  node.animate(frames, { duration, easing: "ease-out" });
}
// Includes native search clear buttons and Market's custom clear action.
document.addEventListener("input", (ev) => {
  const field = ev.target;
  if (field.type === "search" && !field.value && !ev.isComposing) feedback(field, { opacity: [.45, 1] });
}, true);
function popCount(node) {
  feedback(node, { scale: [.9, 1.06, 1] });
}
function successCheck(size = 14) {
  const check = icon("check", size);
  check.classList.add("success-check");
  return check;
}
function copiedIcon(button) {
  const original = button.querySelector("svg");
  if (!original || original.classList.contains("success-check")) return;
  const check = successCheck(original.getAttribute("width"));
  original.replaceWith(check);
  setTimeout(() => check.replaceWith(original), 1600);
}
function toast(msg, act) {
  const t = $("toast"); t.replaceChildren(el("span", { text: msg })); t.hidden = false; clearTimeout(toast.t);
  if (act) t.append(el("button", { type: "button", class: "toast-act", text: act.label, onclick: () => { clearTimeout(toast.t); t.hidden = true; act.onClick(); } }));
  toast.t = setTimeout(() => { t.hidden = true; act?.onTimeout?.(); }, act ? 6000 : 4000);
}
const errText = (e) => (e instanceof Error ? e.message : String(e));

// The app's own yes/no question, instead of the browser's confirm(). Resolves true only on the named action.
function confirmBox({ title, body, ok, cancel = "Cancel" }) {
  return new Promise((resolve) => {
    const m = $("modal"); m.textContent = "";
    const done = (v) => { m._onClose = null; closeModal(); resolve(v); };
    m._onClose = () => resolve(false);
    m.append(el("div", { class: "card" }, el("h2", { text: title }), body ? el("p", { class: "muted", text: body }) : "",
      el("div", { class: "row", style: "margin-top:20px" }, el("button", { class: "btn primary", text: ok, onclick: () => done(true) }), el("button", { class: "btn", text: cancel, onclick: () => done(false) }))));
    showDialog(m);
  });
}

// Sign out. If WhatsApp or Telegram is linked, offer to unlink them too, so the next sign-in starts from scratch.
async function signOut() {
  const linked = [S.wa?.status === "connected" ? "WhatsApp" : null, S.tg?.status === "connected" ? "Telegram" : null].filter(Boolean);
  // Each step gets 8 seconds at most, so a slow WhatsApp or Telegram can't leave you stuck on "Signing out…".
  const step = (path) => Promise.race([api("POST", path).catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
  const leave = async (unlink) => {
    if (unlink) await Promise.all([S.wa?.status === "connected" ? step("/api/whatsapp/disconnect") : null, S.tg?.status === "connected" ? step("/api/telegram/disconnect") : null]);
    try { await api("POST", "/api/auth/logout"); } catch { toast("Could not sign out. Check your connection and try again."); closeModal(); return; }
    location.replace("/");
  };
  if (S.me?.judge || !linked.length) return leave(false);
  const names = linked.join(" and ");
  const box = el("input", { type: "checkbox", role: "switch", id: "so-unlink" });
  const m = $("modal"); m.textContent = "";
  m._onClose = null;
  const go = el("button", { class: "btn primary", text: "Sign out", onclick: async () => { go.disabled = true; go.textContent = "Signing out…"; await leave(box.checked); } });
  m.append(el("div", { class: "card so-card" }, el("h2", { text: "Sign out?" }),
    el("p", { class: "muted", text: "Your calls, notes and settings stay. Next time, you sign in with your wallet again." }),
    el("label", { class: "so-opt", for: "so-unlink" }, box, el("span", {}, el("b", { text: `Also unlink ${names}` }),
      el("small", { class: "muted", text: `Maces stops reading your chats. You'll link ${linked.length > 1 ? "them" : "it"} again with a code next time.` }))),
    el("div", { class: "row", style: "margin-top:20px" }, go, el("button", { class: "btn", text: "Cancel", onclick: () => closeModal() }))));
  showDialog(m);
}

// ---- Formatting ----
const num = (s) => (s == null || s === "" ? null : Number(s));
function usd(s, opts = {}) {
  const n = num(s); if (n == null || !isFinite(n)) return "—";
  const abs = Math.abs(n);
  const d = opts.whole || abs >= 1000 ? 0 : 2;
  return (n < 0 ? "−$" : "$") + abs.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}
function price(s) {
  const n = num(s); if (n == null || !isFinite(n)) return "—";
  if (n >= 1) return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (n === 0) return "$0";
  const zeros = Math.max(0, -Math.floor(Math.log10(n)) - 1);
  return "$" + n.toFixed(Math.min(zeros + 3, 14)); // three significant digits, e.g. $0.0000403
}
function pct(s, unknown = "—") {
  const n = num(s); if (n == null || !isFinite(n)) return unknown;
  return (n >= 0 ? "+" : "−") + Math.abs(n).toFixed(1) + "%";
}
// A loss shows its minus sign and a small down arrow, never just an underline.
function pctEl(s, unknown) { const n = num(s); const neg = n != null && n < 0; return el("span", { class: neg ? "neg" : null }, neg ? icon("tri-down", 9) : "", pct(s, unknown)); }
function compact(s) {
  const n = num(s); if (n == null) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(1) + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (a >= 1e4) return (n / 1e3).toFixed(1) + "k";
  if (a >= 100) return n.toFixed(0);
  if (a >= 1) return String(Number(n.toFixed(2)));
  return String(Number(n.toPrecision(3)));
}
function ago(t) {
  if (!t) return "";
  const s = Math.max(0, Math.round((Date.now() - new Date(t).getTime()) / 1000));
  if (s < 60) return s + "s ago";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + "h ago";
  const d = Math.round(s / 86400); return d + (d === 1 ? " day ago" : " days ago");
}
const hhmm = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const short = (a) => (a ? a.slice(0, 4) + "…" + a.slice(-4) : "");
const LEVEL = { ok: "OK", caution: "Caution", danger: "Danger", not_checked: "Not checked" };
// Risk meter: five segments, filled by severity, always with the word next to it.
// The count and the word carry the level, colour only backs them up. Unknown fills nothing.
const FILL = { ok: 1, caution: 3, danger: 5, not_checked: 0 };
const badge = (l, text) => {
  const n = FILL[l] ?? 0; const word = LEVEL[l] || l;
  const bar = el("span", { class: "rm-bar", "aria-hidden": "true" });
  for (let i = 0; i < 5; i++) bar.append(el("i", { class: i < n ? "on" : "" }));
  // The bars alone on screen; the level word is in the hover title and read out. The info dot
  // (riskKey) next to a meter explains what each fill means. Text passed in (e.g. "Low liquidity") still shows.
  return el("span", { class: "b " + l + (text ? "" : " solo"), role: "meter", "aria-valuemin": "0", "aria-valuemax": "5", "aria-valuenow": String(n),
    "aria-label": "Risk: " + (text || word), title: text ? null : word }, bar, text ? el("span", { class: "rm-t", text }) : null);
};
// A small info dot: hover (or tap) it to see what each meter fill means.
const KEY_ROWS = [["ok", "OK", "Every check passed"], ["caution", "Caution", "Something to look at before buying"], ["danger", "Danger", "A known way to lose money"], ["not_checked", "Not checked", "No data yet. Unknown is never treated as safe"]];
// A small (i) dot: hover it (or tap it) to read an explanation, instead of a line of text always on screen.
function popDot(label, build) {
  const btn = el("button", { type: "button", class: "rk-dot", "aria-label": label, "aria-expanded": "false" }, icon("info", 14));
  let pop = null;
  const close = () => { pop?.remove(); pop = null; btn.setAttribute("aria-expanded", "false"); document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc); removeEventListener("scroll", close, true); };
  const away = (ev) => { if (!pop?.contains(ev.target) && !btn.contains(ev.target)) close(); };
  const esc = (ev) => { if (ev.key === "Escape") { close(); btn.focus(); } };
  const open = () => {
    if (pop) return;
    document.querySelector(".rk-pop")?.remove();
    pop = el("div", { class: "rk-pop", role: "tooltip" }, ...build());
    document.body.append(pop);
    const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w + 8)) + "px";
    pop.style.top = (r.bottom + h + 8 > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6) + "px";
    btn.setAttribute("aria-expanded", "true");
    setTimeout(() => { document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc); addEventListener("scroll", close, true); }, 0);
  };
  btn.addEventListener("pointerenter", (ev) => { if (ev.pointerType === "mouse") open(); });
  btn.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse") close(); });
  // Keyboard focus opens it; a tap focuses too, so only the click handles taps (else one tap opens and closes it).
  btn.addEventListener("focus", () => { if (btn.matches(":focus-visible")) open(); }); btn.addEventListener("blur", close);
  btn.addEventListener("click", (ev) => { ev.stopPropagation(); pop ? close() : open(); });
  return btn;
}
const infoDot = (label, text) => popDot(label, () => [el("p", { class: "rk-p", text })]);
// One ⓘ for a list of pinned calls: what every part of a row means.
function callsKey() {
  return popDot("What this list shows", () => {
    const at = badge("caution"); at.classList.add("at");
    const line = (b, t) => el("div", { class: "rk-row rk-txt" }, el("span", {}, el("b", { text: b }), el("small", { text: t })));
    return [el("b", { class: "rk-h", text: "Pinned calls" }),
      line("Tap a call", "See entry, price now, the chart and every risk check"),
      line("Price and %", "Green when the caller is right so far, red when wrong. A short that rises is red."),
      el("b", { class: "rk-h rk-h2", text: "Risk meter" }),
      ...KEY_ROWS.map(([l, name, d]) => el("div", { class: "rk-row" }, badge(l), el("span", {}, el("b", { text: name }), el("small", { text: d })))),
      el("div", { class: "rk-row" }, at, el("span", {}, el("b", { text: "Hollow bars" }), el("small", { text: "The risk when the call was made, not now" }))),
      el("b", { class: "rk-h rk-h2", text: "Buttons" }),
      el("div", { class: "rk-row" }, icon("swap", 16), el("span", {}, el("b", { text: "Swap" }), el("small", { text: "Buy or sell the token" }))),
      el("div", { class: "rk-row" }, icon("quote", 16), el("span", {}, el("b", { text: "Quote" }), el("small", { text: "Reply to the call in the chat" }))),
      el("div", { class: "rk-row" }, icon("pin-off", 16), el("span", {}, el("b", { text: "Unpin" }), el("small", { text: "Your own calls only. Tap twice to confirm" })))];
  });
}
function riskKey() {
  return popDot("What the risk meter means", () => {
    const at = badge("caution"); at.classList.add("at");
    return [el("b", { class: "rk-h", text: "Risk meter" }),
      ...KEY_ROWS.map(([l, name, d]) => el("div", { class: "rk-row" }, badge(l), el("span", {}, el("b", { text: name }), el("small", { text: d })))),
      el("div", { class: "rk-row" }, at, el("span", {}, el("b", { text: "Hollow bars" }), el("small", { text: "The risk when the call was made, not now" })))];
  });
}
// Unknown is never safe: "Checks clear" is only ever said about an OK result.
const NO_DATA = "Not enough data to check this token";
const riskWhy = (level, reasons, sep = " · ") => level === "ok" ? "Checks clear" : (Array.isArray(reasons) ? reasons.filter(Boolean).join(sep) : reasons) || NO_DATA;
// Pictures: the Maces avatar someone picked, else their WhatsApp picture (pic, from the server),
// else their initials on a tint picked by name (a person icon when all we have is a number).
function initials(name) {
  const words = (name || "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter((w) => /\p{L}/u.test(w));
  if (!words.length) return "";
  const a = [...words[0]][0], b = words.length > 1 ? [...words[words.length - 1]][0] : "";
  return (a + b).toUpperCase();
}
const picWait = []; let picBusy = 0;
const picSeen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { picSeen.unobserve(e.target); picWait.push(e.target); } pumpPics(); }, { rootMargin: "200px" });
function pumpPics() {
  while (picBusy < 4 && picWait.length) {
    const img = picWait.shift(); if (!img.isConnected) continue;
    picBusy++; const done = () => { picBusy--; pumpPics(); };
    img.addEventListener("load", done, { once: true }); img.addEventListener("error", done, { once: true });
    img.src = img.dataset.src;
  }
}
function avatar(name, size = "", group = false, pic = null) {
  const n = (name || "?").trim();
  let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const box = el("span", { class: `av ${size} av-t${h % 6}`, "aria-hidden": "true" });
  const ini = initials(n);
  box.append(ini ? el("span", { class: "av-ini", text: ini }) : icon(group ? "users" : "user", 16));
  if (!pic) return box;
  // Initials show while the photo loads (it can take a few seconds), then the photo fades in over them.
  const img = el("img", { class: "av-ph", alt: "", decoding: "async" });
  img.addEventListener("load", () => img.classList.add("in"), { once: true });
  img.addEventListener("error", () => img.remove(), { once: true });
  box.append(img);
  // WhatsApp pictures can take seconds each: load them only on screen, a few at a time, so they
  // never hold up the rest of the app. Our own avatar files load at once.
  if (pic.startsWith("/api/wa-pic/")) { img.dataset.src = pic; picSeen.observe(img); } else { img.loading = "lazy"; img.src = pic; }
  return box;
}

// ---- State ----
const S = { me: null, wa: null, convos: [], convoId: Number(localStorage.getItem("maces.convo")) || null, convo: null, activity: [], calls: [], alerts: [], sharing: null, sol: null, lastFetch: null };
const SOL_MINT = "So11111111111111111111111111111111111111112";
const timers = {};

// ================= Boot =================
async function boot() {
  // Ask for everything at once: on a phone each round trip costs time, and these don't depend on each other.
  const waP = api("GET", "/api/whatsapp/status").catch(() => null), tgP = loadTg(),
    cvP = api("GET", "/api/conversations").catch(() => ({ conversations: [] }));
  try { S.me = await api("GET", "/api/me"); } catch { S.me = null; }
  if (!S.me && location.pathname === "/judge") { $("judge-signin").hidden = false; $("judge-code").focus(); return; }
  if (!S.me) return showOnboarding(1);
  if (S.me.judge) {
    document.body.classList.add("judge"); $("judge-bar").hidden = false;
    const w = solWallets()[0]; if (w) { $("judge-solscan").href = "https://solscan.io/account/" + encodeURIComponent(w.address); $("judge-solscan").hidden = false; }
  }
  [S.wa, , { conversations: S.convos }] = await Promise.all([waP, tgP, cvP]);
  S.convos ||= [];
  if (!S.convos.length) return showOnboarding(S.wa?.status === "connected" ? 3 : 2);
  showWorkspace();
  loadFolders();
}

// ================= Onboarding =================
let obStep = 1;
function showOnboarding(step, fromWorkspace = false) {
  obStep = step;
  $("workspace").hidden = true; $("onboarding").hidden = false; closeDrawer();
  $("ob-skip").hidden = !fromWorkspace;
  for (let i = 1; i <= 3; i++) {
    $("st-" + i).className = i < step ? "done" : i === step ? "now" : "";
    { const d = $("st-" + i).querySelector(".dot"); if (i < step) d.replaceChildren(icon("check", 14)); else d.textContent = String(i); }
    $("ob-" + i).className = "card onb-card" + (i === step ? " now" : i > step ? " later" : "");
  }
  $("onb-count").textContent = `Step ${Math.min(step, 3)} of 3`;
  $("onb-bar").style.width = (Math.min(step, 3) / 3) * 100 + "%";
  $("onb-prog").setAttribute("aria-valuenow", String(Math.min(step, 3)));
  if (step === 2) { waAuto = false; delete $("ob-wa").dataset.mode; }
  $("ob-use-tg").hidden = !(step === 2 && tgOn());
  renderObWallet();
  if (step === 2) renderObPick(); else renderObWa();
  if (step === 3) loadObChats();
  else $("ob-chats").textContent = "";
}
// Step 2 starts with a choice: WhatsApp or Telegram, side by side. Nothing links until one is picked.
let obApp = null;
const OB_LEAD = "Maces links as a device on your WhatsApp, like WhatsApp Web. Your chats stay in WhatsApp.";
async function renderObPick() {
  const pick = $("ob-pick");
  if (!S.tg) await loadTg();
  if (obStep !== 2) return;
  const choosing = tgOn() && !obApp && S.wa?.status !== "connected";
  pick.hidden = !choosing; $("ob-wa").hidden = choosing; $("ob-2-note").hidden = choosing;
  $("ob-use-tg").hidden = choosing || !tgOn();
  $("ob-2-title").textContent = choosing ? "Link your chats" : "Link your WhatsApp";
  $("ob-2-lead").textContent = choosing ? "Where do your trading groups live? Pick one to start." : OB_LEAD;
  if (!choosing) return renderObWa();
  const opt = (key, name, how) => el("button", { type: "button", class: "ob-app ob-app-" + key, onclick: () => {
    obApp = key;
    if (key === "tg") { setApp("telegram"); showOnboarding(3); } else { setApp("whatsapp"); renderObPick(); }
  } }, el("span", { class: "ob-app-ic" }, icon(key, 26)), el("span", { class: "ob-app-t" }, el("b", { text: name }), el("small", { text: how })), icon("chev", 16));
  pick.replaceChildren(
    el("div", { class: "ob-apps" }, opt("wa", "WhatsApp", "Scan a QR code or use a phone code"), opt("tg", "Telegram", "Scan a QR code or sign in with your number")),
    el("p", { class: "ob-nudge" }, icon("plus", 14), el("span", { text: "Use both? Start with one, then add the other any time in Settings." })));
}
// Phone sign-in through the Phantom or Solflare app (see /api/auth/mobile). The wallet returns with
// ?mw=<attempt> after connecting, or ?mw_err=<reason>; a finished sign-in returns to / signed in.
let mwLinks = null, mwBack = null, mwErr = "", mwLinkRequest = null, mwLinksFailed = false;
const mobileWalletReady = (links) => links && links.expiresAt > Date.now();
function prepareMobileWalletLinks() {
  if (mwLinkRequest) return;
  mwLinkRequest = api("POST", "/api/auth/mobile/start").then((links) => {
    // Leave time for the wallet app to return to Maces before the server expires the attempt.
    mwLinks = { ...links, expiresAt: Date.now() + Math.min(links.validForMs ?? 600_000, 600_000) };
    mwLinksFailed = false;
  }).catch(() => { mwLinksFailed = true; }).finally(() => {
    mwLinkRequest = null;
    if (obStep === 1 && !$("onboarding").hidden && !S.me?.wallets?.length) renderObWallet();
  });
}
{
  const q = new URLSearchParams(location.search), id = q.get("mw");
  mwErr = q.get("mw_err") || "";
  if (id || mwErr) history.replaceState(null, "", location.pathname + location.hash);
  if (id) api("GET", "/api/auth/mobile/" + encodeURIComponent(id)).then((r) => {
    mwBack = { ...r, expiresAt: Date.now() + (r.validForMs ?? 60_000) };
    if ($("ob-wallet").isConnected) renderObWallet();
  }).catch((e) => {
    mwLinks = mwBack = null;
    mwLinksFailed = false;
    mwErr = e.status === 410 || e.status === 404 ? "That wallet connection expired. Pick your wallet to try again." : errText(e);
    if ($("ob-wallet").isConnected) renderObWallet();
  });
}
function renderObWallet() {
  if (mwErr) { $("ob-1-err").textContent = mwErr; mwErr = ""; }
  const box = $("ob-wallet"); box.textContent = "";
  if (S.me?.wallets?.length) {
    const w = S.me.wallets[0];
    box.append(el("span", { class: "connected" }, icon("check", 14), " Connected · " + short(w.address)),
      el("p", { class: "muted small", text: "Signed in " + new Date(w.linked_at).toLocaleString() }),
      el("button", { class: "btn small", text: "Sign out", onclick: signOut }));
    return;
  }
  const list = [...WALLETS.values()];
  const legacy = !list.length && (window.phantom?.solana || window.solana);
  if (legacy) list.push({ name: "Solana wallet", legacy });
  // One tile per wallet: its logo and name, nothing else.
  const tile = (name, img, attrs) => el(attrs.href ? "a" : "button", { class: "wl-tile", ...(attrs.href ? {} : { type: "button" }), ...attrs },
    img ? el("img", { src: img, alt: "", width: 40, height: 40 }) : el("span", { class: "wl-gen", "aria-hidden": "true" }, icon("wallet", 22)), el("span", { text: name }));
  if (mobileWalletReady(mwBack)) {
    // Back from the wallet app with the account: one more tap to sign, then the wallet returns here signed in.
    box.append(el("p", { class: "muted small wl-lead", text: `${mwBack.wallet} connected · ${short(mwBack.address)}` }),
      el("a", { class: "btn primary wl-sign", href: mwBack.signUrl, onclick: (ev) => {
        if (mobileWalletReady(mwBack)) return;
        ev.preventDefault();
        mwLinks = mwBack = null;
        mwLinksFailed = false;
        mwErr = "That wallet connection expired. Pick your wallet to try again.";
        renderObWallet();
      } }, "Sign in with " + mwBack.wallet),
      el("button", { type: "button", class: "link small", text: "Use another wallet", onclick: () => { mwBack = null; renderObWallet(); } }));
  } else if (list.length) {
    box.append(el("div", { class: "wl-grid" }, ...list.map((w) => tile(w.name, w.icon || null, { onclick: () => signIn(w), "aria-label": "Connect " + w.name }))));
  } else {
    // Inside an Ethereum-style wallet's own browser: that wallet comes first.
    const here = handset ? evmFound() : [];
    if (here.length) box.append(el("p", { class: "muted small wl-lead", text: "Sign in with a wallet you added" }),
      el("div", { class: "wl-grid ob-here" }, ...here.map((w) => tile(w.name, w.icon || WALLET_APPS.find((a) => a.name === w.name)?.img || null, { onclick: () => evmEnter(w), "aria-label": "Sign in with " + w.name }))));
    // Phones have no browser extensions. Phantom and Solflare: hand over to the app to connect and sign,
    // then it comes back to this browser. Other wallets: open Maces inside the wallet app's own browser.
    const url = encodeURIComponent(location.href), ref = encodeURIComponent(location.origin);
    const copy = (app) => ({ onclick: () => copyForWallet(`In ${app}, open its browser and paste the link.`) });
    const fresh = handset && mobileWalletReady(mwLinks);
    if (handset && !fresh && !mwLinksFailed) prepareMobileWalletLinks();
    const mobileTile = (wallet, fallback) => ({
      href: fresh ? mwLinks[wallet] : fallback,
      onclick: (ev) => {
        if (!handset || mwLinksFailed || (fresh && mobileWalletReady(mwLinks))) return;
        ev.preventDefault();
        if (!mobileWalletReady(mwLinks)) prepareMobileWalletLinks();
        $("wallet-how").textContent = "Getting a fresh wallet link. Tap your wallet again when it’s ready.";
      },
    });
    box.append(el("p", { class: "muted small wl-lead", text: here.length ? "New here? Start with a Solana wallet" : "Pick your wallet app" }),
      el("div", { class: "wl-grid" },
        tile("Phantom", "/assets/img/wallet-phantom.svg", mobileTile("phantom", "https://phantom.com/ul/browse/" + url + "?ref=" + ref)),
        tile("Solflare", "/assets/img/wallet-solflare.svg", mobileTile("solflare", "https://solflare.com/ul/v1/browse/" + url + "?ref=" + ref)),
        tile("Backpack", "/assets/img/wallet-backpack.png", { href: `https://backpack.app/ul/v1/browse/${url}?ref=${ref}` }),
        tile("Jupiter", "/assets/img/wallet-jupiter.png", copy("Jupiter")),
        tile("Zerion", "/assets/img/wallet-zerion.png", copy("Zerion")),
        tile("Other", null, copy("your wallet app"))),
      el("p", { class: "muted small", id: "wallet-how", "aria-live": "polite",
        text: handset && !fresh && !mwLinksFailed ? "Getting wallet links…" : null }));
  }
  if (!mobileWalletReady(mwBack)) box.append(evmSignIn());
}
// A wallet added earlier can sign in too. New here: start with a Solana wallet.
async function evmEnter(w) {
  $("ob-1-err").textContent = "";
  try { await linkEvm(w); await boot(); } catch (e) { $("ob-1-err").textContent = errText(e); }
}
function evmSignIn() {
  const found = $("ob-wallet").querySelector(".ob-here") ? [] : evmFound();
  if (!found.length) return "";
  return el("p", { class: "muted small ob-evm" }, "Added an Ethereum wallet before? Sign in with ", ...found.flatMap((w, i) => [i ? " or " : "", el("button", { type: "button", class: "link small", text: w.name, onclick: () => evmEnter(w) })]));
}
async function copyForWallet(how) {
  try { await navigator.clipboard.writeText(location.href); $("wallet-how").replaceChildren(successCheck(), " Link copied. " + how); }
  catch { $("wallet-how").textContent = how.replace("paste the link", "type " + location.host); }
}
// Every Solana wallet that follows the Wallet Standard (Phantom, Solflare, Backpack, Jupiter and
// others) announces itself here, so Maces is not tied to one wallet.
const WALLETS = new Map(), TRANSACTION_WALLETS = new Set(), SUI_WALLETS = new Set();
function addWallets(...ws) {
  for (const w of ws) {
    if (w?.chains?.includes("sui:mainnet") && w.features?.["sui:signAndExecuteTransaction"] && w.features["standard:connect"]) SUI_WALLETS.add(w);
    if (!w?.chains?.some((c) => c.startsWith("solana:")) || !w.features?.["standard:connect"]) continue;
    if (w.features["solana:signMessage"]) WALLETS.set(w.name, w);
    if (w.features["solana:signTransaction"]) TRANSACTION_WALLETS.add(w);
  }
  if (!S.me && !$("onboarding").hidden) renderObWallet();
  return () => { for (const w of ws) { TRANSACTION_WALLETS.delete(w); SUI_WALLETS.delete(w); } };
}
function discoverWallets() {
  window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: { register: addWallets } }));
}
window.addEventListener("wallet-standard:register-wallet", (ev) => { try { ev.detail({ register: addWallets }); } catch {} });
discoverWallets();
async function signIn(w) {
  $("ob-1-err").textContent = "";
  try { await linkWallet(w); await boot(); } catch (e) { $("ob-1-err").textContent = errText(e); }
}
// Connect a wallet and sign the Maces message. Signed in already, this adds the wallet to your account.
async function linkWallet(w, verifyOnly = false) {
  let address, sign;
  if (w.legacy) {
    const { publicKey } = await w.legacy.connect();
    address = publicKey.toString();
    sign = async (bytes) => (await w.legacy.signMessage(bytes, "utf8")).signature;
  } else {
    const { accounts } = await w.features["standard:connect"].connect();
    const account = accounts.find((a) => a.chains?.some((c) => c.startsWith("solana:"))) ?? accounts[0];
    if (!account) throw new Error("The wallet did not share an account");
    address = account.address;
    sign = async (bytes) => (await w.features["solana:signMessage"].signMessage({ account, message: bytes }))[0].signature;
  }
  if (verifyOnly && !S.me?.wallets.some((item) => item.address === address)) throw new Error("Choose a wallet already linked to this account.");
  const { nonce, message } = await api("POST", "/api/auth/nonce", { address });
  const signature = await sign(new TextEncoder().encode(message));
  return { address, ...(await api("POST", "/api/auth/verify", { address, nonce, signature: btoa(String.fromCharCode(...signature)) })) };
}
// ---- Linking WhatsApp: scan a QR, or type a code WhatsApp sends to your phone ----
// The box is built once per mode, then each poll only swaps the QR picture, the code and the
// countdown, so typing a number or reading the steps is never interrupted.
let waMode = "qr", waSeq = 0, waAuto = false, waExpires = 0;
const WA_STEPS = {
  qr: [["phone", "Open WhatsApp on your phone"], ["more", "Tap Settings on iPhone, or the three-dot menu on Android"], ["link", "Tap Linked devices, then Link a device"], ["scan", "Point your phone at this code"]],
  phone: [["phone", "Type your WhatsApp number, with country code"], ["bell", "WhatsApp on your phone shows a notice: tap it. Or go to Linked devices, Link a device, Link with phone number instead"], ["key", "Type the 8-letter code shown here"]],
};
async function renderObWa() {
  const my = ++waSeq; clearTimeout(timers.wa);
  const box = $("ob-wa");
  if (obStep === 2 && !$("ob-pick").hidden) return; // still choosing between WhatsApp and Telegram
  if (!S.me) { box.replaceChildren(el("p", { class: "muted small", text: "Connect your wallet first." })); return; }
  let s;
  try { s = S.wa = await api("GET", "/api/whatsapp/status"); }
  catch (e) { if (my === waSeq) box.replaceChildren(el("p", { class: "err", text: errText(e) })); return; }
  if (my !== waSeq) return;
  if (s.status === "connected") {
    clearInterval(timers.waTick); delete box.dataset.mode;
    box.replaceChildren(el("div", { class: "wa-ok", role: "status" }, el("span", { class: "wa-ok-ic" }, icon("check", 28)),
      el("div", {}, el("b", { text: "WhatsApp linked" }), el("p", { class: "muted small", text: "Maces now shows up under Linked devices on your phone." })),
      borrowed.length ? el("button", { class: "btn primary", text: "Done", onclick: closeDrawer }) : ""));
    if (borrowed.length) renderWaWarn();
    if (obStep === 2) setTimeout(() => { if (obStep === 2) showOnboarding(3); }, 1200);
    return;
  }
  const waiting = ["connecting", "qr"].includes(s.status);
  // Opening the QR tab starts linking straight away: one less button to find.
  if (!waiting && waMode === "qr" && !waAuto) { waAuto = true; startWa({}); return; }
  drawWa(box, s);
  if (waiting) timers.wa = setTimeout(renderObWa, 2500);
}
function drawWa(box, s) {
  if (box.dataset.mode !== waMode) {
    box.dataset.mode = waMode;
    const tab = (m, label) => el("button", { type: "button", role: "tab", "aria-selected": String(waMode === m), class: waMode === m ? "on" : "",
      onclick: () => { if (waMode === m) return; waMode = m; if (m === "qr" && S.wa?.status === "qr") startWa({ pairingPhone: "" }); else renderObWa(); } }, label);
    const steps = el("ol", { class: "wa-steps" }, ...WA_STEPS[waMode].map(([ic, t], i) => el("li", {}, el("span", { class: "wa-n", text: String(i + 1) }), el("span", { class: "wa-si" }, icon(ic, 16)), el("span", { text: t }))));
    const stage = el("div", { class: "wa-stage", id: "wa-stage" });
    box.replaceChildren(el("div", { class: "seg wa-tabs", role: "tablist", "aria-label": "How to link" }, tab("qr", "Scan QR code"), tab("phone", "Use phone number")),
      el("div", { class: "wa-grid" }, stage, steps),
      el("p", { class: "wa-status", id: "wa-status", role: "status", "aria-live": "polite" }));
  }
  const stage = $("wa-stage"), status = $("wa-status");
  const waiting = ["connecting", "qr"].includes(s.status);
  if (waMode === "qr") {
    if (s.qrDataUrl) {
      let img = stage.querySelector("img");
      if (!img) { stage.replaceChildren(el("div", { class: "qr" }, el("img", { alt: "WhatsApp link code. Scan it from Linked devices in WhatsApp." })), el("div", { class: "wa-timer" }, el("i", { id: "wa-bar" })), el("span", { class: "wa-left", id: "wa-left" })); img = stage.querySelector("img"); }
      if (img.getAttribute("src") !== s.qrDataUrl) img.src = s.qrDataUrl;
      if (s.qrExpiresInMs != null) waExpires = Date.now() + s.qrExpiresInMs;
      tickWa(); clearInterval(timers.waTick); timers.waTick = setInterval(tickWa, 1000);
    } else if (waiting) stage.replaceChildren(el("div", { class: "qr wa-wait" }, el("span", { class: "spin", "aria-hidden": "true" }), el("span", { class: "muted small", text: "Getting a code from WhatsApp…" })));
    else stage.replaceChildren(el("div", { class: "qr wa-wait" }, el("button", { class: "btn primary", text: s.status === "idle" ? "Show QR code" : "Show a new QR code", onclick: () => startWa({}) })));
    status.replaceChildren(waiting && !s.qrDataUrl ? el("span", {}, el("i", { class: "ldot live", "aria-hidden": "true" }), "Waiting for WhatsApp") : "");
  } else {
    clearInterval(timers.waTick);
    if (!stage.querySelector(".wa-phone")) {
      const num = el("input", { class: "field", id: "wa-num", placeholder: "2348012345678", inputmode: "tel", autocomplete: "tel", "aria-label": "WhatsApp number with country code" });
      const go = el("button", { class: "btn primary", text: "Get code", onclick: () => { const v = num.value.trim(); if (!/^\+?[0-9 ]{8,20}$/.test(v)) { $("ob-2-err").textContent = "Type your number with country code, digits only, for example 2348012345678."; return; } startWa({ pairingPhone: v }); } });
      num.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); go.click(); } });
      stage.replaceChildren(el("div", { class: "wa-phone" }, el("label", { class: "small muted", for: "wa-num", text: "Your WhatsApp number" }), el("div", { class: "row" }, num, go), el("div", { class: "wa-code", id: "wa-code" })));
    }
    const code = $("wa-code");
    if (s.pairingCode) {
      const c = s.pairingCode.replace(/[^A-Z0-9]/gi, "").toUpperCase();
      if (code.dataset.c !== c) {
        code.dataset.c = c;
        code.replaceChildren(el("span", { class: "small muted", text: "Type this in WhatsApp" }),
          el("div", { class: "wa-boxes", "aria-label": "Code " + c.split("").join(" ") }, ...c.slice(0, 4).split("").map((x) => el("b", { text: x })), el("i", { "aria-hidden": "true" }), ...c.slice(4).split("").map((x) => el("b", { text: x }))),
          el("button", { type: "button", class: "link small", onclick: async () => { try { await navigator.clipboard.writeText(c); toast("Code copied"); } catch { toast(c); } } }, icon("copy", 14), "Copy code"));
      }
    } else { code.textContent = ""; delete code.dataset.c; }
    status.replaceChildren(s.pairingCode ? el("span", {}, el("i", { class: "ldot live", "aria-hidden": "true" }), "Waiting for you to type the code") : "");
  }
}
function tickWa() {
  const left = Math.max(0, Math.ceil((waExpires - Date.now()) / 1000));
  const bar = $("wa-bar"), txt = $("wa-left");
  if (!bar || !txt) { clearInterval(timers.waTick); return; }
  bar.style.width = Math.min(100, (left / 60) * 100) + "%";
  txt.replaceChildren(el("i", { class: "ldot live", "aria-hidden": "true" }), left > 0 ? `Waiting for scan · new code in ${left}s` : "Refreshing the code…");
}
async function startWa(body) {
  $("ob-2-err").textContent = "";
  try { await api("POST", "/api/whatsapp/connect", body); await renderObWa(); } catch (e) { $("ob-2-err").textContent = errText(e); }
}

// ---- Telegram: linked like WhatsApp, your own account (QR code, or phone number and code) ----
S.tg = null; S.app = localStorage.getItem("maces.app") === "telegram" ? "telegram" : "whatsapp";
const tgOn = () => !!S.tg && S.tg.status !== "off";
const TG_STEPS = {
  qr: [["phone", "Open Telegram on your phone"], ["more", "Go to Settings, then Devices"], ["link", "Tap Link Desktop Device"], ["scan", "Point your phone at this code"]],
  phone: [["phone", "Type your Telegram number, with country code"], ["bell", "Telegram sends a login code to your Telegram app"], ["key", "Type that code here"]],
};
let tgMode = "qr", tgSeq = 0, tgExpires = 0, tgAuto = false;
async function loadTg() { S.tg = await api("GET", "/api/telegram/status").catch(() => S.tg); markApp(); return S.tg; }
// Telegram gets its own colours (the same theme in Telegram's sky), so you always know which app you are in.
function markApp() { if (tgOn() && S.app === "telegram") document.documentElement.dataset.app = "telegram"; else delete document.documentElement.dataset.app; }
function setApp(app) { S.app = app; localStorage.setItem("maces.app", app); markApp(); }
let appAnim = false;
// One button that flips between WhatsApp and Telegram; it shows the app you are looking at.
// Only there when this server has Telegram set up.
function appSwitch(onPick) {
  const tg = S.app === "telegram", name = tg ? "Telegram" : "WhatsApp", other = tg ? "WhatsApp" : "Telegram";
  const ic = icon(tg ? "tg" : "wa", 17);
  if (appAnim) ic.classList.add("app-in", tg ? "app-in-tg" : "app-in-wa");
  return el("button", { type: "button", class: "app-sw", "data-app": S.app, title: `${name} chats · tap for ${other}`, "aria-label": `Showing ${name} chats. Switch to ${other}`,
    onclick: (ev) => {
      // The colours change with the same growing circle as the theme switch, from this button.
      appAnim = true;
      reveal(ev.currentTarget, () => { setApp(tg ? "whatsapp" : "telegram"); onPick(S.app); });
      setTimeout(() => { appAnim = false; }, 0);
    } }, ic);
}
async function startTg(box, body, onLinked) {
  const err = box.querySelector(".tg-err"); if (err) err.textContent = "";
  try { await api("POST", "/api/telegram/connect", body); } catch (e) { if (err) err.textContent = errText(e); return; }
  drawTg(box, onLinked);
}
async function answerTg(box, kind, value, onLinked) {
  const err = box.querySelector(".tg-err"); if (err) err.textContent = "";
  try { await api("POST", "/api/telegram/answer", { kind, value }); } catch (e) { if (err) err.textContent = errText(e); return; }
  delete box.dataset.mode; drawTg(box, onLinked);
}
function tickTg() {
  const left = Math.max(0, Math.ceil((tgExpires - Date.now()) / 1000));
  const bar = $("tg-bar"), txt = $("tg-left");
  if (!bar || !txt) { clearInterval(timers.tgTick); return; }
  bar.style.width = Math.min(100, (left / 30) * 100) + "%";
  txt.replaceChildren(el("i", { class: "ldot live", "aria-hidden": "true" }), left > 0 ? `Waiting for scan · new code in ${left}s` : "Refreshing the code…");
}
// The same steps and look as linking WhatsApp. Polls Telegram while it waits for you.
async function drawTg(box, onLinked) {
  const my = ++tgSeq; clearTimeout(timers.tg);
  const s = await loadTg();
  if (my !== tgSeq || !box.isConnected) return;
  if (!s || s.status === "off") { box.replaceChildren(el("p", { class: "muted small", text: "Telegram is not set up on this server yet." })); return; }
  if (s.status === "connected") {
    clearInterval(timers.tgTick); delete box.dataset.mode;
    box.replaceChildren(el("div", { class: "wa-ok", role: "status" }, el("span", { class: "wa-ok-ic" }, icon("check", 28)),
      el("div", {}, el("b", { text: "Telegram linked" }), el("p", { class: "muted small", text: "Maces now shows up under Devices in Telegram." }))));
    onLinked?.(); return;
  }
  if (tgMode === "qr" && ["idle", "logged_out"].includes(s.status) && !tgAuto) { tgAuto = true; return startTg(box, {}, onLinked); }
  const stage = s.status === "password" ? "password" : s.status === "code" ? "code" : tgMode;
  if (box.dataset.mode !== stage) {
    box.dataset.mode = stage; clearInterval(timers.tgTick);
    const tab = (m, label) => el("button", { type: "button", role: "tab", "aria-selected": String(tgMode === m), class: tgMode === m ? "on" : "",
      onclick: () => { if (tgMode === m) return; tgMode = m; delete box.dataset.mode; if (m === "qr") startTg(box, {}, onLinked); else drawTg(box, onLinked); } }, label);
    const steps = el("ol", { class: "wa-steps" }, ...TG_STEPS[stage === "qr" ? "qr" : "phone"].map(([ic, t], i) => el("li", {}, el("span", { class: "wa-n", text: String(i + 1) }), el("span", { class: "wa-si" }, icon(ic, 16)), el("span", { text: t }))));
    const st = el("div", { class: "wa-stage tg-stage" });
    const input = (id, label, attrs, btn, send) => {
      const f = el("input", { class: "field", id, "aria-label": label, ...attrs });
      const go = el("button", { class: "btn primary", text: btn, onclick: () => send(f.value.trim()) });
      f.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); go.click(); } });
      return el("div", { class: "wa-phone" }, el("label", { class: "small muted", for: id, text: label }), el("div", { class: "row" }, f, go));
    };
    if (stage === "phone") st.append(input("tg-num", "Your Telegram number", { placeholder: "2348012345678", inputmode: "tel", autocomplete: "tel" }, "Get code", (v) => {
      if (!/^\+?[0-9 ]{8,20}$/.test(v)) { box.querySelector(".tg-err").textContent = "Type your number with country code, digits only, for example 2348012345678."; return; }
      startTg(box, { phone: v }, onLinked);
    }));
    if (stage === "code") st.append(input("tg-code", "Login code from Telegram", { placeholder: "12345", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 8 }, "Sign in", (v) => v && answerTg(box, "code", v, onLinked)));
    if (stage === "password") st.append(input("tg-pw", "Your Telegram two-step password", { type: "password", autocomplete: "current-password" }, "Sign in", (v) => v && answerTg(box, "password", v, onLinked)),
      el("p", { class: "muted small tg-hint" }), el("p", { class: "muted small", text: "Maces passes it to Telegram once and never keeps it." }));
    box.replaceChildren(stage === "qr" || stage === "phone" ? el("div", { class: "seg wa-tabs", role: "tablist", "aria-label": "How to link" }, tab("qr", "Scan QR code"), tab("phone", "Use phone number")) : "",
      el("div", { class: "wa-grid" }, st, steps),
      el("p", { class: "wa-status tg-status", role: "status", "aria-live": "polite" }), el("p", { class: "err tg-err", role: "alert" }));
    st.querySelector("input")?.focus();
  }
  const st = box.querySelector(".tg-stage"), status = box.querySelector(".tg-status");
  const waiting = ["connecting", "qr", "code", "password"].includes(s.status);
  if (s.error) box.querySelector(".tg-err").textContent = s.error;
  const hint = box.querySelector(".tg-hint"); if (hint) hint.textContent = s.hint ? `Hint: ${s.hint}` : "";
  if (stage === "qr") {
    if (s.qrDataUrl) {
      let img = st.querySelector("img");
      if (!img) { st.replaceChildren(el("div", { class: "qr" }, el("img", { alt: "Telegram login code. Scan it from Settings, Devices in Telegram." })), el("div", { class: "wa-timer" }, el("i", { id: "tg-bar" })), el("span", { class: "wa-left", id: "tg-left" })); img = st.querySelector("img"); }
      if (img.getAttribute("src") !== s.qrDataUrl) img.src = s.qrDataUrl;
      if (s.qrExpiresInMs != null) tgExpires = Date.now() + s.qrExpiresInMs;
      tickTg(); clearInterval(timers.tgTick); timers.tgTick = setInterval(tickTg, 1000);
    } else if (waiting) st.replaceChildren(el("div", { class: "qr wa-wait" }, el("span", { class: "spin", "aria-hidden": "true" }), el("span", { class: "muted small", text: "Getting a code from Telegram…" })));
    else st.replaceChildren(el("div", { class: "qr wa-wait" }, el("button", { class: "btn primary", text: "Show QR code", onclick: () => startTg(box, {}, onLinked) })));
    status.replaceChildren(waiting && !s.qrDataUrl ? el("span", {}, el("i", { class: "ldot live", "aria-hidden": "true" }), "Waiting for Telegram") : "");
  } else status.replaceChildren(s.status === "connecting" ? el("span", {}, el("i", { class: "ldot live", "aria-hidden": "true" }), "Signing in to Telegram") : "");
  if (waiting) timers.tg = setTimeout(() => drawTg(box, onLinked), 2500);
}
function openLinkTg() {
  const body = openDrawer(); $("drawer").classList.add("wa-link");
  const box = el("div", { class: "tg-link" });
  body.append(el("h2", { text: "Link Telegram" }), box,
    el("div", { class: "note", text: "Maces only reads the Telegram chats you choose. Everything else is ignored and never stored. Unlink any time." }));
  tgMode = "qr"; tgAuto = false;
  drawTg(box, () => {
    renderChatList(); renderWaWarn();
    box.append(el("button", { class: "btn primary", text: "Choose Telegram chats", onclick: () => { setApp("telegram"); openAddChats(); } }));
  });
}
// The list can hold thousands of chats (every saved contact). Rows are drawn in batches as you
// scroll, and search runs over the data, so opening it stays quick on any computer.
let obAll = [], obPicked = new Set(), obDraw = null;
const OB_BATCH = 60;
async function loadObChats(keep = false) {
  const box = $("ob-chats"); box.textContent = ""; obAll = []; if (keep !== true) obPicked = new Set();
  if (!S.tg) await loadTg();
  // WhatsApp or Telegram; chats picked in one stay picked while you look at the other.
  const slot = $("ob-app"); slot.hidden = !tgOn();
  slot.replaceChildren(tgOn() ? appSwitch(() => { $("ob-find").value = ""; $("ob-lookup").textContent = ""; $("ob-3-err").textContent = ""; loadObChats(true); }) : "");
  const tg = tgOn() && S.app === "telegram";
  if (tg && S.tg.status !== "connected") {
    const link = el("div", { class: "tg-link" }); box.append(link); tgMode = "qr"; tgAuto = false;
    drawTg(link, () => setTimeout(() => { if (link.isConnected) loadObChats(true); }, 900));
    return;
  }
  box.append(el("p", { class: "muted small", text: "Loading your chats…" }));
  const app = tg ? "Telegram" : "WhatsApp";
  try {
    const { chats } = await api("GET", tg ? "/api/telegram/chats" : "/api/whatsapp/chats");
    obAll = chats;
    if (!chats.length) { box.textContent = ""; box.append(el("p", { class: "muted small", text: `No chats found yet. ${app} can take a minute to send them after linking.` }), el("button", { class: "btn small", text: "Try again", onclick: () => loadObChats(true) })); return; }
    renderObList();
    updateContinue();
  } catch (e) { box.textContent = ""; $("ob-3-err").textContent = errText(e); }
}
function obQuery() {
  const q = $("ob-find").value.trim().toLowerCase(), digits = q.replace(/\D/g, "");
  return { q, digits, isNum: /^\+?[0-9 ()-]{7,}$/.test(q) && digits.length >= 7 };
}
function renderObList() {
  const box = $("ob-chats"); box.textContent = ""; obDraw?.disconnect(); obDraw = null;
  const { q, digits, isNum } = obQuery();
  const hit = (c) => {
    if (!q) return true;
    const find = c._find ??= ((c.title || "") + " " + (c.phone || (/@(lid|tgg?)$/.test(c.jid) ? "" : c.jid.split("@")[0]))).toLowerCase();
    return find.includes(q) || (isNum && find.replace(/\D/g, "").includes(digits));
  };
  const followedAll = obAll.filter((c) => c.followed);
  const showFollowed = localStorage.getItem("maces.hideFollowed") !== "1";
  const items = [];
  // Typing a name or number shows just the matches; otherwise the followed chats can be folded away.
  if (!q && followedAll.length) {
    const sw = el("input", { type: "checkbox", role: "switch", id: "ob-show-followed", checked: showFollowed,
      onchange: (ev) => { localStorage.setItem("maces.hideFollowed", ev.target.checked ? "0" : "1"); renderObList(); } });
    box.append(el("div", { class: "ob-group-h" }, el("span", { text: `Already following · ${followedAll.length}` }), el("label", { class: "ob-sw", for: "ob-show-followed" }, el("span", { text: "Show" }), sw)));
    if (showFollowed) items.push(...followedAll);
    items.push("rest");
  } else if (q) items.push(...followedAll.filter(hit));
  for (const c of obAll) if (!c.followed && hit(c)) items.push(c);
  if (items.at(-1) === "rest") items.pop();
  let at = 0;
  const more = el("div", { class: "ob-more", "aria-hidden": "true" });
  const drawBatch = () => {
    const frag = document.createDocumentFragment();
    for (const end = Math.min(items.length, at + OB_BATCH); at < end; at++) {
      const it = items[at];
      frag.append(it === "rest" ? el("div", { class: "ob-group-h ob-rest", text: "Other chats" }) : obChatRow(it));
    }
    more.before(frag);
    if (at >= items.length) { obDraw?.disconnect(); more.remove(); }
  };
  box.append(more);
  drawBatch();
  if (at < items.length) { obDraw = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) drawBatch(); }, { rootMargin: "400px" }); obDraw.observe(more); }
  const shown = items.filter((x) => x !== "rest").length;
  const look = $("ob-lookup"); look.textContent = "";
  if (isNum && !shown && !(tgOn() && S.app === "telegram")) look.append(el("button", { class: "btn small", text: `Find +${digits} on WhatsApp`, onclick: async (ev) => {
    ev.target.disabled = true; $("ob-3-err").textContent = "";
    try {
      const { chat } = await api("POST", "/api/whatsapp/lookup", { phone: digits });
      if (!obAll.some((c) => c.jid === chat.jid)) obAll.unshift(chat);
      if (!chat.followed) obPicked.add(chat.jid);
      $("ob-find").value = ""; renderObList(); updateContinue();
    } catch (e) { $("ob-3-err").textContent = errText(e); ev.target.disabled = false; }
  } }));
  if (q && !shown && !isNum) box.append(el("p", { class: "muted small", text: "No chats match. Try a name or a phone number." }));
}
function obChatRow(c) {
  const sub = el("div", { class: "muted small" });
  const setSub = () => { sub.textContent = (c.kind === "group" ? `Group · ${c.memberCount ?? "?"}` : "Direct chat") + (c.followed ? " · following" : ""); };
  setSub();
  // A followed chat's switch unfollows it (after a confirm); the others are picked to follow.
  const cb = el("input", { type: "checkbox", role: "switch", "data-jid": c.jid, checked: c.followed || obPicked.has(c.jid), onchange: async () => {
    if (!c.followed) { if (cb.checked) obPicked.add(c.jid); else obPicked.delete(c.jid); updateContinue(); return; }
    if (cb.checked) return;
    cb.checked = true;
    if (!c.conversationId) { $("ob-3-err").textContent = "Open this chat's settings to unfollow it."; return; }
    if (!(await confirmBox({ title: `Unfollow ${c.title || "this chat"}?`, body: "It leaves your chat list. You can follow it again any time.", ok: "Unfollow" }))) return;
    try {
      await api("DELETE", `/api/conversations/${c.conversationId}/follow`);
      if (S.convoId === c.conversationId) S.convoId = null;
      c.followed = false; c.conversationId = null; cb.checked = false; setSub();
      refreshList(); toast(`Unfollowed ${c.title || "chat"}`);
    } catch (e) { $("ob-3-err").textContent = errText(e); }
  } });
  return el("label", {}, cb, avatar(c.title, "", c.kind === "group", "/api/wa-pic/" + encodeURIComponent(c.jid)), el("span", {}, el("b", { text: c.title || "Chat" }), sub));
}
let obFindT = null;
$("ob-find").addEventListener("input", () => { clearTimeout(obFindT); obFindT = setTimeout(renderObList, 120); });
function updateContinue() {
  const b = $("ob-continue"); b.disabled = !obPicked.size && !S.convos.length;
  // In the drawer (Add chats) the button says how many you picked.
  if (!$("drawer").hidden) b.textContent = obPicked.size ? `Follow ${obPicked.size} selected` : "Follow selected";
}
$("ob-continue").addEventListener("click", async () => {
  $("ob-3-err").textContent = "";
  const jids = [...obPicked];
  try {
    if (jids.length) { const r = await api("POST", "/api/conversations/follow", { jids }); if (r.conversationIds?.[0]) S.convoId = r.conversationIds[0]; }
    S.convos = (await api("GET", "/api/conversations")).conversations;
    closeDrawer(); showWorkspace();
  } catch (e) { $("ob-3-err").textContent = errText(e); }
});
$("ob-skip").addEventListener("click", showWorkspace);
$("ob-use-tg").addEventListener("click", () => { setApp("telegram"); showOnboarding(3); });

// ================= Notifications (Web Push) =================
// Off until switched on here. Each device is its own switch: turning it on asks the browser's permission
// and subscribes just this browser. Then the kinds below choose what comes through.
const pushOk = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const b64u = (s) => { const b = atob((s + "=".repeat((4 - (s.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
async function pushSub() { const reg = await navigator.serviceWorker?.getRegistration(); return reg ? reg.pushManager.getSubscription() : null; }
function notifySection(sec, row) {
  const box = sec("notifications", "Notifications");
  box.querySelector("h3").append(infoDot("About notifications", "Like WhatsApp's: they reach this phone or computer even when Maces is closed. None show while you're looking at Maces. Each device has its own switch. The content is encrypted on its way to your device. Turn off 'Show message text' to see only who wrote."));
  if (!pushOk()) { box.append(el("p", { class: "muted small", text: /iPhone|iPad/.test(navigator.userAgent) ? "On iPhone, first add Maces to your Home Screen (Share, then Add to Home Screen), open it from there, then turn this on." : "This browser can't show notifications." })); return box; }
  const main = el("input", { type: "checkbox", role: "switch", "aria-label": "Notifications on this device" });
  const mainRow = row("On this device", "Off by default. Your browser asks once for permission.", main);
  const kinds = el("div", { class: "set-push-kinds" });
  const test = el("button", { type: "button", class: "btn small", text: "Send a test", onclick: async () => { try { const r = await api("POST", "/api/push/test"); const mine = await pushSub().catch(() => null);
    recheck(); toast(!r.devices ? "No device is turned on. Switch 'On this device' off and on again" : !mine ? `Sent to ${r.devices} other device${r.devices > 1 ? "s" : ""}, but not this one. Switch 'On this device' off and on again` : r.failed.length ? `Sent to ${r.sent} of ${r.devices} devices (error ${r.failed.join(", ")})` : `Sent to ${r.devices} device${r.devices > 1 ? "s" : ""}. It should appear in a few seconds`); } catch (e) { toast(errText(e)); } } });
  const later = el("button", { type: "button", class: "btn small", text: "Test in 15 s", onclick: async () => { try { await api("POST", "/api/push/test?later=1"); toast("Now close or minimise Maces. The test arrives in 15 seconds"); } catch (e) { toast(errText(e)); } } });
  const status = el("p", { class: "muted small", "aria-live": "polite" });
  const lastSent = (d) => { status.textContent = !d ? "" : d.lastError ? `Last try for this device failed (error ${d.lastError}). Switch 'On this device' off and on again.` : d.lastOkAt ? `Last notification for this device was handed to your phone's push service ${noteWhen(d.lastOkAt)}. If it didn't show, your phone held it back.` : "Nothing sent to this device yet."; };
  const recheck = () => setTimeout(async () => { const sub = await pushSub().catch(() => null); if (sub) lastSent((await api("GET", "/api/push?endpoint=" + encodeURIComponent(sub.endpoint)).catch(() => ({}))).thisDevice); }, 2500);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && status.isConnected) recheck(); });
  const testRow = row("Send to enabled devices", "Sends one notification to every device you've turned on. If nothing comes, check that notifications are allowed for your browser in the phone's settings. \"Test in 15 s\" lets you close Maces first.", el("span", { class: "set-btns" }, test, later));
  testRow.classList.add("set-col");
  const delivery=el("details",{class:"set-delivery"},
    el("summary",{}, "Test notifications",icon("chev",16)),testRow,status);
  box.append(mainRow, kinds);
  let prefs = {};
  const drawKinds = () => {
    kinds.hidden = !main.checked;
    kinds.replaceChildren(el("h4",{text:"Notify me about"}), ...[["messages", "Chat messages", "New messages in chats you follow."], ["calls", "Calls", "Every new call in chats you follow."], ["callers", "Callers you follow", "Set up with the bell in Top callers."], ["copies", "Copying", "A trade to review, or a sale to decide on."], ["alerts", "Price alerts", "Your coin and price alerts."], ["payments", "Payments", "When someone sends you tokens or asks the chat for some."], ["preview", "Show message text", "Off: only who wrote, not what."]].map(([k, t, d]) => {
      const sw = el("input", { type: "checkbox", role: "switch", "aria-label": t, checked: prefs[k] !== false });
      const r = row(t, d, sw);
      sw.addEventListener("change", async () => { try { prefs = (await api("PUT", "/api/push/prefs", { [k]: sw.checked })).prefs; savedTick(r); } catch (e) { sw.checked = !sw.checked; toast(errText(e)); } });
      return r;
    }));
    kinds.lastElementChild.before(el("h4",{text:"Privacy"}));
    kinds.append(delivery);
  };
  (async () => {
    const sub = await pushSub().catch(() => null);
    try { const r = await api("GET", "/api/push" + (sub ? "?endpoint=" + encodeURIComponent(sub.endpoint) : "")); prefs = r.prefs || {}; box.dataset.key = r.publicKey || ""; lastSent(r.thisDevice);
      main.checked = Notification.permission === "granted" && !!sub && !!r.thisDevice;
    } catch { main.checked = false; }
    drawKinds();
  })();
  main.addEventListener("change", async () => {
    main.disabled = true;
    try {
      if (main.checked) {
        if (!box.dataset.key) throw new Error("Notifications aren't set up on the server yet");
        const perm = await Notification.requestPermission();
        if (perm !== "granted") throw new Error(perm === "denied" ? "Notifications are blocked for Maces. Allow them in your browser's site settings, then try again." : "Permission wasn't given");
        const reg = (await navigator.serviceWorker.getRegistration()) || (await navigator.serviceWorker.register("/sw.js"));
        await navigator.serviceWorker.ready;
        const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(box.dataset.key) }));
        await api("POST", "/api/push/subscribe", sub.toJSON());
        toast("Notifications on for this device");
      } else {
        const sub = await pushSub();
        if (sub) { await api("POST", "/api/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
        toast("Notifications off for this device");
      }
      savedTick(mainRow);
    } catch (e) { main.checked = !main.checked; toast(e.message || errText(e)); }
    main.disabled = false; drawKinds();
  });
  return box;
}
// A notification's button: Reply puts the cursor in that chat's message box; Buy opens the coin's buy sheet.
function notifAction(qs) {
  if (qs.get("reply")) { if (phone.matches) setMView("chat"); $("composer")?.querySelector("textarea, input, [contenteditable]")?.focus(); }
  const buy = qs.get("buy"); if (buy && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(buy)) openTokenSheet(buy, "buy");
}
// "?copy=12" is an offer to review, "?sale=12" a question about selling.
function openCopyLink(qs) {
  const id = (k) => { const v = qs.get(k); return v && /^\d{1,15}$/.test(v) ? Number(v) : null; }, buy = id("copy"), sale = id("sale");
  if (buy == null && sale == null) return false;
  if (buy != null) openOffer(buy); else openSale(sale);
  return true;
}
// Tapping a notification while Maces is open: jump to that chat.
navigator.serviceWorker?.addEventListener("message", (e) => {
  if (e.data?.type !== "open") return;
  if (openCopyLink(new URL(e.data.url, location.origin).searchParams)) return;
  const id = Number(new URL(e.data.url, location.origin).searchParams.get("chat"));
  if (id && S.convos?.some((c) => c.id === id)) { closeDrawer?.(); openConvo(id); if (phone.matches) setMView("chat"); setTimeout(() => notifAction(new URL(e.data.url, location.origin).searchParams), 400); }
});
// ================= Workspace =================
// Read-only EVM calls never enter the Solana token, trade or portfolio stores.
const networks={solana:"Solana",ethereum:"Ethereum",base:"Base",bsc:"BNB Chain",hyperevm:"HyperEVM"};
// Perps on Hyperliquid are not coins on a chain: they have their own screens, under the same switch in Settings.
const PERP="hyperliquid",netName=n=>n===PERP?"Hyperliquid":n==="sui"?"Sui":networks[n]||n;
const mc={on:false,enabled:["solana"],filter:"",chat:null,group:[],mine:[],version:0};
const enabledChain=n=>mc.enabled.includes(n);
const showChain=n=>enabledChain(n)&&(!mc.filter||mc.filter===n);
// A coin on another chain is always named with its chain: the same address can exist on several.
const evmNet=x=>x?.network&&x.network!=="solana"?x.network:null;
const coinKey=x=>evmNet(x)?x.network+":"+x.address:x.address;
const tokenUrl=(x,rest="",qs="")=>"/api/market/tokens/"+x.address+rest+(evmNet(x)?"?net="+x.network+(qs?"&"+qs:""):qs?"?"+qs:"");
// What Explore and search ask for: the picked chain, else every chain switched on in Settings.
const askChains=()=>mc.on?"&chains="+(EXP.chain||mc.enabled.join(",")):"";
const manyChains=()=>mc.on&&mc.enabled.length>1;
// Where Maces can swap: Solana always, the other chains when the server has them on.
const canSwapOn=x=>!evmNet(x)||(EVM_CHAINS.includes(x.network)&&!!S.me?.evmSwaps);
const buyCoin=x=>openMarket(null,x.address,"swap",{network:x.network});
// "base:0x…" back into a coin. Solana addresses come as they are.
const coinOf=k=>{const m=/^(ethereum|base|bsc|hyperevm):(0x[0-9a-f]{40})$/.exec(k||"");return m?{network:m[1],address:m[2]}:{address:k}};
const openCoin=k=>{const c=coinOf(k);openMarket(null,c.address,null,{network:c.network})};
/** What you can do with anything Maces lists, always in this order: buy or trade it, pin a call, set an alert, share or copy it.
 *  `items`: [icon, label, action, label for screen readers]. The first is the main one. */
const rowActs=(...items)=>el("span",{class:"ex-acts"},...items.filter(Boolean).map(([ic,t,fn,say],i)=>i||t==="Pin"?el("button",{type:"button",class:"nt-tool","aria-label":say,title:say,onclick:fn},icon(ic,15)):el("button",{type:"button",class:"btn small primary ex-buy","aria-label":say,onclick:fn},icon(ic,14),t)));
const actBar=(...items)=>{const k=items.filter(Boolean);return el("div",{class:"mk-btns act-bar"+(k.length>3?" four":k.length===3?" three":" two")},...k.map(([ic,t,fn,main])=>el("button",{type:"button",class:"mk-btn"+(main?" swap":""),onclick:fn},icon(ic,16),t)))};
function chainLogo(n){
  const logo=svgEl("svg",{viewBox:"0 0 20 20",width:16,height:16,"aria-label":netName(n),role:"img"});
  const hyper=[["#0f3b35","M5 0H15Q20 0 20 5V15Q20 20 15 20H5Q0 20 0 15V5Q0 0 5 0Z"],["#97fce4","M3 10c0-3 1.3-5 3.2-5 2.300 0 2.200 3 3.800 3s1.500-3 3.800-3C15.700 5 17 7 17 10s-1.300 5-3.200 5c-2.300 0-2.200-3-3.800-3s-1.500 3-3.800 3C4.300 15 3 13 3 10Z"]];
  const paths={
    sui:[["#4da2ff","M5 0H15Q20 0 20 5V15Q20 20 15 20H5Q0 20 0 15V5Q0 0 5 0Z"],["#fff","M10 3.200C12.800 6.600 15 9.300 15 12a5 5 0 0 1-10 0C5 9.300 7.200 6.600 10 3.200Z"]],
    hyperevm:hyper,hyperliquid:hyper,
    ethereum:[["#91aaff","M10 0 3 11 10 15 17 11Z M3 12 10 20 17 12 10 16Z"],["#5574dd","M10 0v15l7-4Z"]],
    bsc:[["#e8ae14","M10 0 4 6 6 8 10 4 14 8 16 6ZM0 10l3-3 3 3-3 3ZM7 10l3-3 3 3-3 3ZM14 10l3-3 3 3-3 3ZM4 14l2-2 4 4 4-4 2 2-6 6Z"]],
    base:[["#2864ff","M1 1H19V19H1Z"]],
    solana:[["#26c399","M4 2H20L16 6H0Z"],["#7599ff","M0 8H16L20 12H4Z"],["#a371ed","M4 14H20L16 18H0Z"]]
  };
  for(const [fill,d] of paths[n])logo.append(svgEl("path",{fill,d}));
  return el("span",{class:"mc-logo",title:netName(n)},logo);
}
function chainButton(text,onclick,n){
  return el("button",{type:"button",class:"btn small",onclick},n?chainLogo(n):"",text);
}
// The chain filter: one small button like the others beside it. "All chains" unless you pick one.
function chainMenu(value,change){
  if(!manyChains())return "";
  return pickMenu({label:"Chain",menu:"Show coins on",value,change,items:[["","All chains"],...mc.enabled.map(n=>[n,networks[n]])],pic:n=>n?chainLogo(n):icon("layout",16),
    face:value?chainLogo(value):el("span",{class:"mc-dots","aria-hidden":"true"},...mc.enabled.map(chainLogo))});
}
/** A small dropdown: the choice on a button, the rest in a list under it. */
function pickMenu({label,menu:title,value,change,items,pic=()=>"",face=""}){
  const b=el("button",{type:"button",class:"btn small mc-pick"+(value?" on":""),"aria-haspopup":"menu","aria-expanded":"false","aria-label":label+": "+items.find(x=>x[0]===value)[1]},
    face,el("span",{text:items.find(x=>x[0]===value)[1]}),icon("chev",13));
  b.addEventListener("click",ev=>{
    ev.preventDefault();
    if(document.querySelector(".mc-menu"))return document.querySelector(".mc-menu").shut();
    const opts={capture:true,passive:true};
    const shut=()=>{menu.remove();b.setAttribute("aria-expanded","false");document.removeEventListener("pointerdown",away,true);document.removeEventListener("keydown",key,true);document.removeEventListener("scroll",scroll,true);document.removeEventListener("touchstart",away,opts)};
    const away=e=>{if(!menu.contains(e.target)&&!b.contains(e.target))shut()};
    const scroll=e=>{if(!menu.contains(e.target))shut()};
    const key=e=>{
      const items=[...menu.children],i=items.indexOf(document.activeElement);
      if(e.key==="Escape"){e.preventDefault();e.stopPropagation();shut();b.focus()}
      else if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();items[(i+(e.key==="ArrowDown"?1:-1)+items.length)%items.length].focus()}
    };
    const item=([n,t,c])=>el("button",{type:"button",role:"menuitemradio","aria-checked":String(value===n),class:"ci-mi"+(value===n?" on":""),onclick:()=>{shut();if(n!==value)change(n)}},
      pic(n),el("span",{class:"grow",text:t}),c!=null?el("small",{class:"muted",text:String(c)}):"",value===n?icon("check",16):"");
    const menu=el("div",{class:"ci-menu mc-menu",role:"menu","aria-label":title},...items.map(item));
    menu.shut=shut;document.body.append(menu);b.setAttribute("aria-expanded","true");
    const r=b.getBoundingClientRect(),w=menu.offsetWidth,h=menu.offsetHeight;
    menu.style.left=Math.max(8,Math.min(r.left,innerWidth-w-8))+"px";
    menu.style.top=(r.bottom+h+8>innerHeight?Math.max(8,r.top-h-6):r.bottom+6)+"px";
    menu.querySelector(".on")?.focus({preventScroll:true});
    document.addEventListener("pointerdown",away,true);document.addEventListener("keydown",key,true);document.addEventListener("scroll",scroll,true);document.addEventListener("touchstart",away,opts);
  });
  return b;
}
async function loadChains(){
  const prefs=await api("GET","/api/chains").catch(()=>null);
  if(!prefs?.enabled)return;
  mc.on=true;mc.enabled=prefs.networks;
  chainPrompt();renderPinBar();renderBoard();renderMarketRow();if(S.convoId)loadNetworkCalls(S.convoId);loadNetworkCalls(null);
}
async function loadNetworkCalls(id){
  loadPerpCalls(id);loadPredCards(id);loadPinnedPreds(id);loadNftChat(id);loadNftPins();
  if(!mc.on||id===0||!mc.enabled.some(n=>n!=="solana"))return;
  const version=mc.version;
  const data=await api("GET","/api/chains/calls"+(id?"?chat="+id:"")).catch(()=>null);
  if(!data||version!==mc.version||id&&id!==S.convoId)return;
  if(id){
    mc.chat=id;mc.group=data.calls;
    const log=$("messages"), stick=log.scrollHeight-log.scrollTop-log.clientHeight<60;
    for(const row of $("messages").querySelectorAll(".msg[data-mid]")){
      row.querySelectorAll(".mc-inline").forEach(x=>x.remove());
      networkCards(row,Number(row.dataset.mid));
    }
    if(stick)log.scrollTop=log.scrollHeight;
  }else mc.mine=data.calls;
  if(S.gen)renderMarketRow();
}
function chainSettings(sec,row){
  const inputs={};
  async function save(n){
    const input=inputs[n],list=Object.keys(networks).filter(k=>inputs[k].checked);
    if(!list.length){input.checked=true;return toast("Keep one chain on")}
    for(const x of Object.values(inputs))x.disabled=true;
    try{
      await api("POST","/api/chains",{networks:list});
      mc.enabled=list;mc.version++;mc.group=[];mc.mine=[];
      if(!enabledChain(mc.filter))mc.filter="";
      if(!enabledChain(EXP.chain))EXP.chain="";
      EXP.cache={};
      chainPrompt();renderMarketRow();renderBoard();renderPinBar();
      if(S.convoId){loadMessages();loadNetworkCalls(S.convoId)}
      loadNetworkCalls(null);savedTick(input.closest(".mc-set"));
    }catch(e){input.checked=!input.checked;toast(errText(e))}
    finally{for(const x of Object.values(inputs))x.disabled=false}
  }
  const rows=Object.entries(networks).map(([n,name])=>{
    inputs[n]=el("input",{type:"checkbox",role:"switch","aria-label":name,checked:enabledChain(n),onchange:()=>save(n)});
    const r=row(n==="hyperevm"?"Hyperliquid":name,null,inputs[n]);r.classList.add("mc-set");
    r.querySelector("b,h4,.set-t")?.prepend(chainLogo(n));
    return r;
  });
  const panel=sec("chains","Chains",...rows);
  panel.querySelector("h3")?.append(" ",infoDot("Chains","Everything is shown together. Switch a chain off to hide its coins and calls from your chats, Overview, Explore and search. Nothing is deleted, and it doesn't change anyone's score. Hyperliquid covers its perps and the coins on HyperEVM, its own chain."));
  return panel;
}
function chainPrompt(){
  let box=$("mc-prompt");if(box)box.remove();
  if(!mc.on||!mc.enabled.some(n=>n!=="solana"))return;
  const field=$("msg-input");
  const matches=[...field.value.matchAll(/\b0x[a-f0-9]{40}\b/ig)];
  if(!matches.length)return;
  box=el("div",{id:"mc-prompt",class:"mc-stack"});
  for(const m of matches.slice(0,3)){
    const prefix=field.value.slice(0,m.index);
    if(/https?:\/\/\S*$/i.test(prefix))continue;
    const line=prefix.split(/[;\n]/).pop()+field.value.slice(m.index).split(/[;\n]/)[0];
    const hints=[...new Set((line.match(/\b(?:hyper ?evm|bnb(?: chain)?|bsc|ethereum|eth|base)\b/ig)||[]).map(v=>/^hyper/i.test(v)?"hyperevm":/^b(n|s)/i.test(v)?"bsc":/^eth/i.test(v)?"ethereum":"base"))];
    const n=hints.length===1&&!/\b(?:not|except|versus|vs|or)\b|\?/i.test(line)&&line.match(/\b0x[a-f0-9]{40}\b/ig)?.length===1?hints[0]:null;
    const bar=el("div",{class:"mc-line"},el("b",{text:short(m[0])}));
    if(n)bar.append(chainLogo(n),networks[n]+(enabledChain(n)?"":" · Off in Settings"));
    else if(hints.length)bar.append("Check chain names or confirm after sending");
    else{
      bar.append("Which chain?");
      for(const key of mc.enabled.filter(n=>n!=="solana"))bar.append(chainButton(networks[key],()=>{
        const value=field.value;
        const start=m.index,end=start+m[0].length;
        const insert=(matches.length>1?"\n":"")+networks[key]+" "+m[0]+(matches.length>1?"\n":"");
        if(value.length+insert.length-m[0].length>field.maxLength)return toast("Message too long");
        field.setRangeText(insert,start,end,"end");field.dispatchEvent(new Event("input"));field.focus();
      },key));
    }
    box.append(bar);
  }
  if(box.childElementCount)$("composer").before(box);
}
function chainModal(title,...content){
  const md=$("modal");
  md.replaceChildren(el("div",{class:"card fw mc-stack"},el("div",{class:"mc-line"},el("h2",{class:"mc-grow",text:title}),chainButton("Close",closeModal)),...content));
  showDialog(md);
}
function confirmNetwork(c){
  const chat=S.convoId;
  const options=mc.enabled.filter(n=>n!=="solana").map(n=>chainButton(networks[n],()=>{
    const post=chainButton("Send confirmation",async()=>{
      if(chat!==S.convoId)return closeModal();
      post.disabled=true;
      try{
        const result=await api("POST","/api/conversations/"+chat+"/messages",{body:networks[n]+" · Maces "+c.reference,replyTo:c.mid});
        if(!["sent","queued"].includes(result.sent))return toast("Could not queue confirmation");
        closeModal();toast("Confirmation queued");setTimeout(()=>loadNetworkCalls(chat),2000);
      }catch(e){toast(errText(e))}finally{post.disabled=false}
    });
    chainModal("Confirm "+networks[n]+"?",el("code",{text:c.address}),"This sends a reply to the chat. Scoring starts at the first available price after confirmation.",post);
  },n));
  chainModal("Which chain?",el("code",{text:c.address}),el("div",{class:"mc-line"},...options));
}
function networkCards(row,mid){
  if(!mc.on||mc.chat!==S.convoId||!mc.enabled.some(n=>n!=="solana"))return;
  for(const c of mc.group.filter(c=>c.mid===mid)){
    if(c.network&&!enabledChain(c.network))continue;
    const card=el("div",{class:"mc-inline mc-stack"});
    if(!c.network){
      card.append(el("span",{class:"small muted",text:short(c.address)+" · Awaiting sender confirmation"}));
      if(c.reference&&!S.me?.judge)card.append(chainButton("Confirm chain",()=>confirmNetwork(c)));
    }else{
      const g=el("span",{class:"ca-move",role:"img"});drawMove(g,c.entry,(c.history||[]).slice(1,-1),c.price);
      card.append(el("div",{class:"mc-line"},tokenIcon(c,30),el("b",{text:c.symbol||short(c.address)}),el("span",{class:"ca-px",text:c.price?price(c.price):""}),g),
        el("button",{type:"button",class:"link small",text:"See the call and its risk",onclick:()=>networkDetail(c,S.convoId)}));
    }
    row.append(card);
  }
}
function evmReturn(c){return c.price&&c.entry?(c.price/c.entry-1)*100:null}
const evmCoin=c=>({network:c.network,address:c.address,symbol:c.symbol});
// A call on another chain, opened the same way as any pinned call: figures, price line, risk, actions.
function networkDetail(c,chat){
  const move=Math.max(1,Math.min(500,Math.round(Number(S.prefs?.alertMovePct)||10)));
  const watch=!S.me?.judge&&(c.price||c.threshold)?el("button",{type:"button",class:"btn small",onclick:async()=>{
    watch.disabled=true;
    try{await api("POST","/api/chains/action",{id:c.id,chat,threshold:c.threshold?0:move});closeBig();loadNetworkCalls(chat);toast(c.threshold?"Alert removed":"Alert set: one message when it moves "+move+"%")}
    catch(e){toast(errText(e))}finally{watch.disabled=false}
  }},icon("bell",14),c.threshold?"Remove ±"+c.threshold+"% alert":"Alert at ±"+move+"%"):"";
  const r=evmReturn(c);
  const body=bigCard("xc-call",c.symbol||short(c.address),c.caller+" · "+ago(c.posted_at)+" · "+networks[c.network],b=>{
    const spark=el("span",{class:"mpin-spark xc-spark","aria-hidden":"true"});drawSpark(spark,c.history);
    const fig=(k,v)=>el("div",{},el("small",{text:k}),v);
    b.append(el("div",{class:"xc-figs"},fig("Entry",el("b",{text:c.entry?price(c.entry):"—"})),fig("Now",el("b",{text:c.price?price(c.price):"—"})),
        fig("Result",el("b",{class:"mpin-pct"+(!r?"":r>0?" win":" loss")},r==null?"—":pctEl(r)))),
      spark,
      el("div",{class:"xc-risk-h"},el("h3",{text:"Risk checks"}),el("span",{class:"rk-wrap"},el("span",{class:"xc-lvl"}),riskKey())),
      el("div",{class:"xc-checks"},el("p",{class:"muted small",text:"Checking…"})),
      el("div",{class:"xc-acts"},el("button",{type:"button",class:"btn primary small",onclick:()=>{closeBig();openMarket(null,c.address,null,{network:c.network})}},"Open in Market",icon("out",13)),watch));
  });
  headCoin(body,tokenIcon(c,32));
  api("GET",tokenUrl(evmCoin(c))).then(({token:tk})=>{
    if(!body.isConnected)return;
    body.querySelector(".xc-lvl").replaceChildren(badge(tk.risk.level),el("b",{class:"lvl-"+tk.risk.level,text:" "+(LEVEL[tk.risk.level]||tk.risk.level)}));
    const list=body.querySelector(".xc-checks");list.textContent="";netRiskRows(list,tk);
  }).catch(()=>{if(body.isConnected)body.querySelector(".xc-checks").replaceChildren(el("p",{class:"muted small",text:"Risk checks are unavailable right now. That is not a pass."}))});
}
// Same row as a pinned call. No swap button: Maces can't trade on this chain yet.
function netRow(c,chat){
  const coin=evmCoin(c),key=coinKey(coin),title=c.symbol||short(c.address),r=evmReturn(c);
  if(!S.riskNow[key])loadRiskNow(coin);
  const spark=el("span",{class:"mpin-spark","aria-hidden":"true"});drawSpark(spark,c.history);
  const risk=badge(S.riskNow[key]?.level||"not_checked");risk.classList.add("pc-risk");
  const row=el("div",{class:"mpin x-able",role:"listitem"},
    el("button",{type:"button",class:"mpin-main","aria-label":title+" on "+networks[c.network]+": see the call and its risk checks",onclick:()=>networkDetail(c,chat)},
      tokenIcon(c,34),el("b",{},title),el("span",{class:"mpin-sub",text:c.caller+" · "+ago(c.posted_at)}),
      el("span",{class:"mpin-meta"},el("span",{text:c.entry?"Entry "+price(c.entry):"Waiting for a price"}))),
    spark,
    el("span",{class:"mpin-fig"},el("span",{class:"mpin-now",text:c.price?price(c.price):"—"}),el("span",{class:"mpin-pct"+(!r?"":r>0?" win":" loss")},r==null?"":pctEl(r))),
    risk,
    el("span",{class:"mpin-end"},el("button",{type:"button",class:"mpin-q","aria-label":"Open "+title+" in Market",title:"Open in Market",onclick:()=>openMarket(null,c.address,null,{network:c.network})},icon("chart",15),el("span",{text:"Market"}))));
  row.addEventListener("click",ev=>{if(!ev.target.closest("button, a"))networkDetail(c,chat)});
  return row;
}
// Every call in one list, newest first, whichever chain it is on. The chain filter only shows up
// once there is more than one chain in the list.
const PIN_KINDS={"":"Everything",coin:"Coins",perp:"Perps",pred:"Predictions",nft:"NFTs"};
const PIN_ICONS={"":"layout",coin:"coin",perp:"lever",pred:"odds",nft:"nft"};
const PINS={kind:"",more:false,for:null};
function drawCalls(box,calls,all,{label,title,max,empty}){
  const chat=all?null:S.convoId,scope=all?"all":chat;
  if(PINS.for!==scope)Object.assign(PINS,{for:scope,kind:"",more:false});
  const others=mc.on?(all?mc.mine:mc.chat===chat?mc.group:[]).filter(c=>c.network&&enabledChain(c.network)):[];
  const every=[...(enabledChain("solana")?calls:[]).map(c=>({k:"coin",n:"solana",at:Date.parse(c.calledAt),row:()=>callRow(c,all)})),
    ...others.map(c=>({k:"coin",n:c.network,at:Date.parse(c.posted_at),row:()=>netRow(c,chat)})),
    ...(all?HL.mine:HL.chat===chat?HL.group:[]).filter(c=>perpsOn()&&!c.endedAt).map(c=>({k:"perp",n:"hyperevm",at:Date.parse(c.at),row:()=>hlRow(c)})),
    ...pinnedPreds(all).map(p=>({k:"pred",n:null,at:Date.parse(p.at),row:()=>predRow(p,all)})),
    ...pinnedNfts(all).map(c=>({k:"nft",n:c.network,at:Date.parse(c.at),row:()=>nftRow(c,all)}))].sort((a,b)=>b.at-a.at);
  const kinds=["coin","perp","pred","nft"].filter(k=>every.some(x=>x.k===k));
  if(PINS.kind&&!kinds.includes(PINS.kind))PINS.kind="";
  // The chain filter is about coins and perps; predictions aren't on one of your chains.
  const ofKind=every.filter(x=>!PINS.kind||x.k===PINS.kind),chained=ofKind.filter(x=>x.n);
  const mixed=PINS.kind!=="pred"&&(new Set(chained.map(x=>x.n)).size>1||mc.filter);
  const shown=ofKind.filter(x=>!mixed||!mc.filter||x.n===mc.filter);
  const count=k=>every.filter(x=>!k||x.k===k).length;
  const type=kinds.length>1?pickMenu({label:"Type",menu:"Show",value:PINS.kind,change:k=>{PINS.kind=k;PINS.more=false;renderMarketRow()},pic:k=>icon(PIN_ICONS[k],16),face:icon(PIN_ICONS[PINS.kind],14),
    items:["",...kinds].map(k=>[k,PIN_KINDS[k],count(k)])}):"";
  const pick=mixed?chainMenu(mc.filter,n=>{mc.filter=n;renderMarketRow()}):"",bar=type||pick;
  if(bar)box.append(el("div",{class:"mc-bar"},el("span",{class:"muted small",text:title+" · "+shown.length}),el("span",{class:"mc-picks"},type,pick)));
  if(!shown.length)return box.append(el("p",{class:"muted small mk-none",text:mixed&&mc.filter?"Nothing pinned on "+(mc.filter==="hyperevm"?"Hyperliquid":networks[mc.filter])+" here.":empty}));
  const top=PINS.more?100:max;
  box.append(el("div",{class:"mpins"+(bar?" mc-mixed":""),role:"list","aria-label":label},
    el("div",{class:"mpins-h"},el("span",{class:"c-main",text:bar?"Call":title+" · "+shown.length}),el("span",{class:"c-fig",text:PINS.kind==="pred"?"Odds now":PINS.kind==="nft"?"Floor now":"Price now"}),el("span",{class:"c-risk",text:PINS.kind==="pred"?"Ends":"Risk"}),el("span",{class:"c-key"},callsKey())),
    ...shown.slice(0,top).map(x=>x.row())));
  if(shown.length>max)box.append(el("button",{type:"button",class:"link small mk-more",onclick:()=>{PINS.more=!PINS.more;renderMarketRow()}},PINS.more?"Show less":`Show ${shown.length-max} more`));
}
// Put a coin in the open chat's message box, chain first, so sending it starts a call on that chain.
function shareCoin(x){
  const text=(evmNet(x)?networks[x.network]+" ":"")+x.address;
  if(!S.convoId||ovAll())return toast("Open a chat first, then share the coin there");
  const i=$("msg-input"),v=i.value.trimEnd(),next=(v?v+"\n":"")+text;
  if(next.length>i.maxLength)return toast("Message too long");
  closeTerminal();closeDrawer();
  i.value=next;i.dispatchEvent(new Event("input"));
  if(phone.matches)setMView("chat");
  i.focus();
}

function showWorkspace() {
  loadChains();loadPredPrefs();
  $("onboarding").hidden = true; $("workspace").hidden = false;
  if (localStorage.getItem("maces.swap") === "1") $("workspace").classList.add("swapped");
  const qs = new URLSearchParams(location.search), asked = Number(qs.get("chat"));
  if (asked) { S.convoId = asked; history.replaceState(null, "", location.pathname + location.hash); setTimeout(() => notifAction(qs), 600); }
  const hasSelectedChat = S.convos.some((c) => c.id === S.convoId);
  if (!hasSelectedChat) S.convoId = S.convos[0]?.id ?? null;
  if (!phone.matches && !asked && !S.booted) {
    const resumeChat = hasSelectedChat && localStorage.getItem("maces.desktopOverview") !== "portfolio";
    document.body.dataset.ov = resumeChat ? "chat" : "all";
    setMe(!resumeChat);
  }
  if (qs.has("copy") || qs.has("sale")) { history.replaceState(null, "", location.pathname + location.hash); setTimeout(() => openCopyLink(qs), 500); }
  const perp = /^hyperliquid:([A-Za-z0-9]{1,16})$/.exec(qs.get("coin") || "");
  if (perp) { history.replaceState(null, "", location.pathname + location.hash); setTimeout(() => openPerp(perp[1]), 400); }
  const coin = /^(ethereum|base|bsc|hyperevm):(0x[0-9a-f]{40})$/i.exec(qs.get("coin") || "");
  if (coin) { history.replaceState(null, "", location.pathname + location.hash); setTimeout(() => openMarket(null, coin[2].toLowerCase(), canSwapOn({ network: coin[1].toLowerCase() }) ? "swap" : null, { network: coin[1].toLowerCase() }), 400); }
  const widget = qs.get("widget");
  if (widget) {
    if(asked&&hasSelectedChat)setApp(appOf(S.convos.find(c=>c.id===asked)));
    history.replaceState(null, "", location.pathname + location.hash);
    requestAnimationFrame(() => {
      if (widget === "portfolio") setScope(true,true);
      else if (widget === "ring" && hasSelectedChat) {
        const c=S.convos.find(x=>x.id===asked);
        const source=qs.get("source");
        const suffix=source==="calls"||source==="portfolio"?"&source="+source:"";
        api("GET","/api/profile-rings?ids="+asked+suffix).then(d=>d[asked]?showRing(c,d[asked]):toast("No performance data available")).catch(()=>toast("Performance unavailable"));
      }
      else if (widget === "chat" && hasSelectedChat) { setMe(false); if(phone.matches)setMView("chat"); }
      else if (widget === "calls" && hasSelectedChat) pickChat(asked);
      else if (widget === "alerts") { setScope(true,true); loadPriceAlerts().then(openAlertsBig); }
      else if (widget === "settings") openSettings("widgets");
      else if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(widget)) openMarket("",widget);
      else if (/^(ethereum|base|bsc|hyperevm):0x[0-9a-f]{40}$/.test(widget)) openMarket(null, widget.split(":")[1], null, { network: widget.split(":")[0] });
    });
  }
  S.booted = true;
  renderMe(); renderChatList(); loadSharing(); loadSol(); openConvo(S.convoId); loadPerps();
  if (isMe() && ovAll()) applyScope();
  clearInterval(timers.poll); timers.poll = setInterval(poll, 10_000);
  clearInterval(timers.slow); timers.slow = setInterval(slowPoll, 45_000);
  startLive();
}
async function poll() { if (document.hidden || !S.convoId) return; loadMessages(); }

// ---- Live updates ----
// The server says "chat N changed" the moment a message or call is stored; we refetch right away
// instead of waiting for the next poll. Polling stays on as a fallback if the stream drops.
let liveSrc = null; const liveDue = {};
function soon(key, fn, ms = 250) { clearTimeout(liveDue[key]); liveDue[key] = setTimeout(fn, ms); }
async function refreshList() {
  const r = await api("GET", "/api/conversations").catch(() => null);
  if (!r?.conversations || JSON.stringify(r.conversations) === JSON.stringify(S.convos)) return;
  S.convos = r.conversations;
  renderChatList(true);
}
function startLive() {
  if (liveSrc || typeof EventSource === "undefined") return;
  liveSrc = new EventSource("/api/live");
  liveSrc.addEventListener("session-ended", () => {
    liveSrc?.close();
    location.reload();
  });
  liveSrc.onmessage = (ev) => {
    let e; try { e = JSON.parse(ev.data); } catch { return; }
    if (e.c === S.convoId) {
      if (e.k === "messages") soon("m", loadMessages);
      // A contract posted in the chat was just checked: its message gets Pin call, Buy and Trade.
      if (e.k === "calls") { soon("c", () => { boardAt = 0; loadCalls(); }); soon("m", loadMessages); }
    }
    if (e.k === "messages") soon("l", refreshList, 1000);
  };
  // The browser reconnects on its own; after a gap, catch up on anything missed.
  liveSrc.onopen = () => { if (liveSrc.wasDown) catchUp(); liveSrc.wasDown = false; };
  liveSrc.onerror = () => { if (liveSrc) liveSrc.wasDown = true; };
}
function catchUp() {
  if (!S.convoId) return;
  loadMessages(); loadCalls(); loadPriceAlerts(); refreshList(); loadPerps();
}
// Coming back to the tab: polls were paused while it was hidden, so refresh now.
document.addEventListener("visibilitychange", () => { if (!document.hidden && !$("workspace").hidden) catchUp(); });
async function slowPoll() {
  if (document.hidden) return;
  if(mc.on&&ovAll())loadNetworkCalls(null);
  loadSol();
  if (S.convoId) { loadConvo(); loadActivity(); loadCalls(); loadPriceAlerts(); }
  loadPerps(); void loadCopy();
  S.wa = await api("GET", "/api/whatsapp/status").catch(() => S.wa); await loadTg(); renderWaWarn();
  await refreshList();
}

function renderMe() {
  const name = S.me?.displayName || "You";
  $("me-avatar").replaceChildren(avatar(name, "md", false, S.me?.pic));
  $("m-me").replaceChildren(avatar(name, "m42", false, S.me?.pic));
  $("me-name").textContent = name;
}
// Today: 14:05. This week: Mon. Older: 3 Dec.
function listTime(t) {
  const d = new Date(t), now = new Date();
  if (d.toDateString() === now.toDateString()) return hhmm(t);
  if (now - d < 6 * 86400e3) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}
// Keep last messages and unread counts fresh while the app is open.
setInterval(async () => {
  if (document.hidden || !S.convos.length) return;
  try { S.convos = (await api("GET", "/api/conversations")).conversations; renderChatList(); } catch { /* keep the list as is */ }
}, 30_000);
// ---- Chat list: folders, pins (up to 3), online dot, row menu ----
S.folders = [];
S.folder = Number(localStorage.getItem("maces.folder")) || 0; // 0 = All
async function loadFolders() {
  try { S.folders = (await api("GET", "/api/folders")).folders; } catch { S.folders = []; }
  if (S.folder && !S.folders.some((f) => f.id === S.folder)) S.folder = 0;
  renderChatList();
}
function setFolder(id) { S.folder = id; localStorage.setItem("maces.folder", String(id)); renderChatList(); }
// Each folder has its own colour, by its place in the list; chats in a folder carry it on their edge.
const FOLDER_COLORS = 6;
const folderTone = (f) => "fc" + (appFolders(appOf(f)).indexOf(f) % FOLDER_COLORS);
function folderOf(c) { return S.folders.find((f) => f.chatIds.includes(c.id)) || null; }
// WhatsApp and Telegram each have their own folders and chats; with Telegram off everything is WhatsApp.
const appOf = (x) => (tgOn() ? x?.platform || "whatsapp" : S.app);
const appFolders = (app = S.app) => S.folders.filter((f) => appOf(f) === app);
const appChats = (app = S.app) => S.convos.filter((c) => appOf(c) === app);
function folderTabs() {
  closeFolderMenu?.();
  let bar = $("chat-folders");
  if (!bar) { bar = el("div", { id: "chat-folders", class: "cf-tabs", role: "tablist", "aria-label": "Chat folders" }); $("chat-find-row").before(bar); }
  bar.textContent = "";
  const tab = (id, label, count, tone = "") => el("button", { type: "button", role: "tab", class: "cf-tab" + (S.folder === id ? " on" : ""), "aria-selected": String(S.folder === id), onclick: () => setFolder(id) },
    tone ? el("i", { class: "cf-dot " + tone, "aria-hidden": "true" }) : "", label, count ? el("span", { class: "cf-n", text: String(count) }) : "");
  const unread = (ids) => S.convos.filter((c) => (!ids || ids.includes(c.id)) && c.unread && c.id !== S.convoId).length;
  if (S.folder && !appFolders().some((f) => f.id === S.folder)) S.folder = 0;
  const inApp = appChats().map((c) => c.id);
  if (tgOn()) bar.append(appSwitch(() => { if (S.folder && !appFolders().some((f) => f.id === S.folder)) S.folder = 0; renderChatList(); }));
  bar.append(el("div", { class: "cf-scroll" }, tab(0, "All", unread(inApp)), ...appFolders().map((f) => tab(f.id, f.name, unread(f.chatIds), folderTone(f)))));
  bar.append(el("button", { type: "button", class: "cf-add cf-manage", "aria-label": "View and manage folders", title: "Folders", "aria-haspopup": "menu", "aria-expanded": "false", onclick: (ev) => folderMenu(ev.currentTarget) }, icon("chev", 16)));
}
let closeFolderMenu = null;
function folderMenu(anchor) {
  if (closeFolderMenu) { closeFolderMenu(); return; }
  const events = new AbortController();
  const close = (restore = false) => {
    events.abort(); menu.remove(); anchor.setAttribute("aria-expanded", "false");
    closeFolderMenu = null;
    if (restore) anchor.focus();
  };
  const pick = (id, label, tone = "") => el("button", { type: "button", class: "ci-mi cf-choice", role: "menuitemradio", "aria-checked": String(S.folder === id), onclick: () => { close(); setFolder(id); $("chat-folders").querySelector(".cf-manage")?.focus(); } },
    tone ? el("i", { class: "cf-dot " + tone, "aria-hidden": "true" }) : icon("users", 16), el("span", { class: "grow", text: label }), S.folder === id ? icon("check", 16) : "");
  const menu = el("div", { class: "ci-menu cf-menu", role: "menu", "aria-label": "Chat folders" },
    pick(0, "All chats"),
    ...appFolders().map((f) => el("div", { class: "cf-menu-row", role: "none" }, pick(f.id, f.name, folderTone(f)),
      el("button", { type: "button", class: "ci-mi cf-menu-edit", role: "menuitem", "aria-label": `Edit ${f.name}`, title: `Edit ${f.name}`, onclick: () => { close(); editFolder(f); } }, icon("note", 16)))),
    el("button", { type: "button", class: "ci-mi cf-menu-new", role: "menuitem", onclick: () => { close(); editFolder(null); } }, icon("plus", 16), "New folder"));
  closeFolderMenu = close;
  anchor.setAttribute("aria-expanded", "true");
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  // Work in viewport pixels until assigning CSS coordinates, which the app's text zoom scales.
  const zoom = Number(getComputedStyle(document.documentElement).zoom) || 1;
  if (phone.matches) menu.style.maxWidth = (Math.min(r.right, innerWidth - 8) - 8) / zoom + "px";
  const { width, height } = menu.getBoundingClientRect();
  const below = innerHeight - r.bottom - 14;
  const above = r.top - 14;
  const opensAbove = height > below && above > below;
  const available = Math.max(0, opensAbove ? above : below);
  const menuHeight = Math.min(height, available);
  menu.style.maxHeight = menuHeight / zoom + "px";
  const left = Math.max(8, Math.min(r.right - width, innerWidth - width - 8));
  const top = opensAbove ? r.top - 6 - menuHeight : r.bottom + 6;
  menu.style.left = left / zoom + "px";
  menu.style.top = top / zoom + "px";
  menu.querySelector("button")?.focus({ preventScroll: true });
  const options = { signal: events.signal };
  document.addEventListener("pointerdown", (ev) => { if (!menu.contains(ev.target) && !anchor.contains(ev.target)) close(); }, { ...options, capture: true });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") { ev.preventDefault(); close(true); }
    else if (ev.key === "Tab") close();
    else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) {
      ev.preventDefault();
      const buttons = [...menu.querySelectorAll("button")], i = buttons.indexOf(document.activeElement);
      buttons[ev.key === "Home" ? 0 : ev.key === "End" ? buttons.length - 1 : (i + (ev.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length].focus();
    }
  }, options);
  document.addEventListener("scroll", (ev) => { if (!menu.contains(ev.target)) close(); }, { ...options, capture: true });
  window.addEventListener("resize", () => close(), options);
}

function editFolder(f, preselect = null) {
  const m = $("modal"); m.textContent = "";
  const name = el("input", { class: "field", value: f?.name || "", maxlength: 24, placeholder: "e.g. Degens", "aria-label": "Folder name" });
  const chosen = new Set(f?.chatIds || (preselect ? [preselect] : []));
  const app = f ? appOf(f) : preselect ? appOf(S.convos.find((c) => c.id === preselect)) : S.app;
  const list = el("div", { class: "cf-pick" }, ...appChats(app).map((c) => {
    const sw = el("input", { type: "checkbox", role: "switch", checked: chosen.has(c.id), onchange: (ev) => { ev.target.checked ? chosen.add(c.id) : chosen.delete(c.id); } });
    return el("label", { class: "cf-pick-row" }, avatar(c.title, "sm", c.kind === "group", c.pic), el("span", { class: "grow", text: c.title || "Chat" }), sw);
  }));
  const err = el("p", { class: "err small", role: "alert" });
  const save = el("button", { class: "btn primary", text: f ? "Save" : "Create folder", onclick: async () => {
    if (!name.value.trim()) { name.focus(); err.textContent = "Give the folder a name."; return; }
    save.disabled = true;
    try {
      const body = { name: name.value.trim(), chatIds: [...chosen], platform: app };
      const r = f ? await api("PUT", `/api/folders/${f.id}`, body) : await api("POST", "/api/folders", body);
      S.folders = r.folders; closeModal(); setFolder(f ? f.id : r.id);
    } catch (e) { err.textContent = errText(e); save.disabled = false; }
  } });
  const del = f ? el("button", { class: "btn", text: "Delete folder", onclick: async () => {
    if (!(await confirmBox({ title: `Delete “${f.name}”?`, body: "The chats stay in All. Only the folder goes.", ok: "Delete folder" }))) return editFolder(f);
    try { S.folders = (await api("DELETE", `/api/folders/${f.id}`)).folders; setFolder(0); } catch (e) { toast(errText(e)); }
  } }) : "";
  m.append(el("div", { class: "card cf-card" }, el("h2", { text: f ? "Edit folder" : "New folder" }),
    el("label", { class: "cf-name" }, el("span", { class: "small muted", text: "Name" }), name),
    el("p", { class: "small muted cf-hint", text: "Chats in this folder" }), list, err,
    el("div", { class: "row cf-acts" }, del, el("span", { class: "grow" }), el("button", { class: "btn", text: "Cancel", onclick: closeModal }), save)));
  showDialog(m); name.focus();
}
async function setPinned(c, pinned) {
  try { await api("POST", `/api/conversations/${c.id}/pin`, { pinned }); refreshList(); toast(pinned ? "Pinned to the top" : "Unpinned"); }
  catch (e) { toast(errText(e)); }
}
// Row menu: the ⋯ button, a long press on touch, or right-click.
async function unfollowChat(c) {
  if (!(await confirmBox({ title: `Unfollow ${c.title || "this chat"}?`, body: "It leaves your chat list. You can follow it again any time.", ok: "Unfollow" }))) return;
  try {
    await api("DELETE", `/api/conversations/${c.id}/follow`);
    S.convos = S.convos.filter((x) => x.id !== c.id);
    if (S.convoId === c.id) { S.convoId = null; localStorage.removeItem("maces.convo"); if (phone.matches) setMView("list"); boot(); }
    else renderChatList();
    toast(`Unfollowed ${c.title || "chat"}`);
  } catch (e) { toast(errText(e)); }
}
function chatMenu(c, anchor, row = null) {
  document.querySelector(".ci-menu")?.remove(); document.querySelector(".ci-scrim")?.remove();
  // Phones: a sheet from the bottom, so it never lands on top of the wrong chat.
  const sheet = phone.matches;
  const scrim = sheet ? el("div", { class: "ci-scrim" }) : null;
  const close = () => { menu.remove(); scrim?.remove(); document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc); };
  const away = (ev) => { if (!menu.contains(ev.target)) { if (sheet) ev.preventDefault(); close(); } };
  const esc = (ev) => { if (ev.key === "Escape") { close(); anchor.focus?.(); } };
  const item = (ic, label, fn, extra = "") => el("button", { type: "button", role: "menuitem", class: "ci-mi " + extra, onclick: () => { close(); fn(); } }, ic ? icon(ic, 16) : el("i", { class: "ci-mi-sp" }), el("span", { text: label }));
  const menu = el("div", { class: "ci-menu" + (sheet ? " sheet" : ""), role: "menu", "aria-label": `${c.title} options` },
    sheet ? el("div", { class: "ci-sh" }, avatar(c.title, "md", c.kind === "group", c.pic), el("b", { text: c.title || "Chat" })) : "",
    !S.me?.judge&&c.kind==="direct"?item("eye","Ring preference",()=>chooseChatRing(c)):"",
    item(c.pinned ? "pin-off" : "pin", c.pinned ? "Unpin" : "Pin to top", () => setPinned(c, !c.pinned)),
    el("div", { class: "ci-sep" }),
    ...appFolders(appOf(c)).map((f) => {
      const inF = f.chatIds.includes(c.id);
      return item(inF ? "check" : null, f.name, async () => {
        const ids = inF ? f.chatIds.filter((x) => x !== c.id) : [...f.chatIds, c.id];
        try { S.folders = (await api("PUT", `/api/folders/${f.id}`, { name: f.name, chatIds: ids, platform: appOf(f) })).folders; renderChatList(); toast(inF ? `Removed from ${f.name}` : `Added to ${f.name}`); } catch (e) { toast(errText(e)); }
      }, inF ? "on" : "");
    }),
    item("plus", "New folder…", () => editFolder(null, c.id)),
    el("div", { class: "ci-sep" }),
    item("out", "Unfollow chat", () => unfollowChat(c), "danger"));
  if (scrim) document.body.append(scrim);
  document.body.append(menu);
  if (!sheet) {
    // Hidden ⋯ button (touch, or not hovered): place it by the row instead.
    let r = anchor.getBoundingClientRect();
    if (!r.width && row) r = row.getBoundingClientRect();
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(innerWidth - mw - 8, r.right - mw)) + "px";
    menu.style.top = (r.bottom + mh + 8 > innerHeight ? Math.max(8, r.top - mh - 6) : r.bottom + 6) + "px";
  }
  menu.querySelector("button")?.focus();
  setTimeout(() => { document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc); }, 0);
}
$("chat-find").addEventListener("input", () => renderChatList());
$("chat-find").addEventListener("keydown", (e) => { if (e.key === "Escape" && e.target.value) { e.stopPropagation(); e.target.value = ""; renderChatList(); } });
function renderChatList(preservePosition = false) {
  const nav = $("chat-list");
  const retain = preservePosition && phone.matches && document.body.dataset.mview === "list" && scrollY > 0;
  const first = retain ? [...nav.children].find((row) => row.dataset.chatId && row.getBoundingClientRect().bottom > 0) : null;
  const anchor = first ? { id: first.dataset.chatId, top: first.getBoundingClientRect().top } : null;
  folderTabs();
  nav.textContent = "";
  const f = S.folders.find((x) => x.id === S.folder);
  const inApp = appChats();
  // Search by name looks through every chat in this app, whatever folder is open.
  const q = $("chat-find").value.trim().toLowerCase(), qd = q.replace(/\D/g, "");
  $("chat-find-row").hidden = !inApp.length;
  const hit = (c) => (c.title || "").toLowerCase().includes(q) || (qd.length >= 3 && (c.title || "").replace(/\D/g, "").includes(qd));
  const shown = q ? inApp.filter(hit) : f ? inApp.filter((c) => f.chatIds.includes(c.id)) : inApp;
  if (q && !shown.length) nav.append(el("div", { class: "cf-empty" }, el("p", { class: "muted small", text: `No chats named “${$("chat-find").value.trim()}”.` })));
  if (tgOn() && !f && !q && !shown.length) {
    const tg = S.app === "telegram", linked = (tg ? S.tg : S.wa)?.status === "connected";
    nav.append(el("div", { class: "cf-empty" }, el("p", { class: "muted small", text: linked ? `No ${tg ? "Telegram" : "WhatsApp"} chats followed yet.` : `Link ${tg ? "Telegram" : "WhatsApp"} to follow those chats here.` }),
      el("button", { class: "link small", text: linked ? "Add chats" : `Link ${tg ? "Telegram" : "WhatsApp"}`, onclick: linked ? openAddChats : tg ? openLinkTg : openLinkWa })));
  }
  if (!q && f && !shown.length) nav.append(el("div", { class: "cf-empty" }, el("p", { class: "muted small", text: `No chats in ${f.name} yet.` }), el("button", { class: "link small", text: "Add chats", onclick: () => editFolder(f) })));
  for (const c of shown) {
    let press = null;
    const row = el("button", { class: "chat-item" + (c.id === S.convoId ? " on" : ""), "aria-current": c.id === S.convoId ? "true" : null,
      onclick: (ev) => { if (row.dataset.longpress) { delete row.dataset.longpress; ev.preventDefault(); return; } if (isMe() && !phone.matches) { setMe(false); document.body.dataset.ov = "chat"; } openConvo(c.id); setMView("chat"); if (!phone.matches) applyScope(); },
      // A long press also fires contextmenu on phones: let the timer own it, so the menu opens once.
      oncontextmenu: (ev) => { ev.preventDefault(); if (row.dataset.longpress || press) return; chatMenu(c, more, row); },
      onpointerdown: (ev) => { if (ev.pointerType !== "touch") return; press = setTimeout(() => { press = null; row.dataset.longpress = "1"; navigator.vibrate?.(10); chatMenu(c, more, row); }, 480); },
      onpointerup: () => { clearTimeout(press); press = null; }, onpointercancel: () => { clearTimeout(press); press = null; }, onpointerleave: () => { clearTimeout(press); press = null; } },
      profileFace(c),
      el("span", { class: "grow" }, el("div", { class: "t", text: c.title || "Chat" }),
        el("div", { class: "sub", text: c.lastMessage ? `${c.lastMessage.isYou ? "You" : (c.kind === "group" ? (c.lastMessage.senderName || "Someone") : "") }${c.lastMessage.isYou || c.kind === "group" ? ": " : ""}${c.lastMessage.body}` : c.kind === "group" ? `Group · ${c.memberCount} members` : "Direct chat" })),
      el("span", { class: "ci-meta" },
        c.lastMessage ? el("time", { text: listTime(c.lastMessage.sentAt) }) : "",
        el("span", { class: "ci-flags" },
          c.pinned ? el("span", { class: "ci-pin", role: "img", "aria-label": "Pinned", title: "Pinned" }, icon("pin", 13)) : "",
          c.needsSharingDecision ? el("span", { class: "dot red", title: "Asks if you want to share" }) : "",
          c.unread && c.id !== S.convoId ? el("b", { class: "ci-unread", "aria-label": `${c.unread} unread`, text: c.unread > 99 ? "99+" : String(c.unread) }) : "")));
    const more = el("button", { type: "button", class: "ci-more", "aria-label": `Options for ${c.title || "chat"}`, "aria-haspopup": "menu", onclick: (ev) => { ev.stopPropagation(); chatMenu(c, more, row); } }, icon("dots", 16));
    const fo = folderOf(c);
    if (fo) { row.append(el("span", { class: "ci-strip " + folderTone(fo), "aria-hidden": "true" })); row.title = `In ${fo.name}`; }
    nav.append(el("div", { class: "ci-wrap" + (c.pinned ? " pinned" : ""), "data-chat-id": c.id }, row, more));
  }
  if (anchor) {
    const row = nav.querySelector(`[data-chat-id="${anchor.id}"]`);
    if (row) {
      const delta = row.getBoundingClientRect().top - anchor.top;
      if (Math.abs(delta) > 1) window.scrollBy(0, delta);
    }
  }
  $("m-count").textContent = `${S.convos.length} followed`;
}
// One overall ring. Only the detail view separates the underlying returns.
function refreshRingViews(){
  renderChatList(true);
  document.querySelectorAll("[data-ring-face]").forEach(node=>{if(node.loadRing&&node.getClientRects().length)node.loadRing();});
}
function chooseChatRing(c){
  const panel=el("dialog",{class:"profile-pop","aria-label":"Ring preference"});
  panel.onclose=()=>panel.remove();
  const box=el("div",{class:"ring-body"},el("div",{class:"ring-top"},el("b",{text:"Ring preference"}),
    el("button",{type:"button","aria-label":"Close",onclick:()=>panel.close()},icon("x",18))),
    el("p",{class:"muted",text:c.title||"Chat"}));
  for(const [mode,label] of [[null,"Follow default"],["calls","Show calls"],["portfolio","Show portfolio"]]){
    const chosen=(c.ringOverride??null)===mode;
    box.append(el("button",{type:"button",class:"ring-choice","aria-pressed":String(chosen),onclick:async()=>{
      for(const b of box.children)if(b.tagName==="BUTTON")b.disabled=true;
      try{
        await api("PATCH","/api/me/chat-ring",{chat:c.id,mode});
        c.ringOverride=mode;
        const current=S.convos.find(x=>x.id===c.id);
        if(current)current.ringOverride=mode;
        panel.close();refreshRingViews();toast("Ring preference saved");
      }catch(e){toast(errText(e));for(const b of box.children)b.disabled=false;}
    }},label,chosen?icon("check",18):""));
  }
  box.append(el("p",{class:"muted small",text:"Portfolio shows a plain photo when performance isn’t shared."}));
  panel.append(box);document.body.append(panel);panel.showModal();
}
const ringText=n=>(n>0?"+":"")+n.toFixed(1)+"%";
const ringColor=n=>Math.abs(n)<=10?"var(--ring-even)":n>0?"var(--ring-gain)":"var(--ring-loss)";
function progressRing(pct){
  const svg=svgEl("svg",{class:"cring",viewBox:"0 0 56 56","aria-hidden":"true"});
  const fill=Math.abs(pct)<=10?100:Math.min(100,Math.abs(pct));
  const attrs={cx:28,cy:28,r:25,pathLength:100,transform:"rotate(-90 28 28)","stroke-linecap":"round"};
  if(fill<100)svg.append(svgEl("circle",{...attrs,class:"cr-track","stroke-dasharray":"0.01 3.115"}));
  svg.append(svgEl("circle",{...attrs,stroke:ringColor(pct),"stroke-dasharray":fill+" 100"}));
  return el("span",{class:"cring-wrap"},svg);
}
function ringGraphic(parts){
  const svg=svgEl("svg",{class:"cring",viewBox:"0 0 56 56","aria-hidden":"true"});
  const span=100/parts.length;
  parts.forEach(({pct},i)=>svg.append(svgEl("circle",{cx:28,cy:28,r:25,pathLength:100,
    stroke:ringColor(pct),"stroke-dasharray":(span-1.8)+" "+(100-span+1.8),
    transform:"rotate("+(i*span*3.6-87)+" 28 28)"})));
  return el("span",{class:"cring-wrap"},svg);
}
function showRing(person,ring){
  if(!ring)return;
  const panel=el("dialog",{class:"profile-pop","aria-label":"Performance breakdown"});
  const name=person.title||person.name||"Profile";
  const close=()=>panel.close();
  panel.onclose=()=>panel.remove();
  panel.onclick=e=>{if(e.target===panel)close();};
  const value=n=>{const b=el("strong",{text:ringText(n)});b.style.color=ringColor(n);return b;};
  const view=el("div",{class:"ring-body"},el("div",{class:"ring-top"},el("b",{text:name}),value(ring.pct),
    el("button",{type:"button","aria-label":"Close",onclick:close},icon("x",18))));
  const orbit=el("div",{class:"ring-orbit"}),tabs=el("div",{class:"cf-tabs set-app-tabs wg-frame"});
  const groups=[];
  if(ring.calls!=null)groups.push(["Calls",ring.calls,ring.callParts]);
  if(ring.portfolio!=null)groups.push(["Portfolio · 24h",ring.portfolio,ring.holdings]);
  const source=el("small",{class:"muted"});
  const headline=view.querySelector(".ring-top strong");
  const explanation=el("p",{class:"muted small"});
  const caption=el("div",{class:"ring-caption"},source,headline);
  view.querySelector(".ring-top").after(caption);
  function draw(index){
    const [label,total,parts]=groups[index];
    source.textContent=label;
    headline.textContent=ringText(total);headline.style.color=ringColor(total);
    explanation.textContent=label==="Calls"?"Return since each call · newest first":"24h portfolio change · largest holdings first";
    Array.from(tabs.children).forEach((b,i)=>{b.classList.toggle("on",index===i);b.setAttribute("aria-pressed",String(index===i));});
    const photo=avatar(name,"lg",person.kind==="group",person.pic);
    const links=svgEl("svg",{viewBox:"0 0 300 280",class:"ring-links","aria-hidden":"true"});
    orbit.replaceChildren(links,el("span",{class:"av-wrap"},photo,parts.length?ringGraphic(parts):progressRing(total)));
    parts.forEach((part,i)=>{
      const theta=parts.length===1?Math.PI/2:(i+.5)*2*Math.PI/parts.length;
      const dx=Math.sin(theta),dy=-Math.cos(theta);
      const tag=el("span",{class:"ring-slice"},el("b",{text:part.symbol+(part.count?" ("+part.count+")":"")}),value(part.pct));
      // Clockwise on the right, counterclockwise on the left, so leaders never cross.
      const rightCount=Math.ceil(parts.length/2);
      const side=i<rightCount?1:-1;
      const count=side>0?rightCount:parts.length-rightCount;
      const slot=side>0?i:parts.length-1-i;
      const spacing=[0,0,138,92,68][count];
      const y=140+(slot-(count-1)/2)*spacing;
      const x=150+side*117;
      tag.style.left=x/3+"%";tag.style.top=y/2.8+"%";
      const start=[150+53*dx,140+53*dy];
      const end=[150+side*78,y];
      const bend=[150+side*Math.min(68,Math.abs(dx)*53+Math.abs(y-start[1])),y];
      links.append(svgEl("polyline",{points:[start,bend,end].join(" "),fill:"none",stroke:ringColor(part.pct),"stroke-width":1.45,"stroke-linejoin":"round"}));
      orbit.append(tag);
    });
  }
  groups.forEach(([title,pct],i)=>tabs.append(el("button",{type:"button",class:"cf-tab",onclick:()=>draw(i)},title," ",value(pct))));
  draw(ring.source==="portfolio"?groups.length-1:0);
  view.append(orbit,groups.length>1?tabs:"",explanation);
  panel.append(view);document.body.append(panel);panel.showModal();
}
const pendingRings=new Map();
const ringQueue=new Map();
function queueChatRing(cid){
  return new Promise(resolve=>{
    ringQueue.set(cid,resolve);
    if(ringQueue.size!==1)return;
    queueMicrotask(()=>{
      const entries=[...ringQueue];ringQueue.clear();
      while(entries.length){
        const batch=entries.splice(0,8);
        api("GET","/api/profile-rings?ids="+batch.map(([id])=>id).join(","))
          .catch(()=>({})).then(data=>batch.forEach(([id,done])=>done(data[id])));
      }
    });
  });
}
function requestRing(cid,member){
  const url="/api/profile-rings?ids="+cid+(member?"&member="+member:"");
  if(!pendingRings.has(url))pendingRings.set(url,(member?api("GET",url).then(d=>d.ring):queueChatRing(cid)).catch(()=>null).finally(()=>pendingRings.delete(url)));
  return pendingRings.get(url);
}
const visibleRings=new IntersectionObserver(entries=>{
  for(const e of entries)if(e.isIntersecting){
    visibleRings.unobserve(e.target);
    e.target.loadRing();
  }
});
function profileFace(person,size="",cid=person.id,member=null){
  const name=person.title||person.name||"Chat";
  const wrap=el("span",{class:"av-wrap"},avatar(name,size,person.kind==="group",person.pic),
    person.online?el("i",{class:"online-dot",role:"img","aria-label":"Online",title:"Online now"}):"");
  if(!cid)return wrap;
  wrap.dataset.ringFace="";
  let revision=0;
  wrap.loadRing=async()=>{
    const turn=++revision;
    const ring=await requestRing(cid,member);
    if(!wrap.isConnected||turn!==revision)return;
    wrap.querySelectorAll(".cring-wrap").forEach(n=>n.remove());
    if(!ring){
      for(const k of ["tabindex","role","aria-label","title"])wrap.removeAttribute(k);
      wrap.onclick=wrap.onkeydown=null;return;
    }
    wrap.append(progressRing(ring.pct));
    const label=ring.source==="portfolio"?"Portfolio · 24h":"Calls";
    wrap.title=label+" "+ringText(ring.pct);
    wrap.tabIndex=0;wrap.setAttribute("role","button");
    wrap.setAttribute("aria-label",name+" · "+label+" "+ringText(ring.pct)+" · Show breakdown");

    wrap.onclick=async e=>{
      e.stopPropagation();
      const fresh=await requestRing(cid,member);
      if(!wrap.isConnected)return;
      if(fresh)showRing(person,fresh);
      else wrap.loadRing();
    };
    wrap.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();e.stopPropagation();wrap.click();}};
  };
  visibleRings.observe(wrap);
  return wrap;
}
// ---- Phone layout: chat list, then a chat with Conversation / Group overview tabs ----
const phone = matchMedia("(max-width: 640px)");
// Overview has two scopes: "all" from the bottom nav (your portfolio, your trades, Market; no chat),
// and "chat" from the Chat / Overview tabs inside a chat (that chat's calls, members and notes).
function setMView(v, scope) {
  if (v === "overview") document.body.dataset.ov = scope || "chat";
  const general = v === "overview" && document.body.dataset.ov === "all";
  if (v !== "list" && !S.convoId && !general) v = "list";
  const was = document.body.dataset.mview; document.body.dataset.mview = v;
  // Pages sit side by side: chats, chat, overview. Moving right brings the next one in from the right.
  if (was && was !== v && phone.matches && motionOk()) {
    const at = ["list", "chat", "overview"], pane = document.querySelector({ list: ".left", chat: ".chat", overview: ".data" }[v]), dx = at.indexOf(v) > at.indexOf(was) ? 26 : -26;
    pane?.animate([{ opacity: 0, transform: `translateX(${dx}px)` }, { opacity: 1, transform: "none" }], { duration: 280, easing: EASE });
  }
  if (v === "overview") { if (general) scrollTo(0, 0); applyScope(); }
  navWas = null; const btns = [...$("m-nav").querySelectorAll("button")];
  btns.forEach((b) => b.setAttribute("aria-current", String(b.dataset.v === v)));
  // The highlight is one pill that glides to the chosen tab (tabs are 64px wide; the chosen one
  // grows to show its name, then shrinks back to an icon about 2 seconds later).
  const i = Math.max(0, btns.findIndex((b) => b.dataset.v === v));
  $("m-nav").style.setProperty("--ind-i", String(i));
  showNavLabel();
  $("m-tab-chat").setAttribute("aria-selected", String(v === "chat"));
  $("m-tab-ov").setAttribute("aria-selected", String(v === "overview"));
  syncHeadBtn(v);
  if (v === "chat" && phone.matches) requestAnimationFrame(updateChatJump);
}
let navLabelTimer = null;
function showNavLabel() {
  // The search button follows the nav's width (body.nav-labels), so the gap and centring hold.
  const nav = $("m-nav"); nav.classList.add("labels"); document.body.classList.add("nav-labels");
  clearTimeout(navLabelTimer); navLabelTimer = setTimeout(() => { nav.classList.remove("labels"); document.body.classList.remove("nav-labels"); }, 2000);
}
// ---- Scroll thumb, WhatsApp style ----
// Shows while you scroll and fades out a moment after you stop. Its size follows your speed:
// a slow scroll keeps it slim and short, a fast flick stretches it longer and wider, and it
// eases back as you slow down. Drag it to move through a long chat quickly.
// Text size zooms the whole page, and browsers disagree on whether a fixed element's transform is
// zoomed too. A hidden probe at 100px tells us the real factor, so the thumb lands where it should.
let zoomProbe = null;
function zoomK() {
  if (!document.documentElement.dataset.fs) return 1;
  if (!zoomProbe) { zoomProbe = el("div", { "aria-hidden": "true", style: "position:fixed;left:0;top:0;width:100px;height:1px;visibility:hidden;pointer-events:none" }); document.body.append(zoomProbe); }
  return zoomProbe.getBoundingClientRect().width / 100 || 1;
}
function fastThumb(scroller, when = () => true, opts = {}) {
  const isWin = scroller === window;
  const thumb = el("div", { class: "fthumb", "aria-hidden": "true" });
  document.body.append(thumb);
  let lastY = null, lastT = 0, speed = 0, raf = 0, hideT = null, decayT = null, drag = null;
  const m = () => {
    if (isWin) { const de = document.documentElement; return { top: scrollY, h: innerHeight, sh: de.scrollHeight, r: { top: 0, right: de.clientWidth, height: innerHeight } }; }
    return { top: scroller.scrollTop, h: scroller.clientHeight, sh: scroller.scrollHeight, r: scroller.getBoundingClientRect() };
  };
  function place() {
    raf = 0;
    const x = m(), range = x.sh - x.h;
    if (!when() || range < 60 || x.r.height < 120) { thumb.classList.remove("on"); return; }
    // speed is in pixels per millisecond: about 0.5 is a calm scroll, 4 and up is a hard flick.
    const k = Math.min(1, Math.max(0, (speed - 0.4) / 3.6));
    const len = Math.round(40 + k * 52), wide = 4 + k * 4, pad = 6;
    const track = x.r.height - len - pad * 2;
    const y = x.r.top + pad + Math.min(1, Math.max(0, x.top / range)) * track;
    const zk = zoomK();
    thumb.style.height = len / zk + "px"; thumb.style.width = wide / zk + "px";
    thumb.style.transform = `translate3d(${(opts.outside ? x.r.right + 4 : x.r.right - wide - 3) / zk}px, ${y / zk}px, 0)`;
    thumb.classList.add("on");
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(place); };
  function onScroll() {
    const now = performance.now(), y = isWin ? scrollY : scroller.scrollTop;
    if (lastY != null && now > lastT) {
      const v = Math.abs(y - lastY) / Math.max(8, now - lastT);
      speed = drag ? 0.5 : speed * 0.55 + v * 0.45; // smooth, so one jumpy frame does not flash it big
    }
    lastY = y; lastT = now;
    kick();
    // Slowing down: let the size ease back, then fade out.
    clearTimeout(decayT); decayT = setTimeout(() => { speed = 0; kick(); }, 140);
    clearTimeout(hideT); if (!drag) hideT = setTimeout(() => thumb.classList.remove("on"), 1100);
  }
  (isWin ? window : scroller).addEventListener("scroll", onScroll, { passive: true });
  thumb.addEventListener("pointerdown", (ev) => {
    ev.preventDefault(); thumb.setPointerCapture(ev.pointerId);
    drag = { y: ev.clientY, top: isWin ? scrollY : scroller.scrollTop }; thumb.classList.add("drag"); clearTimeout(hideT);
  });
  thumb.addEventListener("pointermove", (ev) => {
    if (!drag) return;
    const x = m(), track = x.r.height - thumb.offsetHeight - 12;
    const to = drag.top + ((ev.clientY - drag.y) / Math.max(1, track)) * (x.sh - x.h);
    if (isWin) window.scrollTo(0, to); else scroller.scrollTop = to;
  });
  const end = () => { if (!drag) return; drag = null; thumb.classList.remove("drag"); hideT = setTimeout(() => thumb.classList.remove("on"), 1100); };
  thumb.addEventListener("pointerup", end); thumb.addEventListener("pointercancel", end);
  return thumb;
}
fastThumb($("messages"));
// Desktop chat list: the same slim thumb instead of the browser's scroll bar.
// It runs in the gap beside the list, never over the cards and their coloured edges.
fastThumb($("chat-list"), () => !phone.matches, { outside: true });
fastThumb(window, () => phone.matches && document.body.dataset.mview === "list" && $("drawer").hidden);
$("m-back").addEventListener("click", () => setMView("list"));
// In a chat the round button searches Market; on Overview it becomes the "show the overview for" picker.
const M_SEARCH = $("m-market").innerHTML;
$("m-market").addEventListener("click", (ev) => { if (document.body.dataset.mview === "overview") scopeMenu(ev.currentTarget); else openMarket(); });
function syncHeadBtn(v) {
  const b = $("m-market"), ov = v === "overview";
  if (b.dataset.mode === (ov ? "scope" : "search")) return;
  b.dataset.mode = ov ? "scope" : "search";
  if (ov) b.replaceChildren(icon("eye", 24)); else b.innerHTML = M_SEARCH;
  b.setAttribute("aria-label", ov ? "Show the overview for this chat, General or another chat" : "Open Market");
  b.setAttribute("aria-haspopup", ov ? "menu" : "false");
}
$("m-search").addEventListener("click", () => openMarket());
$("m-nav").addEventListener("click", (ev) => { const v = ev.target.closest("button")?.dataset.v; if (v === "overview" && document.body.dataset.mview !== "overview") setMe(true); if (v) setMView(v, v === "overview" ? "all" : undefined); });
// Swap sits in the nav: it opens Market ready to swap whichever coin you pick.
$("m-nav-swap").addEventListener("click", (ev) => { navHold(ev.currentTarget); openMarket(null, null, "swap"); });
// The dock's own icons: a quiet outline, and a solid shape inside that fills in on the tab you're on.
// Every tap answers: a short tick you can feel, and a movement that says what the button does.
const DOCK = {
  chats: ["M20.500 11.200c0 4.200-3.800 7.500-8.500 7.500-1 0-2-.2-2.900-.4L4.700 20l1.200-3.500c-1.500-1.400-2.400-3.200-2.400-5.300 0-4.200 3.800-7.500 8.500-7.500s8.500 3.300 8.500 7.500z", "M8.500 9.800h7", "M8.500 13h4.200"],
  swap: ["M4 8.500h14.500", "M15 5l3.500 3.500L15 12", "M20 15.500H5.500", "M9 12l-3.500 3.500L9 19"],
  trade: ["M3.500 16.500l5.200-5.200 3.600 3.600 7.700-7.900", "M15 7h5v5"],
  overview: ["M5 13.500v5", "M10 9.500v9", "M15 12v6.500", "M20 5.500v13"],
};
const dockIcon = (k) => { const s = svgEl("svg", { viewBox: "0 0 24 24", width: 24, height: 24, fill: "none", stroke: "currentColor", "stroke-width": 1.9, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "dk dk-" + k }); DOCK[k].forEach((d, i) => s.append(svgEl("path", { d, pathLength: 1, class: "dk-" + i }))); return s; };
let navWas = null;
/** Swap and Trade open a sheet: the highlight waits on them, then goes back where it was. */
function navHold(b) { const nav = $("m-nav"), all = [...nav.querySelectorAll("button")]; navWas ??= all.find((x) => x.getAttribute("aria-current") === "true") || all[0]; navTo(b); showNavLabel(); }
function navTo(b) { const nav = $("m-nav"), all = [...nav.querySelectorAll("button")]; all.forEach((x) => x.setAttribute("aria-current", String(x === b))); nav.style.setProperty("--ind-i", String(all.indexOf(b))); }
function navBack() { if (!navWas) return; navTo(navWas); navWas = null; }
queueMicrotask(() => {
  const nav = $("m-nav"), of = { list: "chats", overview: "overview" };
  for (const b of nav.querySelectorAll("button")) { b.querySelector("svg")?.remove(); b.prepend(dockIcon(b.dataset.i || of[b.dataset.v])); }
  $("m-dock").addEventListener("pointerdown", (ev) => { if (ev.target.closest("button")) navigator.vibrate?.(8); });
  $("m-dock").addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (!b || !motionOk()) return; b.classList.remove("tap"); void b.offsetWidth; b.classList.add("tap"); setTimeout(() => b.classList.remove("tap"), 520); });
});
// Trade sits next to Swap: Market opens on the leverage picks (SOL, ETH, BTC).
$("m-nav-trade").addEventListener("click", (ev) => { navHold(ev.currentTarget); openMarket(null, null, "trade"); });
// Desktop: the same Swap and Trade as the phone's bottom bar, in the Overview header.
queueMicrotask(() => { $("mk-explore").prepend(icon("chart", 14)); $("ov-swap").prepend(icon("swap", 16)); $("ov-trade").prepend(icon("lever", 16)); });
// Explore: browse trending, new, gainers and volume without searching.
$("mk-explore").addEventListener("click", () => { EXP.view = "explore"; TERM.view = "explore"; if (exploreCompact()) openMarket(); else openTerminal(); });
$("ov-swap").addEventListener("click", () => openMarket(null, null, "swap"));
$("ov-trade").addEventListener("click", () => openMarket(null, null, "trade"));
$("m-tab-chat").addEventListener("click", () => setMView("chat"));
$("m-tab-ov").addEventListener("click", () => setMView("overview", "chat"));
$("m-scope").addEventListener("click", (ev) => scopeMenu(ev.currentTarget));
$("ov-scope").addEventListener("click", (ev) => scopeMenu(ev.currentTarget));
$("m-me").addEventListener("click", () => openSettings("profile"));
// Your saved defaults (slippage on leveraged trades), ready before you open a trade.
api("GET", "/api/me/prefs").then((p) => { S.prefs = p; }).catch(() => {});
$("me-open").addEventListener("click", () => openSettings("profile"));
setMView("list");

// ---- Themes from the design: Blue Hour (default), Pistachio, After Hours ----
const THEMES = { blue: "Blue Hour", pistachio: "Pistachio", night: "After Hours" };
const THEME_ICON = { blue: "beach", pistachio: "cocktail", night: "night" };
// A switch spreads the new theme out in a circle from the button you pressed (wherever it sits:
// top bar on phone, profile row on desktop, or Settings), while the new theme's icon plays its
// own entrance. Without View Transitions (older browsers) or with reduced motion, it just changes.
// New colours grow in as a circle from the pressed button to the farthest corner (theme and chat app switches).
function reveal(from, set, { duration = 620, easing = "cubic-bezier(.32,.72,0,1)" } = {}) {
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return set();
  const r = from?.getBoundingClientRect?.();
  const x = r ? r.left + r.width / 2 : innerWidth / 2, y = r ? r.top + r.height / 2 : innerHeight / 2;
  const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const vt = document.startViewTransition(set);
  vt.ready.then(() => document.documentElement.animate(
    { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
    { duration, easing, pseudoElement: "::view-transition-new(root)" })).catch(() => {});
}
function applyTheme(t, animate = false, from = null) {
  if (!THEMES[t]) t = "blue";
  const icons = (spin) => {
    const keys = Object.keys(THEMES), next = keys[(keys.indexOf(t) + 1) % keys.length];
    for (const id of ["btn-theme", "m-theme"]) {
      const b = $(id); if (!b) continue;
      const ic = icon(THEME_ICON[t], 20); if (spin) ic.classList.add("th-in", "th-in-" + t);
      b.replaceChildren(ic);
      b.setAttribute("aria-label", `Theme: ${THEMES[t]}. Switch to ${THEMES[next]}`);
      b.title = `${THEMES[t]} · tap for ${THEMES[next]}`;
    }
  };
  const set = () => { document.documentElement.dataset.theme = t; if (animate) icons(true); };
  localStorage.setItem("maces.theme", t);
  if (animate && S.me && !S.me.judge) widgetRequest("PATCH", "/theme", { theme: t }).catch(() => toast("Widget theme could not sync"));
  if (animate) reveal(from, set, { duration: 240, easing: "linear" }); else set();
  // The first time, the icon set is defined further down the script.
  if (!animate) queueMicrotask(() => icons(false));
}
function nextTheme(ev) {
  const keys = Object.keys(THEMES), cur = document.documentElement.dataset.theme;
  const t = keys[(keys.indexOf(cur) + 1) % keys.length];
  applyTheme(t, true, ev?.currentTarget); toast(THEMES[t]);
}
$("btn-theme").addEventListener("click", nextTheme);
$("m-theme").addEventListener("click", nextTheme);
applyTheme(localStorage.getItem("maces.theme"));
// After pinning a Buy or Sell call, open the swap to do it for real. Off in Settings, Trading.
const askTradeAfterPin = () => localStorage.getItem("maces.tradeAfterPin") !== "0";
// Text size: a zoom on the whole app, remembered on this device. 1 is the normal size.
const TEXT_SIZES = [[0.9, "Small"], [1, "Default"], [1.1, "Large"], [1.25, "Larger"]];
function applyTextSize(z) {
  z = TEXT_SIZES.some(([v]) => v === z) ? z : 1;
  const h = document.documentElement;
  if (z === 1) { delete h.dataset.fs; h.style.removeProperty("--z"); } else { h.dataset.fs = String(z); h.style.setProperty("--z", String(z)); }
  localStorage.setItem("maces.textSize", String(z));
}
applyTextSize(Number(localStorage.getItem("maces.textSize")) || 1);
// Add chats from whichever app is linked; with neither linked, start by linking one.
for (const id of ["btn-add-chats", "btn-follow"]) $(id).addEventListener("click", () => (S.wa?.status === "connected" || S.tg?.status === "connected" ? openAddChats() : openLinkWa()));
function swapLabel() { const b = $("btn-swap"), label = $("workspace").classList.contains("swapped") ? "Switch to left" : "Switch to right"; b.querySelector("b").textContent = label; b.title = label; }
// ---- Search this chat's messages (from the ⋮ menu). Results list under the bar; tap one to jump to it. ----
let mfSeq = 0, mfT = 0;
function openMsgFind() { closeMenu(); $("msg-find").hidden = false; $("msg-find-q").focus(); }
function closeMsgFind() { $("msg-find").hidden = true; $("msg-find-q").value = ""; $("msg-find-res").textContent = ""; mfSeq++; }
function markHit(text, q) {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return [text.slice(0, 120)];
  const from = Math.max(0, i - 40), pre = (from ? "…" : "") + text.slice(from, i);
  return [pre, el("mark", { text: text.slice(i, i + q.length) }), text.slice(i + q.length, i + q.length + 80)];
}
async function jumpToMsg(hit) {
  let row = $("messages").querySelector(`[data-mid="${hit.id}"]`);
  if (!row) {
    // Older than what's loaded: load the page that ends at it.
    const id = S.convoId, before = new Date(new Date(hit.sentAt).getTime() + 1).toISOString();
    try { const r = await api("GET", `/api/conversations/${id}/messages?before=${encodeURIComponent(before)}`); if (id !== S.convoId) return; renderMessages(r.messages, false); }
    catch (e) { toast(errText(e)); return; }
    row = $("messages").querySelector(`[data-mid="${hit.id}"]`);
  }
  if (!row) { toast("Couldn't find that message here"); return; }
  row.scrollIntoView({ behavior: "smooth", block: "center" }); row.classList.remove("flash"); void row.offsetWidth; row.classList.add("flash");
}
async function runMsgFind() {
  const q = $("msg-find-q").value.trim(), res = $("msg-find-res"), seq = ++mfSeq;
  if (q.length < 2) { res.textContent = ""; return; }
  try {
    const { results } = await api("GET", `/api/conversations/${S.convoId}/search?q=${encodeURIComponent(q)}`);
    if (seq !== mfSeq) return;
    res.replaceChildren(...(results.length ? results.map((h) => el("button", { type: "button", class: "mf-hit", role: "listitem", onclick: () => { res.textContent = ""; jumpToMsg(h); } },
      el("span", { class: "mf-who" }, el("b", { text: h.isYou ? "You" : h.senderName || "Member" }), el("time", { text: listTime(h.sentAt) })),
      el("span", { class: "mf-t" }, ...markHit(h.body, q))))
      : [el("p", { class: "muted small mf-none", text: "No messages match." })]));
  } catch (e) { if (seq === mfSeq) res.replaceChildren(el("p", { class: "muted small mf-none", text: errText(e) })); }
}
$("btn-msearch").addEventListener("click", openMsgFind);
$("msg-find-q").addEventListener("input", () => { clearTimeout(mfT); mfT = setTimeout(runMsgFind, 250); });
$("msg-find-q").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); closeMsgFind(); } else if (e.key === "Enter") { e.preventDefault(); $("msg-find-res").querySelector(".mf-hit")?.click(); } });
$("msg-find-x").addEventListener("click", closeMsgFind);
queueMicrotask(() => $("msg-find-x").append(icon("x", 18)));
$("btn-swap").addEventListener("click", () => { const w = $("workspace"); w.classList.toggle("swapped"); localStorage.setItem("maces.swap", w.classList.contains("swapped") ? "1" : "0"); swapLabel(); closeMenu(); requestAnimationFrame(() => dispatchEvent(new Event("resize"))); });
setTimeout(swapLabel, 0);

// ---- The ⋮ menu ----
function closeMenu() { $("chat-menu").hidden = true; $("menu-dim").hidden = true; for (const b of [$("btn-menu"), $("m-more")]) b.setAttribute("aria-expanded", "false"); }
// One menu for both: a popover under ⋮ on wider screens, a sheet from the bottom on phones.
function toggleMenu(e) {
  e.stopPropagation();
  const m = $("chat-menu"), btn = e.currentTarget, open = m.hidden;
  if (!open) return closeMenu();
  swapLabel();
  m.querySelector(".menu-h").textContent = S.convos.find((c) => c.id === S.convoId)?.title || "This chat";
  m.hidden = false; btn.setAttribute("aria-expanded", "true");
  const r = btn.getBoundingClientRect(); m.style.top = r.bottom + 6 + "px"; m.style.right = Math.max(8, innerWidth - r.right) + "px";
  if (e.detail === 0) menuItems()[0]?.focus();
}
$("btn-menu").addEventListener("click", toggleMenu);
$("m-more").addEventListener("click", toggleMenu);
queueMicrotask(() => $("m-more").append(icon("dots", 22)));
// Menu icons are drawn once the icon set below has loaded.
queueMicrotask(() => { for (const i of document.querySelectorAll("#chat-menu [data-icon]")) i.replaceChildren(icon(i.dataset.icon, i.classList.contains("mi-end") ? 14 : 20)); });
// Menu keys: arrows move between items, Escape closes and returns to the ⋮ button.
const menuItems = () => [...$("chat-menu").querySelectorAll("[role=menuitem]")].filter((x) => !x.hidden && x.offsetParent);
$("chat-menu").addEventListener("keydown", (e) => {
  const items = menuItems(); const i = items.indexOf(document.activeElement);
  if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  else if (e.key === "Home") { e.preventDefault(); items[0]?.focus(); }
  else if (e.key === "End") { e.preventDefault(); items[items.length - 1]?.focus(); }
  else if (e.key === "Escape") { closeMenu(); (phone.matches ? $("m-more") : $("btn-menu")).focus(); }
});
$("open-wa").addEventListener("click", closeMenu);
document.addEventListener("click", (e) => { if (!e.target.closest?.("#chat-menu")) closeMenu(); });
addEventListener("resize", closeMenu);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });

// ---- Drag the divider to resize the chat against the numbers ----
(function splitter() {
  const ws = $("workspace"), bar = $("split");
  const clamp = (w) => Math.max(360, Math.min(w, window.innerWidth - (parseFloat(getComputedStyle(ws).getPropertyValue("--left-w")) || 300) - 18 - 420));
  const set = (w) => { const v = clamp(w); ws.style.setProperty("--chat-w", v + "px"); return v; };
  const saved = Number(localStorage.getItem("maces.chatW")); if (saved) set(saved);
  bar.addEventListener("pointerdown", (e) => {
    e.preventDefault(); bar.setPointerCapture(e.pointerId); bar.classList.add("drag"); document.body.classList.add("resizing");
    const startX = e.clientX, startW = parseFloat(getComputedStyle(ws).getPropertyValue("--chat-w")) || 520;
    const dir = ws.classList.contains("swapped") ? -1 : 1;
    const move = (ev) => set(startW + dir * (ev.clientX - startX));
    const up = (ev) => {
      bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", up); bar.classList.remove("drag"); document.body.classList.remove("resizing");
      localStorage.setItem("maces.chatW", String(set(startW + dir * (ev.clientX - startX))));
    };
    bar.addEventListener("pointermove", move); bar.addEventListener("pointerup", up);
  });
  bar.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const cur = parseFloat(getComputedStyle(ws).getPropertyValue("--chat-w")) || 520;
    const dir = (e.key === "ArrowRight" ? 1 : -1) * (ws.classList.contains("swapped") ? -1 : 1);
    localStorage.setItem("maces.chatW", String(set(cur + dir * 24)));
  });
  bar.addEventListener("dblclick", () => { localStorage.removeItem("maces.chatW"); ws.style.removeProperty("--chat-w"); });
})();

// ---- Drag the chat list's edge: wider for long names, narrower for more room ----
(function leftGrip() {
  const ws = $("workspace"), bar = $("left-grip");
  const clamp = (w) => Math.max(240, Math.min(w, 460, window.innerWidth - 360 - 18 - 420));
  const set = (w) => { const v = clamp(w); ws.style.setProperty("--left-w", v + "px"); return v; };
  const saved = Number(localStorage.getItem("maces.leftW")); if (saved) set(saved);
  const cur = () => parseFloat(getComputedStyle(ws).getPropertyValue("--left-w")) || 300;
  bar.addEventListener("pointerdown", (e) => {
    e.preventDefault(); bar.setPointerCapture(e.pointerId); bar.classList.add("drag"); document.body.classList.add("resizing");
    const startX = e.clientX, startW = cur();
    const move = (ev) => set(startW + ev.clientX - startX);
    const up = (ev) => { bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", up); bar.classList.remove("drag"); document.body.classList.remove("resizing"); localStorage.setItem("maces.leftW", String(set(startW + ev.clientX - startX))); };
    bar.addEventListener("pointermove", move); bar.addEventListener("pointerup", up);
  });
  bar.addEventListener("keydown", (e) => { if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return; e.preventDefault(); localStorage.setItem("maces.leftW", String(set(cur() + (e.key === "ArrowRight" ? 20 : -20)))); });
  bar.addEventListener("dblclick", () => { localStorage.removeItem("maces.leftW"); ws.style.removeProperty("--left-w"); });
})();

// ---- Sharing on/off ----
async function loadSharing() {
  try { S.sharing = await api("GET", "/api/sharing"); } catch { return; }
  const paused = S.sharing.settings.paused;
  // Sharing on/off lives in the ⋮ menu and in Settings, not in the sidebar.
  const b = $("btn-share-toggle"); b.hidden = !!S.me?.judge;
  b.querySelector("b span").textContent = paused ? "Resume sharing" : "Pause sharing";
  b.querySelector("small").textContent = paused ? "Chats you share with see your portfolio again" : "Nobody sees your portfolio while paused";
  b.querySelector(".mi-ic").replaceChildren(icon(paused ? "play" : "pause", 20));
  renderShareChip();
}
// The kebab menu says whether this chat can see your portfolio, with the one action that changes it.
function renderShareChip() {
  const b = $("btn-share-here");
  const c = S.convo; const me = c?.members?.find((m) => m.isYou);
  if (!c || !me || S.me?.judge) { b.hidden = true; return; }
  const paused = !!S.sharing?.settings.paused;
  const state = paused ? "paused" : me.summary ? "on" : "off";
  b.hidden = false; b.dataset.state = state;
  b.querySelector("b").textContent = { on: "Stop sharing here", paused: "Resume sharing", off: "Share here" }[state];
  const caption = b.querySelector("small");
  caption.hidden = state === "on";
  caption.textContent = { on: "", paused: "Sharing is paused in every chat", off: "This chat can't see your portfolio" }[state];

}
$("btn-share-here").addEventListener("click", async () => {
  closeMenu();
  const c = S.convo; const state = $("btn-share-here").dataset.state;
  if (!c) return;
  if (state === "off") return askToShare(S.convos.find((x) => x.id === c.id) || c);
  try {
    if (state === "on") { await api("POST", "/api/sharing/decision", { conversationId: c.id, status: "stopped" }); toast(`Stopped sharing with ${c.title || "this chat"}. Other chats are unchanged.`); }
    else { await api("PATCH", "/api/sharing/settings", { paused: false }); toast("Sharing is on again."); }
    await loadSharing(); loadConvo();
  } catch (e) { toast(errText(e)); }
});
$("btn-share-toggle").addEventListener("click", async () => {
  closeMenu();
  const paused = !S.sharing?.settings.paused;
  try { await api("PATCH", "/api/sharing/settings", { paused }); toast(paused ? "Sharing paused. Nobody sees your portfolio." : "Sharing is on again."); await loadSharing(); loadConvo(); }
  catch (e) { toast(errText(e)); }
});

// ---- One chat ----
async function openConvo(id) {
  flushNote(); closeMsgFind(); closeReactionMenu?.();
  paymentStates.clear();
  chatUnread = { id, first: null, count: S.convos.find((c) => c.id === id)?.unread || 0, labelCount: 0, initialized: false, ids: new Set() };
  delete $("messages").dataset.seen; S.messageHistory = false; $("chat-jump").hidden = true;
  S.convoId = id; localStorage.setItem("maces.convo", String(id || ""));
  S.convo = null; S.activity = []; S.calls = []; S.coins = null; S.alertsAll = false; S.callSel = 0;
  S.msgPins = []; msgPinIdx = 0; renderMsgPin();
  if (vn) vn.finish(false); // a recording never carries over to another chat
  // Opening a chat shows that chat's overview (on a phone the bottom nav keeps General).
  // Your portfolio stays up on a computer until you click a chat yourself.
  if (!isMe() && (!phone.matches || document.body.dataset.mview !== "overview")) document.body.dataset.ov = "chat";
  S.scopeShown = ovAll() ? (isMe() ? "me" : "all") : "chat"; scopeLabels();
  renderChatList();
  const meta = S.convos.find((c) => c.id === id);
  $("chat-title").textContent = meta?.title || "Pick a chat";
  clearQuote(); pinIdx = 0; renderShareChip();
  $("m-name").textContent = meta?.title || "Chat";
  const sub = meta?.kind === "group" ? `${meta.memberCount} members` : "";
  $("m-sub").textContent = sub; $("m-sub").hidden = !sub;
  $("m-tab-ov").textContent = "Overview";
  $("m-av").replaceChildren(meta ? profileFace(meta,"m42") : "");
  $("chat-sub").textContent = sub;
  $("messages").replaceChildren(el("div", { class: "empty", text: id ? "Loading…" : "Follow a chat to start." }));
  $("members").replaceChildren(el("p", { class: "muted", text: id ? "Loading portfolios…" : "" }));
  renderWaWarn();
  if (!id) return;
  await Promise.all([loadConvo(), loadMessages(), loadActivity(), loadCalls(), loadPriceAlerts(), loadNote()]);
  if (meta?.needsSharingDecision) askToShare(meta);
}
// ---- Judge sign-in ----
$("judge-form").addEventListener("submit", async (ev) => {
  ev.preventDefault(); $("judge-err").textContent = "";
  try { await api("POST", "/api/auth/judge", { code: $("judge-code").value }); location.href = "/"; }
  catch (e) { $("judge-err").textContent = errText(e); }
});
$("judge-out").addEventListener("click", async () => { await api("POST", "/api/auth/logout").catch(() => {}); location.href = "/judge"; });

function renderWaWarn() {
  const box = $("wa-warn"); box.textContent = "";
  // The open chat's own app decides the warning and whether you can type.
  if (S.convos.find((c) => c.id === S.convoId)?.platform === "telegram") {
    const t = S.tg?.status;
    if (t && t !== "connected" && t !== "off") box.append(el("div", { class: "warn" }, el("span", { text: "Telegram is not linked. New Telegram messages and calls won't arrive." }), el("button", { class: "btn small", text: "Reconnect", onclick: openLinkTg })));
    if (S.me?.judge) { box.textContent = ""; $("msg-input").disabled = true; $("msg-input").placeholder = "Read only. Judges can't send messages."; return; }
    $("msg-input").disabled = t !== "connected";
    $("msg-input").placeholder = t === "connected" ? "Write a message..." : "Link Telegram to send messages";
    return;
  }
  const s = S.wa?.status;
  // A dropped link retries by itself; only warn once it has stayed down for a while.
  if (s === "disconnected") S.waDownSince ??= Date.now(); else S.waDownSince = null;
  const down = s === "logged_out" || s === "idle" || (s === "disconnected" && Date.now() - S.waDownSince > 60_000);
  if (s === "disconnected" && !down) box.append(el("div", { class: "warn soft" }, el("span", { text: "Reconnecting to WhatsApp…" })));
  if (down) {
    box.append(el("div", { class: "warn" }, el("span", { text: s === "logged_out" ? "Maces was removed from your phone's Linked devices. Link it again to keep messages coming." : "WhatsApp is disconnected. New messages and calls won't arrive." }),
      el("button", { class: "btn small", text: "Reconnect", onclick: openLinkWa })));
  }
  if (S.me?.judge) { box.textContent = ""; $("msg-input").disabled = true; $("msg-input").placeholder = "Read only. Judges can't send messages."; return; }
  $("msg-input").disabled = s !== "connected";
  $("msg-input").placeholder = s === "connected" ? "Write a message..." : "Link WhatsApp to send messages";
}

async function loadConvo() {
  const id = S.convoId;
  try {
    const c = await api("GET", `/api/conversations/${id}`);
    if (id !== S.convoId) return;
    S.convo = c; renderMembers(); renderMarketRow(); renderShareChip();

  } catch (e) { $("members").replaceChildren(el("p", { class: "err", text: errText(e) })); }
}

const WHY = { not_on_maces: "Not on Maces", not_approved: "Hasn't shared here", paused: "Sharing paused", stopped: "Stopped sharing", not_now: "Not shared", large_group: "Asks first in big groups", excluded: "Not shared", not_member: "Not in this chat" };
function renderMembers() {
  const c = S.convo; const box = $("members"); box.textContent = "";
  const onMaces = c.members.filter((m) => m.onMaces).length;
  $("sharing-count").textContent = `${c.sharingCount} sharing / ${c.memberCount} members`;
  const t = el("table", { class: "members" }, el("tr", {}, el("th", { text: "Member" }), el("th", { text: "Value" }), el("th", { text: "PnL" }), el("th", { text: "Portfolio risk" }), el("th", {})));
  // You first, then people who share, then everyone else.
  const order = [...c.members].filter((m) => !/\(bot\)$/.test(m.name || "")).sort((a, b) => (b.isYou - a.isYou) || (!!b.summary - !!a.summary));
  let fetched = null;
  for (const m of order) {
    const name = (m.name || "Member") + (m.isYou ? " (you)" : "");
    if (m.summary) {
      const s = m.summary; fetched = fetched && fetched < s.fetchedAt ? fetched : s.fetchedAt;
      const lvlText = `${LEVEL[s.level] || s.level} · ${riskWhy(s.level, s.summary)}`;
      t.append(el("tr", { class: "click", onclick: () => openHoldings(m) },
        el("td", {}, el("span", { class: "nm" }, m.userId ? profileFace(m,"md",S.convoId,m.userId) : avatar(m.name, "md", false, m.pic), name)),
        el("td", { class: "v", text: usd(s.totalValueUsd, { whole: true }) }),
        el("td", { class: "p" }, pctEl(s.unrealizedPnlPct)),
        el("td", { class: "rk lvl-" + s.level }, lvlText, m.isYou && m.sharedHere === false ? el("span", { class: "rk-ask", onclick: (ev) => ev.stopPropagation() }, " · ", el("button", { class: "link small", text: "Not shared · Share here", onclick: () => askToShare(c) })) : ""),
        el("td", { class: "chev" }, el("img", { class: "i", src: "/assets/img/icon-chev.svg", alt: "" }))));
    } else {
      const shareBtn = () => el("button", { class: "link small", text: S.sharing?.settings.paused ? "Paused · resume" : "Share here", onclick: () => (S.sharing?.settings.paused ? api("PATCH", "/api/sharing/settings", { paused: false }).then(() => { loadSharing(); loadConvo(); }) : askToShare(c)) });
      // Shared, but nothing to show: say so, instead of looking like "not shared".
      const emptyText = m.empty === "no_wallet" ? (m.isYou ? "Shared · no wallet on" : "Shared · no wallet yet") : "Shared · wallet empty";
      const askBtn = () => el("button", { class: "link small", text: "Ask to share", onclick: async (ev) => {
        const b = ev.currentTarget; b.disabled = true;
        try { const r = await api("POST", `/api/conversations/${c.id}/members/${m.userId}/ask-share`); toast(r.already ? `${m.name || "They"} already share here` : `Asked ${m.name || "them"} to share`); b.textContent = "Asked"; }
        catch (e) { toast(errText(e)); b.disabled = false; }
      } });
      const action = !m.onMaces
        ? el("button", { class: "link small", onclick: () => invite(m) }, "Invite to share", icon("out", 14))
        : m.isYou
          ? m.sharedHere ? el("span", { class: "muted small", text: emptyText }) : shareBtn()
          : m.visible
            ? el("span", { class: "muted small", text: emptyText })
            : ["not_approved", "not_now", "excluded", "large_group"].includes(m.why)
              ? el("span", { class: "rk-ask" }, el("span", { class: "muted small", text: (WHY[m.why] || "Not shared") + " · " }), askBtn())
              : el("span", { class: "muted small", text: WHY[m.why] || "Not shared" });
      t.append(el("tr", {}, el("td", {}, el("span", { class: "nm" }, m.userId ? profileFace(m,"md",S.convoId,m.userId) : avatar(m.name, "md", false, m.pic), name)), el("td", { text: "—" }), el("td", { text: "—" }), el("td", {}, action), el("td", {})));
    }
  }
  box.append(t);
  if (!onMaces) box.append(el("p", { class: "muted small", text: "Nobody here is on Maces yet. Invite someone to see each other's trades." }));
  if (!c.members.some((m) => m.summary || m.onMaces)) t.querySelector("tr")?.remove();
  if (fetched) { S.lastFetch = fetched; renderFetched(); }
}
async function invite(m) {
  if (!(await confirmBox({ title: `Invite ${m.name || "this person"} to Maces?`, body: "Maces sends them a private WhatsApp message with an invite link. It goes to them only, never to the group.", ok: "Send invite" }))) return;
  try { const r = await api("POST", "/api/invites", { conversationId: S.convoId, sendToMemberKey: m.memberKey }); toast(r.sent === "dropped" ? "Not sent: daily message limit reached. Link: " + r.link : "Invite sent"); } catch (e) { toast(errText(e)); }
}
function renderFetched() {
  const f = $("fetched"); f.textContent = "";
  const t = S.lastFetch; if (!t) { f.textContent = credit; return; }
  const stale = Date.now() - new Date(t).getTime() > 6 * 60_000;
  f.append(credit + " · Prices fetched ", el("span", { class: stale ? "stale" : null, text: ago(t) + (stale ? " (stale)" : "") }));
}
setInterval(renderFetched, 5000);

// Unread boundary stays put for this visit; new arrivals are counted while reading above the end.
let chatUnread = { id: null, first: null, count: 0, labelCount: 0, initialized: false, ids: new Set() };
function firstUnreadMessage(messages, count) {
  if (!(count > 0)) return null;
  return messages.filter((m) => !m.isYou).slice(-count)[0]?.id ?? null;
}
function updateChatJump() {
  const box = $("messages"), b = $("chat-jump");
  const away = box.scrollHeight - box.scrollTop - box.clientHeight > 100;
  b.hidden = !away && !S.messageHistory;
  if (!away && chatUnread.initialized && box.dataset.seen) chatUnread.count = 0;
  const count = b.querySelector(".jump-count");
  count.hidden = !chatUnread.count;
  const next = chatUnread.count > 99 ? "99+" : String(chatUnread.count);
  if (count.textContent !== next) {
    count.textContent = next;
    if (chatUnread.count && !b.hidden) popCount(count);
  }
  b.setAttribute("aria-label", chatUnread.count ? `Jump to latest, ${chatUnread.count} unread messages` : "Jump to latest message");
}
$("messages").addEventListener("scroll", updateChatJump, { passive: true });
$("chat-jump").addEventListener("click", async () => {
  if (S.messageHistory) await loadMessages();
  const box = $("messages"); box.scrollTo({ top: box.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
});
queueMicrotask(() => $("chat-jump").prepend(icon("chev", 20)));
new ResizeObserver(() => updateChatJump()).observe($("messages"));
// ---- Messages ----
async function loadMessages() {
  const id = S.convoId;
  try {
    const [{ messages, pins, readAt }, pay] = await Promise.all([api("GET", `/api/conversations/${id}/messages`), api("GET", `/api/pay?conversationId=${id}`).catch(() => null)]);
    if (id !== S.convoId) return;
    if(mc.on)loadNetworkCalls(id);
    S.msgPins = pins || []; S.payments = pay?.payments || [];
    renderMessages(messages); renderMsgPin(); loadAway(id, readAt);
  } catch (e) { $("messages").replaceChildren(el("div", { class: "empty err", text: errText(e) })); }
}
// ---- While you were away: what you missed, under the unread line. Only you see it, and nothing leaves Maces. ----
S.away = null;
const AWAY_MIN = 20;
async function loadAway(id, readAt) {
  if (!readAt || !chatUnread.labelCount || chatUnread.awayAsked || !chatUnread.first) return;
  chatUnread.awayAsked = true; S.away = null;
  try {
    const r = await api("GET", `/api/conversations/${id}/away?since=${encodeURIComponent(new Date(readAt).toISOString())}`);
    // A handful of messages and no call is quicker to read than to sum up.
    if (id !== S.convoId || !r?.calls || (r.messages < AWAY_MIN && !r.calls.length)) return;
    S.away = { id, r };
    $("messages").querySelector(".unread-divider")?.after(awayCard());
  } catch { /* the chat itself is there */ }
}
const nOf = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const pctCls = (v) => (num(v) > 0 ? " win" : num(v) < 0 ? " loss" : "");
// One coin or call in a short list: chain, name, one line under it, result on the right. Tap to open the coin.
function socialRow(x, sub, value, extra) {
  return el("button", { type: "button", class: "so-row", onclick: () => { closeBig(); openMarket(null, x.address, null, { network: x.network }); } }, tokenIcon(x, 32),
    el("span", { class: "so-t" }, el("b", { text: x.symbol || short(x.address) }), el("small", { text: sub })), extra || "",
    value === undefined ? el("span", { class: "so-n" + pctCls(x.pct), text: pct(x.pct, "No price") }) : el("span", { class: "so-n", text: value }));
}
const callSide = (c) => (c.direction ? dirLabel(c.direction) + " · " : "") + (c.name || "A member") + (c.planned ? " · with a plan" : "");
const callRows = (list) => el("div", { class: "so-list" }, ...list.map((c) => socialRow(c, `${callSide(c)} · ${ago(c.at)}`)));
function awayCard() {
  const a = S.away; if (!a || a.id !== S.convoId || a.closed) return null;
  const r = a.r;
  const card = el("section", { class: "so-away", "aria-label": "While you were away" },
    el("div", { class: "so-head" }, el("h4", { text: "While you were away" }), el("small", { text: "Only you see this" }),
      el("button", { type: "button", class: "so-x", "aria-label": "Close", onclick: () => { a.closed = true; card.remove(); } }, icon("x", 16))),
    el("p", { class: "so-sum", text: [nOf(r.messages, "message"), r.calls.length ? nOf(r.calls.length, "new call") : "", r.plans ? nOf(r.plans, "plan") : ""].filter(Boolean).join(" · ") }),
    ...r.coins.map((c) => socialRow(c, c.risk ? "New risk: " + c.risk.reason : c.callers > 1 ? `${c.callers} callers · first by ${c.first || "a member"}` : `Called by ${c.first || "a member"}`, undefined, c.risk ? badge(c.risk.level, "") : "")));
  const acts = [r.first ? el("button", { type: "button", class: "btn primary", text: "Go to first call", onclick: () => jumpToMsg(r.first) }) : "",
    r.calls.length > 1 ? el("button", { type: "button", class: "btn", text: `All ${r.calls.length} calls`, onclick: () => bigCard("xc-social", "New calls", "While you were away · newest first", (b) => b.append(callRows(r.calls))) }) : ""].filter(Boolean);
  if (acts.length) card.append(el("div", { class: "so-foot" }, ...acts));
  return card;
}

// ---- Weekly recap: a chat's week in one card. Posting is always a tap of yours, after seeing the exact message. ----
function openRecap() {
  const id = S.convoId, title = S.convo?.title || S.convos.find((c) => c.id === id)?.title || "This chat";
  const body = bigCard("xc-social xc-recap", "Weekly recap", title, () => {}, infoDot("About the weekly recap", "Monday to Sunday, UTC. Results run from the price at the call to the price now, or to when the call ended. Calls without a known price count as calls but not as won or lost. Names are only as you see them here: a posted recap uses the names people chose themselves, and never says who made the worst call."));
  const sub = body.parentElement?.querySelector(".xc-top p");
  const tabs = el("div", { class: "cf-tabs set-app-tabs so-weeks", role: "radiogroup", "aria-label": "Week" }), out = el("div", { "aria-live": "polite" });
  let week = "last", ask = 0;
  const load = async () => {
    const seq = ++ask;
    tabs.replaceChildren(...[["last", "Last week"], ["this", "This week"]].map(([w, t]) => el("button", { type: "button", role: "radio", class: "cf-tab" + (w === week ? " on" : ""), "aria-checked": String(w === week), onclick: () => { if (week !== w) { week = w; load(); } } }, t)));
    out.replaceChildren(el("p", { class: "muted small", text: "Loading…" }));
    let r; try { r = await api("GET", `/api/conversations/${id}/recap?week=${week}`); }
    catch (e) { if (seq === ask) out.replaceChildren(el("p", { class: "err small", text: errText(e) }), el("button", { class: "btn small", text: "Try again", onclick: load })); return; }
    if (seq !== ask) return;
    if (sub) sub.textContent = `${title} · ${r.span}`;
    if (!r.calls) return out.replaceChildren(el("p", { class: "muted", text: week === "last" ? "No calls in this chat last week." : "No calls in this chat yet this week." }));
    const stat = (n, t) => el("div", {}, el("b", { text: n }), el("span", { text: t }));
    const foot = el("div", { class: "so-foot" }), all = el("div", { hidden: true }, el("h3", { class: "so-h", text: "Every call" }), callRows(r.all));
    const buttons = () => foot.replaceChildren(
      el("button", { type: "button", class: "btn primary", disabled: !!S.me?.judge, onclick: preview }, icon("share", 16), "Post to chat"),
      el("button", { type: "button", class: "btn", "aria-expanded": String(!all.hidden), text: all.hidden ? "Full report" : "Hide report", onclick: () => { all.hidden = !all.hidden; buttons(); if (!all.hidden) all.scrollIntoView({ block: "start", behavior: "smooth" }); } }));
    const box = el("div", { class: "so-post", hidden: true });
    const preview = () => {
      box.hidden = false; foot.hidden = true;
      const go = el("button", { type: "button", class: "btn primary", text: "Post now", onclick: async () => {
        go.disabled = true;
        try { await api("POST", `/api/conversations/${id}/messages`, { body: r.post }); closeBig(); toast("Recap posted to " + title); if (id === S.convoId) loadMessages(); }
        catch (e) { go.disabled = false; toast(errText(e)); }
      } });
      box.replaceChildren(el("b", { text: `Everyone in ${title} will see this` }), el("p", { text: r.post }),
        el("div", { class: "so-foot" }, go, el("button", { type: "button", class: "btn", text: "Cancel", onclick: () => { box.hidden = true; foot.hidden = false; } })));
      box.scrollIntoView({ block: "nearest", behavior: "smooth" });
    };
    buttons();
    out.replaceChildren(el("div", { class: "so-stats" }, stat(r.calls, r.calls === 1 ? "call" : "calls"), stat(r.callers, r.callers === 1 ? "caller" : "callers"), r.wonPct == null ? "" : stat(r.wonPct + "%", "won")),
      r.partial ? el("p", { class: "muted small", text: "You joined this chat in Maces during the week, so mentions count from then." }) : "",
      el("div", { class: "so-list" }, r.best ? socialRow(r.best, `Best call · ${r.best.name || "A member"}`) : "", r.worst ? socialRow(r.worst, `Worst call · ${r.worst.name || "A member"}`) : "",
        r.talked ? socialRow(r.talked, "Most talked about", nOf(r.talked.mentions, "mention")) : "",
        r.top ? el("div", { class: "so-row" }, avatar(r.top.name || "Member", "sm", false, r.top.pic), el("span", { class: "so-t" }, el("b", { text: r.top.isYou ? "You" : r.top.name || "A member" }), el("small", { text: `Top caller · ${nOf(r.top.calls, "call")}, ${r.top.won} won` })),
          el("span", { class: "so-n" + pctCls(r.top.avgPct), text: pct(r.top.avgPct) + " avg" })) : ""),
      foot, box, all);
  };
  body.append(tabs, out); load();
}
const PLACE = { image: "[image]", video: "[video]", audio: "[voice note]", sticker: "[sticker]", document: "[document]" };
function renderMessages(messages, latest = true) {
  S.messageHistory = !latest;
  const box = $("messages");
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  const firstRender = !box.dataset.seen;
  const oldTop = box.scrollTop;
  if (!chatUnread.initialized) {
    chatUnread.first = firstUnreadMessage(messages, chatUnread.count);
    chatUnread.labelCount = chatUnread.count;
    chatUnread.initialized = true;
  } else if (latest && !atBottom) {
    const lastAt = chatUnread.lastAt;
    const arrivals = messages.filter((m) => !m.isYou && !chatUnread.ids.has(m.id) && lastAt && new Date(m.sentAt) >= new Date(lastAt));
    if (arrivals.length) {
      if (!chatUnread.count) { chatUnread.first = arrivals[0].id; chatUnread.labelCount = 0; }
      chatUnread.count += arrivals.length; chatUnread.labelCount += arrivals.length;
    }
  }
  if (latest) { chatUnread.ids = new Set(messages.map((m) => m.id)); chatUnread.lastAt = messages.at(-1)?.sentAt; }
  box.textContent = ""; S.messages = messages;
  // Maces notices (danger and caution trades by others) are shown in the flow, only to you.
  const notices = S.activity.filter((a) => !a.isYou && (a.risk.level === "danger" || a.risk.level === "caution")).map((a) => ({ notice: a, sentAt: a.at }));
  const pays = (S.payments || []).map((p) => ({ pay: p, sentAt: p.createdAt }));
  const items = [...messages, ...notices, ...pays].sort((a, b) => new Date(a.sentAt) - new Date(b.sentAt));
  if (!items.length) { box.append(el("div", { class: "empty", text: "Messages since you followed this chat will appear here." })); return; }
  let day = "";
  // A bot's reply keyboard is the one from its newest message that has one (as in Telegram).
  const lastKb = [...messages].reverse().find((x) => x.buttons?.reply?.length || x.buttons?.hide);
  for (const m of items) {
    const d = new Date(m.sentAt).toDateString();
    if (d !== day) { day = d; box.append(el("div", { class: "day", text: d === new Date().toDateString() ? "Today" : new Date(m.sentAt).toLocaleDateString() })); }
    if (m.pay) { box.append(payRow(m.pay)); continue; }
    if (m.notice) {
      const a = m.notice;
      box.append(el("div", { class: "msg notice " + a.risk.level }, el("div", { class: "who" }, el("span", { class: "mark", "aria-hidden": "true", text: "m." }), "Maces · only visible to you", el("time", { text: hhmm(a.at) })),
        el("div", { class: "body", text: `${LEVEL[a.risk.level]} · ${a.who || "Someone"} ${a.side} ${a.token.symbol}. ${riskWhy(a.risk.level, a.risk.reasons.slice(0, 1))}` }),
        el("button", { type: "button", class: "link small notice-act", onclick: () => openMarket(null, a.token.address, null, { network: a.token.network }) }, icon("chart", 14), `Check ${a.token.symbol || "this token"} in Market`)));
      continue;
    }
    if (m.id === chatUnread.first) { box.append(el("div", { class: "unread-divider", role: "separator", "aria-label": "Unread messages" }, el("span", { text: `${chatUnread.labelCount} unread message${chatUnread.labelCount === 1 ? "" : "s"}` }))); const card = awayCard(); if (card) box.append(card); }
    const who = m.isYou ? "You" : (m.senderName || "Member");
    const caTok = m.media || !enabledChain("solana") ? null : tokenOfMsg(m);
    const body = m.media ? mediaBody(m) : m.kind && m.kind !== "text" && !m.body ? el("div", { class: "body placeholder", text: PLACE[m.kind] || "[" + m.kind + "]" }) : caTok?.card ? caBody(caTok) : msgBody(m.body || "", caTok);
    const sticker = m.media && /^\[sticker\]/.test(m.body || "");
    const voice = m.media?.mime?.startsWith("audio/");
    const row = el("div", { class: "msg" + (m.isYou ? " me" : "") + (sticker ? " sticker" : "") + (voice ? " voice" : m.media && !sticker ? " gif" : "") }, el("div", { class: "who" }, m.ringUser ? profileFace({name:who,pic:m.isYou?S.me?.pic:m.pic},"sm",S.convoId,m.ringUser) : avatar(m.isYou ? S.me?.displayName || "You" : who, "sm", false, m.isYou ? S.me?.pic : m.pic), who, el("time", { text: hhmm(m.sentAt) })), body);
    row.dataset.mid = String(m.id);
    networkCards(row,m.id);perpCards(row,m.id);predCard(row,m.id);nftCard(row,m.id);
    row.dataset.perp = perpsOn() && !S.me?.judge && !m.media && PERP_TALK.test(m.body || "") ? "1" : "";
    if (m.buttons) row.append(...botButtons(m, m === lastKb));
    const pinned = (S.msgPins || []).some((p) => p.id === m.id);
    const cardTok = caTok;
    if (m.reactions?.length) { row.classList.add("has-rx"); row.append(reactChips(m)); }
    row.append(el("div", { class: "m-act" },
      el("button", { type: "button", "aria-label": `React to ${who}'s message`, title: "React", onclick: (ev) => { ev.stopPropagation(); reactMenu(m, ev.currentTarget); } }, icon("smile", 16)),
      msgText(m) ? el("button", { type: "button", "aria-label": `Reply to ${who}`, title: "Reply", onclick: (ev) => { ev.stopPropagation(); replyTo(m); } }, icon("reply", 16)) : "",
      msgText(m) ? el("button", { type: "button", "aria-label": `Forward ${who}'s message`, title: "Forward to another chat", onclick: (ev) => { ev.stopPropagation(); openForward(m); } }, icon("fwd", 16)) : "",
      copyAction(messageCopyText(m)),
      row.dataset.perp ? el("button", { type: "button", class: "m-perp", "aria-label": `Pin ${who}'s message as a perp call`, title: "Pin a perp call", onclick: (ev) => { ev.stopPropagation(); openPinPerp({ text: m.body }); } }, icon("lever", 16)) : "",
      sticker ? el("button", { type: "button", "aria-label": "Save this sticker", title: "Save sticker", onclick: (ev) => { ev.stopPropagation(); saveSticker(m.id); } }, icon("star", 16)) : "",
      // A token card is pinned as a call, never as a chat message: one kind of pin per token.
      cardTok && !pinned ? "" : el("button", { type: "button", "aria-label": pinned ? `Unpin ${who}'s message` : `Pin ${who}'s message`, title: pinned ? "Unpin" : "Pin", onclick: (ev) => { ev.stopPropagation(); pinned ? pinMsg(m, 0) : pinMenu(m, ev.currentTarget); } }, icon(pinned ? "pin-off" : "pin", 16)),
      ""));
    // Touch screens have no hover: a tap on the message shows its reply and forward buttons.
    if (msgText(m)) swipeReply(row, () => replyTo(m));
    row.addEventListener("dblclick", (ev) => { if (ev.target.closest("button,a,input") || matchMedia("(pointer: coarse)").matches) return; getSelection()?.removeAllRanges(); reactMenu(m, null); });
    holdToReact(row, () => reactMenu(m, null));
    row.addEventListener("click", (ev) => { if (ev.target.closest("button,a") || matchMedia("(pointer: coarse)").matches) return; const on = row.classList.contains("act-on"); box.querySelectorAll(".msg.act-on").forEach((x) => x.classList.remove("act-on")); row.classList.toggle("act-on", !on); });
    box.append(row);
  }
  if (firstRender && !phone.matches && motionOk()) box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
  const divider = box.querySelector(".unread-divider");
  if (firstRender && divider) box.scrollTop += divider.getBoundingClientRect().top - box.getBoundingClientRect().top - 24;
  else if (atBottom || firstRender) box.scrollTop = box.scrollHeight;
  else box.scrollTop = oldTop;
  box.dataset.seen = "1";
  updateChatJump();
  // A bot asked a question that needs a reply ("Enter the amount"): answer it like Telegram does, as a reply.
  const last = messages[messages.length - 1];
  if (last && !last.isYou && last.buttons?.force && S.forcedFor !== last.id) { S.forcedFor = last.id; replyTo(last); }
  botBar();
}
const convoPlatform = () => S.convos.find((c) => c.id === S.convoId)?.platform || "whatsapp";
// In a chat with a Telegram bot: its command menu (/start, /buy...) over the message box, one tap to send.
const botMenus = new Map();
async function botBar() {
  const id = S.convoId, c = S.convos.find((x) => x.id === id);
  let bar = $("bot-cmds");
  if (!bar) { bar = el("div", { id: "bot-cmds", class: "bot-cmds", role: "group", "aria-label": "Bot commands", hidden: true }); $("composer").before(bar); }
  if (!c || c.platform !== "telegram" || c.kind !== "direct") { bar.hidden = true; return; }
  if (!botMenus.has(id)) botMenus.set(id, api("GET", `/api/conversations/${id}/bot`).catch(() => ({ isBot: false, commands: [] })));
  const r = await botMenus.get(id);
  if (id !== S.convoId) return;
  if (!r.isBot) { bar.hidden = true; return; }
  const cmds = r.commands.length ? r.commands : [{ command: "start", description: "Start the bot" }];
  // The bar arrives after the messages, so it shrinks the list: keep the newest message in view.
  const box = $("messages"), pinned = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  bar.replaceChildren(...cmds.map((x) => el("button", { type: "button", class: "bot-cmd", title: x.description || "/" + x.command,
    onclick: (ev) => sendBotText("/" + x.command, ev.currentTarget) }, "/" + x.command)));
  bar.hidden = false;
  if (pinned) box.scrollTop = box.scrollHeight;
}
// ---- Telegram bots: their buttons work here as they do in Telegram ----
function botButtons(m, showReply) {
  const b = m.buttons, out = [];
  if (b.inline?.length) out.push(el("div", { class: "bot-kb", role: "group", "aria-label": `${m.senderName || "Bot"} buttons` },
    ...b.inline.map((row, r) => el("div", { class: "bot-row" }, ...row.map((x, c) => botBtn(m, x, r, c))))));
  if (showReply && b.reply?.length) out.push(el("div", { class: "bot-kb bot-reply", role: "group", "aria-label": "Quick replies to the bot" },
    ...b.reply.map((row) => el("div", { class: "bot-row" }, ...row.map((t) => el("button", { type: "button", class: "bot-btn", title: `Send "${t}"`, onclick: (ev) => sendBotText(t, ev.currentTarget) }, t))))));
  return out;
}
function botBtn(m, x, r, c) {
  if (x.k === "url") return el("a", { class: "bot-btn", href: x.u, target: "_blank", rel: "noopener noreferrer", title: x.u }, el("span", { text: x.t }), icon("out", 12));
  if (x.k !== "cb") return el("button", { type: "button", class: "bot-btn", disabled: true, title: "This kind of button only works in the Telegram app" }, x.t);
  return el("button", { type: "button", class: "bot-btn", onclick: async (ev) => {
    const btn = ev.currentTarget; btn.disabled = true; btn.classList.add("busy");
    try {
      const a = await api("POST", `/api/conversations/${S.convoId}/messages/${m.id}/press`, { r, c });
      if (a.url) toast("The bot sent a link", { label: "Open", onClick: () => window.open(a.url, "_blank", "noopener,noreferrer") });
      else if (a.text && a.alert) confirmBox({ title: m.senderName || "Bot", body: a.text, ok: "OK", cancel: "Close" });
      else if (a.text) toast(a.text);
      // The bot answers by editing its message or sending a new one.
      setTimeout(loadMessages, 1200); setTimeout(loadMessages, 4000);
    } catch (e) { toast(errText(e)); }
    btn.disabled = false; btn.classList.remove("busy");
  } }, x.t);
}
async function sendBotText(t, btn) {
  btn.disabled = true;
  try { await api("POST", `/api/conversations/${S.convoId}/messages`, { body: t }); setTimeout(loadMessages, 1200); }
  catch (e) { toast(errText(e)); }
  btn.disabled = false;
}
// ---- Send and request tokens ----
// Nobody types or sees an address. The person receiving decides which of their wallets gets the money:
// one receiving wallet (or a default) and a send goes straight there; several, and they pick first.
const PAY_STATUS = { choosing: "Waiting for them to pick a wallet", ready: "Ready to pay", sending: "Sending…", paid: "Paid", failed: "Failed", cancelled: "Cancelled", declined: "Declined", expired: "Expired" };
// A payment in the chat can be quoted, pinned for you, or reacted to by its participants.
function payLine(p) {
  const who = p.kind === "request" && p.status !== "paid" ? `${p.iReceive ? "You" : p.toName || "Someone"} requested` : `${p.iPay ? "You" : p.fromName || "Someone"} sent ${p.iReceive ? "you" : p.toName || "someone"}`;
  return `${who} ${p.status === "paid" ? p.paidAmount || p.amount : p.amount} ${p.symbol || "tokens"}${p.note ? ` · “${p.note}”` : ""}`;
}
function payRow(p) {
  const card = payCard(p);
  const canReact = p.status === "paid" && (p.iPay || p.iReceive) && !S.me?.judge;
  const pinned = !!p.pinnedUntil;
  const quote = () => { setQuote(`💬 Payment: ${payLine(p)}`); S.quoteMsg = null; $("msg-input").focus(); };
  const row = el("div", { class: "pay-wrap" + (card.classList.contains("me") ? " me" : "") }, card,
    canReact && p.reactions?.length ? reactChips(p, true) : "",
    el("div", { class: "m-act" },
      canReact ? el("button", { type: "button", "aria-label": "React to this payment", title: "React", onclick: (ev) => {
        ev.stopPropagation(); reactMenu(p, ev.currentTarget, true);
      } }, icon("smile", 16)) : "",
      el("button", { type: "button", "aria-label": "Quote this payment", title: "Reply", onclick: (ev) => { ev.stopPropagation(); quote(); } }, icon("reply", 16)),
      p.status === "paid" || p.kind === "request" ? copyAction(payLine(p), "Copy payment details") : "",
      el("button", { type: "button", "aria-label": pinned ? "Unpin this payment" : "Pin this payment", title: pinned ? "Unpin" : "Pin", onclick: (ev) => { ev.stopPropagation(); pinned ? pinPay(p, 0) : payPinMenu(p, ev.currentTarget); } }, icon(pinned ? "pin-off" : "pin", 16))));
  row.dataset.mid = "pay-" + p.id;
  if (canReact && p.reactions?.length) row.classList.add("has-rx");
  if (!S.me?.judge) holdToReact(row, () => reactMenu(p, null, true));
  swipeReply(row, quote);
  row.addEventListener("click", (ev) => { if (ev.target.closest("button,a") || matchMedia("(pointer: coarse)").matches) return; const on = row.classList.contains("act-on"); $("messages").querySelectorAll(".act-on").forEach((x) => x.classList.remove("act-on")); row.classList.toggle("act-on", !on); });
  return row;
}
async function pinPay(p, days) {
  try { await api("POST", `/api/pay/${p.id}/pin`, { days }); toast(days ? `Payment pinned for ${days === 1 ? "24 hours" : days + " days"}` : "Unpinned"); loadMessages(); }
  catch (e) { toast(errText(e)); }
}
function payPinMenu(p, anchor) {
  document.querySelector(".ci-menu")?.remove();
  const close = () => { menu.remove(); document.removeEventListener("pointerdown", away, true); };
  const away = (ev) => { if (!menu.contains(ev.target)) close(); };
  const item = (days, label) => el("button", { type: "button", role: "menuitem", class: "ci-mi", onclick: () => { close(); pinPay(p, days); } }, icon("clock", 16), el("span", { text: label }));
  const menu = el("div", { class: "ci-menu", role: "menu", "aria-label": "Pin payment" },
    el("div", { class: "ci-hint" }, el("b", { text: "Pin for you" }), el("small", { text: "Payments stay private, so only you see this pin." })),
    item(1, "24 hours"), item(7, "7 days"), item(30, "30 days"));
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, r.right - menu.offsetWidth)) + "px";
  menu.style.top = (r.bottom + menu.offsetHeight + 8 > innerHeight ? Math.max(8, r.top - menu.offsetHeight - 6) : r.bottom + 6) + "px";
  menu.querySelector("button")?.focus();
  setTimeout(() => document.addEventListener("pointerdown", away, true), 0);
}
// Solscan mark: scan corners round a block split by the scan line. Brackets are 2px lines.
function scanIcon() {
  const svg = svgEl("svg", { viewBox: "0 0 24 24", width: 18, height: 18, "aria-hidden": "true" });
  for (const d of ["M3 7.5V5.5a2 2 0 0 1 2-2h2.5", "M16.5 3.5H19a2 2 0 0 1 2 2v2", "M21 16.5V19a2 2 0 0 1-2 2h-2.5", "M7.5 21H5a2 2 0 0 1-2-2v-2.5", "M2.5 12h19"])
    svg.append(svgEl("path", { d, fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round" }));
  svg.append(svgEl("path", { d: "M7 10.2V9a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1.2z", fill: "currentColor" }), svgEl("path", { d: "M7 13.8h10V15a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z", fill: "currentColor" }));
  return svg;
}
// History and polling rebuild the DOM. Animate only changes observed during this chat visit.
const paymentStates = new Map();
function paymentPill(p) {
  const state = p.status === "sending" && p.signature ? "confirming" : p.status;
  const before = paymentStates.get(p.id);
  const changed = before && before !== state && before !== "paid";
  paymentStates.set(p.id, before === "paid" ? before : state);
  const pill = el("span", { class: "pay-pill", text: state === "paid" && p.iReceive ? "Received" : state === "confirming" ? "Confirming…" : PAY_STATUS[state] || state });
  if (changed && ["sending", "confirming", "paid"].includes(state)) {
    pill.classList.add("pay-changed");
  }
  if (state === "paid") pill.prepend(changed ? successCheck(12) : icon("check", 12));
  return pill;
}
function payCard(p) {
  const tk = { address: p.mint, symbol: p.symbol };
  const from = p.iPay ? "You" : p.fromName || "Someone";
  const to = p.iReceive ? "you" : p.toName || "someone";
  const head = p.kind === "request" ? (p.iReceive ? "You requested" : `${p.toName || "Someone"} requested`)
    : p.status === "paid" ? `${from} sent ${to}` : `${from} → ${to}`;
  const acts = el("div", { class: "pay-acts" });
  const btn = (label, cls, fn) => el("button", { type: "button", class: "btn small " + (cls || ""), text: label, onclick: async (ev) => { const b = ev.currentTarget; b.disabled = true; try { await fn(); } catch (e) { toast(errText(e)); loadMessages(); } finally { b.disabled = false; } } });
  const open = p.status === "choosing" || p.status === "ready";
  let hint = "";
  if (p.kind === "send" && p.iReceive && p.status === "choosing") {
    hint = "Pick the wallet it goes to";
    for (const c of p.choices || []) acts.append(btn(c.label, "primary", async () => { await api("POST", `/api/pay/${p.id}/choose`, { walletId: c.id }); toast("Wallet picked. They can pay now."); loadMessages(); }));
  }
  if (p.kind === "send" && p.iPay && p.status === "choosing") hint = `Waiting for ${p.toName || "them"} to pick a wallet`;
  if (p.kind === "send" && p.iPay && p.status === "ready") acts.append(btn("Pay now", "primary", () => payNow(p)));
  if (p.kind === "request" && !p.iReceive && p.status === "ready") acts.append(btn("Pay", "primary", () => payNow(p)));
  if (open && ((p.iPay && p.kind === "send") || p.iReceive)) acts.append(btn(p.kind === "send" && p.iReceive ? "Decline" : "Cancel", "sec", async () => { await api("POST", `/api/pay/${p.id}/cancel`); loadMessages(); }));
  const sig = p.signature ? el("a", { class: "pay-link", href: `https://solscan.io/tx/${p.signature}`, target: "_blank", rel: "noopener noreferrer", "aria-label": "View this payment on Solscan", title: "View on Solscan" }, scanIcon()) : "";
  return el("div", { class: `pay-card ${p.status}` + (p.iPay || (p.kind === "request" && p.iReceive) ? " me" : "") },
    el("div", { class: "pay-row" }, el("span", { class: "pay-kind", text: p.kind === "request" ? "Request" : "Payment" }), paymentPill(p), el("time", { text: hhmm(p.createdAt) }), sig),
    el("div", { class: "pay-amt" }, tokenIcon(tk), el("b", { text: p.paidAmount || p.amount }), el("span", { text: p.symbol || short(p.mint) })),
    el("div", { class: "pay-who", text: p.status === "paid" ? `${from} sent ${to}` : head }),
    p.paidAmount && p.paidAmount !== p.amount ? el("div", { class: "pay-meta", text: `Requested ${p.amount} ${p.symbol || "tokens"}` }) : "",
    p.note ? el("p", { class: "pay-note", text: `“${p.note}”` }) : "",
    p.toWallet ? el("div", { class: "pay-meta" }, el("span", { text: `Into ${p.toWallet}` })) : "",
    p.error && p.status !== "paid" ? el("p", { class: "pay-err", text: p.error }) : "",
    hint ? el("p", { class: "pay-hint", text: hint }) : "",
    acts.childNodes.length ? acts : "");
}

async function payNow(p, walletId) {
  const conversation = S.convoId;
  const ws = solWallets();
  const w = walletId ? ws.find((x) => x.id === walletId) : swapWallet();
  let b;
  try { b = await api("POST", `/api/pay/${p.id}/build`, { walletId: w?.id }); }
  catch (e) {
    if (p.kind !== "request" || e.data?.code !== "request_balance_shortfall") throw e;
    if (S.convoId === conversation) openRequestFunding(p, e.data);
    return;
  }
  if (S.convoId !== conversation) return;
  await sendBuiltPayment(b);
  paymentSent(p);
}
async function sendBuiltPayment(b) {
  const signed = await signWithWallet(b.tx, b.wallet);
  await api("POST", "/api/pay/execute", { hold: b.hold, signedTransaction: signed });
}
function paymentSent(p) {
  if (!paymentStates.has(p.id)) paymentStates.set(p.id, "sending");
  toast(`Sent ${p.amount} ${p.symbol || ""}. Confirming on Solana…`);
  loadMessages();
}
// Jupiter covers the shortfall. The recipient gets the amount the payer reviews and signs.
function openRequestFunding(p, funding) {
  const modal = $("modal"), wallet = solWallets().find((w) => w.id === funding.walletId);
  if (!wallet) return toast("Link the wallet that will pay this request.");
  const conversation = S.convoId, token = p.symbol || short(funding.mint);
  const sources = BASES.filter((b) => b.mint !== funding.mint);
  const panel = el("section", { class: "card request-funding" });
  const active = () => !modal.hidden && panel.isConnected && S.convoId === conversation;
  const status = el("p", { class: "muted small", role: "status" });
  const quoteText = el("div", { class: "request-quote", "aria-live": "polite" });
  let source = sources[0];
  const sourceButtons = sources.map((b) => el("button", { type: "button", class: "btn",
    "aria-pressed": String(b === source), onclick: () => {
      if (b === source) return;
      source = b;
      sourceButtons.forEach((button, i) => button.setAttribute("aria-pressed", String(sources[i] === source)));
      scheduleQuote();
    } }, tokenIcon({ address: b.mint, symbol: b.symbol }), b.symbol));
  const amount = el("input", { class: "field", inputmode: "decimal", value: p.amount, maxlength: "28", autocomplete: "off", "aria-label": "Amount to send" });
  const refresh = el("button", { class: "icon-btn", type: "button", "aria-label": "Refresh Jupiter quote", title: "Refresh Jupiter quote" }, icon("refresh", 17));
  const swapBtn = el("button", { class: "btn primary", type: "button", text: "Review swap in wallet", hidden: true });
  const payBtn = el("button", { class: "btn primary", type: "button", hidden: true });
  const cancel = el("button", { class: "btn", type: "button", text: "Close", onclick: closeModal });
  const controls = el("div", { class: "request-funding-fields" },
    el("label", {}, "Amount to send", el("span", { class: "request-amount-field" }, amount, el("b", { text: token }))),
    el("span", { class: "request-swap-icon", "aria-hidden": true }, icon("swap", 18)),
    el("div", { class: "request-source" }, el("span", { class: "muted small", text: "Pay with" }),
      el("div", { class: "request-source-options", role: "group", "aria-label": "Pay with" }, ...sourceButtons)));
  const quoteBar = el("div", { class: "request-quote-bar" }, el("b", { text: "Jupiter quote" }), refresh);
  panel.append(el("h2", { text: "Pay request" }), el("p", { class: "muted small", text: `Requested ${p.amount} ${token}` }),
    controls, quoteBar, quoteText, status, el("div", { class: "row" }, swapBtn, payBtn, cancel));
  modal.replaceChildren(panel); showDialog(modal);

  let revision = 0, timer, order, paymentAmount, quotedAt, busy = false, swapped = false;
  const invalidate = () => {
    const next = ++revision;
    clearTimeout(timer);
    order = paymentAmount = null;
    quoteText.textContent = status.textContent = "";
    swapBtn.hidden = payBtn.hidden = true;
    return next;
  };
  modal._onClose = invalidate;
  const lock = (on) => {
    busy = on; amount.disabled = refresh.disabled = swapBtn.disabled = payBtn.disabled = on;
    for (const button of sourceButtons) button.disabled = on;
  };
  const loadBuild = (value, preview = false) => api("POST", `/api/pay/${p.id}/build`, { walletId: funding.walletId, amount: value, preview });
  const showPay = (value, message) => {
    paymentAmount = value;
    swapBtn.hidden = true;
    payBtn.textContent = `Send ${value} ${token}`;
    payBtn.hidden = false;
    status.textContent = message;
  };
  function scheduleQuote(delay = 0) {
    if (busy || swapped) return;
    const current = invalidate();
    const value = amount.value.trim();
    const fraction = value.split(".")[1] || "";
    const valid = /^\d{1,15}(\.\d{1,12})?$/.test(value) && fraction.length <= funding.decimals;
    const raw = valid ? toBase(value, funding.decimals) : null;
    if (!raw || BigInt(raw) < BigInt(toBase(p.amount, funding.decimals)) || BigInt(raw) >= 2n ** 64n) {
      status.textContent = `Enter at least ${p.amount} ${token}, with up to ${Math.min(12, funding.decimals)} decimal places.`;
      refresh.disabled = false;
      return;
    }
    const asset = source;
    refresh.disabled = true;
    status.textContent = "Getting quote…";
    timer = setTimeout(async () => {
      const isCurrent = () => active() && revision === current;
      if (!isCurrent()) return;
      try {
        const { shortfall } = await loadBuild(value, true);
        if (!isCurrent()) return;
        if (shortfall === "0") return showPay(value, "This wallet already has enough to pay.");
        const params = new URLSearchParams({ inputMint: asset.mint, outputMint: funding.mint, minimumOutput: shortfall, walletId: funding.walletId });
        const { quote } = await api("GET", "/api/swap/quote?" + params);
        if (!isCurrent()) return;
        if (!quote?.transaction || !quote.requestId || quote.taker !== wallet.address ||
            quote.inputMint !== asset.mint || quote.outputMint !== funding.mint ||
            !/^\d+$/.test(quote.minimumOutputAmount || "") || BigInt(quote.minimumOutputAmount) < BigInt(shortfall)) {
          throw new Error(quote?.errorMessage || "Jupiter could not quote enough of the requested token.");
        }
        quoteText.replaceChildren(
          el("b", { text: `Swap ${fromBase(quote.inAmount, asset.decimals)} ${asset.symbol}` }),
          el("p", { class: "muted small", text: `Minimum from swap: ${fromBase(quote.minimumOutputAmount, funding.decimals)} ${token}` }));
        order = quote; paymentAmount = value; quotedAt = Date.now();
        swapBtn.hidden = false;
        status.textContent = "You’ll approve the swap and payment separately. Any extra stays in your wallet.";
      } catch (e) { if (isCurrent()) status.textContent = errText(e); }
      finally { if (isCurrent()) refresh.disabled = false; }
    }, delay);
  }
  refresh.onclick = () => scheduleQuote();
  amount.oninput = () => scheduleQuote(450);
  swapBtn.onclick = async () => {
    if (!order || busy) return;
    const q = order, value = paymentAmount;
    if (Date.now() - quotedAt > 45_000) return scheduleQuote();
    lock(true);
    try {
      const { shortfall } = await loadBuild(value, true);
      if (!active()) return;
      if (shortfall === "0") {
        quoteText.textContent = "";
        return showPay(value, "This wallet already has enough to pay.");
      }
      if (BigInt(q.minimumOutputAmount) < BigInt(shortfall) || Date.now() - quotedAt > 45_000) {
        lock(false); scheduleQuote(); return;
      }
      status.textContent = "Approve the Jupiter swap in your wallet…";
      const signed = await signWithWallet(q.transaction, wallet.address);
      if (!active()) return;
      const { result } = await api("POST", "/api/swap/execute", { requestId: q.requestId, signedTransaction: signed });
      if (result.status !== "Success") throw new Error(result.error || "Jupiter did not confirm the swap.");
      myCoinsP = null;
      if (!active()) return toast("Swap complete. Open the request again to send the payment.");
      swapped = true;
      controls.hidden = quoteBar.hidden = true;
      quoteText.textContent = "";
      showPay(value, "Swap complete. Approve the payment in your wallet.");
      status.prepend(successCheck(), " ");
    } catch (e) {
      if (active()) { invalidate(); status.textContent = walletErr(e); }
    } finally {
      if (active() && busy) lock(false);
    }
  };
  payBtn.onclick = async () => {
    if (busy || !paymentAmount) return;
    const value = paymentAmount;
    lock(true);
    try {
      const built = await loadBuild(value);
      if (!active()) return;
      await sendBuiltPayment(built);
      if (active()) closeModal();
      paymentSent({ ...p, amount: value });
    } catch (e) {
      if (!active()) return;
      status.textContent = e.data?.code === "request_balance_shortfall"
        ? swapped ? "The swap is still updating your balance. Try Send again shortly." : "Your balance changed. Refresh the quote to check what you need."
        : walletErr(e);
    } finally { if (active()) lock(false); }
  };
  scheduleQuote();
}

// One sheet for both Send and Request. Only Send suggests wallet holdings.
const paymentChatUnavailable = (e) => e?.data?.code === "payment_chat_unavailable" || (e?.status === 404 && e.message === "Chat not found");
function openPay(mode = "send") {
  const convo = S.convoId; if (!convo) return;
  const card = $("cpop");
  if (!card.hidden && card.dataset.kind === "pay") { card.hidden = true; return; }
  card.dataset.kind = "pay"; card.className = "cpop pay-form"; card.hidden = false;
  // Its right edge lines up with the send button, the far right of the chat bar.
  reachBar(card);
  card.replaceChildren(el("p", { class: "muted small", text: "Loading…" }));
  if (!card._payBound) { card._payBound = true; fastThumb(card, () => !card.hidden && card.dataset.kind === "pay"); card.addEventListener("click", (ev) => { if (card.dataset.kind === "pay") ev.stopPropagation(); }); }
  const view = card._payView = {};
  const visible = () => !card.hidden && card.dataset.kind === "pay" && card._payView === view;
  const active = () => visible() && S.convoId === convo;
  const closeModal = () => { card.hidden = true; };
  const unavailable = () => el("div", {},
    el("p", { class: "err small", text: "This chat is no longer available for payments. Choose a chat you follow in Maces." }),
    el("button", { type: "button", class: "link small", text: "Back to chats", onclick: () => {
      closeModal();
      if (phone.matches) setMView("list"); else openConvo(null);
    } }));
  const base = BASES.map((b) => ({ address: b.mint, symbol: b.symbol, name: b.symbol === "SOL" ? "Solana" : "USD Coin", risk: "ok" }));
  const picks = { send: null, request: base[0] };
  let people, sendData, held = [];
  const loadSendChoices = () => sendData ||= Promise.all([
    api("GET", `/api/pay/people?conversationId=${convo}`).catch((e) => ({ error: e })),
    api("GET", "/api/me/portfolio").catch(() => null),
  ]).then(([recipients, pf]) => {
    people = recipients;
    if (paymentChatUnavailable(people?.error)) void refreshList();
    held = (pf?.portfolio?.holdings || []).filter((x) => !evmNet(x)).map((x) => ({ address: x.isNative ? SOL_MINT : x.address, symbol: x.symbol, name: x.name, imageUrl: x.imageUrl, amount: x.amount, priceUsd: x.priceUsd, risk: x.risk?.level }))
      .sort((p, q) => (num(q.amount) * num(q.priceUsd) || 0) - (num(p.amount) * num(p.priceUsd) || 0));
    for (const b of base) if (!held.some((h) => h.address === b.address)) held.push({ ...b, amount: "0" });
    picks.send = held[0];
  });
  const ws = solWallets();
  let who = null, q = "";
  const err = el("p", { class: "err small", role: "alert" });
  const draw = () => {
    if (!visible()) return;
    if (convo !== S.convoId) { closeModal(); return; }
    err.textContent = "";
    const tok = picks[mode];
    const seg = el("div", { class: "seg pay-seg", role: "tablist" },
      ...[["send", "Send"], ["request", "Request"]].map(([k, l]) => el("button", { type: "button", role: "tab", "aria-selected": String(mode === k), class: mode === k ? "on" : null, text: l, onclick: async () => {
        if (mode === k) return;
        mode = k; q = "";
        draw();
        if (k === "send" && !people) {
          await loadSendChoices();
          if (mode === "send") draw();
        }
      } })));
    const parts = [el("div", { class: "pay-h" }, el("b", { text: mode === "send" ? "Send tokens" : "Request tokens" }), el("button", { type: "button", class: "icon-btn", "aria-label": "Close", title: "Close", onclick: () => closeModal() }, icon("chev", 20))), seg];
    if (mode === "send") {
      const list = people?.people || [];
      parts.push(el("div", { class: "pf-l", text: "To" }));
      if (!people) parts.push(el("p", { class: "muted small", text: "Loading people…" }));
      else if (paymentChatUnavailable(people.error)) parts.push(unavailable());
      else if (people.error) parts.push(el("p", { class: "err small", text: errText(people.error) }));
      else if (!list.length) {
        const miss = people?.missing || [];
        parts.push(el("p", { class: "pay-empty", text: !miss.length ? "Nobody else in this chat uses Maces yet. Ask them to join, or post a request instead."
          : miss.map((x) => x.why === "other_copy" ? `${x.name} uses Maces, but Maces filed this chat twice, so it can't send here yet. Post a request instead.`
            : `${x.name} uses Maces but doesn't follow this chat in Maces yet. Ask them to follow it, or post a request.`).join(" ") }));
      }
      else parts.push(el("div", { class: "pay-people", role: "radiogroup", "aria-label": "Send to" }, ...list.map((pp) => el("button", { type: "button", role: "radio", "aria-checked": String(who?.userId === pp.userId), class: "pay-person", disabled: !pp.canReceive,
        title: pp.canReceive ? "" : "Not receiving payments right now", onclick: () => { who = pp; draw(); } }, avatar(pp.name, "sm", false, pp.pic), el("span", { text: pp.name }), pp.canReceive ? "" : el("small", { text: "off" })))));
    }
    // Request suggestions are public tokens. Search can find any supported Solana mint.
    const qIn = el("input", { type: "search", class: "field", placeholder: mode === "send" ? "Search your tokens" : "Search any token, ticker or address", value: q, autocomplete: "off", "aria-label": "Search tokens" });
    const tl = el("div", { class: "pay-toks", role: "listbox", "aria-label": "Token" });
    const row = (x) => el("button", { type: "button", role: "option", "aria-selected": String(tok?.address === x.address), class: "pay-tok", onclick: () => { picks[mode] = x; draw(); } },
      tokenIcon(x), el("span", { class: "pt-t" }, el("b", {}, x.symbol || short(x.address), x.verified ? verifiedMark(x.verifiedBy) : ""), el("small", { text: x.amount != null ? `You have ${compact(x.amount)}` : (x.name || "") + (x.possibleCopy ? " · possible copy" : "") })),
      // SOL, USDC and USDT are the coins everyone pays with: no risk tag next to your balance.
      !KNOWN_MINTS[x.address] && (x.risk === "danger" || x.risk === "caution") ? el("span", { class: "pay-risk " + x.risk, text: x.risk === "danger" ? "Danger" : "Caution" }) : "");
    const fill = (extra = []) => {
      const ql = q.toLowerCase();
      const tokens = mode === "send" ? held : tok && !base.some((x) => x.address === tok.address) ? [tok, ...base] : base;
      const mine = tokens.filter((x) => !q || (x.symbol || "").toLowerCase().includes(ql) || (x.name || "").toLowerCase().includes(ql) || x.address === q);
      tl.replaceChildren(...mine.slice(0, 6).map(row), ...extra.filter((x) => !tokens.some((h) => h.address === x.address)).slice(0, 6).map(row));
      if (!tl.childNodes.length) tl.append(el("p", { class: "pay-empty", text: mode === "send" ? "You don't hold that token." : "No token found." }));
    };
    let t2 = null;
    qIn.addEventListener("input", () => {
      const query = q = qIn.value.trim();
      fill(); clearTimeout(t2);
      if (mode !== "request" || query.length < 2) return;
      t2 = setTimeout(async () => {
        try {
          const r = await api("GET", "/api/market/search?q=" + encodeURIComponent(query));
          if (mode === "request" && qIn.isConnected && qIn.value.trim() === query) fill(r.results);
        } catch { /* keep the suggestions */ }
      }, 300);
    });
    fill();
    parts.push(el("div", { class: "pf-l", text: "Token" }), qIn, tl);
    // Amount, with its dollar value when known.
    const amt = el("input", { class: "pay-amount", inputmode: "decimal", placeholder: "0", autocomplete: "off", "aria-label": "Amount" });
    const usdv = el("span", { class: "muted small" });
    const upd = () => { const v = Number(amt.value.replace(/,/g, "")); usdv.textContent = v && num(tok?.priceUsd) ? `≈ ${usd(v * num(tok.priceUsd))}` : ""; };
    amt.addEventListener("input", upd);
    const maxBtn = mode === "send" && num(tok?.amount) ? el("button", { type: "button", class: "btn small sec", text: "Max", onclick: () => { amt.value = String(tok.address === SOL_MINT ? Math.max(0, num(tok.amount) - 0.003).toFixed(6).replace(/\.?0+$/, "") : tok.amount); upd(); } }) : "";
    parts.push(el("div", { class: "pf-l", text: "Amount" }), el("div", { class: "pay-amt-in" }, amt, el("b", { text: tok?.symbol || "" }), maxBtn), usdv);
    // Wallet: which of yours pays, or receives.
    const own = mode === "send" ? ws : ws.filter((w) => w.canReceive !== false);
    const wsel = el("select", { class: "field", "aria-label": mode === "send" ? "Pay from" : "Receive into" },
      ...own.map((w) => el("option", { value: String(w.id), text: `${walletName(w, ws.indexOf(w))} ··${w.address.slice(-4)}`, selected: mode === "send" ? w.id === swapWallet()?.id : !!w.isDefault })));
    if (mode === "request" && !own.length) parts.push(el("p", { class: "err small", text: "All your wallets are switched off for receiving. Turn one on in Settings." }));
    else if (own.length > 1) parts.push(el("div", { class: "pf-l", text: mode === "send" ? "Pay from" : "Receive into" }), wsel);
    const note = el("input", { class: "field", maxlength: "80", placeholder: "Note (optional)", "aria-label": "Note" });
    const go = el("button", { class: "btn primary pay-go", text: mode === "send" ? (who ? `Send to ${who.name}` : "Send") : "Post request" });
    go.disabled = mode === "send" && !people;
    go.onclick = async () => {
      err.textContent = "";
      const shakeAmount = () => feedback(amt, { translate: ["0px", "-3px", "3px", "-2px", "0px"] });
      const a = amt.value.trim().replace(/,/g, "");
      if (mode === "send" && !who) { err.textContent = "Pick who to send to."; return; }
      if (!tok) { err.textContent = "Pick a token."; return; }
      if (!/^\d+(\.\d+)?$/.test(a) || Number(a) <= 0) { err.textContent = "Type an amount above zero."; shakeAmount(); return; }
      if (mode === "send" && tok.amount != null && Number(a) > Number(tok.amount)) { err.textContent = `You have ${compact(tok.amount)} ${tok.symbol}.`; shakeAmount(); return; }
      go.disabled = true;
      try {
        if (mode === "request") {
          await api("POST", "/api/pay/request", { conversationId: convo, walletId: Number(wsel.value), mint: tok.address, symbol: tok.symbol, amount: a, note: note.value.trim() || undefined });
          if (active()) closeModal();
          toast("Request posted.");
          if (S.convoId === convo) loadMessages();
          return;
        }
        const warn = KNOWN_MINTS[tok.address] ? "" : tok.risk === "danger" ? "This token is rated Danger. Check it is the real one. " : tok.risk === "caution" ? "This token is rated Caution. " : "";
        if (!(await confirmBox({ title: `Send ${a} ${tok.symbol} to ${who.name}?`, body: `${warn}It goes to the wallet ${who.name} chose. Payments on Solana can't be undone.`, ok: "Send" }))) { go.disabled = false; return; }
        const r = await api("POST", "/api/pay/send", { conversationId: convo, toUserId: who.userId, mint: tok.address, symbol: tok.symbol, amount: a, note: note.value.trim() || undefined });
        if (r.status === "choosing") { toast(`${who.name} has a few wallets. When they pick one, tap Pay now.`); loadMessages(); return; }
        await payNow({ id: r.id, amount: a, symbol: tok.symbol }, Number(wsel.value) || undefined);
      } catch (e) {
        if (paymentChatUnavailable(e)) {
          void refreshList();
          if (active() && err.isConnected) err.replaceChildren(unavailable());
        } else if (active()) {
          toast(errText(e));
          loadMessages();
        }
      } finally { go.disabled = false; }
    };
    parts.push(el("div", { class: "pf-l", text: "Note" }), note, err, go);
    card.replaceChildren(...parts);
  };
  draw();
  if (mode === "send") loadSendChoices().then(() => { if (mode === "send") draw(); });
}
// ---- Reactions: one emoji per person per message, sent to the real chat too (like WhatsApp) ----
const QUICK_REACT = ["❤️", "👍", "👎", "😂", "😮", "😢", "🙏", "🔥", "🚀"];
// Telegram takes only its own set.
const TELE_REACT = ["❤️", "👍", "👎", "🤣", "😱", "😢", "🙏", "🔥", "🎉"];
const myReaction = (m) => (m.reactions || []).find((r) => r.mine)?.e || "";
// One badge on the corner of the bubble. Tapping it shows who reacted, and lets you change yours.
function reactChips(m, payment = false) {
  const total = m.reactions.reduce((n, r) => n + r.n, 0), names = m.reactions.map((r) => `${r.e} ${(r.who || []).join(", ")}${r.n > (r.who || []).length ? ` and ${r.n - r.who.length} more` : ""}`).join("; ");
  return el("button", { type: "button", class: "m-reacts" + (myReaction(m) ? " mine" : ""), title: names, "aria-label": `Reactions: ${names}. Open`, onclick: (ev) => { ev.stopPropagation(); reactMenu(m, ev.currentTarget, payment); } },
    ...[...m.reactions].sort((a, b) => b.n - a.n).slice(0, 3).map((r) => el("span", { class: "m-re", text: r.e })), total > 1 ? el("span", { class: "m-rn", text: String(total) }) : "");
}
let closeReactionMenu = null;
// Like iMessage: the message lifts out of a blurred chat, the reactions sit above it, and everything
// else you can do with it sits below.
function reactMenu(m, anchor, payment = false) {
  closeReactionMenu?.();
  document.querySelector(".ci-menu")?.remove(); document.querySelector(".ci-scrim")?.remove();
  const chat = $("messages"), id = (payment ? "pay-" : "") + m.id, rowNow = () => chat.querySelector(`[data-mid="${id}"]`), row = rowNow();
  if (!row) return;
  const mine = myReaction(m), own = row.classList.contains("me"), tele = !payment && convoPlatform() === "telegram", viewport = window.visualViewport;
  const canReact = !payment || (m.status === "paid" && (m.iPay || m.iReceive));
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let gone = false;
  const close = (instant) => {
    if (gone) return; gone = true; closeReactionMenu = null;
    document.removeEventListener("keydown", keys, true); window.removeEventListener("resize", quit); viewport?.removeEventListener("resize", place);
    const back = rowNow(); if (back) back.style.visibility = "";
    if (instant === true || still) layer.remove(); else { layer.classList.add("out"); setTimeout(() => layer.remove(), 180); }
    if (anchor?.isConnected) anchor.focus?.({ preventScroll: true });
  };
  const quit = () => close(true);
  const pick = (e) => { close(); reactMsg(m, e === mine ? "" : e, payment); };
  const em = (e, label) => el("button", { type: "button", class: "rx" + (e === mine ? " on" : ""), text: e, title: label || null, "aria-pressed": String(e === mine), "aria-label": e === mine ? `Remove your ${e}` : `React ${label || e}`, onclick: () => pick(e) });
  const more = el("div", { class: "rx-more", hidden: true });
  const plus = el("button", { type: "button", class: "rx rx-plus", "aria-label": "More emoji", title: "More emoji", "aria-expanded": "false", onclick: async () => {
    more.hidden = !more.hidden; plus.setAttribute("aria-expanded", String(!more.hidden)); acts.hidden = !more.hidden;
    if (more.hidden || more.childElementCount) return place();
    const find = el("input", { type: "search", class: "em-find", placeholder: "Search emoji", "aria-label": "Search emoji", autocomplete: "off" });
    const grid = el("div", { class: "rx-grid" }, el("p", { class: "muted small", text: "Loading emoji…" }));
    more.append(find, grid); place();
    if (!emojiData) {
      try { const r = await fetch("/assets/emoji.json"); emojiData = (await r.json()).map((g) => ({ n: g.n, e: g.e.map((x) => { const i = x.indexOf("|"); return [x.slice(0, i), x.slice(i + 1)]; }) })); }
      catch { grid.replaceChildren(el("p", { class: "muted small", text: "Could not load more emoji." })); return; }
    }
    const fill = () => {
      const words = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean), hits = [];
      for (const g of emojiData) { if (g.n === "Flags" && !words.length) continue; for (const [e, l] of g.e) if (words.every((w) => l.includes(w))) { hits.push(em(e, l.split(" ").slice(0, 4).join(" "))); if (hits.length >= 160) break; } if (hits.length >= 160) break; }
      grid.replaceChildren(...(hits.length ? hits : [el("p", { class: "muted small", text: "No emoji found" })]));
    };
    find.addEventListener("input", fill); fill(); place();
    if (!phone.matches) find.focus({ preventScroll: true });
  } }, icon("smile", 20));
  const bar = canReact ? el("div", { class: "rx-bar", role: "group", "aria-label": payment ? "React to payment" : "React to message" }, el("div", { class: "rx-row" }, ...(tele ? TELE_REACT : QUICK_REACT).map((e) => em(e))), plus) : "";
  // The lifted copy is only a picture of the message: the real one stays in the chat.
  const lift = row.cloneNode(true); lift.removeAttribute("data-mid"); lift.classList.remove("act-on", "swiping", "flash"); lift.classList.add("rx-lift"); lift.inert = true; lift.querySelectorAll(".m-act,.sw-hint").forEach((x) => x.remove()); lift.querySelectorAll(".tilting").forEach((x) => { x.classList.remove("tilting"); x.style.transform = ""; });
  const who = (m.reactions || []).length ? el("div", { class: "rx-who" }, ...m.reactions.map((r) => el("div", {}, el("span", { class: "m-re", text: r.e }), el("span", { text: (r.who || []).join(", ") + (r.n > (r.who || []).length ? ` and ${r.n - r.who.length} more` : "") })))) : "";
  // The same buttons the message has on a computer, as a list. Each is pressed on the real message.
  const tools = [...row.querySelectorAll(".m-act button:not([hidden])")].map((b, i) => [b, i]).filter(([b]) => b.title !== "React");
  const acts = el("div", { class: "rx-acts" }, ...tools.map(([b, i]) => el("button", { type: "button", "aria-label": b.getAttribute("aria-label"), onclick: () => { close(true); rowNow()?.querySelectorAll(".m-act button:not([hidden])")[i]?.click(); } }, el("span", { text: b.title || b.getAttribute("aria-label") }), b.querySelector("svg")?.cloneNode(true) || "")));
  const veil = el("div", { class: "rx-veil", onclick: () => close() });
  const layer = el("div", { class: "rx-layer" + (own ? " me" : ""), role: "dialog", tabindex: "-1", "aria-modal": "true", "aria-label": payment ? "Payment" : "Message", onclick: (ev) => { if (ev.target === layer) close(); }, oncontextmenu: (ev) => ev.preventDefault() },
    veil, bar, lift, el("div", { class: "rx-under" }, more, who, acts, tele && canReact ? el("small", { class: "rx-note", text: "Telegram groups can limit which reactions are allowed." }) : ""));
  const under = layer.lastElementChild, from = row.getBoundingClientRect();
  document.body.append(layer);
  function place() {
    if (gone) return;
    const zoom = Number(getComputedStyle(document.documentElement).zoom) || 1, gap = 10, edge = 10;
    const top = (viewport?.offsetTop ?? 0) + edge, height = (viewport?.height ?? innerHeight) - 2 * edge, width = viewport?.width ?? innerWidth;
    lift.style.width = from.width / zoom + "px"; lift.style.maxHeight = "";
    // Laid-out sizes: the panels are still growing in when this first runs.
    const pane = $("chat-panel").getBoundingClientRect();
    if (!phone.matches) Object.assign(veil.style, { left: pane.left / zoom + "px", top: pane.top / zoom + "px", width: pane.width / zoom + "px", height: pane.height / zoom + "px" });
    const badge = lift.classList.contains("has-rx") ? 14 : 0, bh = bar ? bar.offsetHeight * zoom + gap : 0, uh = under.offsetHeight * zoom + gap + badge;
    const room = Math.max(72, height - bh - uh), tall = Math.min(from.height, room);
    if (from.height > room) lift.style.maxHeight = room / zoom + "px";
    const y = Math.max(top + bh, Math.min(top + height - uh - tall, from.top));
    lift.style.left = from.left / zoom + "px"; lift.style.top = y / zoom + "px";
    const side = (node, at) => { const w = node.offsetWidth * zoom; node.style.left = Math.max(edge, Math.min(width - w - edge, own ? from.right - w : from.left)) / zoom + "px"; node.style.top = at / zoom + "px"; };
    if (bar) side(bar, y - bh); side(under, y + tall + gap + badge);
    return y;
  }
  const keys = (ev) => {
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); return close(); }
    if (ev.key !== "Tab") return;
    const all = [...layer.querySelectorAll("button,input")].filter((x) => x.offsetParent && !x.closest("[inert]")), at = all.indexOf(document.activeElement);
    ev.preventDefault(); all[at < 0 ? (ev.shiftKey ? all.length - 1 : 0) : (at + (ev.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
  };
  closeReactionMenu = quit;
  document.addEventListener("keydown", keys, true); window.addEventListener("resize", quit); viewport?.addEventListener("resize", place);
  const y = place();
  row.style.visibility = "hidden";
  if (!still) lift.animate([{ transform: `translateY(${from.top - y}px) scale(1)` }, { transform: "translateY(0) scale(1.025)", offset: .7 }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(.2,.8,.3,1)" });
  layer.focus({ preventScroll: true });
}
// Press and hold a message (or double-tap it) to react. A finger that moves is scrolling or swiping.
function holdToReact(row, open) {
  let t = null, x = 0, y = 0, held = false, last = 0;
  const stop = () => { clearTimeout(t); t = null; row.classList.remove("holding"); };
  row.addEventListener("pointerdown", (ev) => {
    held = false; if (ev.pointerType === "mouse" || !ev.isPrimary || ev.target.closest("a,input,.m-act")) return;
    x = ev.clientX; y = ev.clientY; row.classList.add("holding");
    t = setTimeout(() => { stop(); held = true; navigator.vibrate?.(12); open(); }, 380);
  });
  row.addEventListener("pointermove", (ev) => { if (t && Math.hypot(ev.clientX - x, ev.clientY - y) > 9) stop(); });
  for (const e of ["pointerup", "pointercancel", "pointerleave"]) row.addEventListener(e, stop);
  row.addEventListener("contextmenu", (ev) => { if (phone.matches || matchMedia("(pointer: coarse)").matches) { if (!ev.target.closest("a")) ev.preventDefault(); } });
  // The click that follows a hold belongs to the hold, not to the button under the finger.
  row.addEventListener("click", (ev) => { if (held) { held = false; ev.preventDefault(); ev.stopPropagation(); } }, true);
  row.addEventListener("click", (ev) => {
    if (ev.target.closest("button,a,input,video") || !matchMedia("(pointer: coarse)").matches) return;
    const now = Date.now(); if (now - last < 320) { last = 0; open(); } else last = now;
  });
}
// Cards in the chat lean toward the pointer, or toward the finger pressing them, and settle back.
const TILT = ".ca-card,.p5-card,.mc-inline,.pay-card";
{
  let card = null;
  const flat = () => { if (card) { card.style.transform = ""; card.classList.remove("tilting"); card = null; } };
  const lean = (ev) => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const hit = ev.target.closest?.(TILT);
    if (hit !== card) flat();
    if (!hit || hit.closest(".rx-layer,.swiping")) return flat();
    card = hit; card.classList.add("tilting");
    const r = card.parentElement.getBoundingClientRect(), b = card.getBoundingClientRect(), max = 13;
    const px = Math.max(-1, Math.min(1, (ev.clientX - (b.left + b.width / 2)) / (b.width / 2 || r.width))), py = Math.max(-1, Math.min(1, (ev.clientY - (b.top + b.height / 2)) / (b.height / 2 || r.height)));
    card.style.transform = `perspective(640px) rotateX(${(-py * max).toFixed(2)}deg) rotateY(${(px * max).toFixed(2)}deg) translateZ(14px)`;
    card.style.setProperty("--tx", px.toFixed(2)); card.style.setProperty("--ty", py.toFixed(2));
  };
  const box = $("messages");
  box.addEventListener("pointermove", (ev) => { if (ev.pointerType === "mouse") lean(ev); }, { passive: true });
  box.addEventListener("pointerdown", (ev) => { if (ev.pointerType !== "mouse") lean(ev); }, { passive: true });
  box.addEventListener("pointerleave", flat); for (const e of ["pointerup", "pointercancel"]) window.addEventListener(e, (ev) => { if (ev.pointerType !== "mouse") flat(); });
}
async function reactMsg(m, emoji, payment = false) {
  const id = S.convoId, before = m.reactions ? m.reactions.map((r) => ({ ...r })) : [];
  // Show it at once; put it back if the chat app refuses.
  let list = (m.reactions || []).map((r) => (r.mine ? { ...r, n: r.n - 1, mine: false, who: (r.who || []).filter((name) => name !== "You") } : { ...r })).filter((r) => r.n > 0);
  if (emoji) { const hit = list.find((r) => r.e === emoji); if (hit) { hit.n += 1; hit.mine = true; hit.who = ["You", ...(hit.who || [])]; } else list.push({ e: emoji, n: 1, mine: true, who: ["You"] }); }
  m.reactions = list;
  const chips = redrawReacts(m, payment);
  if (emoji) feedback(chips, { transform: ["scale(.3)", "scale(1.18)", "scale(1)"] }, 280);
  const path = payment ? `/api/pay/${m.id}/react` : `/api/conversations/${id}/messages/${m.id}/react`;
  try { await api("POST", path, { emoji }); }
  catch (e) { m.reactions = before; if (S.convoId === id) redrawReacts(m, payment); toast(errText(e)); }
}
function redrawReacts(m, payment) {
  const row = $("messages").querySelector(`[data-mid="${payment ? "pay-" : ""}${m.id}"]`);
  if (!row) return;
  row.querySelector(".m-reacts")?.remove(); row.classList.toggle("has-rx", !!m.reactions?.length);
  if (m.reactions?.length) return row.insertBefore(reactChips(m, payment), row.querySelector(".m-act"));
}

// ---- Pinned messages: pinned in the real WhatsApp chat too, like WhatsApp's own "Pin" ----
function pinMenu(m, anchor) {
  document.querySelector(".ci-menu")?.remove(); document.querySelector(".ci-scrim")?.remove();
  const sheet = phone.matches;
  const scrim = sheet ? el("div", { class: "ci-scrim" }) : null;
  const close = () => { menu.remove(); scrim?.remove(); document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc); };
  const away = (ev) => { if (!menu.contains(ev.target)) { if (sheet) ev.preventDefault(); close(); } };
  const esc = (ev) => { if (ev.key === "Escape") { close(); anchor.focus?.(); } };
  const item = (days, label) => el("button", { type: "button", role: "menuitem", class: "ci-mi", onclick: () => { close(); pinMsg(m, days); } }, icon("clock", 16), el("span", { text: label }));
  const menu = el("div", { class: "ci-menu" + (sheet ? " sheet" : ""), role: "menu", "aria-label": "Pin message" },
    el("div", { class: "ci-hint" }, el("b", { text: "Pin for everyone" }), el("small", { text: "Also pins it in WhatsApp. In some groups only admins can pin." })),
    item(1, "24 hours"), item(7, "7 days"), item(30, "30 days"));
  if (scrim) document.body.append(scrim);
  document.body.append(menu);
  if (!sheet) {
    const r = anchor.getBoundingClientRect(), mw = menu.offsetWidth, mh = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(innerWidth - mw - 8, r.right - mw)) + "px";
    menu.style.top = (r.bottom + mh + 8 > innerHeight ? Math.max(8, r.top - mh - 6) : r.bottom + 6) + "px";
  }
  menu.querySelector("button")?.focus();
  setTimeout(() => { document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc); }, 0);
}
async function pinMsg(m, days) {
  const id = S.convoId;
  toast(days ? "Pinning in WhatsApp…" : "Unpinning in WhatsApp…");
  try {
    await api("POST", `/api/conversations/${id}/messages/${m.id}/pin`, { days });
    toast(days ? `Pinned for ${days === 1 ? "24 hours" : days + " days"}` : "Unpinned");
    if (id === S.convoId) loadMessages();
  } catch (e) { toast(errText(e)); }
}
let msgPinIdx = 0;
function renderMsgPin() {
  const bar = $("msg-pin");
  const pins = [...(S.msgPins || []), ...(S.payments || []).filter((x) => x.pinnedUntil).map((x) => ({ id: "pay-" + x.id, pay: x, kind: "text", isYou: x.kind === "request" ? x.iReceive : x.iPay, senderName: x.kind === "request" ? x.toName : x.fromName, body: `${x.kind === "request" ? "Request" : "Payment"} · ${x.amount} ${x.symbol || "tokens"}${x.kind === "send" ? ` to ${x.iReceive ? "you" : x.toName || "someone"}` : ""}${x.note ? ` · “${x.note}”` : ""}` }))];
  if (!pins.length) { bar.hidden = true; bar.textContent = ""; return; }
  msgPinIdx = msgPinIdx % pins.length;
  const p = pins[msgPinIdx];
  const text = p.kind === "text" ? p.body : p.body.replace(/^\[(\w+)\].*$/s, "$1").replace(/^./, (c) => c.toUpperCase());
  bar.hidden = false;
  bar.replaceChildren(
    el("button", { type: "button", class: "mp-go", "aria-label": `Pinned message${pins.length > 1 ? ` ${msgPinIdx + 1} of ${pins.length}` : ""}. Show it in the chat`, onclick: () => {
      const row = $("messages").querySelector(`[data-mid="${p.id}"]`);
      if (row) { row.scrollIntoView({ behavior: "smooth", block: "center" }); row.classList.remove("flash"); void row.offsetWidth; row.classList.add("flash"); }
      else toast("That message is older than what's loaded here");
      if (pins.length > 1) { msgPinIdx++; renderMsgPin(); }
    } },
      pins.length > 1 ? el("span", { class: "mp-dots", "aria-hidden": "true" }, ...pins.map((_, i) => el("i", { class: i === msgPinIdx ? "on" : null }))) : "",
      icon("pin", 15),
      el("span", { class: "mp-t" }, el("b", { text: (p.isYou ? "You" : p.senderName || "Member") + ": " }), text)),
    el("button", { type: "button", class: "mp-x", "aria-label": "Unpin this message", title: "Unpin", onclick: () => (p.pay ? pinPay(p.pay, 0) : pinMsg(p, 0)) }, icon("pin-off", 15)));
}
// Swipe a message to the right to quote it, as in WhatsApp. Vertical scrolling wins when the
// finger moves more up or down than sideways; the bubble springs back either way.
function swipeReply(row, go) {
  let x0 = 0, y0 = 0, dx = 0, mode = null, hint = null;
  const LIMIT = 72, FIRE = 56;
  row.addEventListener("touchstart", (ev) => {
    if (ev.touches.length !== 1 || ev.target.closest("button,a,input")) { mode = "no"; return; }
    x0 = ev.touches[0].clientX; y0 = ev.touches[0].clientY; dx = 0; mode = null;
  }, { passive: true });
  row.addEventListener("touchmove", (ev) => {
    if (mode === "no") return;
    const mx = ev.touches[0].clientX - x0, my = ev.touches[0].clientY - y0;
    if (!mode) { if (Math.abs(mx) < 8 && Math.abs(my) < 8) return; mode = Math.abs(mx) > Math.abs(my) * 1.3 ? "x" : "no"; if (mode === "no") return; }
    ev.preventDefault();
    // Either way works: right or left, like WhatsApp. The reply sign shows on the side you pull from.
    const v = Math.max(-LIMIT, Math.min(LIMIT, mx * 0.75)); dx = Math.abs(v);
    if (!hint) { hint = el("span", { class: "sw-hint", "aria-hidden": "true" }, icon("reply", 16)); row.prepend(hint); row.classList.add("swiping"); }
    hint.classList.toggle("from-right", v < 0);
    row.style.transform = `translateX(${v}px)`;
    hint.style.opacity = String(Math.min(1, dx / FIRE));
    const armed = dx >= FIRE;
    if (armed && !hint.classList.contains("armed")) navigator.vibrate?.(8);
    hint.classList.toggle("armed", armed);
  }, { passive: false });
  const end = () => {
    if (mode === "x") { if (dx >= FIRE) go(); row.classList.remove("swiping"); row.style.transform = ""; const h = hint; setTimeout(() => h?.remove(), 220); }
    hint = null; mode = null; dx = 0;
  };
  row.addEventListener("touchend", end); row.addEventListener("touchcancel", end);
}
// WhatsApp quote lines ("> text") show as a quote card. The text that goes to WhatsApp starts
// with a marker (📌 call, 📊 portfolio, 💬 reply, ↪ forward) so friends there can read it too;
// in Maces the marker becomes a drawn icon and the line is laid out as title and detail.
function parseQuote(q) {
  let m;
  if ((m = q.match(/^📌 (.+?) · pinned by (.+?)(?: at (\$\S+))?$/s))) return { kind: "call", title: m[1], sub: `Pinned by ${m[2]}` + (m[3] ? ` · entry ${m[3]}` : "") };
  if ((m = q.match(/^🪙 (.+?) · (.+?)(?:\nCA: (\S+))?$/s))) return { kind: "token", title: m[1], sub: m[2], address: m[3] || null };
  if ((m = q.match(/^📊 (.+?) · (.+)$/s))) return { kind: "portfolio", title: m[1], sub: m[2] };
  if ((m = q.match(/^💬 (.+?): (.*)$/s))) return { kind: "reply", title: m[1], sub: m[2] };
  if ((m = q.match(/^↪️? From (.+?) · (.+?): (.*)$/s))) return { kind: "forward", title: `${m[2]} in ${m[1]}`, sub: m[3] };
  return { kind: "plain", title: null, sub: q.replace(/^📌 /, "") };
}
// Like WhatsApp: a thick line on the left and the words. A coin keeps its picture, except above the text box.
function quoteCard(q, extra = null) {
  return [q.coin || q.address ? tokenIcon(q.coin || { symbol: q.title, address: q.address }, 28) : "",
    el("span", { class: "qc-t" }, q.title ? el("b", { class: "qc-h" }, q.title, extra || "") : "", el("span", { class: "qc-s", text: q.sub }))];
}
// A contract address posted as plain text becomes a token card, like a shared token, with the
// address kept underneath to copy. Only addresses Maces checked as tokens (never a wallet), plus
// SOL, USDC and USDT, which are known without a check.
const KNOWN_MINTS = {
  [SOL_MINT]: { symbol: "SOL", name: "Solana", price: () => S.sol?.priceUsd ?? null },
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: "USDC", name: "USD Coin", price: () => "1" },
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: "USDT", name: "Tether USD", price: () => "1" },
};
// Which token a message is about, and whether it shows as a token card (shared token or a raw
// contract) or stays a quoted call with actions under it.
function tokenOfMsg(m) {
  const body = m.body || "";
  if (body.startsWith("> ")) {
    const q = []; const lines = body.split("\n");
    while (lines.length && lines[0].startsWith("> ")) q.push(lines.shift().slice(2));
    const quote = q.join("\n"), call = callFromQuote(quote), parsed = parseQuote(quote);
    if (call) return { card: false, address: call.token.address, symbol: call.token.symbol || "this token" };
    if (parsed.kind !== "token" || !parsed.address) return null;
    const k = KNOWN_MINTS[parsed.address], t = (m.tokens || []).find((x) => x.address === parsed.address);
    return { card: true, address: parsed.address, symbol: parsed.title || t?.symbol || k?.symbol || "Token", name: t?.name || k?.name || null,
      line: parsed.sub, call: !!t, entry: t?.priceUsd ?? null, since: m.sentAt, rest: lines.join("\n").trim() };
  }
  return tokenInText(m);
}
function tokenInText(m) {
  const text = m.body || "";
  for (const a of text.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/g) || []) {
    const k = KNOWN_MINTS[a], t = (m.tokens || []).find((x) => x.address === a);
    if (!k && !t) continue;
    const p = k ? k.price() : t.priceUsd ?? null;
    return { card: true, address: a, symbol: t?.symbol || k?.symbol || "Token", name: t?.name || k?.name || null, call: !!t,
      line: p != null ? price(p) : null, entry: k ? null : t.priceUsd ?? null, since: m.sentAt, rest: text.replace(a, " ").replace(/[ \t]{2,}/g, " ").trim() };
  }
  return null;
}
// The card: what it is (call or token), the name, the price, the contract to copy, then the actions.
function copyContract(address) {
  return async (ev) => {
    const button = ev.currentTarget;
    try { await navigator.clipboard.writeText(address); copiedIcon(button); toast("Contract copied"); }
    catch { toast("Couldn't copy"); }
  };
}
// How a called coin has done since the call: the price now, and its real path from that moment.
// Green when it's up, red when it's down, flat and grey when nobody knows or nothing has moved.
const MOVES = new Map();
const moveSeen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { moveSeen.unobserve(e.target); loadMove(e.target); } }, { rootMargin: "120px" });
function moveSlots(t) {
  const px = el("span", { class: "ca-px" }), g = el("span", { class: "ca-move", role: "img", "data-a": t.address, "data-e": t.entry, "data-s": t.since });
  const had = MOVES.get(t.address + "|" + t.since);
  drawMove(g, t.entry, had?.closes, had?.price); if (had?.price) px.textContent = price(had.price);
  moveSeen.observe(g);
  return [px, g];
}
async function loadMove(g) {
  const { a, e, s } = g.dataset, k = a + "|" + s; let had = MOVES.get(k);
  if (!had || (!had.wait && Date.now() - had.at > 60_000)) {
    const wait = api("GET", `/api/market/tokens/${a}/spark?card=1&since=${encodeURIComponent(s)}`).catch(() => null);
    MOVES.set(k, had = { ...had, wait, at: Date.now() });
    const r = await wait; had.wait = null; if (r) { had.closes = r.closes; had.price = r.price; }
    if (MOVES.size > 300) MOVES.delete(MOVES.keys().next().value);
  } else if (had.wait) await had.wait;
  if (!g.isConnected) return;
  const px = g.parentElement.querySelector(".ca-px"); if (px && had.price) px.textContent = price(had.price);
  drawMove(g, e, had.closes, had.price, !had.shown); had.shown = true;
}
function drawMove(g, entry, closes, now, first) {
  const from = Number(entry), to = Number(now), known = from > 0 && to > 0, by = known ? to / from - 1 : 0, dir = !known || Math.abs(by) < .0005 ? "" : by > 0 ? "up" : "down";
  let v = known ? [from, ...(closes || []), to] : [1, 1];
  if (v.length > 42) v = v.filter((_, i) => i === 0 || i === v.length - 1 || i % Math.ceil(v.length / 40) === 0);
  const W = 84, H = 40, lo = Math.min(...v), hi = Math.max(...v), y = (n) => (dir ? 5 + (1 - (n - lo) / (hi - lo)) * (H - 10) : H / 2);
  const line = "M" + v.map((n, i) => `${(2 + i * (W - 8) / (v.length - 1)).toFixed(1)} ${y(n).toFixed(1)}`).join("L");
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H }), path = svgEl("path", { d: line, class: "mv-line", pathLength: 1 }), dot = svgEl("circle", { cx: W - 6, cy: y(v.at(-1)), r: 3, class: "mv-dot" });
  if (dir) svg.append(svgEl("path", { d: `${line}L${W - 6} ${H}L2 ${H}Z`, class: "mv-area" }));
  svg.append(path, dot);
  g.className = "ca-move " + dir; g.setAttribute("aria-label", !known ? "No price for this coin right now" : dir ? `${dir === "up" ? "Up" : "Down"} ${Math.abs(by * 100).toFixed(1)}% since the call` : "Unchanged since the call");
  g.replaceChildren(svg);
  // The line draws itself once, the first time you see it.
  if (first && dir && motionOk()) { path.animate([{ strokeDasharray: "1 1", strokeDashoffset: 1 }, { strokeDasharray: "1 1", strokeDashoffset: 0 }], { duration: 520, easing: EASE }); dot.animate([{ opacity: 0 }, { opacity: 0, offset: .8 }, { opacity: 1 }], { duration: 560 }); }
}
// Cards on screen stay fresh while the chat is open.
setInterval(() => { if (document.visibilityState === "visible") for (const g of $("messages").querySelectorAll(".ca-move[data-a]")) moveSeen.observe(g); }, 60_000);
function caBody(t) {
  const copy = el("button", { type: "button", class: "ca-copy", "aria-label": `Copy ${t.symbol} contract address`, title: "Copy contract address", onclick: async (ev) => {
    ev.stopPropagation(); try { await navigator.clipboard.writeText(t.address); copiedIcon(copy); toast("Contract address copied"); } catch { toast("Couldn't copy, select the address instead"); } } }, icon("copy", 14));
  return el("div", { class: "body" }, t.rest ? el("div", { class: "ca-rest" }, ...linkify(t.rest)) : "",
    el("div", { class: "ca-card" + (t.call ? " is-call" : "") },
      el("button", { type: "button", class: "ca-head", onclick: () => openMarket(null, t.address), title: `Open ${t.symbol} in Market` },
        tokenIcon({ symbol: t.symbol, address: t.address }, 38), el("span", { class: "ca-tag", text: t.call ? "Call" : "Token" }),
        el("span", { class: "ca-id" }, el("b", { class: "ca-sym", text: t.symbol })),
        ...(t.entry ? moveSlots(t) : [t.line ? el("span", { class: "ca-px", text: t.line }) : ""])),
      el("div", { class: "ca-line" }, el("span", { class: "ca-lbl", text: "CA" }), el("span", { class: "ca-v", text: t.address }), copy),
      tokActions(t)));
}
// Pin call, Buy and Trade, inside the card. Each opens over the chat (openTokenSheet), never Market.
function tokActions(t) {
  return el("div", { class: "ca-acts no-judge", role: "group", "aria-label": `Actions for ${t.symbol}` },
    ...[["pin", "pin", "Pin call", `Pin ${t.symbol} as a call`], ["buy", "swap", "Buy", `Buy ${t.symbol}`], ["trade", "lever", "Trade", `Trade ${t.symbol} with leverage`]].map(([mode, ic, label, aria]) =>
      el("button", { type: "button", class: "ca-act " + mode, "aria-label": aria, onclick: (ev) => { ev.stopPropagation(); openTokenSheet(t.address, mode); } }, icon(ic, 15), label)));
}
// A sticker or GIF kept from the chat: a sticker shows on its own, a GIF loops silently like on WhatsApp.
// A voice note: play button, a bar you can tap to jump, and the time. One plays at a time.
let voicePlaying = null;
function voiceBody(m) {
  const audio = new Audio(); audio.preload = "metadata"; audio.src = m.media.url;
  const btn = el("button", { type: "button", class: "vn-play", "aria-label": "Play voice note" }, icon("play", 18));
  const fill = el("i"); const bar = el("span", { class: "vn-bar", role: "slider", tabindex: "0", "aria-label": "Voice note position", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0" }, fill);
  const time = el("span", { class: "vn-t", text: "0:00" });
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const total = () => (Number.isFinite(audio.duration) ? audio.duration : 0);
  const draw = () => { const d = total(), p = d ? (audio.currentTime / d) * 100 : 0; fill.style.width = p + "%"; bar.setAttribute("aria-valuenow", String(Math.round(p))); time.textContent = audio.paused && !audio.currentTime ? mmss(d) : mmss(audio.currentTime); };
  audio.addEventListener("loadedmetadata", draw); audio.addEventListener("timeupdate", draw);
  audio.addEventListener("play", () => { if (voicePlaying && voicePlaying !== audio) voicePlaying.pause(); voicePlaying = audio; btn.replaceChildren(icon("pause", 18)); btn.setAttribute("aria-label", "Pause voice note"); });
  audio.addEventListener("pause", () => { btn.replaceChildren(icon("play", 18)); btn.setAttribute("aria-label", "Play voice note"); });
  audio.addEventListener("ended", () => { audio.currentTime = 0; draw(); });
  audio.addEventListener("error", () => wrap.replaceWith(el("div", { class: "body placeholder", text: "[voice note]" })), { once: true });
  btn.addEventListener("click", (ev) => { ev.stopPropagation(); if (audio.paused) audio.play().catch(() => {}); else audio.pause(); });
  const seek = (x) => { const r = bar.getBoundingClientRect(); if (total()) { audio.currentTime = Math.max(0, Math.min(1, (x - r.left) / r.width)) * total(); draw(); } };
  bar.addEventListener("click", (ev) => { ev.stopPropagation(); seek(ev.clientX); });
  bar.addEventListener("keydown", (ev) => { if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") { ev.preventDefault(); audio.currentTime = Math.max(0, Math.min(total(), audio.currentTime + (ev.key === "ArrowRight" ? 5 : -5))); draw(); } });
  const wrap = el("div", { class: "body vn" }, btn, bar, time);
  return wrap;
}
function mediaBody(m) {
  if (m.media.mime?.startsWith("audio/")) return voiceBody(m);
  const sticker = /^\[sticker\]/.test(m.body || "");
  const kind = (/^\[(sticker|gif|image|video)\]/.exec(m.body || "") || [])[1] || "gif";
  const caption = (m.body || "").replace(/^\[(sticker|gif|image|video)\]\s*/, "");
  // Received photos and videos can be viewed (tap a photo to see it full size); Maces doesn't send them.
  const media = kind === "video"
    ? el("video", { class: "m-media m-video", src: m.media.url, controls: true, playsinline: true, preload: "metadata", "aria-label": "Video" })
    : m.media.mime === "video/mp4"
    ? el("video", { class: "m-media", src: m.media.url, autoplay: true, loop: true, muted: true, playsinline: true, preload: "metadata", "aria-label": "GIF" })
    : el("img", { class: "m-media" + (kind === "image" ? " m-photo" : ""), src: m.media.url, alt: sticker ? "Sticker" : kind === "image" ? "Photo" : "GIF", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
  if (media.tagName === "VIDEO" && kind !== "video") media.muted = true;
  if (kind === "image") { media.tabIndex = 0; media.addEventListener("click", () => viewPhoto(m.media.url, caption)); media.addEventListener("keydown", (e) => { if (e.key === "Enter") viewPhoto(m.media.url, caption); }); }
  media.addEventListener("error", () => media.replaceWith(el("span", { class: "placeholder", text: "[" + kind + "]" })), { once: true });
  return el("div", { class: "body media" }, media, caption ? el("div", { class: "m-cap", text: caption }) : "");
}
function viewPhoto(url, caption) {
  const m = $("modal"); m.textContent = ""; showDialog(m);
  m.append(el("div", { class: "photo-view", onclick: (e) => { if (e.target === e.currentTarget) closeModal(); } },
    el("button", { type: "button", class: "mk-close pv-x", "aria-label": "Close", onclick: closeModal }, icon("x", 18)),
    el("img", { src: url, alt: caption || "Photo" }), caption ? el("p", { text: caption }) : ""));
}
// Web links in a message open in a new tab. Only http and https: nothing else becomes a link.
function linkify(text) {
  const out = []; let last = 0;
  for (const m of text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"]+/gi)) {
    let url = m[0];
    // Drop punctuation that ends the sentence, but keep a closing bracket the link itself opened.
    for (;;) { const c = url.slice(-1); if (".,!?;:'”’]}".includes(c) || (c === ")" && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length)) url = url.slice(0, -1); else break; }
    const href = /^https?:\/\//i.test(url) ? url : "https://" + url;
    let ok = false; try { ok = ["http:", "https:"].includes(new URL(href).protocol); } catch { /* not a link */ }
    if (!ok) continue;
    if (/^https?:\/\/(?:www\.)?polymarket\.com\/(?:event|market|sports)\//i.test(href)) {
      const before = text.slice(last, m.index).replace(/\n+$/, ""); if (before) out.push(before);
      out.push(el("a", { class: "pm-out", href, target: "_blank", rel: "noopener noreferrer nofollow", "aria-label": "Open on Polymarket", title: "Open on Polymarket" }, pmLogo(16), "Polymarket", icon("out", 13)));
      last = m.index + url.length; continue;
    }
    const shop = nftsOn() && /^https?:\/\/(?:www\.)?(?:(magiceden)\.(?:io|us)\/(?:[a-z]{2}\/)?(?:marketplace|item-details|collections)|(opensea)\.io\/(?:collection|assets|item)|(tensor)\.trade\/(?:trade|item))\//i.exec(href);
    if (shop) {
      const before = text.slice(last, m.index).replace(/\n+$/, ""), site = shop[1] ? "Magic Eden" : shop[2] ? "OpenSea" : "Tensor"; if (before) out.push(before);
      out.push(el("a", { class: "pm-out", href, target: "_blank", rel: "noopener noreferrer nofollow", "aria-label": "Open on " + site, title: "Open on " + site }, icon("nft", 15), site, icon("out", 13)));
      last = m.index + url.length; continue;
    }
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(el("a", { class: "msg-link", href, target: "_blank", rel: "noopener noreferrer nofollow", text: url }));
    last = m.index + url.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
function msgBody(text, tok) {
  const lines = text.split("\n"); const q = [];
  while (lines.length && lines[0].startsWith("> ")) q.push(lines.shift().slice(2));
  if (!q.length) return el("div", { class: "body" }, ...linkify(text));
  const quote = q.join("\n"); const call = callFromQuote(quote); const parsed = parseQuote(quote);
  // A quoted call that is still pinned shows how it is doing now, and opens its token.
  const live = call && callResult(call) != null ? el("span", { class: "qc-r" }, pctEl(callResult(call))) : null;
  const block = !call && parsed.address ? el("button", { type: "button", class: "quote qc token", onclick: () => openMarket(null, parsed.address), title: `Open ${parsed.title} in Market` }, ...quoteCard(parsed))
    : call ? el("button", { type: "button", class: "quote qc " + parsed.kind, onclick: () => openMarket(null, call.token.address), title: "Open " + callTitle(call) + " in Market" }, ...quoteCard({ ...parsed, coin: call.token }, live))
    : el("div", { class: "quote qc " + parsed.kind }, ...quoteCard(parsed));
  return el("div", { class: "body" }, tok ? el("div", { class: "ca-card" }, block, tokActions(tok)) : block, ...linkify(lines.join("\n")));
}
// ---- Composer extras: quick emoji, and attaching a pinned call or a token ----
const EMOJI = ["🔥", "🚀", "👀", "😭", "💀", "😂", "🙏", "✅", "❌", "📈", "📉", "💎", "🫡", "🤝", "⚠️", "🎯"];
// GIF picker: trending first, then search as you type. Tap one to send it into the open chat.
async function drawGifs(pop, host) {
  const find = el("input", { type: "search", class: "em-find", placeholder: "Search GIFs", "aria-label": "Search GIFs", autocomplete: "off" });
  const grid = el("div", { class: "gif-grid", "aria-live": "polite" });
  host.append(find, grid, el("p", { class: "gif-by", text: "Powered by GIPHY" }));
  let seq = 0, t = null;
  const load = async () => {
    const my = ++seq;
    grid.replaceChildren(el("p", { class: "muted small em-load", text: "Loading GIFs…" }));
    try {
      const { gifs } = await api("GET", "/api/gifs?q=" + encodeURIComponent(find.value.trim()));
      if (my !== seq || pop.hidden) return;
      grid.replaceChildren(...(gifs.length ? gifs.map((g) => el("button", { type: "button", class: "gif", title: g.title || "GIF", "aria-label": `Send GIF: ${g.title || "GIF"}`, style: `aspect-ratio: ${g.width} / ${g.height}`, onclick: (ev) => { ev.stopPropagation(); sendGif(g); } },
        el("img", { src: g.preview, alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" }))) : [el("p", { class: "muted small em-none", text: "No GIFs found" })]));
    } catch (e) { if (my === seq) grid.replaceChildren(el("p", { class: "muted small em-none", text: errText(e) })); }
  };
  find.addEventListener("click", (ev) => ev.stopPropagation());
  find.addEventListener("input", () => { clearTimeout(t); t = setTimeout(load, 350); });
  load();
  if (!phone.matches) find.focus({ preventScroll: true });
}
// Saved stickers first (kept until you remove them), then the ones sent in your chats in the last
// 3 days. Tap to send. Press and hold (or right-click) to save a recent one or remove a saved one.
async function saveSticker(messageId) {
  try { const r = await api("POST", "/api/stickers/saved", { messageId }); toast(r.already ? "Already in your saved stickers" : "Sticker saved"); return true; }
  catch (e) { toast(errText(e)); return false; }
}
function stickerBtn(k, saved, onHold) {
  let t = null, held = false;
  const hold = () => { held = true; navigator.vibrate?.(10); onHold(); };
  const btn = el("button", { type: "button", class: "stk", "aria-label": saved ? "Send this saved sticker. Press and hold to remove it" : "Send this sticker. Press and hold to save it",
    onclick: (ev) => { ev.stopPropagation(); if (held) { held = false; return; } sendSticker(k, saved); },
    oncontextmenu: (ev) => { ev.preventDefault(); ev.stopPropagation(); if (!t && !held) hold(); },
    onpointerdown: (ev) => { if (ev.pointerType !== "touch") return; held = false; t = setTimeout(() => { t = null; hold(); }, 480); },
    onpointerup: () => { clearTimeout(t); t = null; }, onpointercancel: () => { clearTimeout(t); t = null; }, onpointerleave: () => { clearTimeout(t); t = null; } },
    el("img", { src: k.url, alt: "", loading: "lazy", decoding: "async" }));
  // With a mouse: a small star (save) or cross (remove) in the corner, shown on hover.
  const corner = el("button", { type: "button", class: "stk-sv" + (saved ? " rm" : ""), "aria-label": saved ? "Remove from saved stickers" : "Save this sticker", title: saved ? "Remove from saved" : "Save sticker",
    onclick: (ev) => { ev.stopPropagation(); onHold(); } }, icon(saved ? "x" : "star", 14));
  return el("div", { class: "stk-cell" }, btn, corner);
}
async function drawStickers(pop, host) {
  const grid = el("div", { class: "stk-grid", "aria-live": "polite" }, el("p", { class: "muted small em-load", text: "Loading stickers…" }));
  host.append(grid);
  try {
    const [saved, recent] = await Promise.all([api("GET", "/api/stickers/saved").then((r) => r.stickers).catch(() => []), api("GET", "/api/stickers/recent").then((r) => r.stickers)]);
    if (pop.hidden) return;
    const redraw = () => { grid.textContent = ""; drawStickers(pop, host); grid.remove(); };
    const head = (t) => el("p", { class: "stk-h", text: t });
    grid.replaceChildren(
      ...(saved.length ? [head("Saved"), ...saved.map((k) => stickerBtn(k, true, async () => {
        if (!(await confirmBox({ title: "Remove this saved sticker?", body: "It leaves your saved stickers. It stays in chats where it was sent.", ok: "Remove" }))) return;
        try { await api("DELETE", `/api/stickers/saved/${k.id}`); toast("Removed from saved"); redraw(); } catch (e) { toast(errText(e)); }
      }))] : []),
      ...(recent.length ? [saved.length ? head("Recent") : "", ...recent.map((k) => stickerBtn(k, false, async () => { if (await saveSticker(k.id)) redraw(); }))] : []),
      ...(!saved.length && !recent.length ? [el("p", { class: "muted small em-none", text: "Stickers sent in your chats show here for 3 days, ready to send again. Press and hold one to save it for good." })]
        : !saved.length ? [el("p", { class: "muted small stk-tip", text: matchMedia("(hover: hover)").matches ? "Hover a sticker and tap the star to save it." : "Press and hold a sticker to save it." })] : []));
  } catch (e) { grid.replaceChildren(el("p", { class: "muted small em-none", text: errText(e) })); }
}
async function sendSticker(k, saved = false) {
  if (!S.convoId) return toast("Open a chat first");
  $("cpop").hidden = true;
  const id = S.convoId;
  toast("Sending sticker…");
  try { await api("POST", `/api/conversations/${id}/sticker`, saved ? { savedId: k.id } : { messageId: k.id }); toast("Sticker sent"); if (id === S.convoId) setTimeout(loadMessages, 1500); }
  catch (e) { toast(errText(e)); }
}
async function sendGif(g) {
  if (!S.convoId) return toast("Open a chat first");
  $("cpop").hidden = true;
  const id = S.convoId;
  toast("Sending GIF…");
  try { await api("POST", `/api/conversations/${id}/gif`, { gifId: g.id }); toast("GIF sent"); if (id === S.convoId) setTimeout(loadMessages, 1500); }
  catch (e) { toast(errText(e)); }
}
// Full emoji picker: a Recent row (starts with the trading favourites), every category, and search.
// The list (about 110 KB) loads the first time the picker opens.
let emojiData = null;
const EMOJI_TABS = { Recent: "🕘", Smileys: "😀", People: "👋", "Animals & nature": "🐻", "Food & drink": "🍔", "Travel & places": "✈️", Activities: "⚽", Objects: "💡", Symbols: "🔣", Flags: "🏳️" };
function recentEmoji() { try { const r = JSON.parse(localStorage.getItem("maces.emoji") || "null"); if (Array.isArray(r) && r.length) return r; } catch {} return EMOJI; }
function useEmoji(e) {
  insertText(e);
  const r = [e, ...recentEmoji().filter((x) => x !== e)].slice(0, 24);
  localStorage.setItem("maces.emoji", JSON.stringify(r));
}
async function drawEmoji(pop, host = pop) {
  const find = el("input", { type: "search", class: "em-find", placeholder: "Search emoji", "aria-label": "Search emoji", autocomplete: "off" });
  const tabs = el("div", { class: "em-tabs", role: "tablist", "aria-label": "Emoji categories" });
  const grid = el("div", { class: "em-grid" });
  host.append(find, tabs, grid);
  const btn = (e, label) => el("button", { type: "button", class: "em", text: e, title: label || "", "aria-label": label || e, onclick: (ev) => { ev.stopPropagation(); useEmoji(e); } });
  const section = (name, items) => {
    const sec = el("section", { class: "em-sec", "data-name": name }, el("h4", { class: "em-h", text: name }), el("div", { class: "em-row" }, ...items.map(([e, l]) => btn(e, l))));
    return sec;
  };
  grid.append(section("Recent", recentEmoji().map((e) => [e, ""])));
  grid.append(el("p", { class: "em-load muted small", text: "Loading emoji…" }));
  if (!emojiData) {
    try { const r = await fetch("/assets/emoji.json"); emojiData = (await r.json()).map((g) => ({ n: g.n, e: g.e.map((x) => { const i = x.indexOf("|"); return [x.slice(0, i), x.slice(i + 1)]; }) })); }
    catch { grid.querySelector(".em-load").textContent = "Could not load more emoji."; return; }
  }
  if (pop.hidden || pop.dataset.kind !== "emoji") return;
  grid.querySelector(".em-load")?.remove();
  for (const g of emojiData) grid.append(section(g.n, g.e.map(([e, l]) => [e, l.split(" ").slice(0, 4).join(" ")])));
  const names = ["Recent", ...emojiData.map((g) => g.n)];
  for (const n of names) tabs.append(el("button", { type: "button", role: "tab", class: "em-tab", "data-name": n, title: n, "aria-label": n, text: EMOJI_TABS[n] || "•", onclick: (ev) => {
    ev.stopPropagation(); find.value = ""; showAll();
    const sec = grid.querySelector(`.em-sec[data-name="${CSS.escape(n)}"]`); if (sec) grid.scrollTop = sec.offsetTop - grid.offsetTop;
  } }));
  const mark = () => {
    let cur = names[0];
    for (const sec of grid.querySelectorAll(".em-sec")) if (sec.offsetTop - grid.offsetTop <= grid.scrollTop + 8) cur = sec.dataset.name;
    for (const t of tabs.children) { const on = t.dataset.name === cur; t.classList.toggle("on", on); t.setAttribute("aria-selected", String(on)); }
  };
  grid.addEventListener("scroll", () => requestAnimationFrame(mark), { passive: true }); mark();
  const results = el("section", { class: "em-sec em-results" });
  const showAll = () => { results.remove(); for (const s2 of grid.querySelectorAll(".em-sec")) s2.hidden = false; tabs.hidden = false; };
  find.addEventListener("click", (ev) => ev.stopPropagation());
  find.addEventListener("input", () => {
    const q = find.value.trim().toLowerCase();
    if (!q) { showAll(); return; }
    const words = q.split(/\s+/);
    const hits = [];
    for (const g of emojiData) for (const [e, l] of g.e) if (words.every((w) => l.includes(w))) { hits.push([e, l.split(" ").slice(0, 4).join(" ")]); if (hits.length >= 120) break; }
    for (const s2 of grid.querySelectorAll(".em-sec")) s2.hidden = true;
    tabs.hidden = true;
    results.replaceChildren(hits.length ? el("div", { class: "em-row" }, ...hits.map(([e, l]) => btn(e, l))) : el("p", { class: "muted small em-none", text: "No emoji found" }));
    results.hidden = false; grid.prepend(results); grid.scrollTop = 0;
  });
  if (!phone.matches) find.focus({ preventScroll: true });
}
// Panels over the chat field reach from the field's left edge to the send button's right edge.
function reachBar(pop) {
  const box = pop.parentElement.getBoundingClientRect(), bar = $("composer").getBoundingClientRect();
  const send = $("composer").querySelector(".send:not([hidden])")?.getBoundingClientRect();
  pop.style.setProperty("--pay-r", Math.max(0, (send ? send.right : bar.right) - box.right) + "px");
}
function openCpop(kind) {
  const pop = $("cpop");
  if (!pop.hidden && pop.dataset.kind === kind) { pop.hidden = true; return; }
  pop.dataset.kind = kind; pop.replaceChildren(); pop.hidden = false; reachBar(pop);
  if (kind === "emoji") {
    pop.className = "cpop emoji";
    // Emoji, stickers from your chats, and GIFs when this server has a Giphy key.
    const host = el("div", { class: "cp-host" });
    {
      const modes = [["emoji", "Emoji"], ["sticker", "Stickers"], ...(S.me?.gifs ? [["gif", "GIF"]] : [])];
      const saved = localStorage.getItem("maces.cpMode");
      const mode = modes.some(([m]) => m === saved) ? saved : "emoji";
      const seg = el("div", { class: "cp-seg", role: "tablist", "aria-label": "Emoji or GIF" });
      const show = (m) => {
        localStorage.setItem("maces.cpMode", m); host.replaceChildren();
        for (const b of seg.children) { const on = b.dataset.m === m; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); }
        if (m === "gif") drawGifs(pop, host); else if (m === "sticker") drawStickers(pop, host); else drawEmoji(pop, host);
      };
      for (const [m, label] of modes) seg.append(el("button", { type: "button", role: "tab", "data-m": m, text: label, onclick: (ev) => { ev.stopPropagation(); show(m); } }));
      pop.append(seg, host); show(mode);
    }
  } else {
    pop.className = "cpop attach";
    drawAttach(pop);
  }
}
// ---- Paperclip: find a token or a message, then mention, quote or send it ----
// Tokens this chat talked about come first: pinned calls, member trades, and $TICKERs or
// contract addresses in the messages loaded here. Typing also searches messages and all tokens.
function chatTokens() {
  const m = new Map();
  const add = (t, why) => { if (t?.address && !m.has(t.address)) m.set(t.address, { address: t.address, symbol: t.symbol || null, name: t.name || null, why }); };
  for (const c of S.calls) add(c.token, "Pinned call");
  for (const a of S.activity) add(a.token, `${a.isYou ? "You" : a.who || "A member"} ${a.side}`);
  const known = [...m.values()];
  for (const x of S.messages || []) {
    const b = x.body || "";
    for (const t of known) if (t.symbol && new RegExp(`\\$${t.symbol.replace(/[^\w]/g, "")}\\b`, "i").test(b) || b.includes(t.address)) t.said = (t.said || 0) + 1;
    for (const ca of b.match(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g) || []) add({ address: ca }, "Mentioned in chat");
  }
  return known.concat([...m.values()].filter((t) => !known.includes(t))).sort((p, q) => (q.said || 0) - (p.said || 0));
}
function messageCopyText(m) {
  // Use the chat body, excluding quoted history and media placeholders.
  const body = (m.body || "").replace(/^(?:> [^\n]*\n)+/, "");
  return m.media ? body.replace(/^\[(sticker|gif|image|video|voice|audio)\]\s*/, "") : body;
}
function copyAction(text, label = "Copy message") {
  if (!text.trim()) return "";
  return el("button", { type: "button", "aria-label": label, title: label, onclick: async (ev) => {
    ev.stopPropagation();
    const button = ev.currentTarget;
    try {
      await navigator.clipboard.writeText(text);
      copiedIcon(button);
      toast("Copied");
    } catch { toast("Couldn't copy. Allow clipboard access and try again."); }
  } }, icon("copy", 16));
}
function msgText(m) { return (m.body || "").split("\n").filter((l) => !l.startsWith("> ")).join(" ").replace(/\s+/g, " ").trim(); }
function clip(t, n = 120) { return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; }
const isAddr = (q) => /^(0x[a-f0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/i.test(q);
function drawAttach(pop) {
  pop.append(el("div", { class: "at-h" }, el("b", { text: "Attach" }), el("button", { type: "button", class: "icon-btn", "aria-label": "Close", title: "Close", onclick: (ev) => { ev.stopPropagation(); pop.hidden = true; } }, icon("chev", 20))));
  const input = el("input", { type: "search", placeholder: "Search coins, NFTs, predictions", autocomplete: "off", "aria-label": "Search coins, NFTs, predictions and messages" });
  const list = el("div", { class: "at-list" });
  pop.append(el("label", { class: "at-search" }, icon("search", 16), input), list);
  let t = null, seq = 0;
  const tokRow = (x, why) => el("div", { class: "at-row" },
    el("button", { type: "button", class: "at-main", title: `Mention $${x.symbol || short(x.address)} in your message`, onclick: () => { insertText(x.symbol ? `$${x.symbol} ` : x.address + " "); pop.hidden = true; } },
      tokenIcon(x), el("span", { class: "at-t" }, el("b", {}, x.symbol || short(x.address), x.verified ? verifiedMark(x.verifiedBy) : ""), el("span", { class: "muted small", text: why }))),
    el("button", { type: "button", class: "at-b", onclick: () => { pop.hidden = true; tokenOut(x, false); } }, "Quote"),
    el("button", { type: "button", class: "at-b go", onclick: () => { pop.hidden = true; tokenOut(x, true); } }, "Send"));
  const head = (h) => el("div", { class: "cpop-h", text: h });
  const draw = async (q) => {
    const my = ++seq; list.textContent = "";
    const ql = q.toLowerCase();
    const mine = chatTokens().filter((x) => !q || (x.symbol || "").toLowerCase().includes(ql) || (x.name || "").toLowerCase().includes(ql) || x.address === q);
    if (!q) {
      const pins = pinSet().slice(0, 4);
      if (pins.length) { list.append(head("Pinned calls")); for (const c of pins) list.append(el("button", { type: "button", class: "at-call", onclick: () => { c.pred ? quotePred(c.pred) : c.nft ? quoteNft(c.nft) : quoteCall(c); pop.hidden = true; } }, c.pred ? el("span", { class: "pin-pm cpic" }, pmLogo(28)) : c.nft ? el("span", { class: "cpic nf-pin" }, nfPic(c.nft, 28)) : tokenIcon(c.token, 28), el("b", { text: c.pred ? c.pred.question : c.nft ? c.nft.name : callTitle(c) }), el("span", { class: "muted small", text: c.pred ? odd(c.pred.now) : c.nft ? nfC(c.nft.floor, c.nft.coin) : c.caller.isYou ? "you" : c.caller.name || "member" }))); }
    }
    list.append(head(mine.length ? "In this chat" : q ? "Nothing in this chat matches" : "No tokens mentioned in this chat yet"));
    for (const x of mine.slice(0, q ? 4 : 6)) list.append(tokRow(x, x.said ? `${x.why} · said ${x.said}×` : x.why));
    if (q.length < 2) return;
    const msgs = (S.messages || []).filter((m) => msgText(m).toLowerCase().includes(ql)).slice(-4).reverse();
    if (msgs.length) {
      list.append(head("Messages"));
      for (const m of msgs) list.append(el("button", { type: "button", class: "at-msg", title: "Reply to this message", onclick: () => { pop.hidden = true; replyTo(m); } },
        el("span", { class: "qc-ic" }, icon("reply", 14)), el("span", { class: "at-t" }, el("b", { text: m.isYou ? "You" : m.senderName || "Member" }), el("span", { class: "muted small", text: clip(msgText(m), 90) }))));
    }
    const all = el("div", {}, head("All coins"), el("p", { class: "at-hint", text: "Searching…" })), nfts = el("div"), preds = el("div");
    list.append(all, nfts, preds);
    if (nftsOn() && !isAddr(q)) api("GET", "/api/nfts/search?q=" + encodeURIComponent(q.slice(0, 80))).then(({ rows }) => {
      if (my !== seq || !rows.length) return;
      nfts.replaceChildren(head("NFTs"), ...rows.slice(0, 5).map((c) => el("div", { class: "at-row" },
        el("button", { type: "button", class: "at-main", title: "See this collection", onclick: () => { pop.hidden = true; openNft(c); } }, el("span", { class: "cpic nf-pin" }, nfPic(c, 28)), el("span", { class: "at-t" }, el("b", {}, c.name, nfOk(c)), el("span", { class: "muted small", text: c.source ? `Floor ${nfC(c.floor, c.coin)}` : NF_NETS[c.network] }))),
        c.source ? el("button", { type: "button", class: "at-b go", onclick: () => { pop.hidden = true; sharePost(c.name, nfText(c)); } }, "Send") : "")));
    }).catch(() => {});
    if (predsOn() && !isAddr(q)) api("GET", "/api/predictions/search?q=" + encodeURIComponent(q.slice(0, 80))).then(({ markets }) => {
      if (my !== seq || !markets.length) return;
      preds.replaceChildren(head("Predictions"), ...markets.slice(0, 5).map((m) => el("div", { class: "at-row" },
        el("button", { type: "button", class: "at-main", title: "See this market", onclick: () => { pop.hidden = true; pmGo(m); } }, el("span", { class: "pin-pm cpic" }, pmLogo(28)), el("span", { class: "at-t" }, el("b", { text: m.title }), el("span", { class: "muted small", text: `${pmShort(pmLabel(m), 20)} ${pmFig(m)}` }))),
        el("button", { type: "button", class: "at-b go", onclick: () => { pop.hidden = true; sharePost(m.title, pmShare(m)); } }, "Send"))));
    }).catch(() => {});
    try {
      const r = await api("GET", "/api/market/search?q=" + encodeURIComponent(q));
      if (my !== seq) return;
      const seen = new Set(mine.map((x) => x.address));
      const res = r.results.filter((x) => !seen.has(x.address)).slice(0, 5);
      all.replaceChildren(head("All coins"), ...(res.length ? res.map((x) => tokRow(x, (x.name || "") + (x.possibleCopy ? " · possible copy" : ""))) : [el("p", { class: "at-hint", text: "No other coins found." })]));
    } catch (e) { if (my === seq) all.replaceChildren(head("All coins"), el("p", { class: "at-hint err", text: errText(e) })); }
  };
  input.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => draw(input.value.trim()), 300); });
  input.addEventListener("click", (ev) => ev.stopPropagation());
  pop.addEventListener("click", (ev) => ev.stopPropagation());
  draw("");
  pop.append(el("button", { type: "button", class: "cpop-mk", onclick: () => { pop.hidden = true; openMarket(null, null, "pin"); } }, icon("pin", 16), el("span", { class: "grow", text: "Pin a call from Market" }), icon("chev", 15)));
  if (!phone.matches) input.focus();
}
// The token card is WhatsApp quote text too: ticker, price, 24h move, and the contract
// address on its own line so friends there can copy it.
async function tokenLine(x) {
  let d = null;
  try { d = (await api("GET", "/api/market/tokens/" + x.address)).token; } catch { /* still quote it without a price */ }
  const sym = d?.symbol || x.symbol || short(x.address);
  const bits = [d?.priceUsd != null ? price(d.priceUsd) : null, d?.change24hPct != null ? `${Number(d.change24hPct) > 0 ? "+" : ""}${Number(d.change24hPct).toFixed(1)}% 24h` : null].filter(Boolean);
  return `🪙 ${sym} · ${bits.join(" · ") || d?.name || x.name || "Solana token"}\nCA: ${x.address}`;
}
async function tokenOut(x, send) {
  const line = await tokenLine(x);
  if (!send) return setQuote(line);
  const typed = $("msg-input").value.trim();
  try { await api("POST", `/api/conversations/${S.convoId}/messages`, { body: line.split("\n").map((l) => "> " + l).join("\n") + (typed ? "\n" + typed : "") }); $("msg-input").value = ""; syncComposerAction(); toast("Sent to the chat"); setTimeout(loadMessages, 1500); }
  catch (e) { toast(errText(e)); }
}
// ---- Reply and forward ----
function replyTo(m) { setQuote(`💬 ${m.isYou ? "You" : m.senderName || "Member"}: ${clip(msgText(m))}`); S.quoteMsg = m.id; }
function openForward(m) {
  const who = m.isYou ? (S.me?.displayName || "Me") : m.senderName || "Member";
  const here = S.convos.find((c) => c.id === S.convoId);
  const extra=mc.chat===S.convoId?mc.group.filter(c=>c.mid===m.id&&c.network).map(c=>networks[c.network]+" "+c.address).join(" · "):"";
  const line = `↪ From ${here?.title || "a chat"} · ${who}: ${clip(msgText(m), 300)}`+(extra?" · "+extra:"");
  const others = S.convos.filter((c) => c.id !== S.convoId);
  const md = $("modal"); md.textContent = "";
  let to = null;
  const note = el("input", { type: "text", class: "fw-note", placeholder: "Add a message (optional)", "aria-label": "Add a message" });
  const send = el("button", { class: "btn primary", text: "Forward", disabled: true });
  const pick = el("div", { class: "fw-list", role: "radiogroup", "aria-label": "Forward to" },
    ...others.map((c) => el("button", { type: "button", role: "radio", "aria-checked": "false", class: "fw-chat", onclick: (ev) => {
      to = c; pick.querySelectorAll(".fw-chat").forEach((b) => b.setAttribute("aria-checked", String(b === ev.currentTarget))); send.disabled = false; } },
      avatar(c.title, "sm", c.kind === "group", c.pic), el("span", { text: c.title || "Chat" }))));
  send.onclick = async () => {
    send.disabled = true;
    try { await api("POST", `/api/conversations/${to.id}/messages`, { body: "> " + line + (note.value.trim() ? "\n" + note.value.trim() : "") }); closeModal(); toast(`Forwarded to ${to.title}`); }
    catch (e) { send.disabled = false; toast(errText(e)); }
  };
  md.append(el("div", { class: "card fw" }, el("h2", { text: "Forward to another chat" }),
    el("div", { class: "quote qc forward" }, ...quoteCard(parseQuote(line))),
    others.length ? pick : el("p", { class: "muted", text: "Follow another chat first, then you can forward messages to it." }),
    others.length ? note : "",
    el("div", { class: "row", style: "margin-top:16px" }, others.length ? send : "", el("button", { class: "btn", text: "Cancel", onclick: () => closeModal() }))));
  showDialog(md);
}
function syncComposerAction() {
  chainPrompt();
  const hasText = !!$("msg-input").value.trim();
  $("btn-mic").hidden = hasText;
  $("btn-send").hidden = !hasText;
}
$("msg-input").addEventListener("input", syncComposerAction);
syncComposerAction();
function insertText(t) {
  const i = $("msg-input"); const a = i.selectionStart ?? i.value.length, b = i.selectionEnd ?? a;
  i.value = i.value.slice(0, a) + t + i.value.slice(b); syncComposerAction(); i.focus(); i.selectionStart = i.selectionEnd = a + t.length;
}
// Phones scroll the whole page up while the keyboard is open. When it closes, put the chat view
// back so the pinned call card is not left tucked under the Chat / Overview bar.
function settleAfterKeyboard() {
  if (!phone.matches || document.body.dataset.mview !== "chat") return;
  setTimeout(() => { if (document.activeElement !== $("msg-input") && scrollY !== 0) window.scrollTo({ top: 0, behavior: "smooth" }); }, 120);
}
$("msg-input").addEventListener("blur", settleAfterKeyboard);
if (window.visualViewport) {
  let tallest = visualViewport.height;
  visualViewport.addEventListener("resize", () => {
    const h = visualViewport.height;
    if (h >= tallest - 40) settleAfterKeyboard(); // back to full height: the keyboard went away
    tallest = Math.max(tallest, h);
  });
}
$("btn-emoji").addEventListener("click", (ev) => { ev.stopPropagation(); openCpop("emoji"); });
$("btn-pay").addEventListener("click", (ev) => { ev.stopPropagation(); openPay("send"); });
// A narrow chat field folds attach, send-tokens and voice into one plus button that turns to reveal them.
{
  const cbox = $("btn-more").closest(".cbox"), more = $("btn-more");
  const fold = (open) => { cbox.classList.toggle("tools-open", open); more.setAttribute("aria-expanded", String(open)); };
  new ResizeObserver(() => { const tight = cbox.clientWidth < 420; cbox.classList.toggle("tight", tight); if (!tight) fold(false); }).observe(cbox);
  more.addEventListener("click", (ev) => { ev.stopPropagation(); fold(!cbox.classList.contains("tools-open")); });
  $("ctools").addEventListener("click", () => { if (cbox.classList.contains("tight")) fold(false); }, true);
  document.addEventListener("click", (ev) => { if (!ev.target.closest("#ctools,#btn-more")) fold(false); });
}
$("btn-attach").addEventListener("click", (ev) => { ev.stopPropagation(); openCpop("attach"); });
// ---- Voice notes: tap the mic, talk (up to a minute), then send or bin it ----
const VN_MAX = 60;
let vn = null;
function vnPickType() {
  for (const t of ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/mp4", "audio/webm"]) if (window.MediaRecorder?.isTypeSupported?.(t)) return t;
  return "";
}
async function startVoice() {
  if (vn || !S.convoId || $("msg-input").disabled || S.me?.judge) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast("This browser can't record voice notes.");
  if ((convoPlatform() === "telegram" ? S.tg : S.wa)?.status !== "connected") return toast("Link the chat app first to send voice notes.");
  const convo = S.convoId;
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { return toast("Maces needs your microphone. Allow it in your browser's site settings, then try again."); }
  if (vn || convo !== S.convoId || $("msg-input").disabled || $("msg-input").value.trim()) { stream.getTracks().forEach((track) => track.stop()); return; }
  const type = vnPickType();
  const rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 48000 } : undefined);
  const chunks = []; const started = Date.now();
  rec.addEventListener("dataavailable", (e) => { if (e.data.size) chunks.push(e.data); });
  const time = el("span", { class: "vn-rec-t", text: "0:00" });
  const cap = el("span", { class: "vn-rec-cap", text: "/ 1:00" });
  const stop = () => { clearInterval(vn?.tick); stream.getTracks().forEach((t) => t.stop()); };
  const finish = (send) => new Promise((res) => {
    rec.addEventListener("stop", () => res(), { once: true });
    if (rec.state !== "inactive") rec.stop(); else res();
  }).then(async () => {
    stop(); const bar = vn?.bar; vn = null; bar?.remove(); $("composer").classList.remove("recording");
    if (!send) return;
    const blob = new Blob(chunks, { type: rec.mimeType || type || "audio/webm" });
    if (Date.now() - started < 700 || blob.size < 200) return toast("Too short. Hold on a little longer.");
    toast("Sending voice note…");
    try {
      const r = await fetch(`/api/conversations/${convo}/voice`, { method: "POST", headers: { "content-type": (blob.type || "audio/webm").split(";")[0] }, body: blob, credentials: "same-origin" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Could not send that voice note");
      toast("Voice note sent"); if (convo === S.convoId) setTimeout(loadMessages, 1500);
    } catch (e) { toast(errText(e)); }
  });
  const bar = el("div", { class: "vn-rec", role: "group", "aria-label": "Recording a voice note" },
    el("button", { type: "button", class: "vn-rec-x", "aria-label": "Delete recording", onclick: () => finish(false) }, icon("trash", 18)),
    el("span", { class: "vn-dot", "aria-hidden": "true" }), time, cap,
    el("span", { class: "vn-rec-hint", text: "Recording" }),
    el("button", { type: "button", class: "vn-rec-send", "aria-label": "Send voice note", onclick: () => finish(true) }, icon("send", 18)));
  vn = { rec, bar, finish, tick: setInterval(() => {
    const s = Math.floor((Date.now() - started) / 1000);
    time.textContent = `0:${String(Math.min(VN_MAX, s)).padStart(2, "0")}`.replace("0:60", "1:00");
    if (s >= VN_MAX) { clearInterval(vn.tick); if (rec.state === "recording") rec.pause?.(); bar.classList.add("full"); bar.querySelector(".vn-rec-hint").textContent = "1 minute reached"; }
  }, 250) };
  $("composer").classList.add("recording");
  $("composer").querySelector(".cbox").append(bar);
  rec.start(250);
  bar.querySelector(".vn-rec-send").focus();
}
$("btn-mic").addEventListener("click", (ev) => { ev.stopPropagation(); startVoice(); });
document.addEventListener("click", (ev) => { if (!ev.target.closest("#cpop")) $("cpop").hidden = true; });
$("composer").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const input = $("msg-input"); const text = input.value.trim();
  if (!text || !S.convoId) return;
  // Telegram gets a real reply (bots read answers from replies); WhatsApp gets the quote as text.
  const realReply = S.quoteMsg && convoPlatform() === "telegram";
  const body = S.quote && !realReply ? S.quote.split("\n").map((l) => "> " + l).join("\n") + "\n" + text : text;
  input.disabled = true;
  try { await api("POST", `/api/conversations/${S.convoId}/messages`, realReply ? { body, replyTo: S.quoteMsg } : { body }); input.value = ""; syncComposerAction(); clearQuote(); setTimeout(loadMessages, 1500); }
  catch (e) { toast(errText(e)); } finally { input.disabled = !!S.me?.judge || (convoPlatform() === "telegram" ? S.tg : S.wa)?.status !== "connected"; input.focus(); }
});
// Type $ and a name in the composer ("buy $fis") to find a token. Picking one writes $TICKER and its
// contract, so the message shows as a token card here and anyone in WhatsApp or Telegram can copy it.
const tokPick = { box: null, items: [], at: 0, timer: null, q: "" };
function tokQuery() {
  const i = $("msg-input"); const before = i.value.slice(0, i.selectionStart ?? i.value.length);
  const m = before.match(/(^|\s)\$([A-Za-z][A-Za-z0-9]{0,14})$/);
  return m ? { q: m[2], from: before.length - m[2].length - 1 } : null;
}
function closeTokPick() { tokPick.box?.remove(); tokPick.box = null; tokPick.items = []; clearTimeout(tokPick.timer); $("msg-input").removeAttribute("aria-activedescendant"); }
function drawTokPick(results, note) {
  if (!tokPick.box) {
    tokPick.box = el("div", { class: "cpop tok-pop", id: "tok-pop", role: "listbox", "aria-label": "Tokens" });
    document.querySelector("#composer .cbox").append(tokPick.box);
  }
  tokPick.items = results.slice(0, 5); tokPick.at = 0;
  if (!tokPick.items.length) return tokPick.box.replaceChildren(el("p", { class: "muted small tp-note", text: note || "No token found on Solana." }));
  tokPick.box.replaceChildren(...tokPick.items.map((x, n) => el("button", { type: "button", role: "option", id: "tp-" + n, class: "tp-row" + (n === 0 ? " on" : ""), "aria-selected": String(n === 0),
    onmousedown: (ev) => ev.preventDefault(), onclick: () => useTokPick(n) },
    tokenIcon(x), el("span", { class: "grow" }, el("b", {}, x.symbol || "?", x.verified ? verifiedMark(x.verifiedBy) : ""), el("span", { class: "muted small", text: " " + (x.name || "") })),
    num(x.liquidityUsd) < 10000 ? badge("danger", "Low liquidity") : num(x.liquidityUsd) < 50000 ? badge("caution", "Thin pool") : "")));
  $("msg-input").setAttribute("aria-activedescendant", "tp-0");
}
function moveTokPick(d) {
  if (!tokPick.items.length) return;
  tokPick.at = (tokPick.at + d + tokPick.items.length) % tokPick.items.length;
  tokPick.box.querySelectorAll(".tp-row").forEach((b, n) => { b.classList.toggle("on", n === tokPick.at); b.setAttribute("aria-selected", String(n === tokPick.at)); });
  $("msg-input").setAttribute("aria-activedescendant", "tp-" + tokPick.at);
}
function useTokPick(n) {
  const x = tokPick.items[n]; const q = tokQuery(); if (!x || !q) return closeTokPick();
  const i = $("msg-input"); const end = i.selectionStart ?? i.value.length;
  const text = `$${(x.symbol || "").replace(/^\$/, "") || "token"} ${x.address} `;
  i.value = i.value.slice(0, q.from) + text + i.value.slice(end);
  syncComposerAction();
  i.selectionStart = i.selectionEnd = q.from + text.length; i.focus(); closeTokPick();
}
$("msg-input").addEventListener("input", () => {
  const q = tokQuery(); clearTimeout(tokPick.timer);
  if (!q) return closeTokPick();
  if (q.q.length < 2) return drawTokPick([], "Keep typing a token name…");
  tokPick.q = q.q;
  tokPick.timer = setTimeout(async () => {
    try { const r = await api("GET", "/api/market/search?q=" + encodeURIComponent(q.q)); if (tokPick.q === q.q && tokQuery()) drawTokPick(r.results || []); }
    catch (e) { if (tokQuery()) drawTokPick([], errText(e)); }
  }, 300);
});
$("msg-input").addEventListener("keydown", (ev) => {
  if (!tokPick.box) return;
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { if (!tokPick.items.length) return; ev.preventDefault(); moveTokPick(ev.key === "ArrowDown" ? 1 : -1); }
  else if ((ev.key === "Enter" || ev.key === "Tab") && tokPick.items.length) { ev.preventDefault(); ev.stopImmediatePropagation(); useTokPick(tokPick.at); }
  else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); closeTokPick(); }
});
$("msg-input").addEventListener("blur", () => setTimeout(closeTokPick, 150));
$("msg-input").addEventListener("keydown", (ev) => { if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); $("composer").requestSubmit(); } });

// ---- Activity strip (newest member trade, with its risk) ----
async function loadActivity() {
  const id = S.convoId;
  try { const r = await api("GET", `/api/conversations/${id}/activity`); if (id !== S.convoId) return; S.activity = r.activity; } catch { S.activity = []; }
  renderStrip(); renderMarketRow();
}
function renderStrip() {
  if (ovAll()) return renderMyTrades();
  const box = $("risk-strip"); box.textContent = "";
  const a = S.activity[0];
  if (!a) { box.append(el("div", { class: "strip empty" }, el("div", { class: "muted", text: "No trades from members in the last two weeks. New buys and sells show up here with a risk check." }))); return; }
  box.append(withTradesBig(stripCard(a), S.activity));
}
function stripCard(a) {
  const lvl = a.risk.level; const sym = a.token.symbol || short(a.token.address);
  const who = a.isYou ? "You" : a.who || "A member";
  const val = num(a.valueUsd);
  // The token amount only adds something when it isn't about the same as the dollar value.
  const amt = val && Math.abs(num(a.amount) / val - 1) < 0.02 ? null : `${compact(a.amount)} ${sym}`;
  const flagged = !a.major && lvl !== "ok";
  const why = a.major ? "Major coin, no risk check needed"
    : lvl === "ok" ? (a.risk.checked ? `${a.risk.passed} of ${a.risk.checked} checks passed` : "Checks clear") : riskWhy(lvl, a.risk.reasons);
  return el("div", { class: "strip " + (a.major ? "major" : lvl) },
    el("div", { class: "card-top tr-top" }, el("span", { class: "card-k", text: "Latest trade" }), a.major ? null : el("span", { class: "rk-wrap" }, badge(lvl), riskKey())),
    el("div", { class: "tr-main" }, tokenIcon({ ...a.token, symbol: sym }),
      el("div", { class: "tr-t" }, el("h4", { text: `${who} ${a.side} ${sym}` }),
        el("div", { class: "muted small", text: [ago(a.at), amt].filter(Boolean).join(" · ") })),
      el("div", { class: "val", text: usd(a.valueUsd, { whole: val >= 100 }) })),
    el("div", { class: "why" + (a.major ? " muted" : "") , text: why }),
    el("div", { class: "meta" },
      flagged ? el("span", { class: "meta-t" }, "Contract ", el("span", { class: "ca", text: short(a.token.address) }), " · names can be copied, check it") : null,
      el("button", { type: "button", class: "link small meta-go", onclick: () => openMarket(null, a.token.address, null, { network: a.token.network }) }, "Open in Market", icon("out", 12))));
}

// More than one trade: the card opens larger with every recent trade and its risk.
function withTradesBig(card, list) {
  if ((list || []).length > 1) { const k = card.querySelector(".tr-top .card-k"); k.replaceChildren(xTitle(card, "Trades", () => openTradesBig(list), "Latest trade")); }
  return card;
}
function openTradesBig(list) {
  bigCard("xc-trades", "Trades", `${list.length} in the last two weeks · newest first`, (body) => {
    body.append(el("ul", { class: "xt-list", "aria-label": "Recent trades" }, ...list.map((a) => {
      const sym = a.token.symbol || short(a.token.address); const val = num(a.valueUsd);
      const amt = val && Math.abs(num(a.amount) / val - 1) < 0.02 ? null : `${compact(a.amount)} ${sym}`;
      return el("li", {}, el("button", { type: "button", class: "xt-row", onclick: () => { closeBig(); openMarket(null, a.token.address, null, { network: a.token.network }); } },
        tokenIcon({ ...a.token, symbol: sym }),
        el("span", { class: "xt-t" }, el("b", { text: `${a.isYou ? "You" : a.who || "A member"} ${a.side} ${sym}` }),
          el("span", { class: "muted small", text: [ago(a.at), amt].filter(Boolean).join(" · ") })),
        a.major ? el("span", { class: "muted small", text: "Major coin" }) : badge(a.risk.level),
        el("b", { class: "xt-v", text: usd(a.valueUsd, { whole: val >= 100 }) })));
    })));
  }, riskKey());
}

// ---- Market card ----
async function loadSol() {
  try { const r = await api("GET", `/api/market/tokens/${SOL_MINT}`); S.sol = r.token; S.lastFetch = S.lastFetch || r.token.fetchedAt; renderMarketRow(); renderFetched(); } catch { /* shown as — */ }
}
S.riskNow = {}; const riskLoading = new Set();
async function loadRiskNow(x) {
  const coin = typeof x === "string" ? { address: x } : x, address = coinKey(coin);
  if (riskLoading.has(address)) return; riskLoading.add(address);
  try {
    const r = await api("GET", tokenUrl(coin));
    if (r.token?.risk?.level) { S.riskNow[address] = { level: r.token.risk.level, at: r.token.fetchedAt || new Date().toISOString() }; renderMarketRow(); }
  } catch { /* keep the labelled at-call badge */ }
  setTimeout(() => { riskLoading.delete(address); delete S.riskNow[address]; }, 5 * 60_000);
}
function renderMarketRow() {
  if (ovAll()) return renderMyCalls();
  const box = $("market-row"); box.textContent = "";
  // No standalone SOL price here: the card is about what this chat is trading.
  // Every pinned call in this chat, newest first, each with its result, risk and a Quote button.
  const pinned = S.calls.slice(0, 5);
  const call = pinned[0]; const act = S.activity.find((a) => a.token.address !== SOL_MINT);
  const target = call?.token.address || act?.token.address || SOL_MINT;
  // Pin call sits in the card's header row, beside the search. ("Add coins" lives on the Alerts card.)
  $("market-acts").replaceChildren(el("button", { class: "btn primary small", onclick: () => openMarket(null, target, "pin") }, icon("plus", 14), "Pin call"));
  drawCalls(box, S.calls, false, { label: "Pinned calls in this chat", title: "Pinned in this chat", max: 5,
    empty: "No calls pinned in this chat yet. Pin one from Market, or paste a token link in the chat." });
}
// One pinned call row: in a chat it can be quoted or unpinned; in General it says which chat.
function callRow(c, all) {
  if (!S.riskNow[c.token.address]) loadRiskNow(c.token.address);
  const r = num(callResult(c));
  const row = el("div", { class: "mpin x-able", role: "listitem" },
        el("button", { type: "button", class: "mpin-main", title: "See this call", "aria-label": `${callTitle(c)}: see the call and its risk checks`, onclick: () => openCallBig(c, all) },
          tokenIcon(c.token, 34), el("b", {}, callTitle(c)),
          el("span", { class: "mpin-sub", text: `${all ? c.chat?.title || "A chat" : c.caller.isYou ? "You" : c.caller.name || "A member"} · ${ago(c.calledAt)}` }),
          // Entry and expiry share one line, so every row has the same three lines.
          c.priceAtCallUsd != null || c.expiresAt ? el("span", { class: "mpin-meta" },
            c.priceAtCallUsd != null ? el("span", { text: "Entry " + price(c.priceAtCallUsd) }) : "",
            c.expiresAt ? el("span", { class: "mpin-exp" }, icon("clock", 12), el("span", { text: endsIn(c).replace(" · ends", "Ends") })) : "") : "",
          drawdownChip(c),
          c.plan ? el("span", { class: "pl-tag", title: "This call has a trade plan. Tap to see it." }, icon("target", 12), "Plan") : "",
          c.note ? el("span", { class: "mpin-note", text: "“" + c.note + "”" }) : ""),
        sparkSlot(c),
        el("span", { class: "mpin-fig" },
          el("span", { class: "mpin-now", text: c.priceNowUsd != null ? price(c.priceNowUsd) : "—" }),
          // Coloured by the caller's result: a short that rises is a loss, so it shows red.
          el("span", { class: "mpin-pct" + (r == null || r === 0 ? "" : r > 0 ? " win" : " loss") }, since(callResult(c)))),
        pinRisk(c),
        el("span", { class: "mpin-end" },
          el("button", { type: "button", class: "mpin-q mpin-sw", "aria-label": `Swap ${c.token.symbol || "this token"}`, onclick: () => openMarket(null, c.token.address, "swap") }, icon("swap", 15), el("span", { text: "Swap" })),
          all ? el("button", { type: "button", class: "mpin-q", "aria-label": `Open ${c.chat?.title || "the chat"}`, onclick: () => pickChat(c.chat.id) }, icon("out", 15), el("span", { text: "Chat" }))
            : el("button", { type: "button", class: "mpin-q", "aria-label": `Quote ${callTitle(c)} in chat`, onclick: () => quoteCall(c) }, icon("quote", 15), el("span", { text: "Quote" })), all ? "" : unpinBtn(c, "mpin-x")));
  // The whole row opens the call's details (its buttons keep their own jobs).
  row.addEventListener("click", (ev) => { if (!ev.target.closest("button, a")) openCallBig(c, all); });
  return row;
}
// A pinned call, larger: who called it and when, entry vs now, the price since, and every risk check
// with its reason, so a Caution or Danger meter is never a mystery. Floats over the Overview column.
function openCallBig(c, all) {
  const r = num(callResult(c));
  const who = all ? c.chat?.title || "A chat" : c.caller.isYou ? "You" : c.caller.name || "A member";
  const body = bigCard("xc-call", callTitle(c), `${who} · ${ago(c.calledAt)}${c.expiresAt ? " · " + endsIn(c).replace(" · ends", "ends").trim() : ""}`, (b) => {
    const spark = el("span", { class: "mpin-spark xc-spark", "aria-hidden": "true" });
    const k = sparkKey(c); if (S.spark[k]?.closes) drawSpark(spark, S.spark[k].closes);
    b.append(
      el("div", { class: "xc-figs" },
        el("div", {}, el("small", { text: "Entry" }), el("b", { text: c.priceAtCallUsd != null ? price(c.priceAtCallUsd) : "—" })),
        el("div", {}, el("small", { text: "Now" }), el("b", { text: c.priceNowUsd != null ? price(c.priceNowUsd) : "—" })),
        el("div", {}, el("small", { text: "Result" }), el("b", { class: "mpin-pct" + (r == null || r === 0 ? "" : r > 0 ? " win" : " loss") }, since(callResult(c))))),
      spark,
      c.note ? el("p", { class: "xc-note", text: "“" + c.note + "”" }) : "",
      c.plan ? planChoice(c) : "",
      el("div", { class: "xc-risk-h" }, el("h3", { text: "Risk checks" }), el("span", { class: "rk-wrap" }, el("span", { class: "xc-lvl" }), riskKey())),
      el("div", { class: "xc-checks" }, el("p", { class: "muted small", text: "Checking…" })),
      el("div", { class: "xc-acts" },
        el("button", { type: "button", class: "btn primary small", onclick: () => { closeBig(); openMarket(null, c.token.address); } }, "Open in Market", icon("out", 13)),
        el("button", { type: "button", class: "btn small", onclick: () => { closeBig(); openMarket(null, c.token.address, "swap"); } }, icon("swap", 14), "Swap"),
        all ? "" : el("button", { type: "button", class: "btn small", onclick: () => { closeBig(); quoteCall(c); } }, icon("quote", 14), "Quote")));
  });
  headCoin(body, tokenIcon(c.token, 32));
  // Fresh checks for this token; the call's own risk "at call" stays as the fallback.
  api("GET", `/api/market/tokens/${c.token.address}`).then(({ token: tk }) => {
    if (!body.isConnected) return;
    const lvl = tk.risk?.level || "not_checked";
    body.querySelector(".xc-lvl").replaceChildren(badge(lvl), el("b", { class: "lvl-" + lvl, text: " " + (LEVEL[lvl] || lvl) }));
    const list = body.querySelector(".xc-checks"); list.textContent = "";
    riskRows(list, tk);
  }).catch(() => {
    if (!body.isConnected) return;
    const lvl = c.riskAtCall?.level || "not_checked";
    body.querySelector(".xc-lvl").replaceChildren(badge(lvl), el("b", { text: ` ${LEVEL[lvl] || lvl} at call` }));
    body.querySelector(".xc-checks").replaceChildren(el("p", { class: "muted small", text: riskWhy(lvl, c.riskAtCall?.reasons || []) }));
  });
}
let qTimer = null;
$("market-q").addEventListener("input", (ev) => { clearTimeout(qTimer); const q = ev.target.value.trim(); if (q.length >= 2) qTimer = setTimeout(() => openMarket(q), 400); });
$("market-q").addEventListener("keydown", (ev) => { if (ev.key === "Enter") { clearTimeout(qTimer); openMarket(ev.target.value.trim()); } });

// ---- Calls ----
async function loadCalls() {
  const id = S.convoId;
  try { const r = await api("GET", `/api/conversations/${id}/calls`); if (id !== S.convoId) return; S.calls = r.calls; } catch { S.calls = []; }
  renderCalls(); renderMarketRow();
}
// ---- Sparklines on pinned calls: the price from the call to now, plain up or down ----
// The line follows the price alone; the result colour (win or loss) lives on the percentage.
S.spark = {};
function sparkKey(c) { return c.token.address + "|" + c.calledAt; }
function sparkSlot(c) {
  const k = sparkKey(c); const slot = el("span", { class: "mpin-spark", "data-k": k, "aria-hidden": "true" });
  const hit = S.spark[k];
  if (hit?.closes) drawSpark(slot, hit.closes);
  if (!hit || Date.now() - hit.at > 5 * 60_000) loadSpark(c);
  return slot;
}
async function loadSpark(c) {
  const k = sparkKey(c); const hit = S.spark[k];
  if (hit?.loading) return;
  S.spark[k] = { ...(hit || {}), loading: true, at: hit?.at || 0 };
  let closes = hit?.closes || [];
  try { closes = (await api("GET", `/api/market/tokens/${c.token.address}/spark?since=${encodeURIComponent(c.calledAt)}`)).closes; } catch { /* keep the old line, or none */ }
  S.spark[k] = { closes, at: Date.now() };
  document.querySelectorAll(".mpin-spark").forEach((s) => { if (s.dataset.k === k) drawSpark(s, closes); });
}
function drawSpark(slot, closes) {
  slot.textContent = "";
  if (!closes || closes.length < 2) return;
  const W = 64, H = 24, P = 2;
  const hi = Math.max(...closes), lo = Math.min(...closes), span = hi - lo || hi || 1;
  const pts = closes.map((v, i) => [(i / (closes.length - 1)) * W, P + (H - 2 * P) * (1 - (v - lo) / span)]);
  const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  const up = closes[closes.length - 1] >= closes[0];
  slot.classList.toggle("up", up); slot.classList.toggle("down", !up);
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", height: "100%", preserveAspectRatio: "none" });
  svg.append(svgEl("path", { d: `${line} L${W} ${H} L0 ${H} Z`, class: "sp-area" }), svgEl("path", { d: line, class: "sp-line" }));
  slot.append(svg);
}
// "ends in 2d" for a call with an expiry the caller chose.
function endsIn(c) {
  if (!c.expiresAt) return "";
  const s = Math.max(0, (new Date(c.expiresAt) - Date.now()) / 1000);
  return " · ends in " + (s < 3600 ? Math.max(1, Math.round(s / 60)) + " min" : s < 86400 ? Math.round(s / 3600) + "h" : Math.round(s / 86400) + "d");
}
// Your own call only. First tap arms, second tap unpins; nothing is sent to WhatsApp.
function unpinBtn(c, cls = "link small") {
  if (!c.caller.isYou || !c.id) return "";
  const b = el("button", { type: "button", class: cls + " unpin", "aria-label": `Unpin ${callTitle(c)}`, onclick: async (ev) => {
    ev.stopPropagation();
    if (b.dataset.armed !== "1") {
      b.dataset.armed = "1"; const old = b.innerHTML; b.textContent = "Tap again to unpin";
      setTimeout(() => { if (b.isConnected && b.dataset.armed === "1") { b.dataset.armed = ""; b.innerHTML = old; } }, 3000);
      return;
    }
    b.disabled = true;
    try { await api("DELETE", `/api/conversations/${S.convoId}/calls/${c.id}`); toast(`${callTitle(c)} unpinned. Only removed from Maces, nothing sent to WhatsApp.`); loadCalls(); }
    catch (e) { toast(errText(e)); b.disabled = false; }
  } }, icon("pin-off", 14), el("span", { text: "Unpin" }));
  return b;
}
// Unpin all your own calls in one chat (id) or everywhere (null). First tap arms, second tap acts.
function unpinAllBtn(convoId, label) {
  const b = el("button", { type: "button", class: "btn small", text: label, onclick: async () => {
    if (b.dataset.armed !== "1") {
      b.dataset.armed = "1"; b.textContent = "Tap again to confirm";
      setTimeout(() => { if (b.isConnected && b.dataset.armed === "1") { b.dataset.armed = ""; b.textContent = label; } }, 3000);
      return;
    }
    b.disabled = true;
    try {
      const r = await api("POST", "/api/calls/unpin-mine", { conversationId: convoId });
      toast(r.unpinned ? `Unpinned ${r.unpinned} call${r.unpinned === 1 ? "" : "s"}. Nothing was sent to WhatsApp.` : "You have no pinned calls" + (convoId ? " here." : "."));
      b.dataset.armed = ""; b.textContent = label; b.disabled = false; if (S.convoId) loadCalls();
    } catch (e) { toast(errText(e)); b.disabled = false; }
  } });
  return b;
}
// A call's result always says what it is measured against.
function since(r) { return el("span", { class: "since" }, pctEl(r, ""), r != null ? el("span", { class: "since-l", text: " since call" }) : ""); }
function callTitle(c) { return (c.direction ? dirLabel(c.direction) + " " : "") + (c.token.symbol || short(c.token.address)); }
// Short and Sell calls win when the price falls.
const bearish = (d) => d === "short" || d === "sell";
function callResult(c) {
  // A short or a sell gains when the price falls.
  if (c.changeSinceCallPct == null) return null;
  return bearish(c.direction) ? String(-Number(c.changeSinceCallPct)) : c.changeSinceCallPct;
}
// ---- Quoting a pinned call in the chat ----
// The quote goes out as WhatsApp quote text ("> 📌 Long SOL · ..."), so friends on WhatsApp
// see it too. In Maces a quote that names a pinned call opens that call's token.
function quoteLine(c) {
  const by = c.caller.isYou ? "me" : c.caller.name || "a member";
  return `📌 ${callTitle(c)} · pinned by ${by}` + (c.priceAtCallUsd != null ? ` at ${price(c.priceAtCallUsd)}` : "");
}
function quoteCall(c) { setQuote(quoteLine(c)); }
// Anything quoted (a call, a portfolio, a message) waits above the box as the WhatsApp quote line.
function setQuote(line) {
  S.quote = line;
  const chip = $("quote-chip"); chip.hidden = false;
  chip.replaceChildren(el("span", { class: "qc in-chip" }, ...quoteCard({ ...parseQuote(line), address: null })), el("button", { type: "button", class: "x", "aria-label": "Remove quote", onclick: clearQuote }, icon("x", 16)));
  if (phone.matches) setMView("chat");
  $("msg-input").focus();
}
function clearQuote() { S.quote = null; S.quoteMsg = null; $("quote-chip").hidden = true; }
function callFromQuote(q) { return S.calls.find((c) => q.startsWith(`📌 ${callTitle(c)} `)); }

// ---- Phone: pinned calls hang above the chat; swipe up for the next one ----
let pinIdx = 0;
let pinBusy = false;
// Drawn icons (Lucide, 2px stroke), matching the chat bar's icons. Never text glyphs.
const ICONS = {
  arrows: ["M4 8h16", "m16 4 4 4-4 4", "M20 16H4", "m8 12-4 4 4 4"],
  target: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M12 12h.01"],
  star: ["M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"],
  // Chat apps, drawn as 2px line marks: WhatsApp's bubble with a handset, Telegram's paper plane.
  wa: ["M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21", "M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1"],
  tg: ["M21.5 4.5 2.8 11.4c-.7.3-.7 1.3 0 1.6l4.7 1.7 1.8 5.4c.2.6 1 .8 1.5.3l2.7-2.6 4.6 3.4c.6.4 1.4.1 1.5-.6l3-14.9c.2-.8-.6-1.5-1.1-1.2z", "m7.5 14.7 9.7-6.4-6.9 7.4"],
  refresh: ["M20 11a8 8 0 1 0-2 6", "M20 4v7h-7"],
  chev: ["M6 9l6 6 6-6"], eye: ["M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"], updown: ["m7 15 5 5 5-5", "m7 9 5-5 5 5"], flip: ["M8 20V4", "m4 8 4-4 4 4", "M16 4v16", "m12 16 4 4 4-4"],
  user: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4.5 20a7.5 7.5 0 0 1 15 0"],
  users: ["M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M2.5 20a6.5 6.5 0 0 1 13 0", "M16 4.3a3.5 3.5 0 0 1 0 6.4", "M18 14.2a6.5 6.5 0 0 1 3.5 5.8"],
  layout: ["M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z", "M9.5 5v14", "M14.5 5v14"],
  pause: ["M9 5v14", "M15 5v14"], play: ["M7 4.5v15l12-7.5z"], mic: ["M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z", "M5 11a7 7 0 0 0 14 0", "M12 18v3"], send: ["M3.5 3 20.5 11.5 3.5 20 6 11.5z", "M6 11.5h14"],
  whatsapp: ["M3.5 20.5l1.3-4.2A8.5 8.5 0 1 1 8 19.3z", "M9 8.8c0 3.3 2.9 6.2 6.2 6.2l1.1-1.6-2-1-1 .8a4.6 4.6 0 0 1-2.4-2.4l.8-1-1-2z"],
  // Theme icons: beach for Blue Hour, cocktail for Pistachio, night for After Hours.
  beach: ["M3.5 12a8.5 8.5 0 0 1 17 0z", "M12 12v6", "M12 3.5V2", "M3 21c1.5 0 1.5-1.2 3-1.2s1.5 1.2 3 1.2 1.5-1.2 3-1.2 1.5 1.2 3 1.2 1.5-1.2 3-1.2 1.5 1.2 3 1.2"],
  cocktail: ["M4 4h16l-8 9z", "M12 13v7", "M8 20h8", "M15 2l-2.5 5", "M7 7.5h10"],
  night: ["M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z", "M17 3v3", "M15.5 4.5h3"],
  dots: ["M13 6a1 1 0 1 1-2 0 1 1 0 0 1 2 0z", "M13 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0z", "M13 18a1 1 0 1 1-2 0 1 1 0 0 1 2 0z"],
  search: ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "m20 20-4.2-4.2"],
  share: ["M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7", "m16 6-4-4-4 4", "M12 2v13"],
  copy: ["M8 8h11a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1z", "M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"],
  pin: ["M12 17v5", "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"],
  quote: ["M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z", "M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"],
  lever: ["M3 17l6-6 4 4 8-8", "M15 7h6v6"],
  coin: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 16.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9z"],
  odds: ["M4 20V11", "M10 20V4", "M16 20v-7", "M21 20H3"],
  nft: ["M4 5.500h16v13H4z", "M4 15.500l4.500-4.500 4 4 2.500-2.500 5 5", "M15.500 9.500h.01"],
  up: ["m18 15-6-6-6 6"], x: ["M18 6 6 18", "m6 6 12 12"], plus: ["M12 5v14", "M5 12h14"], check: ["M20 6 9 17l-5-5"],
  out: ["M7 17 17 7", "M7 7h10v10"], eyeoff: ["M3 3l18 18", "M10 5.200A9.500 9.500 0 0 1 21.500 12a14 14 0 0 1-2.500 3.300", "M6.500 6.700A14 14 0 0 0 2.500 12 10 10 0 0 0 15 18.300"], phone: ["M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z", "M11 18h2"], more: ["M12 4.5a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z", "M12 10.8a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z", "M12 17.1a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z"],
  link: ["M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7", "M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"], scan: ["M3 7V5a2 2 0 0 1 2-2h2", "M17 3h2a2 2 0 0 1 2 2v2", "M21 17v2a2 2 0 0 1-2 2h-2", "M7 21H5a2 2 0 0 1-2-2v-2", "M7 12h10"],
  key: ["M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"], wallet: ["M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a1 1 0 0 1 1 1v3", "M3 5v14a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1v-3", "M21 11h-4a2 2 0 0 0 0 4h4z"], back: ["m15 18-6-6 6-6"], calendar: ["M8 2v4", "M16 2v4", "M3 10h18", "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"], filter: ["M3 5h18", "M6 12h12", "M10 19h4"], smile: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z", "M8 14s1.5 2 4 2 4-2 4-2", "M9 9h.01", "M15 9h.01"], reply: ["M9 17 4 12l5-5", "M20 18v-2a4 4 0 0 0-4-4H4"], trash: ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"], fwd: ["m15 17 5-5-5-5", "M4 18v-2a4 4 0 0 1 4-4h12"],
  card: ["M3 7.5A2.5 2.5 0 0 1 5.5 5h13A2.5 2.5 0 0 1 21 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z", "M3 10h18", "M7 15h3"],
  coin: ["M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0", "M14.6 9.4A2.6 2.2 0 0 0 12 8c-1.4 0-2.6.8-2.6 2s1.2 1.6 2.6 2 2.6.8 2.6 2-1.2 2-2.6 2a2.6 2.2 0 0 1-2.6-1.4", "M12 6.2V8", "M12 16v1.8"], swap: ["m16 3 4 4-4 4", "M20 7H4", "m8 21-4-4 4-4", "M4 17h16"], warn: ["M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z", "M12 9v4", "M12 17h.01"], "pin-off": ["M12 17v5", "M15 9.34V6h1a2 2 0 0 0 0-4H7.89", "m2 2 20 20", "M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"], bell: ["M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.9 1.9 0 0 0 3.4 0"], info: ["M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0", "M12 16v-4", "M12 8h.01"], expand: ["M15 3h6v6", "M9 21H3v-6", "m21 3-7 7", "m3 21 7-7"],
  "bell-off": ["M8.7 3A6 6 0 0 1 18 8a21 21 0 0 0 .6 5", "M17 17H3s3-2 3-9a4.7 4.7 0 0 1 .3-2", "M10.3 21a1.9 1.9 0 0 0 3.4 0", "m2 2 20 20"],
  note: ["M12 20h9", "M16.4 3.6a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"], lock: ["M5 11h14v10H5z", "M8 11V7a4 4 0 0 1 8 0v4"], clock: ["M12 6v6l4 2", "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z"], "tri-up": ["M12 6l7 12H5z"], "tri-down": ["M12 18 5 6h14z"], chart: ["M3 3v18h18", "M18 17V9", "M13 17V5", "M8 17v-3"],
};
// Swap: two green arrows chasing each other, the same mark everywhere a token swap starts.
const SWAP_ARROW = "M5.2 14.7C3.4 11.3 3.9 7.6 7.4 5.6 8.8 4.6 10.4 4 12.1 3.7V2.9c0-.7.4-.9 1-.6l5.8 2.6c.8.4.8 1 0 1.4l-5.8 2.7c-.6.3-1 .1-1-.6v-1.1C9.6 7.5 7.5 8.4 6.2 10 5.3 11.2 5 12.9 5.2 14.7z";
const SWAP_SHADE = "M5.2 14.7C5 12.9 5.3 11.2 6.2 10l1.1-1.1C5.7 10 4.6 11.4 4.2 12.5c.2.8.5 1.5 1 2.2z";
function swapIcon(size) {
  const s = svgEl("svg", { viewBox: "0 0 24 24", width: size, height: size, class: "swap-ic", "aria-hidden": "true" });
  for (const r of [0, 180]) {
    const g = svgEl("g", r ? { transform: "rotate(180 12 12)" } : {});
    g.append(svgEl("path", { class: "swap-a", d: SWAP_ARROW }), svgEl("path", { class: "swap-s", d: SWAP_SHADE }));
    s.append(g);
  }
  return s;
}
function icon(name, size = 18) {
  if (name === "swap") return swapIcon(size);
  const s = svgEl("svg", { viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" });
  if (name.startsWith("tri-")) { s.setAttribute("fill", "currentColor"); s.setAttribute("stroke-width", "1"); }
  for (const d of ICONS[name]) s.append(svgEl("path", { d }));
  return s;
}

// ---- Phone: pinned calls as a stack of cards above the chat ----
// Each card is its own element and moves on its own: swipe the top one up and it flies off
// while the ones behind step forward one by one. Tap a card for its actions. The stack can be
// folded into a small "pinned" pill.
const PIN_EASE = "cubic-bezier(.22,.9,.3,1)";
/** What the phone's card stack holds: the newest pins of every kind. */
const pinSet = () => [...(enabledChain("solana") ? S.calls.slice(0, 5) : []), ...pinnedPreds(false).slice(0, 5).map((p) => ({ pred: p, calledAt: p.at, caller: {} })), ...pinnedNfts(false).slice(0, 5).map((c) => ({ nft: c, calledAt: c.at, caller: {} }))].sort((a, b) => Date.parse(b.calledAt) - Date.parse(a.calledAt)).slice(0, 5);
const pinKey = (c) => (c.pred ? "p" + c.pred.id : c.nft ? "n" + c.nft.id : "c" + c.id);
function pinOrder() { const calls = pinSet(); const n = calls.length; return calls.map((_, i) => calls[(pinIdx + i) % n]); }
// Current risk when we have a fresh check, else the risk frozen at the call, said as such.
function pinRisk(c) {
  const now = S.riskNow?.[c.token.address];
  const level = now ? now.level : c.riskAtCall.level;
  const why = now ? `${LEVEL[level] || level} now` : `${LEVEL[level] || level} at call · ${riskWhy(level, c.riskAtCall.reasons)}`;
  // Risk frozen at the call reads differently from a fresh check: hollow bars and "at call" on screen,
  // not only in a tooltip that phones never show.
  const b = badge(level); b.classList.add("pc-risk"); if (!now) b.classList.add("at");
  b.title = why; b.setAttribute("aria-label", "Risk: " + why);
  return b;
}
function pinCard(c, slot, total) {
  const n = pinSet().findIndex((x) => pinKey(x) === pinKey(c)) + 1;
  const dots = () => total > 1 ? el("button", { type: "button", class: "pb-n", "aria-label": `Call ${n} of ${total}, show next`, onpointerdown: (ev) => ev.stopPropagation(), onclick: (ev) => { ev.stopPropagation(); if (!cardSwiped(card)) nextPin(); } },
    ...Array.from({ length: total }, (_, i) => el("i", { class: i === n - 1 ? "on" : null }))) : "";
  if (c.nft) {
    const x = c.nft;
    var card = el("div", { class: "pc", "data-slot": String(slot), "data-call": "" }, el("div", { class: "pc-row" },
      el("button", { type: "button", class: "grow pc-open", "aria-label": `${x.name}: see the collection`, onclick: (ev) => { ev.stopPropagation(); if (!cardSwiped(card)) openNft(x, { chat: x.chat }); } },
        el("span", { class: "cpic nf-pin" }, nfPic(x, 34)), el("span", { class: "pc-t" }, el("b", {}, x.name, nfOk(x))),
        el("span", { class: "pb-sub" }, el("span", { class: "pc-res pc-nft " + nfTone(x.pct), text: x.pct == null ? "No floor now" : `${nfPct(x.pct)} floor` }), el("span", { text: ` · ${ago(x.at)} · ${x.who}` })),
        el("span", { class: "pb-sub pb-meta" }, el("span", { text: `Floor ${nfC(x.floor, x.coin)}, was ${nfAmt(x.calledAt)}` }))),
      dots(), el("button", { type: "button", class: "pb-quote", "aria-label": "Quote this call in chat", onclick: (ev) => { ev.stopPropagation(); if (!cardSwiped(card)) quoteNft(x); } }, icon("quote", 17))));
    return card;
  }
  if (c.pred) {
    const p = c.pred;
    var card = el("div", { class: "pc", "data-slot": String(slot), "data-call": "" }, el("div", { class: "pc-row" },
      el("button", { type: "button", class: "grow pc-open", "aria-label": `${p.question}: see the prediction`, onclick: (ev) => { ev.stopPropagation(); if (!cardSwiped(card)) openPrediction(p.id); } },
        el("span", { class: "pin-pm cpic" }, pmLogo(34)), el("span", { class: "pc-t" }, el("b", { text: p.question })),
        el("span", { class: "pb-sub" }, el("span", { class: "pc-res" + predTone(p), text: p.result != null ? predMoved(p) : `${odd(p.now)} now` }), el("span", { text: ` · ${ago(p.at)} · ${p.who}` })),
        el("span", { class: "pb-sub pb-meta" }, el("span", { text: `Said ${pmShort(pmSaid(p), 14)} at ${odd(p.odds)}` }), p.result == null ? el("span", { class: "pb-exp" }, icon("clock", 11), `Ends ${pmDay(p.ends)}`) : "")),
      dots(), el("button", { type: "button", class: "pb-quote", "aria-label": "Quote this prediction in chat", onclick: (ev) => { ev.stopPropagation(); if (!cardSwiped(card)) quotePred(p); } }, icon("quote", 17))));
    return card;
  }
  const r = callResult(c);
  var card = el("div", { class: "pc", "data-slot": String(slot), "data-call": String(c.id ?? "") },
    el("div", { class: "pc-row" },
      // Tapping the call opens that token in Market: price, chart, risk.
      el("button", { type: "button", class: "grow pc-open", "aria-label": `${callTitle(c)}, open in Market`, onclick: (ev) => { ev.stopPropagation(); if (!cardSwiped(card)) openMarket(null, c.token.address); } },
        tokenIcon(c.token, 34), el("span", { class: "pc-t" }, el("b", {}, callTitle(c)), pinRisk(c)),
        el("span", { class: "pb-sub" }, r != null ? el("span", { class: "pc-res" + (Number(r) > 0 ? " win" : Number(r) < 0 ? " loss" : "") }, since(r)) : "",
          el("span", { text: `${r != null ? " · " : ""}${ago(c.calledAt)} · ${c.caller.isYou ? "You" : c.caller.name || "A member"}` })),
        c.priceAtCallUsd != null || c.expiresAt ? el("span", { class: "pb-sub pb-meta" },
          c.priceAtCallUsd != null ? el("span", { text: "Entry " + price(c.priceAtCallUsd) }) : "",
          c.expiresAt ? el("span", { class: "pb-exp" }, icon("clock", 11), endsIn(c).replace(" · ends", "Ends")) : "") : "",
        c.note ? el("span", { class: "pb-note", text: "“" + c.note + "”" }) : ""),
      dots(),
      el("button", { type: "button", class: "pb-quote pb-swap", "aria-label": `Swap ${c.token.symbol || "this token"}`, onclick: (ev) => { ev.stopPropagation(); if (!cardSwiped(card)) openMarket(null, c.token.address, "swap"); } }, icon("swap", 17)),
      el("button", { type: "button", class: "pb-quote", "aria-label": `Quote ${callTitle(c)} in chat`, onclick: (ev) => { ev.stopPropagation(); if (!cardSwiped(card)) quoteCall(c); } }, icon("quote", 17))));
  return card;
}
// Swipe left on your own call to show Unpin behind it.
const SWIPE_W = 92;
function cardSwiped(card) {
  if (!card.classList.contains("swiped")) return false;
  closeSwipe(card); return true;
}
function closeSwipe(card) {
  card.classList.remove("swiped"); card.style.transition = `transform .3s ${PIN_EASE}`; card.style.transform = "";
  card.parentElement?.classList.remove("swiping");
}
function showFoldedToast() {
  toast("Pinned calls folded", { label: "Show", onClick: () => setPinsHidden(false) });
  const marker = icon("pin", 16);
  marker.classList.add("folded-pin");
  $("toast").prepend(marker);
}
function setPinsHidden(h) { localStorage.setItem("maces.pinsHidden", h ? "1" : "0"); renderPinBar(); }
function renderPinBar() {
  const bar = $("pin-bar"); const order = pinOrder();
  if (!order.length) { bar.hidden = true; return; }
  bar.hidden = false; pinBusy = false;
  if (localStorage.getItem("maces.pinsHidden") === "1") {
    bar.replaceChildren(el("button", { type: "button", class: "pin-pill", "aria-label": "Show pinned calls", onclick: () => setPinsHidden(false) }, icon("pin", 15), el("b", { text: `${order.length} pinned` }), el("span", { text: " · Show" })));
    return;
  }
  const stack = el("div", { class: "pin-stack" + (order.length > 1 ? " multi" : "") });
  order.slice(0, 3).forEach((c, i) => stack.append(pinCard(c, i, order.length)));
  const top = order[0];
  if (top.caller.isYou && top.id) stack.append(el("button", { type: "button", class: "pc-under", "aria-label": `Unpin ${callTitle(top)}`, onclick: async (ev) => {
    const b = ev.currentTarget; b.disabled = true;
    try { await api("DELETE", `/api/conversations/${S.convoId}/calls/${top.id}`); toast(`${callTitle(top)} unpinned. Only removed from Maces, nothing sent to WhatsApp.`); loadCalls(); }
    catch (e) { toast(errText(e)); b.disabled = false; }
  } }, icon("pin-off", 18), el("span", { text: "Unpin" })));
  bar.replaceChildren(stack);
  sizeStack(stack);
  // Re-measure when the card's size changes (it is hidden on the Overview tab, fonts load late).
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => sizeStack(stack)).observe(stack.firstElementChild);
  wireTop(stack);
}
// The stack is as tall as its top card (a note adds a line), plus the peek of the cards behind.
function sizeStack(stack) {
  const top = stack.querySelector('.pc[data-slot="0"]'); if (!top) return;
  top.style.height = ""; const h = top.offsetHeight;
  for (const c of stack.querySelectorAll(".pc")) if (c !== top) c.style.height = h + "px";
  stack.style.height = h + (stack.classList.contains("multi") ? 12 : 0) + "px";
  const u = stack.querySelector(".pc-under"); if (u) u.style.height = h + "px";
}
function toggleCard(card, open = !card.classList.contains("open")) {
  card.classList.toggle("open", open);
  card.parentElement?.classList.toggle("open", open);
}
function nextPin() {
  const stack = $("pin-bar").querySelector(".pin-stack"); const order = pinOrder();
  if (!stack || pinBusy || order.length < 2) return; pinBusy = true;
  const cards = [...stack.children]; const top = cards[0];
  toggleCard(top, false);
  top.style.transition = `transform .34s ${PIN_EASE}, opacity .26s ease`;
  top.classList.add("gone"); top.style.transform = "";
  // The cards behind each step forward, one after another.
  cards.slice(1).forEach((c, i) => { c.style.transitionDelay = `${40 + i * 45}ms`; c.dataset.slot = String(i); });
  // A card joins at the back so the stack keeps its depth.
  const n = order.length, entering = n <= 3 ? order[0] : order[3];
  const back = pinCard(entering, 3, n); back.style.transitionDelay = "120ms"; back.style.height = top.offsetHeight + "px"; stack.append(back);
  if (cards[1]) cards[1].style.height = "";
  void back.offsetHeight; back.dataset.slot = String(Math.min(n, 3) - 1);
  setTimeout(() => {
    top.remove(); pinIdx++;
    for (const c of stack.children) c.style.transitionDelay = "";
    // Counters follow the new order.
    renderPinBar();
  }, 420);
}
function wireTop(stack) {
  const top = stack.firstElementChild; if (!top) return;
  const canUnpin = !!stack.querySelector(".pc-under");
  let x0 = null, y0 = null, dx = 0, dy = 0, rawY = 0, axis = null, base = 0;
  top.addEventListener("touchstart", (ev) => {
    if (pinBusy) return;
    x0 = ev.touches[0].clientX; y0 = ev.touches[0].clientY; dx = dy = rawY = 0; axis = null;
    base = top.classList.contains("swiped") ? -SWIPE_W : 0; top.style.transition = "none";
  }, { passive: true });
  top.addEventListener("touchmove", (ev) => {
    if (y0 == null) return;
    const mx = ev.touches[0].clientX - x0, my = ev.touches[0].clientY - y0;
    if (!axis && Math.hypot(mx, my) > 8) axis = Math.abs(mx) > Math.abs(my) ? "x" : "y";
    if (axis === "x") {
      // Your own call slides to show Unpin; anyone else's call only gives a little.
      let x = base + mx;
      if (!canUnpin) x = Math.max(-18, Math.min(0, x * 0.15));
      else if (x < -SWIPE_W) x = -SWIPE_W + (x + SWIPE_W) * 0.25;
      dx = Math.min(0, x);
      if (canUnpin) stack.classList.add("swiping");
      top.style.transform = `translateX(${dx}px)`;
    } else if (axis === "y" && base === 0) {
      // Up shows the next call; down folds the stack away (with some weight, so it feels deliberate).
      rawY = my; dy = my < 0 ? my : Math.min(my * 0.45, 40);
      top.style.transform = dy < 0 ? `translateY(${dy}px)` : `translateY(${dy}px) scale(${1 - dy / 600})`;
      top.style.opacity = String(Math.max(0.3, 1 - Math.abs(dy) / 130));
    }
  }, { passive: true });
  const end = () => {
    if (y0 == null) return; y0 = null;
    if (axis === "x") {
      top.style.transition = `transform .3s ${PIN_EASE}`;
      if (canUnpin && dx < -SWIPE_W / 2) { top.classList.add("swiped"); top.style.transform = `translateX(${-SWIPE_W}px)`; }
      else closeSwipe(top);
      return;
    }
    if (axis === "y" && dy < -28 && pinOrder().length > 1) { top.style.opacity = ""; nextPin(); return; }
    if (axis === "y" && rawY > 56) {
      stack.style.transition = `opacity .2s ease, transform .24s ${PIN_EASE}`; stack.style.opacity = "0"; stack.style.transform = "translateY(10px) scale(.96)";
      setTimeout(() => { setPinsHidden(true); showFoldedToast(); }, 200);
      return;
    }
    top.style.transition = `transform .34s ${PIN_EASE}, opacity .2s ease`;
    top.style.transform = top.classList.contains("swiped") ? `translateX(${-SWIPE_W}px)` : ""; top.style.opacity = "";
  };
  top.addEventListener("touchend", end); top.addEventListener("touchcancel", end);
  top.addEventListener("click", () => { if (top.classList.contains("swiped")) closeSwipe(top); });
}

// Arrows and the list pick which call is shown large; the name opens it in Market.
S.callSel = 0; S.alertSel = 0;
function cardNav(i, n, label, go) {
  if (n < 2) return "";
  return el("span", { class: "cnav" },
    el("button", { type: "button", class: "cnav-b", "aria-label": `Previous ${label}`, onclick: () => go((i - 1 + n) % n) }, icon("up", 15)),
    el("span", { class: "cnav-n", text: `${i + 1} of ${n}` }),
    el("button", { type: "button", class: "cnav-b next", "aria-label": `Next ${label}`, onclick: () => go((i + 1) % n) }, icon("up", 15)));
}
function cardKeys(box, n, go, cur) {
  box.tabIndex = -1;
  box.onkeydown = (ev) => {
    if (ev.target.closest("input,select,textarea")) return;
    if (ev.key === "ArrowRight" || ev.key === "ArrowDown") { ev.preventDefault(); go((cur() + 1) % n); }
    if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") { ev.preventDefault(); go((cur() - 1 + n) % n); }
  };
}
function drawdownChip(c) {
  return c.drawdownAlertedAt ? el("span", { class: "dd-chip", title: `Down 70% or more · caller alerted ${ago(c.drawdownAlertedAt)}` }, icon("warn", 12), "Down 70%+") : "";
}
function renderCalls() {
  renderPinBar();
  loadBoard();
}
const SCORE_NOTE = "Calls on every chain count together, scored the same way. Live calls count at today's price, ended ones at the price when they were unpinned. Short and Sell calls win when the price falls.";
// ---- Cards that open larger: tap a card's empty space (or its expand button) for more detail ----
function expandable(box, label, open) {
  box.classList.toggle("x-able", !!open);
  box.onclick = open ? (ev) => { if (ev.target.closest("button, a, input, select, textarea, label, .ci-menu")) return; open(); } : null;
}
// The card's title doubles as its "open larger" button, with a small arrow, so no extra icon crowds the header.
function xTitle(box, label, open, text) {
  expandable(box, label, open);
  return open ? el("button", { type: "button", class: "x-title", "aria-label": `${label}: open larger`, onclick: open }, text, icon("chev", 14)) : text;
}
// Desktop: the larger card floats over the Overview column only, so the chat beside it stays as it is.
// Phones: it slides up as a sheet over the screen.
let bigLayer = null;
let bigGone = null; // the card that just closed, in case another takes its place
function closeBig() {
  if (bigLayer) { const { layer, opener, onKey, onSize } = bigLayer; bigLayer = null; bigGone = { layer, at: performance.now() };
    layer.querySelector(".xcard")?.animate?.([{ transform: "none" }, { transform: "scale(.975)" }], { duration: 170, easing: "ease-out", fill: "forwards" }); leave(layer, [{ opacity: 1 }, { opacity: 0 }]); removeEventListener("keydown", onKey, true); removeEventListener("resize", onSize); opener?.focus?.(); return; }
  closeModal();
}
function bigCard(cls, title, sub, fill, action) {
  document.querySelector(".rk-pop")?.remove();
  if (bigLayer) closeBig();
  const body = el("div", { class: "xc-body" });
  const card = el("div", { class: "card xcard " + cls, role: "dialog", "aria-modal": "false", "aria-label": title },
    el("div", { class: "xc-top" }, el("div", {}, el("h2", { text: title }), sub ? el("p", { class: "muted small", text: sub }) : null),
      el("span", { class: "card-acts" }, action || null, el("button", { type: "button", class: "x-close", "aria-label": "Close", onclick: closeBig }, icon("x", 18)))), body);
  fill(body);
  const panel = $("data-panel"); const r = panel?.getBoundingClientRect();
  if (innerWidth > 640 && r && r.width > 0) {
    const swap = bigGone && performance.now() - bigGone.at < 60; if (swap) bigGone.layer.remove();
    const layer = el("div", { class: "xc-layer" + (swap ? " swap" : "") }, el("div", { class: "xc-scrim", onclick: closeBig }), card);
    if (TERM.open) layer.classList.add("full");
    const place = () => { const q = TERM.open ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : panel.getBoundingClientRect(); Object.assign(layer.style, { left: q.left + "px", top: q.top + "px", width: q.width + "px", height: q.height + "px" }); };
    place(); document.body.append(layer); if (!swap) growFrom(card);
    const onKey = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); closeBig(); } };
    const onSize = () => (innerWidth <= 640 ? closeBig() : place());
    bigLayer = { layer, opener: document.activeElement, onKey, onSize };
    addEventListener("keydown", onKey, true); addEventListener("resize", onSize);
    card.tabIndex = -1; card.focus({ preventScroll: true });
    return body;
  }
  const m = $("modal"); m.textContent = ""; card.setAttribute("aria-modal", "true");
  m.append(card); showDialog(m);
  // A sheet that gets taller when its content arrives glides up instead of jumping.
  let tall = 0; new ResizeObserver(() => { const h = card.offsetHeight, by = h - tall; if (tall && by > 40 && innerWidth <= 640 && !m.hidden && motionOk()) card.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], { duration: 300, easing: EASE, composite: "add" }); if (h) tall = h; }).observe(card);
  return body;
}
// The big Top callers card: last 30 days, or any calendar month this chat has calls in.
const MONTH_FMT = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric", timeZone: "UTC" });
const monthName = (m) => MONTH_FMT.format(new Date(m + "-01T00:00:00Z"));
function openBoardBig() {
  const b = S.board; if (!b || b.failed || !(b.callers.length || predsOn())) return;
  const convo = S.convoId; let view = b, pick = null, chain = "", open = null, stale = false;
  const subOf = () => `Every call in this chat${chain ? " on " + networks[chain] : ""} ${pick ? "in " + monthName(pick) : `from the last ${b.days || 30} days`}`;
  const body = bigCard("xc-board" + (predsOn() ? " xc-copy" : ""), "Top callers", subOf(), () => {}, infoDot("How calls are scored", SCORE_NOTE + (predsOn() ? "\nPredictions are ranked apart from calls, by how many more someone got right than the odds alone would have. Five safe picks at 95% add almost nothing." : "")));
  const sub = body.parentElement?.querySelector(".xc-top p");
  const tabs = el("div", { class: "cf-tabs set-app-tabs xb-periods", role: "radiogroup", "aria-label": "Period" });
  const out = el("div", { "aria-live": "polite" });
  const choose = async (m, n = chain) => {
    if (m === pick && n === chain) return; pick = m; chain = n; drawTabs(); if (sub) sub.textContent = subOf();
    if (m == null && !n && !stale) { view = b; return drawList(); }
    out.replaceChildren(el("p", { class: "muted small", text: "Loading…" }));
    try {
      const r = await api("GET", `/api/conversations/${convo}/scoreboard?` + new URLSearchParams({ ...(m ? { month: m } : {}), ...(n ? { network: n } : {}) }));
      if (pick !== m || chain !== n) return; view = Array.isArray(r?.callers) ? r : { callers: [], failed: true };
      if (m == null && !n && !view.failed && convo === S.convoId) { S.board = view; stale = false; }
    } catch { if (pick !== m || chain !== n) return; view = { callers: [], failed: true }; }
    drawList();
  };
  // One month only covers 30 days already: show the periods once there is more than that to see.
  const many = (b.months || []).length > 1;
  const tab = (m, label) => el("button", { type: "button", role: "radio", class: "cf-tab" + (pick === m ? " on" : ""), "aria-checked": String(pick === m), onclick: () => choose(m) }, label);
  const bar = el("div", { class: "xb-pickers" });
  const drawTabs = () => { tabs.replaceChildren(tab(null, "30 days"), ...(b.months || []).map((m) => tab(m, monthName(m)))); bar.replaceChildren(many ? tabs : "", chainMenu(chain, (n) => choose(pick, n))); };
  // Alerts about callers: who you follow is private, they are never told.
  const change = async (row, sw, path, body, done) => { sw.disabled = true; try { done(await api("PUT", `/api/conversations/${convo}/${path}`, body)); savedTick(row); } catch (e) { sw.checked = !sw.checked; toast(errText(e)); } sw.disabled = !!sw.dataset.off; };
  const swRow = (t, d, on, fn, info) => { const sw = el("input", { type: "checkbox", role: "switch", "aria-label": t, checked: on, disabled: !!S.me?.judge });
    const row = el("div", { class: "so-sw" }, el("span", { class: "so-t" }, el("b", {}, t, info || ""), el("small", { text: d })), sw); sw.addEventListener("change", () => fn(row, sw)); return row; };
  const rulesCard = el("div", { class: "so-card" });
  const drawRules = () => { const r = b.rules || { top3: false, sameCoin: true }; const set = (k) => (row, sw) => change(row, sw, "caller-rules", { [k]: sw.checked }, (x) => { b.rules = x.rules; pushHint(); });
    rulesCard.replaceChildren(swRow("Top 3 callers here", "Follows whoever is top, as it changes", r.top3, set("top3"), infoDot("Caller alerts", "Caller alerts come as notifications on devices you've turned on in Settings. While Calls is on there, you also hear about every other call. Turn Calls off to hear only from the callers you follow. Nobody is told that you follow them.")),
      swRow("Same coin, 2 callers", "When callers you follow agree on a coin", r.sameCoin, set("sameCoin")), hint); };
  const hint = el("div", { class: "so-hint", hidden: true });
  const pushHint = async () => {
    const wants = b.rules?.top3 || b.callers.some((c) => c.follow) || view.callers.some((c) => c.follow);
    const on = pushOk() && Notification.permission === "granted" && !!(await pushSub().catch(() => null));
    hint.hidden = !wants || on;
    hint.replaceChildren(el("span", { text: "Notifications are off on this device." }), el("button", { type: "button", class: "link", text: "Turn on", onclick: () => { closeBig(); openSettings("notifications"); } }));
  };
  const saveFollow = (c, row, sw, want) => change(row, sw, "caller", { ref: c.ref, ...want }, (x) => { c.follow = x.follow; boardAt = 0; if (view !== b) stale = true; if (!x.follow) open = null; drawList(); pushHint(); });
  async function followBox(c, box) {
    const f = c.follow || { calls: false, trades: false, everywhere: false };
    const draw = (shares) => box.replaceChildren(
      swRow("New calls", "And any plan pinned with them", f.calls, (row, sw) => saveFollow(c, row, sw, { ...f, calls: sw.checked })),
      swRow("Buys and sells", shares == null ? "Checking…" : shares ? `${c.name || "This caller"} shares trades in this chat` : `${c.name || "This caller"} doesn't share trades with you here`, f.trades && shares !== false, (row, sw) => saveFollow(c, row, sw, { ...f, trades: sw.checked })),
      swRow("In every chat", "Not only this one", f.everywhere, (row, sw) => saveFollow(c, row, sw, { ...f, everywhere: sw.checked })));
    const lock = (shares) => { draw(shares); const sw = box.querySelectorAll("input")[1]; if (!shares) { sw.disabled = true; sw.dataset.off = "1"; } };
    lock(c.shares ?? null);
    if (c.shares == null) { try { c.shares = (await api("GET", `/api/conversations/${convo}/caller?ref=${c.ref}`)).sharesTrades; } catch { c.shares = false; } if (box.isConnected) lock(c.shares); }
  }
  async function bell(c, btn) {
    if (open === c.ref) { open = null; return drawList(); }
    open = c.ref;
    if (c.follow || S.me?.judge) return drawList();
    // The first tap follows their calls straight away; the switches underneath change it.
    btn.disabled = true;
    try { c.follow = (await api("PUT", `/api/conversations/${convo}/caller`, { ref: c.ref, calls: true, trades: false, everywhere: false })).follow; boardAt = 0; if (view !== b) stale = true; toast(`Following ${c.name || "this caller"}`); pushHint(); }
    catch (e) { open = null; toast(errText(e)); }
    drawList();
  }
  function drawList() {
    if (view.failed) return out.replaceChildren(el("p", { class: "err small", text: "Couldn't load the scores." }), el("button", { class: "btn small", text: "Try again", onclick: () => { const m = pick; pick = undefined; choose(m); } }));
    if (!view.callers.length) return out.replaceChildren(el("p", { class: "muted", text: "No priced calls in this period." }));
    const list = el("ol", { class: "board xb-list", "aria-label": "Top callers" });
    view.callers.forEach((c, i) => {
      const avg = Number(c.avgPct); const losses = c.calls - c.wins;
      const pc = (v) => `${Number(v) > 0 ? "+" : ""}${v}%`;
      list.append(el("li", { class: "xb-row" + (c.isYou ? " you" : "") },
        el("div", { class: "xb-head" }, el("span", { class: "board-n", text: String(i + 1) }), avatar(c.name || "Member", "sm", false, c.pic),
          el("span", { class: "board-who" }, cpName(c, convo),
            el("span", { class: "muted small", text: `${c.calls} call${c.calls === 1 ? "" : "s"} · ${c.wins} won · ${losses} lost` })),
          el("span", { class: "board-avg " + (avg > 0 ? "win" : avg < 0 ? "loss" : "") }, pc(c.avgPct), el("small", { text: "avg" })),
          c.isYou || !c.ref ? "" : el("button", { type: "button", class: "so-bell" + (c.follow ? " on" : ""), "data-ref": c.ref, "aria-expanded": String(open === c.ref), "aria-label": c.follow ? `Alerts for ${c.name || "this caller"}` : `Follow ${c.name || "this caller"}`, title: c.follow ? "Alerts" : "Follow", onclick: (ev) => bell(c, ev.currentTarget) }, icon("bell", 17))),
        open === c.ref && !c.isYou ? followBoxEl(c) : "",
        el("div", { class: "xb-rate" }, el("span", { class: "xb-bar", role: "img", "aria-label": `${c.winRatePct}% of calls won` }, el("i", { style: `width:${c.winRatePct}%` })), el("span", { class: "small muted", text: `${c.winRatePct}% wins` })),
        el("div", { class: "xb-bw small" }, c.best ? el("span", {}, "Best ", el("b", { text: `${c.best.symbol || "?"} ${pc(c.best.pct)}` })) : null,
          c.worst && c.calls > 1 ? el("span", {}, "Worst ", el("b", { text: `${c.worst.symbol || "?"} ${pc(c.worst.pct)}` })) : null),
        c.recent?.length ? el("ul", { class: "xb-recent", "aria-label": "Latest calls" }, ...c.recent.map((r) => el("li", {},
          el("span", { class: "cpic-l" }, tokenIcon(r, 20), evmNet(r) && r.network !== PERP ? r.symbol || "?" : `${dirLabel(r.direction || "long")} ${r.symbol || "?"}`), pctEl(r.pct),
          el("span", { class: "muted small", text: `${ago(r.at)}${r.live ? " · live" : ""}` })))) : null));
    });
    const had = document.activeElement?.dataset?.ref;
    out.replaceChildren(list);
    if (had) out.querySelector(`.so-bell[data-ref="${had}"]`)?.focus({ preventScroll: true });
  }
  function followBoxEl(c) { const box = el("div", { class: "so-follow" }); queueMicrotask(() => followBox(c, box)); return box; }
  drawTabs(); drawList(); drawRules(); pushHint();
  const callsPane = el("div", {}, bar, rulesCard, out);
  if (!predsOn() && !nftsOn()) return body.append(callsPane);
  const predPane = el("div", { hidden: true, "aria-live": "polite" });
  body.append(cpSeg("Rank by", [["calls", "Calls"], ...(predsOn() ? [["preds", "Predictions"]] : []), ...(nftsOn() ? [["nfts", "NFTs"]] : [])], "calls", (v) => { callsPane.hidden = v !== "calls"; predPane.hidden = v === "calls"; if (sub) sub.textContent = v === "calls" ? subOf() : v === "nfts" ? "NFT calls in this chat, last 30 days" : "Every prediction in this chat with a name on it"; if (v === "preds") drawPredBoard(predPane, convo); else if (v === "nfts") drawNftBoard(predPane, convo); }), callsPane, predPane);
}
// ---- Copy a caller ----
const cpName = (c, convo) => { const t = c.isYou ? `${c.name || "You"} (you)` : c.name || "A member"; return c.ref ? el("button", { type: "button", class: "cp-name", "aria-label": `${t}, see their record`, onclick: () => openCaller(c, convo) }, t) : el("b", { text: t }); };
// Maces only prepares: practice uses no money, and a real copy waits for your own signature. The
// server checks every limit when an offer is made, when you open it, and again when you sign.
S.copy = null; let copyAt = 0, copySeen = null;
const COPY_START = { mode: "practice", what: "buys", amountUsd: 5, dailyUsd: 25, maxOpen: 3, copySells: true, networks: ["solana", "base"], skipRisky: true, skipUnproven: true, skipHeld: true, minPoolUsd: 50000, maxMovePct: 5, slippageBps: 100, staleMin: 10 };
const COPY_INFO = "Practice uses no money: Maces takes a real price quote each time and keeps score. Review & sign prepares the same trade for you, and nothing happens until you sign it in your own wallet.\nMaces never holds your keys and never signs for you. You usually pay a little more than the caller did, because you buy after them.";
const cpUsd = (v) => (v == null ? "No price" : `${v > 0.004 ? "+" : v < -0.004 ? "−" : ""}${usd(Math.abs(v))}`), signedPct = (v, d = 1) => (v == null ? "No price" : `${!Number(Math.abs(v).toFixed(d)) ? "" : v > 0 ? "+" : "−"}${Math.abs(v).toFixed(d)}%`);
const cpVal = (v, cls = "") => (v?.nodeType ? v : el("span", { class: "so-n" + cls, text: v }));
const cpRow = (t, d, v, cls, lead) => el("div", { class: "so-row" }, lead || "", el("span", { class: "so-t" }, el("b", {}, ...[].concat(t)), d ? el("small", {}, ...[].concat(d)) : ""), v == null ? "" : cpVal(v, cls));
const cpBox = (...k) => el("div", { class: "so-card so-list" }, ...k), cpNote = (t) => el("p", { class: "cp-note", text: t }), cpFoot = (...b) => el("div", { class: "so-foot" }, ...b);
const cpBtn = (t, fn, main) => el("button", { type: "button", class: "btn" + (main ? " primary" : ""), onclick: (ev) => fn(ev.currentTarget) }, t);
const cpTag = (t, i) => el("span", { class: "so-tag" }, i ? icon(i, 13) : "", el("span", { text: t }));
const cpCard = (title, sub, info) => bigCard("xc-social xc-copy", title, sub || " ", () => {}, info ? infoDot(title, info) : undefined);
const cpHead = (body, title, sub) => { const top = body.parentElement; top.setAttribute("aria-label", title); top.querySelector("h2").textContent = title; top.querySelector(".xc-top p").textContent = sub; };
const coinAmt = (v, sym) => `${fmtNum(Number(v))} ${sym || ""}`.trim();
const coinWord = (x) => `${x.symbol || "a coin"}${evmNet(x) ? " on " + networks[x.network] : ""}`;
const soldWord = (x) => (x.why === "call" ? "called a sell on " : `sold ${!x.exact ? "" : x.share >= .95 ? "all of " : x.share > .45 && x.share < .55 ? "half of " : Math.max(1, Math.round(x.share * 100)) + "% of "}`);
function cpSeg(label, options, value, pickOne) {
  const box = el("div", { class: "cf-tabs set-app-tabs cp-seg", role: "radiogroup", "aria-label": label });
  const draw = () => box.replaceChildren(...options.map(([v, t, off]) => el("button", { type: "button", role: "radio", class: "cf-tab" + (v === value ? " on" : ""), "aria-checked": String(v === value), disabled: !!off, onclick: () => { value = v; draw(); pickOne(v); box.querySelector(".on")?.focus({ preventScroll: true }); } }, t)));
  draw(); return box;
}
function cpSwitch(t, d, on, fn) { const sw = el("input", { type: "checkbox", role: "switch", "aria-label": t, checked: on, onchange: () => fn(sw.checked, sw) }); return cpRow(t, d, sw); }
/** A number with its unit, shown as "$5.00", "5%" or "10 min" until you tap it. */
function cpNumber(t, d, obj, key, { pre = "", post = "", min, max, dec = 0, scale = 1 }) {
  const show = () => pre + (obj[key] / scale).toLocaleString("en-US", { minimumFractionDigits: pre && dec ? 2 : 0, maximumFractionDigits: dec }) + post;
  const inp = el("input", { class: "field cp-in", inputmode: dec ? "decimal" : "numeric", value: show(), "aria-label": t, autocomplete: "off" });
  inp.addEventListener("focus", () => { inp.value = String(obj[key] / scale); inp.select(); });
  const read = () => { const v = Number(inp.value.replace(/[^0-9.]/g, "")); return inp.value.trim() && Number.isFinite(v) && v >= min && v <= max ? Math.round(Number(v.toFixed(dec)) * scale * 100) / 100 : null; };
  inp.addEventListener("input", () => { const v = read(); inp.toggleAttribute("aria-invalid", v == null); if (v != null) obj[key] = v; });
  inp.addEventListener("blur", () => { if (read() == null) toast(`${t}: ${pre}${min.toLocaleString("en-US")}${post} to ${pre}${max.toLocaleString("en-US")}${post}`); inp.removeAttribute("aria-invalid"); inp.value = show(); });
  return cpRow(t, d, inp);
}

// 1. Who they are as a caller: the average, and what it hides.
async function openCaller(c, convo = S.convoId) {
  const title = S.convos.find((x) => x.id === convo)?.title || "This chat", sub = `${title} · last 30 days`;
  const body = cpCard(c.name || "A member", sub, "Results count from each call to its price now, or to when it was unpinned. Typical call is the middle result, so one lucky call can't move it.\nBought it too counts their own confirmed trades within a day of a call. It only shows if they share trades with this chat. On Ethereum, Base and BNB Chain, Maces only sees trades made inside Maces.");
  body.append(el("p", { class: "muted small", text: "Loading…" }));
  let p; try { p = await api("GET", `/api/conversations/${convo}/caller/profile?ref=${c.ref}`); } catch (e) { return body.replaceChildren(el("p", { class: "err small", text: errText(e) }), cpFoot(cpBtn("Try again", () => openCaller(c, convo)))); }
  const st = (v, t, cls = "") => el("div", {}, el("b", { class: "so-n" + cls, text: v }), el("span", { text: t })), coin = (x) => (x ? [el("span", { class: "cpic-l" }, tokenIcon(x, 22), x.symbol || "A coin")] : null);
  if (!p.calls) { body.replaceChildren(cpNote("No priced calls in the last 30 days, so there's nothing to judge them by yet.")); }
  else {
    // Says so when one call makes the average: without it the average would fall by more than half.
    const without = p.calls > 2 ? (p.avgPct * p.calls - p.best.pct) / (p.calls - 1) : p.avgPct, lifted = p.avgPct > 0 && p.calls > 2 && without < p.avgPct * .85;
    const few = p.calls < 10 ? `Only ${nOf(p.calls, "call")}, too few to say much. ` : "";
    body.replaceChildren(el("div", { class: "so-stats cp-st" }, st(signedPct(p.avgPct), "average", pctCls(p.avgPct)), st(p.wonPct + "%", "won"), st(String(p.calls), p.calls === 1 ? "call" : "calls")),
      cpNote(few + (lifted ? `One ${signedPct(p.best.pct, 0)} call lifts that average. ` : "") + (p.calls > 2 ? `Half of the calls did better than ${signedPct(p.medianPct)}.` : "")),
      cpBox(cpRow("Typical call", "The middle result", signedPct(p.medianPct), pctCls(p.medianPct)), cpRow("Best call", coin(p.best), signedPct(p.best?.pct), pctCls(p.best?.pct)),
        p.worst ? cpRow("Worst call", coin(p.worst), signedPct(p.worst.pct), pctCls(p.worst.pct)) : "", cpRow("Longest losing run", "Calls lost in a row", String(p.losingRun))),
      p.shares ? cpBox(cpRow("Calls to buy", "What was said in the chat", String(p.buyCalls)), cpRow("Bought it too", "Real buys, confirmed on the chain", `${p.bought} of ${p.buyCalls}`), cpRow("Sold within an hour of calling", "Worth knowing before you copy", String(p.soldQuick)))
        : p.isYou ? "" : cpBox(cpRow("Real buys", `${c.name || "They"} doesn't share trades with you here, so you can only copy their calls`, "Not shared")));
  }
  if (p.isYou) return body.append(cpBox(cpRow(p.copiers === 1 ? "1 person copies you" : `${p.copiers} people copy you`, "Only you see this, and never who")));
  if (S.me?.judge) return;
  const on = !!c.follow, follow = cpBtn(on ? "Following" : "Follow", async (b) => {
    b.disabled = true;
    try { c.follow = (await api("PUT", `/api/conversations/${convo}/caller`, { ref: c.ref, calls: !c.follow, trades: false, everywhere: false })).follow; boardAt = 0; const row = S.board?.callers?.find((x) => x.ref === c.ref); if (row) row.follow = c.follow; b.textContent = c.follow ? "Following" : "Follow"; b.setAttribute("aria-pressed", String(!!c.follow)); }
    catch (e) { toast(errText(e)); } b.disabled = false; });
  follow.setAttribute("aria-pressed", String(on));
  body.append(cpFoot(cpBtn(p.copy ? "Copy settings" : "Copy caller", () => openCopySettings({ c, convo, title, shares: p.shares, draft: { ...COPY_START, ...(p.shares ? {} : { what: "calls" }), ...p.copy }, saved: p.copy }), true), follow));
}

// 2. How to copy them. 3. What Maces must refuse.
const limitWords = (s) => [s.skipRisky ? "High risk skipped" : "High risk allowed", s.minPoolUsd ? `${usd(s.minPoolUsd, { whole: true })} pool` : "Any pool", `${s.maxMovePct}% price move`].join(" · ");
function openCopySettings(x) {
  const s = x.draft, name = x.c.name || "this caller", body = cpCard(`Copy ${name}`, "Nothing is bought without your signature", COPY_INFO), say = cpNote("");
  const words = () => { say.textContent = s.mode === "practice" ? "No money moves. Maces keeps score of what would have happened, fees included." : "Maces prepares each trade. You check it and sign it in your wallet."; };
  const err = el("p", { class: "err small", role: "alert" }); words();
  const net = el("button", { type: "button", class: "so-row", onclick: () => openCopyLimits(x) }, el("span", { class: "so-t" }, el("b", { text: "Safety limits" }), el("small", { text: limitWords(s) })), icon("chev", 18));
  net.lastChild.classList.add("cp-go");
  body.append(cpSeg("How to copy", [["practice", "Practice"], ["review", "Review & sign"]], s.mode, (v) => { s.mode = v; words(); }), say,
    el("h3", { class: "cp-l", text: "What to copy" }), cpSeg("What to copy", [["buys", "Their buys", !x.shares], ["calls", "Their calls"], ["both", "Both", !x.shares]], s.what, (v) => { s.what = v; }),
    x.shares ? "" : cpNote(`${name} doesn't share trades with you in this chat.`),
    cpBox(cpNumber("Amount per trade", null, s, "amountUsd", { pre: "$", min: 1, max: 10000, dec: 2 }), cpNumber("Most in one day", "Over the last 24 hours", s, "dailyUsd", { pre: "$", min: 1, max: 100000, dec: 2 }), cpNumber("Most open at once", null, s, "maxOpen", { min: 1, max: 20 }),
      cpSwitch("Copy sells too", s.mode === "practice" ? "Sells the same share" : "Offers you the same sale", s.copySells, (v) => { s.copySells = v; })),
    cpBox(net), err, cpFoot(cpBtn(x.saved ? "Save" : "Start copying", async (b) => {
      err.textContent = ""; if (s.dailyUsd < s.amountUsd) { err.textContent = "Most in one day must cover at least one trade."; return; }
      b.disabled = true;
      try { const { id: _i, active: _a, ...send } = s; await (x.rule ? api("PUT", `/api/copy/rules/${x.rule.id}`, send) : api("PUT", `/api/conversations/${x.convo}/copy`, { ref: x.c.ref, ...send })); toast(x.saved ? "Saved" : s.mode === "practice" ? `Practising with ${name}` : `Copying ${name}`); copyAt = 0; openCopying(); }
      catch (e) { err.textContent = errText(e); b.disabled = false; }
    }, true)));
}
function openCopyLimits(x) {
  const s = x.draft, body = cpCard("Safety limits", `Copying ${x.c.name || "this caller"}`, "Maces checks these when the offer is made, again when you open it, and once more when you sign. If one fails, nothing is sent and the reason is shown under Copying.\nEthereum starts off because its network fee can be larger than a small trade.");
  const chains = el("div", { class: "cp-chains", role: "group", "aria-label": "Chains" });
  const draw = () => chains.replaceChildren(...["solana", ...(mc.on ? ["base", "ethereum", "bsc"] : [])].map((n) => { const on = s.networks.includes(n);
    return el("button", { type: "button", class: "cp-chain" + (on ? " on" : ""), "aria-pressed": String(on), "data-n": n, onclick: () => { if (on && s.networks.length === 1) return toast("Keep at least one chain on"); s.networks = on ? s.networks.filter((k) => k !== n) : [...s.networks, n]; draw(); chains.querySelector(`[data-n="${n}"]`)?.focus({ preventScroll: true }); } }, chainLogo(n), networks[n]); }));
  draw();
  body.append(el("h3", { class: "cp-l", text: "Chains" }), chains,
    cpBox(cpSwitch("Skip high-risk coins", "Checked again before you sign", s.skipRisky, (v) => { s.skipRisky = v; }), cpSwitch("Skip if selling isn't proven", "Coins you may not be able to sell", s.skipUnproven, (v) => { s.skipUnproven = v; }), cpSwitch("Skip coins I already hold", "So you never double up", s.skipHeld, (v) => { s.skipHeld = v; })),
    cpBox(cpNumber("Smallest pool", "Less than this is hard to sell", s, "minPoolUsd", { pre: "$", min: 0, max: 1e9 }), cpNumber("Price moved since", "Skip if it already ran", s, "maxMovePct", { post: "%", min: .5, max: 50, dec: 1 }), cpNumber("Slippage", "Worst price you accept", s, "slippageBps", { post: "%", min: .1, max: 10, dec: 1, scale: 100 }), cpNumber("Too old after", "Then it's skipped", s, "staleMin", { post: " min", min: 1, max: 60 })),
    cpFoot(cpBtn("Done", () => openCopySettings(x), true)));
}

// 4. They bought, or called: you review. 5. They sold: you're asked.
const cpWallet = (w) => { const all = S.me?.wallets || [], i = all.findIndex((y) => y.id === w?.id); return w ? w.label || walletName(all[i] || w, Math.max(0, i)) : ""; };
function cpClock(until) { const t = el("span"), tag = el("span", { class: "so-tag" }, icon("clock", 13), t); const run = () => { const s = Math.max(0, Math.round((new Date(until) - Date.now()) / 1000)); t.textContent = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} left to copy` : "Too late to copy"; if (s && (tag.isConnected || !run.n++)) setTimeout(run, 1000); }; run.n = 0; run(); return tag; }
const cpFees = (q, usdIn) => q.fees + (usdIn * q.swapFeePct) / 100;
const feeWord = (v) => (v < .01 ? "Under $0.01" : usd(v));
async function openOffer(id, walletId, sign = false, held = null) {
  const body = held || cpCard("Copy this buy?", "Checking it now…");
  body.replaceChildren(el("p", { class: "muted small", role: "status", text: sign ? "Checking everything once more…" : "Loading…" }));
  let q; try { q = await api("POST", `/api/copy/offers/${id}/review`, walletId ? { walletId } : {}); } catch (e) { copyAt = 0; return body.isConnected && body.replaceChildren(cpNote(errText(e)), cpFoot(cpBtn("See Copying", () => openCopying()))); }
  if (!body.isConnected) return;
  const real = q.source === "buy", w = q.wallets.find((x) => x.id === q.walletId);
  cpHead(body, `${q.name} ${real ? "bought" : "called"} ${coinWord(q)}`, `${q.chat} · ${ago(q.at)}`);
  const tags = el("div", { class: "cp-tags" }, real ? cpTag("Real buy", "check") : cpTag("Call only, not a confirmed buy"), cpClock(q.expiresAt));
  const no = cpBtn("Skip", async (b) => { b.disabled = true; await api("POST", `/api/copy/offers/${id}/no`).catch(() => {}); copyAt = 0; closeBig(); loadCopy(); });
  const stop = q.blocked ? el("p", { class: "cp-stop", role: "alert" }, icon("warn", 16), el("span", { text: q.blocked + ". Nothing will be sent." })) : "";
  const get = q.quote && q.decimals != null ? fromBase(q.quote.out, q.decimals) : null;
  if (sign && q.quote && !q.blocked) {
    return body.replaceChildren(tags, cpBox(cpRow("You pay", `${coinAmt(q.pay.amount, q.pay.symbol)} from ${cpWallet(w)}`, usd(q.amountUsd)), cpRow("You get at least", `The price can slip ${q.slippageBps / 100}%, no more`, coinAmt(fromBase(q.quote.minOut || q.quote.out, q.decimals), q.symbol), "", tokenIcon(q, 32)), cpRow("Fees", "Estimated", feeWord(cpFees(q.quote, q.amountUsd))),
      q.quote.deposit >= .01 ? cpRow("Coin account deposit", "Solana keeps it while you hold the coin", usd(q.quote.deposit)) : ""), ...cpSign({ body, kind: "offers", id, q, w, coin: q, again: () => openOffer(id, walletId, true, body), no, done: (r) => `You got ${coinAmt(r, q.symbol)}` }));
  }
  const checks = q.risk?.checks || [], good = checks.filter((k) => k.level === "ok").length, unknown = checks.filter((k) => k.level === "not_checked").length;
  const from = q.wallets.length > 1 ? el("select", { class: "field small cp-w", "aria-label": "Wallet that pays", onchange: (ev) => openOffer(id, Number(ev.target.value), false, body) }, ...q.wallets.map((x) => { const o = el("option", { value: String(x.id), text: cpWallet(x) }); o.selected = x.id === q.walletId; return o; })) : null;
  body.replaceChildren(tags, stop,
    cpBox(cpRow(real ? "Their price" : "Price at the call", null, price(q.theirPrice)), cpRow("Price now", null, q.priceNow ? price(q.priceNow) : "No price"), cpRow("Moved since", `Your limit is ${q.limitPct}%`, q.movedPct == null ? "Unknown" : signedPct(q.movedPct, 2))),
    cpBox(cpRow("You pay", from ? null : w ? `From ${cpWallet(w)}` : null, usd(q.amountUsd)), from ? cpRow("From", null, from) : "", cpRow("You get about", null, get ? coinAmt(get, q.symbol) : "Not quoted", "", tokenIcon(q, 32)), q.quote ? cpRow("Fees", "Estimated", feeWord(cpFees(q.quote, q.amountUsd))) : ""),
    cpBox(cpRow("Risk checks", checks.length ? `${good} of ${checks.length} passed just now${unknown ? `, ${unknown} unknown` : ""}` : "Couldn't be checked", badge(q.risk?.level || "not_checked", { ok: "Low risk", caution: "Caution", danger: "High risk" }[q.risk?.level] || "Not checked")), cpRow("Last 24 hours", `${usd(q.today.spent)} of ${usd(q.today.daily)} used · ${q.today.open} of ${q.today.maxOpen} open`)),
    q.blocked ? cpFoot(cpBtn("Check again", () => openOffer(id, walletId, false, body), true), no) : cpFoot(cpBtn("Review swap", () => openOffer(id, walletId || q.walletId, true, body), true), no));
}
async function openSale(id, sign = false, held = null) {
  const body = held || cpCard("Sell this copy?", "Checking it now…");
  body.replaceChildren(el("p", { class: "muted small", role: "status", text: sign ? "Getting a fresh price…" : "Loading…" }));
  let q; try { q = await api("POST", `/api/copy/sales/${id}/review`, {}); } catch (e) { copyAt = 0; return body.isConnected && body.replaceChildren(cpNote(errText(e)), cpFoot(cpBtn("See Copying", () => openCopying()))); }
  if (!body.isConnected) return;
  const share = q.share >= .95 ? "All of it" : q.share > .45 && q.share < .55 ? "Half" : `${Math.round(q.share * 100)}%`;
  cpHead(body, `${q.name} ${soldWord(q)}${coinWord(q)}`, `${q.chat} · ${ago(q.soldAt)}`);
  const no = cpBtn("Keep it", async (b) => { b.disabled = true; await api("POST", `/api/copy/sales/${id}/no`).catch(() => {}); copyAt = 0; closeBig(); loadCopy(); });
  const own = q.own != null && Number(q.own) > Number(q.copied) * .001 ? cpBox(cpRow(`The ${coinAmt(q.own, q.symbol)} you hold besides`, "Not part of this, never touched", icon("lock", 18))) : "";
  const stop = q.blocked ? el("p", { class: "cp-stop", role: "alert" }, icon("warn", 16), el("span", { text: q.blocked + ". Nothing will be sent." })) : "";
  if (sign && q.quote && !q.blocked) return body.replaceChildren(cpBox(cpRow("You sell", `From ${cpWallet(q.wallet)}`, coinAmt(q.sell, q.symbol), "", tokenIcon(q, 32)), cpRow("You get at least", `The price can slip ${q.slippageBps / 100}%, no more`, coinAmt(fromBase(q.quote.minOut || q.quote.out, q.payDecimals), q.paySymbol)), cpRow("Fees", "Estimated", feeWord(cpFees(q.quote, q.backUsd || 0)))), own,
    ...cpSign({ body, kind: "sales", id, q, w: q.wallet, coin: q, again: () => openSale(id, true, body), no, done: () => `Sold ${coinAmt(q.sell, q.symbol)}` }));
  body.replaceChildren(cpNote(`You copied this buy ${ago(q.copiedAt)}. ${q.why === "sold" && !q.exact ? "Maces can't tell how much they sold, so this is all of your copy." : "Sell the same share?"}`), stop,
    cpBox(cpRow("You copied", `Bought at ${price(q.entry)}`, coinAmt(q.copied, q.symbol), "", tokenIcon(q, 32)), cpRow("Sell now", q.exact && q.why === "sold" ? `${share}, like ${q.name}` : share, coinAmt(q.sell, q.symbol)), cpRow("You get about", q.priceNow ? `At ${price(q.priceNow)}` : null, q.backUsd != null ? usd(q.backUsd) : "Not quoted"), cpRow("Result on this copy", "Before network fees", signedPct(q.resultPct), pctCls(q.resultPct))),
    own, q.blocked ? cpFoot(cpBtn("Check again", () => openSale(id, false, body), true), no) : cpFoot(cpBtn("Review sale", () => openSale(id, true, body), true), no));
}
/** The last step, the same for a buy and a sale: your wallet signs, Maces checks again and sends. */
function cpSign({ body, kind, id, q, w, coin, again, no, done }) {
  const at = Date.now(), n = evmNet(q), err = el("p", { class: "err small", role: "alert" }), say = el("p", { class: "cp-note", role: "status", "aria-live": "polite", text: n && q.quote.steps === 2 ? "Your wallet will ask twice: once to allow this exact amount, once to swap. Cancel there and nothing is swapped." : "Cancel in your wallet and nothing is sent." });
  const finish = (text, link) => { copyAt = 0; myCoinsP = null; loadCopy(); body.replaceChildren(el("p", { class: "cp-ok", role: "status" }, successCheck(18), el("b", { text })), link || "", cpFoot(cpBtn("See Copying", () => openCopying(), true), cpBtn("Done", () => closeBig()))); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), path = `/api/copy/${kind}/${id}`;
  // A phone's normal browser can't reach an Ethereum wallet app: open this same offer inside it.
  if (n && handset && !evmFound().length && localStorage.getItem("maces.evm." + w.address) !== "walletconnect")
    return [cpNote("Your wallet lives in its own app. Open this offer there and sign in with it."), el("div", { class: "aw-list" }, ...WALLET_APPS.filter((a) => a.open).map((a) => el("a", { class: "aw-row", href: a.open(`${location.origin}/?${kind === "sales" ? "sale" : "copy"}=${id}`) }, el("img", { src: a.img, alt: "", width: 36, height: 36 }), el("span", { class: "grow" }, el("b", { text: `Open in ${a.name}` }))))), cpFoot(no)];
  let spent = false; // after a try that may have reached the network, look again before signing again
  const go = cpBtn("Sign in wallet", async (b) => {
    if (spent) return again();
    if (Date.now() - at > 45_000) { toast("Price refreshed. Check it and tap again."); return again(); }
    err.textContent = ""; b.disabled = no.disabled = true; b.textContent = "Check your wallet…"; let gone = false;
    try {
      if (!n) {
        const signed = await signWithWallet(q.quote.transaction, w.address); b.textContent = "Sending…"; gone = true;
        const r = await api("POST", path + "/execute", { requestId: q.quote.requestId, signedTransaction: signed });
        return finish(done(r.amount), r.signature ? txLink(r.signature) : "");
      }
      for (let tries = 0; ;) {
        const s = await api("POST", path + "/next", { quoteId: q.quote.quoteId }), signer = await evmSender(w.address, n), hash = await signer.send(s.tx);
        if (!/^0x[0-9a-f]{64}$/i.test(String(hash))) throw new Error("Your wallet didn't return a transaction. Check its activity before trying again.");
        const link = el("a", { href: `${EVM_INFO[n].scan}/tx/${hash}`, target: "_blank", rel: "noopener noreferrer", class: "mk-link" }, "See it on the explorer", icon("out", 12));
        if (s.step !== "swap") {
          if (++tries > 3) throw new Error("Your wallet allowed less than the full amount. Try again and keep the amount it suggests.");
          say.replaceChildren(`Waiting for ${networks[n]}. `, link);
          for (let i = 0; ; i++) { const t = await api("GET", `/api/evm/${n}/tx/${hash}`).catch(() => ({ done: false })); if (t.done) { if (!t.ok) throw new Error("That step failed on the network. Nothing was swapped."); break; } if (i > 80) throw new Error("Still waiting for the network. Check your wallet, then try again."); await wait(i < 20 ? 2000 : 5000); }
          await wait(1500); say.textContent = "Allowed. One more signature to swap."; continue;
        }
        gone = true; b.textContent = "Sent"; say.replaceChildren(`Sent. Waiting for ${networks[n]}. `, link);
        for (let i = 0; i < 5; i++) { try { await api("POST", path + "/sent", { swapId: s.swapId, hash }); break; } catch (e) { if (e.status === 409 || i === 4) break; await wait(1500); } }
        let r = { status: "sent" };
        for (let i = 0; i < 100 && r.status === "sent" && body.isConnected; i++) { await wait(i < 20 ? 2000 : 5000); r = await api("GET", `/api/evm/swaps/${s.swapId}`).then((x) => x.swap).catch(() => r); }
        if (!body.isConnected) return;
        if (r.status === "failed") { say.replaceChildren(`${networks[n]} turned it down, so your coins stayed in your wallet. Only the network fee was spent. `, link); b.parentElement.replaceChildren(cpBtn("Close", () => closeBig(), true)); return; }
        return finish(r.status === "success" ? done(kind === "offers" ? fromBase(r.out, coin.decimals) : null) : "Sent. It shows under Copying once it lands.", link);
      }
    } catch (e) {
      err.textContent = walletErr(e); b.disabled = no.disabled = false; b.textContent = "Sign in wallet";
      if (gone || e.status === 409) { spent = true; b.textContent = "Check again"; } say.textContent = "";
    }
  }, true);
  return [say, err, cpFoot(go, no)];
}

// 6. Everyone you copy, what came of it, and what was skipped.
async function loadCopy(force = false) {
  if (!S.me || S.me.judge) return null;
  if (!force && S.copy && Date.now() - copyAt < 40_000) return S.copy;
  copyAt = Date.now();
  try { S.copy = await api("GET", "/api/copy"); } catch { return S.copy; }
  // Say so once when something new waits, for people without notifications on this device.
  const waiting = [...S.copy.offers.map((o) => ["c" + o.id, `${o.name} ${o.source === "buy" ? "bought" : "called"} ${coinWord(o)}`, () => openOffer(o.id)]), ...S.copy.sales.map((o) => ["s" + o.id, `${o.name} ${soldWord(o)}${coinWord(o)}`, () => openSale(o.id)])];
  const fresh = waiting.find(([k]) => copySeen && !copySeen.has(k)); copySeen = new Set(waiting.map(([k]) => k));
  if (fresh) toast(fresh[1], { label: "Review", onClick: fresh[2] });
  document.querySelectorAll(".cp-open").forEach((b) => b.replaceWith(copyLink()));
  return S.copy;
}
function copyLink() {
  const n = (S.copy?.offers.length || 0) + (S.copy?.sales.length || 0);
  return el("button", { type: "button", class: "link small so-open cp-open", hidden: !S.copy?.rules.length, onclick: () => openCopying() }, icon("users", 14), n ? `Copying · ${n} to review` : "Copying");
}
async function openCopying() {
  const body = cpCard("Copying", "Loading…", COPY_INFO + "\nYour result adds up every copy in that mode, at today's prices, after fees. Switching someone off, or pausing, stops new copies at once. You are still asked when they sell something you copied.");
  const d = await loadCopy(true); if (!body.isConnected) return;
  if (!d) { cpHead(body, "Copying", " "); return body.append(el("p", { class: "err small", text: "Couldn't load this." }), cpFoot(cpBtn("Try again", () => openCopying()))); }
  cpHead(body, "Copying", d.paused ? "Paused" : nOf(d.rules.length, "caller"));
  if (!d.rules.length) return body.append(cpNote("You aren't copying anyone. Open Top callers in a chat and tap someone's name to see their record first."));
  const ask = (o, title, open) => el("button", { type: "button", class: "so-row", onclick: open }, tokenIcon(o, 32), el("span", { class: "so-t" }, el("b", { text: title }), el("small", { text: o.expiresAt ? `${Math.max(1, Math.round((new Date(o.expiresAt) - Date.now()) / 60000))} min left` : ago(o.at) })), el("span", { class: "so-n", text: "Review" }));
  if (d.offers.length || d.sales.length) body.append(el("h3", { class: "cp-l", text: "Waiting for you" }), cpBox(...d.sales.map((o) => ask(o, `${o.name} ${soldWord(o)}${coinWord(o)}`, () => openSale(o.id))), ...d.offers.map((o) => ask(o, `${o.name} ${o.source === "buy" ? "bought" : "called"} ${coinWord(o)}`, () => openOffer(o.id)))));
  for (const r of d.rules) {
    const real = r.mode === "review", used = Math.min(100, (r.spent / r.dailyUsd) * 100);
    const sw = el("input", { type: "checkbox", role: "switch", "aria-label": `Copy ${r.name}`, checked: r.active, onchange: async () => { sw.disabled = true; try { await api("PUT", `/api/copy/rules/${r.id}`, { active: sw.checked }); r.active = sw.checked; if (!sw.checked) { copyAt = 0; loadCopy(); } } catch (e) { sw.checked = !sw.checked; toast(errText(e)); } sw.disabled = false; } });
    body.append(cpBox(cpRow(r.name, real ? `Review & sign · ${r.open} of ${r.maxOpen} open` : "Practice · no real money", sw, "", avatar(r.name, "sm")),
      real ? el("div", { class: "cp-use" }, el("small", { text: `${usd(r.spent)} of ${usd(r.dailyUsd)} used in 24 hours` }), el("div", { class: "cp-bar", role: "img", "aria-label": `${Math.round(used)}% of your daily limit used` }, el("i", { style: `width:${used}%` }))) : "",
      r.shares || r.what === "calls" ? "" : el("p", { class: "cp-use small muted", text: "They stopped sharing trades here, so their buys can't be copied now." }),
      cpRow(real ? "Your result" : "If you had copied", r.copies ? `${r.copies === 1 ? "1 copy" : r.copies + " copies"}${real ? "" : ` at ${usd(r.amountUsd)} each`}, after fees` : "Nothing copied yet", r.copies ? cpUsd(r.result) : "", r.copies ? pctCls(r.result) : ""),
      el("div", { class: "cp-acts" }, el("button", { type: "button", class: "link small", onclick: () => openCopySettings({ c: { ref: null, name: r.name }, rule: r, convo: r.chat, title: r.title, shares: r.shares, draft: Object.fromEntries(Object.keys(COPY_START).map((k) => [k, r[k]])), saved: true }) }, "Settings"),
        el("button", { type: "button", class: "link small", onclick: async () => {
          const ok = await confirmBox({ title: `Stop copying ${r.name}?`, body: "This removes the settings and the score Maces kept. Coins you bought stay in your wallet, but you won't be asked when they sell. To only take a break, use the switch.", ok: "Stop copying", cancel: "Keep it" });
          if (ok) try { await api("DELETE", `/api/copy/rules/${r.id}`); toast(`Stopped copying ${r.name}`); } catch (e) { toast(errText(e)); }
          openCopying();
        } }, "Stop copying"))));
  }
  if (d.skipped.length) body.append(el("h3", { class: "cp-l", text: "Skipped in the last 24 hours" }), cpBox(...d.skipped.map((k) => cpRow(k.symbol || "A coin", k.reason, null, "", tokenIcon(k, 32)))));
  body.append(cpFoot(cpBtn(d.paused ? "Resume copying" : "Pause all copying", async (b) => { b.disabled = true; try { await api("PUT", "/api/copy/pause", { paused: !d.paused }); toast(d.paused ? "Copying again" : "Paused. Nothing new will be copied."); openCopying(); } catch (e) { toast(errText(e)); b.disabled = false; } }, d.paused)));
}
let alertsBig = null;
function openAlertsBig() {
  const d = S.coins || { pins: [], own: [], levels: [] };
  const total = d.pins.length + d.own.length + d.levels.length;
  alertsBig = bigCard("xc-alerts", "Price alerts", total ? `${total} coin${total === 1 ? "" : "s"} · alerts on ${platformLabel()}` : `Alerts on ${platformLabel()}`, (body) => renderPriceAlerts(body),
    el("button", { type: "button", class: "btn small al-add", onclick: () => { closeBig(); openMarket(null, null, "alert"); } }, icon("plus", 14), "Add coins"));
}
function platformLabel() { return S.app === "telegram" ? "Telegram" : "WhatsApp"; }

// ---- Top callers: who calls well in this chat, from every call of the last 30 days ----
S.board = null; let boardAt = 0, boardFor = null;
async function loadBoard(force = false) {
  const id = S.convoId; if (!id) return;
  if (!force && boardFor === id && Date.now() - boardAt < 60_000) return renderBoard();
  boardFor = id; boardAt = Date.now();
  try { const r = await api("GET", `/api/conversations/${id}/scoreboard`); if (id !== S.convoId) return; S.board = Array.isArray(r?.callers) ? r : { callers: [], days: 30, failed: true }; }
  catch { S.board = { callers: [], days: 30, failed: true }; }
  renderBoard();
}
function renderBoard() {
  if (ovAll()) return renderRecord();
  const box = $("calls"); box.textContent = ""; box.className = "card call-card board-card";
  const b = S.board;
  const big = b && !b.failed && (b.callers.length || predsOn()) ? openBoardBig : null;
  box.append(el("div", { class: "card-top" }, el("span", { class: "card-k rk-wrap" }, xTitle(box, "Top callers", big, `Top callers · ${b?.days || 30} days`), infoDot("How calls are scored", SCORE_NOTE)),
    el("button", { type: "button", class: "link small", onclick: () => openMarket(null, S.calls[0]?.token.address || SOL_MINT, "pin") }, icon("plus", 13), "Pin a call")));
  if (!b) { box.append(el("p", { class: "muted small", text: "Loading…" })); return; }
  if (b.failed) { box.append(el("p", { class: "err small", text: "Couldn't load the scores." }), el("button", { class: "btn small", text: "Try again", onclick: () => loadBoard(true) })); return; }
  if (!b.callers.length) { box.append(el("h4", { text: "No calls yet" }), el("p", { class: "muted", text: "Pin a long or short from Market, or paste a token link in the chat. Every call's result counts here." })); return; }
  const list = el("ol", { class: "board", "aria-label": "Top callers" });
  b.callers.slice(0, 6).forEach((c, i) => {
    const avg = Number(c.avgPct);
    list.append(el("li", { class: "board-row" + (c.isYou ? " you" : "") },
      el("span", { class: "board-n", text: String(i + 1) }),
      avatar(c.name || "Member", "sm", false, c.pic),
      el("span", { class: "board-who" }, cpName(c, S.convoId),
        el("span", { class: "muted small", text: `${c.calls} call${c.calls === 1 ? "" : "s"} · ${c.winRatePct}% wins` }), c.best ? el("span", { class: "muted small", text: `Best: ${c.best.symbol || "?"} ${Number(c.best.pct) > 0 ? "+" : ""}${c.best.pct}%` }) : ""),
      el("span", { class: "board-avg " + (avg > 0 ? "win" : avg < 0 ? "loss" : ""), title: "Average result per call" }, `${avg > 0 ? "+" : ""}${c.avgPct}%`, el("small", { text: "avg" }))));
  });
  box.append(list, el("button", { type: "button", class: "link small so-open", onclick: openRecap }, icon("calendar", 14), "Weekly recap"), copyLink());
  void loadCopy();
}

// ---- Price alerts ----
// ---- Hyperliquid: live perps, calls on them, and your own positions, view only ----
// Nothing here can open, change or close a trade. Calls count by how far the price moved, never by leverage.
const HL = { chat: null, group: [], mine: [], markets: null, at: 0, tab: "volume", frame: "7d" };
const PERP_TALK = /\b(?:long|short)(?:ing)?\b/i;
const perpsOn = () => mc.on && enabledChain("hyperevm");
const x5 = (n) => `${Number(Number(n).toFixed(1))}×`;
const hlRate = (f) => `${f < 0 ? "−" : ""}${Math.abs(f * 100).toFixed(4)}% an hour`;
const px5 = (v) => (v == null ? "—" : (v >= 10000 ? usd(v) : price(v)).replace(/\.00$/, ""));
const hlSide = (side, lev) => el("span", { class: "pp-side " + side }, sideArrow(side), sideWord(side) + (lev ? " " + x5(lev) : ""));
const hlEnd = { target: "Reached its target", stop: "Hit its stop loss", unpinned: "Unpinned" };
const hlLevels = (c) => el("div", { class: "p5-g" }, ...[["Entry", c.entry ? px5(c.entry) : `Waiting, ${px5(c.wanted)}`], [c.endedAt ? "Ended at" : "Price now", c.price ? px5(c.price) : "No price"], ["Target", c.target ? px5(c.target) : "None"], ["Stop loss", c.stop ? px5(c.stop) : "None"]]
  .map(([k, v]) => el("div", { class: "p5-ln" }, el("span", { text: k }), el("b", { text: v }))));
const hlMove = (c, big) => c.entry == null ? el("b", { class: "p5-big", text: "Waiting" }) : el("b", { class: "p5-big" + (big ? " xl" : "") + (Math.abs(c.movePct) < .05 ? "" : pctCls(c.movePct)), text: signedPct(c.movePct) });
const hlFail = (body, e, again) => body.replaceChildren(el("p", { class: "err small", text: errText(e) }), cpFoot(cpBtn("Try again", again)));

async function loadPerpCalls(id) {
  if (id === 0) return;
  if (!perpsOn()) { HL.group = []; HL.mine = []; HL.chat = null; return; }
  const data = await api("GET", "/api/hl/calls" + (id ? "?chat=" + id : "")).catch(() => null);
  if (!data || (id && id !== S.convoId)) return;
  if (id) {
    HL.chat = id; HL.group = data.calls;
    const log = $("messages"), stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    for (const row of log.querySelectorAll(".msg[data-mid]")) { row.querySelectorAll(".p5-card:not(.p6-card)").forEach((x) => x.remove()); perpCards(row, Number(row.dataset.mid)); }
    if (stick) log.scrollTop = log.scrollHeight;
  } else HL.mine = data.calls;
  if (S.gen) renderMarketRow();
}
const reloadPerps = () => { if (S.convoId) loadPerpCalls(S.convoId); loadPerpCalls(null); };

// 3. In the chat: the call, right under the message that made it.
function perpCards(row, mid) {
  if (!perpsOn() || HL.chat !== S.convoId) return;
  const mine = HL.group.filter((c) => c.mid === mid);
  row.querySelector(".m-perp")?.toggleAttribute("hidden", mine.length > 0);
  const cards = mine.map((c) => el("div", { class: "p5-card" },
    el("div", { class: "p5-hd" }, perpIcon(c.coin, 28), el("b", { text: c.coin }), hlSide(c.side, c.leverage), el("small", { text: "Hyperliquid" })),
    el("div", { class: "p5-px" }, hlMove(c), el("span", { class: "muted small", text: c.entry == null ? `for ${px5(c.wanted)}` : c.endedAt ? hlEnd[c.endedBy] : "since the call" })),
    hlLevels(c), c.funding == null || c.endedAt ? "" : el("div", { class: "p5-ln p5-top" }, el("span", { text: "Funding" }), el("b", { text: hlRate(c.funding) })),
    el("div", { class: "p5-act" }, el("button", { type: "button", class: "btn primary", onclick: () => openPerpCall(c.id) }, c.endedAt ? "See result" : "Track"), el("button", { type: "button", class: "btn", onclick: () => openPerp(c.coin, c.chat) }, "View chart"))));
  (row.querySelector(".body") || row).after(...cards);
}
// The same call in the list of pinned calls.
function hlRow(c) {
  const title = `${sideWord(c.side)} ${c.coin}`, spark = el("span", { class: "mpin-spark", "aria-hidden": "true" }); drawSpark(spark, c.history);
  const row = el("div", { class: "mpin x-able", role: "listitem" },
    el("button", { type: "button", class: "mpin-main", "aria-label": `${title} on Hyperliquid: track the call`, onclick: () => openPerpCall(c.id) }, perpIcon(c.coin, 34), el("b", {}, title), el("span", { class: "mpin-sub", text: c.caller + " · " + ago(c.at) }),
      el("span", { class: "mpin-meta" }, el("span", { text: c.entry ? "Entry " + px5(c.entry) : "Waiting for " + px5(c.wanted) }))),
    spark, el("span", { class: "mpin-fig" }, el("span", { class: "mpin-now", text: px5(c.price) }), el("span", { class: "mpin-pct" + pctCls(c.movePct) }, c.movePct == null ? "" : signedPct(c.movePct))),
    el("span", { class: "pc-risk small muted", text: c.leverage ? x5(c.leverage) : "" }),
    el("span", { class: "mpin-end" }, el("button", { type: "button", class: "mpin-q", "aria-label": `Open the ${c.coin} chart`, title: "View chart", onclick: () => openPerp(c.coin, c.chat) }, icon("chart", 15), el("span", { text: "Chart" }))));
  row.addEventListener("click", (ev) => { if (!ev.target.closest("button, a")) openPerpCall(c.id); });
  return row;
}

// 1. Perps in Market.
async function perpMarkets(fresh) {
  if (fresh || !HL.markets || Date.now() - HL.at > 60_000) { const [r] = await Promise.all([api("GET", "/api/hl/markets"), S.phxM ? null : phxMarkets()]); HL.markets = r.markets; HL.at = Date.now(); }
  return HL.markets;
}
const HL_TABS = { volume: ["Volume", (a, b) => b.volumeUsd - a.volumeUsd], chats: ["Your chats", (a, b) => b.calls - a.calls || b.volumeUsd - a.volumeUsd], up: ["Gainers", (a, b) => (b.change24hPct ?? -1e9) - (a.change24hPct ?? -1e9)],
  down: ["Losers", (a, b) => (a.change24hPct ?? 1e9) - (b.change24hPct ?? 1e9)], funding: ["Funding", (a, b) => Math.abs(b.funding) - Math.abs(a.funding)] };
// Hyperliquid's own pictures. kPEPE is a thousand PEPE, so it wears the same one.
const perpPic = (coin) => `https://app.hyperliquid.xyz/coins/${encodeURIComponent(coin.replace(/^k(?=[A-Z])/, ""))}.svg`;
const perpItem = (m) => el("div", { class: "x-item" }, el("button", { type: "button", class: "p5-row", "aria-label": `${m.coin} perp, ${px5(m.price)}`, onclick: () => openPerp(m.coin) }, perpIcon(m.coin),
  el("span", {}, el("span", { class: "p5-nm" }, el("b", { text: m.coin }), el("span", { class: "muted", text: `up to ${m.maxLeverage}×` })), el("small", { text: `Funding ${hlRate(m.funding)}` }), el("small", { text: `Open interest ${money(m.openInterestUsd)}` }), m.calls ? el("small", { class: "p5-said", text: `${nOf(m.calls, "call")} in your chats` }) : ""),
  el("span", {}, el("b", { text: px5(m.price) }), el("span", { class: "p5-ch" + pctCls(m.change24hPct), text: m.change24hPct == null ? "" : `${signedPct(m.change24hPct)} 24h` }))),
  perpActs(m));
const perpActs = (m) => (S.me?.judge ? "" : rowActs(phxPerp(m) && ["lever", "Trade", () => openPerpTrade(m), `Trade ${m.coin} with leverage on Phoenix`], ["pin", "Pin", () => openPinPerp({ coin: m.coin }), `Pin a call on ${m.coin}`], ["bell", "Alert", () => openPerpAlerts(m, null, ovAll() ? null : S.convoId), `Price alert for ${m.coin}`], ["share", "Share", () => sharePerp(m), `Share ${m.coin} in a chat`], !phxPerp(m) && ["out", "Hyperliquid", () => window.open("https://app.hyperliquid.xyz/trade/" + encodeURIComponent(m.coin), "_blank", "noopener,noreferrer"), `Open ${m.coin} on Hyperliquid`]));
/** Maces can't place orders on Hyperliquid. When Phoenix, which it does trade on, has the same coin at the same price, that is what Trade opens. */
const phxPerp = (m) => { const x = (S.phxM || []).find((k) => k.assetClass === "crypto" && k.symbol === m.coin); return x && Math.abs(num(x.price) / m.price - 1) < .03 ? x : null; };
function openPerpTrade(m, back) {
  const body = cpCard(`Trade ${m.coin}`, "On Phoenix, Solana", "Maces shows Hyperliquid’s prices, and opens the trade on Phoenix, a Solana exchange for the same coin. Prices, funding and the highest leverage can differ a little between the two.\nIt uses USDC from your Solana wallet.");
  headCoin(body, phxIcon(phxPerp(m) || { symbol: m.coin })); const f = phxForm(m.coin, ovAll() ? null : S.convos.find((c) => c.id === S.convoId), null); f.form.hidden = false; f.form.classList.add("ps-solo");
  body.append(f.form, back ? cpFoot(cpBtn("Back", back)) : "");
}
const sharePerp = (m, back) => sharePost(`${m.coin} perp`, `${m.coin} perp on Hyperliquid\n${px5(m.price)}${m.change24hPct == null ? "" : `, ${signedPct(m.change24hPct)} in 24h`}\nhttps://app.hyperliquid.xyz/trade/${encodeURIComponent(m.coin)}`, back);
const perpMatches = (q) => { const k = q.replace(/[-/ ]?perps?$/i, "").toUpperCase(); return perpsOn() ? (HL.markets || []).filter((m) => [k, "K" + k].includes(m.coin.toUpperCase()) || (k.length > 2 && m.coin.toUpperCase().startsWith(k))).sort((a, b) => (b.coin.toUpperCase() === k) - (a.coin.toUpperCase() === k) || b.volumeUsd - a.volumeUsd) : []; };
const perpTabs = (redraw) => el("div", { class: "cf-tabs set-app-tabs ex-tabs p5-tabs", role: "radiogroup", "aria-label": "Sort perps by" }, ...Object.entries(HL_TABS).map(([k, [label]]) => el("button", { type: "button", role: "radio", class: "cf-tab" + (HL.tab === k ? " on" : ""), "aria-checked": String(HL.tab === k), onclick: () => { HL.tab = k; redraw(); } }, label)));
const perpSource = () => el("div", { class: "p5-live" }, chainLogo(PERP), el("span", { text: "Live from Hyperliquid" }), infoDot("Perps on Hyperliquid", "A perp follows a coin's price without buying the coin, usually with leverage.\nFunding is a small payment every hour between longs and shorts. Above zero, longs pay shorts. Below zero, shorts pay longs.\nOpen interest is all the money in open trades.\nMaces can't place orders on Hyperliquid itself. Trade opens the same coin on Phoenix, where it can."));
const NO_PERP_CALLS = "No perp calls in your chats in the last 30 days. Say a side, a coin, and leverage or a target, like “Long ETH 5x”, and it counts by itself.";
// The full-width table, for Market with Compact off.
async function loadPerpTable() {
  const T = TERM.el, req = TERM.request = {}, ok = () => TERM.el === T && TERM.request === req && TERM.view === "perps"; if (!T) return;
  if (!T.wrap.querySelector("table")) T.wrap.replaceChildren(exploreSkeleton());
  try { await perpMarkets(Date.now() - HL.at > 25_000); if (!ok()) return; TERM.at = HL.at; TERM.failed = false; }
  catch (e) { if (!ok()) return; TERM.failed = true; drawLive(); if (!T.wrap.querySelector("table")) T.wrap.replaceChildren(el("p", { class: "err tm-empty", text: errText(e) }), el("button", { type: "button", class: "btn small", text: "Try again", onclick: loadPerpTable })); return; }
  drawLive();
  const q = TERM.q.replace(/[-/ ]?perps?$/i, "").toUpperCase(), th = (t, l) => el("th", { scope: "col", class: "p6-th" + (l ? " l tm-sym" : "") }, t);
  const rows = HL.markets.filter((m) => (q ? m.coin.toUpperCase().includes(q) : HL.tab !== "chats" || m.calls)).sort((a, b) => (q ? Number(b.coin.toUpperCase() === q) - Number(a.coin.toUpperCase() === q) : 0) || HL_TABS[HL.tab][1](a, b));
  const row = (m) => el("tr", {}, el("td", { class: "tm-lead" }, el("button", { type: "button", class: "tm-tok", onclick: () => openPerp(m.coin) }, perpIcon(m.coin), el("span", { class: "tm-tok-t" }, el("b", { text: m.coin }), el("span", { class: "muted small", text: `up to ${m.maxLeverage}×` })))),
    el("td", {}, el("b", { text: px5(m.price) })), el("td", { class: "p5-ch" + pctCls(m.change24hPct), text: m.change24hPct == null ? "—" : signedPct(m.change24hPct) }), el("td", { text: hlRate(m.funding) }), el("td", { text: money(m.openInterestUsd) }), el("td", { text: money(m.volumeUsd) }),
    el("td", { class: m.calls ? "" : "muted", text: m.calls ? nOf(m.calls, "call") : "None yet" }),
    el("td", {}, el("span", { class: "p6-two" }, S.me?.judge ? "" : perpActs(m))));
  const draw = () => {
    if (!ok()) return;
    const top = T.wrap.querySelector(".tm-scroll")?.scrollTop || 0;
    if (narrowTerm.matches && rows.length) { T.wrap.replaceChildren(el("div", { class: "tm-scroll tm-list p5-list" }, ...rows.slice(0, EXP.shown).map(perpItem), moreRows(rows.length, draw))); T.wrap.firstChild.scrollTop = top; return; }
    T.wrap.replaceChildren(rows.length ? el("div", { class: "tm-scroll" }, el("table", { class: "tm-table p6-t p5-t" }, el("thead", {}, el("tr", {}, th("Coin", 1), th("Price"), th("24h"), th("Funding"), th("Open interest"), th("24h volume"), th("Your chats"), th(""))), el("tbody", {}, ...rows.slice(0, EXP.shown).map(row))), moreRows(rows.length, draw))
      : el("p", { class: "muted tm-empty", text: q ? termNone() : NO_PERP_CALLS }));
    const sc = T.wrap.querySelector(".tm-scroll"); if (sc) sc.scrollTop = top;
  };
  draw();
}
async function drawPerpList(pane) {
  EXP.shown = 40;
  const list = el("div", { class: "p5-list", "aria-live": "polite" }, el("p", { class: "muted small", text: "Loading…" }));
  const redraw = () => { pane.textContent = ""; drawPerpList(pane); };
  pane.append(perpTabs(redraw), el("div", { class: "p6-ctl" }, perpSource(), wide.matches ? compactSwitch(true, () => { closeDrawer(); openTerminal(); }) : ""), list);
  const draw = () => {
    const rows = [...HL.markets].filter((m) => HL.tab !== "chats" || m.calls).sort(HL_TABS[HL.tab][1]), shown = rows.slice(0, EXP.shown);
    list.replaceChildren(...(shown.length ? shown.map(perpItem) : [el("p", { class: "muted", text: NO_PERP_CALLS })]),
      moreRows(rows.length, draw), el("p", { class: "drawer-foot", text: "Not financial advice. Prices from Hyperliquid." }));
  };
  const live = () => list.isConnected && !$("drawer").hidden;
  try { await perpMarkets(); if (live()) draw(); }
  catch (e) { if (live()) list.replaceChildren(el("p", { class: "err", text: errText(e) }), el("button", { type: "button", class: "btn small", text: "Try again", onclick: redraw })); return; }
  clearTimeout(EXP.live);
  const again = async () => { if (!live()) return; if (document.visibilityState === "visible") { try { await perpMarkets(true); } catch { /* keep the old rows */ } if (live()) draw(); } EXP.live = setTimeout(again, 30_000); };
  EXP.live = setTimeout(again, 30_000);
}

// 2. One perp: price, chart with this chat's calls on it, funding.
async function openPerp(coin, chat = ovAll() ? null : S.convoId) {
  const body = cpCard(`${coin} perp`, "Hyperliquid", "The dashed lines are where calls in your chat came in.\nFunding is paid every hour on the whole position, so leverage makes it cost more of the money you put in.\nMaces can’t place orders on Hyperliquid itself. Trade opens the same coin on Phoenix, where it can.");
  body.append(el("p", { class: "muted small", text: "Loading…" }));
  const load = async () => {
    let d; try { [d] = await Promise.all([api("GET", `/api/hl/markets/${coin}?frame=${HL.frame}${chat ? "&chat=" + chat : ""}`), S.phxM ? null : phxMarkets()]); } catch (e) { if (body.isConnected) hlFail(body, e, () => openPerp(coin, chat)); return; }
    if (!body.isConnected) return;
    const m = d.market, lev = Math.min(5, m.maxLeverage), day = m.funding * lev * 24 * 100, plot = el("div", { class: "p5-chart" });
    cpHead(body, `${coin} perp`, `Hyperliquid · up to ${m.maxLeverage}×`); headCoin(body, perpIcon(coin, 32));
    body.replaceChildren(el("div", { class: "p5-px" }, el("b", { class: "p5-big xl", text: px5(m.price) }), el("span", { class: "p5-ch" + pctCls(m.change24hPct), text: m.change24hPct == null ? "" : `${signedPct(m.change24hPct)} 24h` })),
      cpSeg("Chart range", [["1h", "1h"], ["24h", "24h"], ["7d", "7d"], ["30d", "30d"]], HL.frame, (v) => { HL.frame = v; load(); }), plot,
      cpBox(cpRow("Funding", m.funding > 0 ? "Longs pay shorts now" : m.funding < 0 ? "Shorts pay longs now" : "Nobody pays now", hlRate(m.funding)), cpRow(day >= 0 ? `Costs a ${lev}× long about` : `Pays a ${lev}× long about`, "For each $100 you put in", `${usd(Math.abs(day))} a day`),
        cpRow("Open interest", "Money in open trades", money(m.openInterestUsd)), cpRow("24h volume", null, money(m.volumeUsd))),
      d.calls.length ? cpBox(...d.calls.slice(0, 8).map((c) => el("button", { type: "button", class: "so-row", onclick: () => openPerpCall(c.id) }, avatar(c.caller, "sm"), el("span", { class: "so-t" }, el("b", { text: c.caller }), el("small", { text: `${sideWord(c.side)}${c.leverage ? " " + x5(c.leverage) : ""} · ${c.endedAt ? hlEnd[c.endedBy].toLowerCase() : ago(c.at)}` })),
        el("span", { class: "so-n" + pctCls(c.movePct), text: c.entry == null ? "Waiting" : signedPct(c.movePct) })))) : "",
      S.me?.judge ? "" : actBar(phxPerp(m) && ["lever", "Trade", () => openPerpTrade(m, () => openPerp(coin, chat)), true], ["pin", "Pin call", () => openPinPerp({ coin, chat }), !phxPerp(m)], ["bell", d.alerts.length ? `Alerts (${d.alerts.length})` : "Price alert", () => openPerpAlerts(m, d.alerts, chat)], ["share", "Share", () => sharePerp(m, () => openPerp(coin, chat))]));
    hlChart(plot, d.chart, m, d.calls.filter((c) => !c.endedAt && c.entry));
  };
  await load();
}
function hlChart(box, points, m, calls) {
  lineChart(box, points.length < 2 ? [] : [...points.slice(0, -1), { t: Date.now() / 1000, v: m.price }].map((p) => ({ t: p.t, v: p.v ?? p.price })), { name: `${m.coin} price, last ${HL.frame}`, show: px5, clock: HL.frame === "1h" || HL.frame === "24h",
    marks: calls.map((c) => ({ v: c.entry, text: `${c.caller.length > 18 ? c.caller.slice(0, 17) + "…" : c.caller} ${c.side}, ${px5(c.entry)}` })) });
}
/** One line over time, dashed lines where people came in, and the value under your finger. */
function lineChart(box, pts, { name, show, clock, marks }) {
  if (pts.length < 2) return box.replaceChildren(el("p", { class: "muted small", text: "No chart for this range right now." }));
  const w = Math.max(240, box.clientWidth || 340), h = 168, values = pts.map((p) => p.v);
  let lo = Math.min(...values), hi = Math.max(...values); const room = (hi - lo) || hi * .01;
  // A mark far off the range would flatten the line, so only nearby ones are drawn.
  const near = marks.filter((c) => c.v > lo - room * .6 && c.v < hi + room * .6).slice(0, 2);
  lo = Math.min(lo, ...near.map((c) => c.v)); hi = Math.max(hi, ...near.map((c) => c.v));
  const y = (v) => 20 + (1 - (v - lo) / ((hi - lo) || 1)) * (h - 44), t0 = pts[0].t, x = (t) => 2 + ((t - t0) / (pts.at(-1).t - t0 || 1)) * (w - 10);
  const svg = svgEl("svg", { viewBox: `0 0 ${w} ${h}`, width: "100%", role: "img", "aria-label": `${name}: from ${show(pts[0].v)} to ${show(pts.at(-1).v)}` }), taken = [], labels = [];
  for (const c of near) {
    // Its label goes where the line isn't: left or right, above or below, whichever spot is emptiest.
    const at = y(c.v), wide = c.text.length * 6.8, over = (s) => pts.filter((p) => { const px = x(p.t), py = y(p.v); return (s.end ? px > w - wide - 6 : px < wide + 6) && py > s.y - 14 && py < s.y + 5; }).length;
    const spot = [{ end: true, y: at + 16 }, { end: true, y: at - 6 }, { end: false, y: at + 16 }, { end: false, y: at - 6 }].filter((s) => s.y > 12 && s.y < h && !taken.some((v) => Math.abs(v - s.y) < 15)).map((s) => ({ ...s, n: over(s) })).sort((m, n) => m.n - n.n)[0];
    svg.append(svgEl("line", { x1: 0, x2: w, y1: at, y2: at, class: "p5-call" }));
    if (spot) { taken.push(spot.y); const n = svgEl("text", { x: spot.end ? w - 2 : 2, y: spot.y, "text-anchor": spot.end ? "end" : "start", class: "p5-tag" }); n.textContent = c.text; labels.push(n); }
  }
  svg.append(svgEl("path", { d: "M" + pts.map((p) => `${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join("L"), class: "p5-line" }), svgEl("circle", { cx: x(pts.at(-1).t), cy: y(pts.at(-1).v), r: 4, class: "p5-dot" }), ...labels);
  const cross = svgEl("line", { y1: 0, y2: h, class: "p5-cross", visibility: "hidden" }), tip = el("div", { class: "p5-tip", hidden: true }); svg.append(cross);
  const move = (ev) => {
    const r = svg.getBoundingClientRect(), at = t0 + (((ev.clientX - r.left) / r.width * w - 2) / (w - 10)) * (pts.at(-1).t - t0), p = pts.reduce((a, b) => (Math.abs(b.t - at) < Math.abs(a.t - at) ? b : a));
    cross.setAttribute("x1", x(p.t)); cross.setAttribute("x2", x(p.t)); cross.setAttribute("visibility", "visible"); tip.hidden = false;
    tip.replaceChildren(el("b", { text: show(p.v) }), " ", new Date(p.t * 1000).toLocaleString([], clock ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
    tip.style.left = Math.max(0, Math.min(r.width - tip.offsetWidth, x(p.t) / w * r.width - tip.offsetWidth / 2)) + "px";
  };
  svg.addEventListener("pointermove", move); svg.addEventListener("pointerdown", move);
  svg.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); tip.hidden = true; });
  box.replaceChildren(svg, tip);
}
// A number someone types: blank is fine, and commas are too.
function hlInput(t, value, placeholder, fn) {
  const i = el("input", { class: "field cp-in", inputmode: "decimal", value: value ?? "", placeholder, "aria-label": t, autocomplete: "off", maxlength: "16" });
  i.addEventListener("input", () => { const raw = i.value.replace(/[$,×x\s]/gi, ""), v = Number(raw), ok = !raw || (Number.isFinite(v) && v > 0); i.toggleAttribute("aria-invalid", !ok); fn(raw && ok ? v : null, ok); });
  return i;
}
async function openPerpAlerts(m, alerts, chat) {
  let at = null; const body = cpCard(`${m.coin} alerts`, `${px5(m.price)} now`, "One message when the price gets there, then the alert is gone. Prices are checked once a minute."), err = el("p", { class: "err small", role: "alert" });
  if (!alerts) { try { alerts = (await api("GET", `/api/hl/markets/${m.coin}?frame=1h`)).alerts; } catch (e) { return hlFail(body, e, () => openPerpAlerts(m, null, chat)); } if (!body.isConnected) return; }
  const list = el("div"), draw = () => list.replaceChildren(alerts.length ? cpBox(...alerts.map((a) => cpRow(`${a.direction === "above" ? "Above" : "Below"} ${px5(a.target)}`, null, el("button", { type: "button", class: "x-close", "aria-label": `Remove the alert at ${px5(a.target)}`, onclick: async () => {
    try { await api("DELETE", `/api/hl/alerts/${a.id}`); alerts = alerts.filter((x) => x !== a); draw(); } catch (e) { toast(errText(e)); } } }, icon("x", 16))))) : "");
  const inp = hlInput("Alert price", null, px5(m.price).replace("$", ""), (v) => { at = v; });
  draw();
  body.append(cpBox(cpRow("Tell me when it reaches", null, inp)), err, cpFoot(cpBtn("Set alert", async (b) => {
    err.textContent = ""; if (!at) { err.textContent = "Enter a price"; return inp.focus(); }
    b.disabled = true; try { alerts = (await api("POST", "/api/hl/alerts", { coin: m.coin, price: at })).alerts; at = null; inp.value = ""; draw(); toast("Alert set"); } catch (e) { err.textContent = errText(e); } b.disabled = false; }, true), cpBtn("Back to chart", () => openPerp(m.coin, chat))), list);
}

// 4. Pin a perp call: checked by the person, shared as an idea.
async function openPinPerp({ coin = null, text = null, chat = ovAll() ? null : S.convoId }) {
  const chats = S.convos.filter((c) => c.kind !== "channel"); chat ??= chats[0]?.id;
  if (!chat) return toast("Follow a chat first, then you can pin calls there");
  const titleOf = (id) => S.convos.find((c) => c.id === id)?.title || "your chat";
  const body = cpCard("Pin a perp call", `To ${titleOf(chat)}`, "It counts in Top callers by how far the price moves from your entry, never by the leverage. It ends at your target or stop loss, or when you unpin it.\nYou can't change it after you pin it.");
  body.append(el("p", { class: "muted small", text: "Loading…" }));
  let markets, idea = null;
  try { [markets, idea] = await Promise.all([perpMarkets(true), text ? api("POST", "/api/hl/read", { text: text.slice(0, 4000) }).then((r) => r.idea) : null]); } catch (e) { return body.isConnected && hlFail(body, e, () => openPinPerp({ coin, text, chat })); }
  if (!body.isConnected) return;
  const d = { side: idea?.side || "long", coin: idea?.coin || coin || "ETH", leverage: idea?.leverage ?? null, entry: idea?.wanted ?? null, target: idea?.target ?? null, stop: idea?.stop ?? null }, bad = new Set();
  const m = () => markets.find((x) => x.coin === d.coin), err = el("p", { class: "err small", role: "alert" });
  const pick = el("select", { class: "field p5-pick", "aria-label": "Coin", onchange: () => { d.coin = pick.value; for (const [k, i] of Object.entries(inputs)) if (k !== "leverage") { i.value = ""; d[k] = null; bad.delete(k); i.removeAttribute("aria-invalid"); } inputs.entry.placeholder = plain(m().price); words(); } }, ...[...markets].sort((a, b) => b.volumeUsd - a.volumeUsd).map((x) => el("option", { value: x.coin, text: x.coin, selected: x.coin === d.coin })));
  const plain = (v) => (v == null ? "" : px5(v).replace("$", "")), set = (k) => (v, ok) => { d[k] = v; ok ? bad.delete(k) : bad.add(k); words(); };
  const inputs = { leverage: hlInput("Leverage", d.leverage ? x5(d.leverage) : null, "None", set("leverage")), entry: hlInput("Entry", plain(d.entry) || null, plain(m()?.price), set("entry")), target: hlInput("Target", plain(d.target) || null, "None", set("target")), stop: hlInput("Stop loss", plain(d.stop) || null, "None", set("stop")) };
  const rows = { leverage: cpRow("Leverage", " ", inputs.leverage), entry: cpRow("Entry", " ", inputs.entry), target: cpRow("Target", " ", inputs.target), stop: cpRow("Stop loss", " ", inputs.stop), liq: cpRow("Liquidation, estimated", " ", "—") }, say = (k, t) => { rows[k].querySelector("small").textContent = t; };
  const words = () => {
    const k = m(), from = d.entry ?? k.price, off = (v) => (v ? `${signedPct((v / from - 1) * 100)} from entry` : "Optional");
    say("leverage", `Up to ${k.maxLeverage}× on ${d.coin}`); say("entry", d.entry && Math.abs(d.entry / k.price - 1) > .003 ? "Starts when the price gets there" : "Price now is used if empty"); say("target", off(d.target)); say("stop", off(d.stop));
    const l = d.leverage, s = d.side === "long" ? 1 : -1, keep = 1 / (2 * k.maxLeverage), liq = l >= 1 && l <= k.maxLeverage ? from - (s * (from / l - from * keep)) / (1 - keep * s) : null;
    say("liq", l ? `At ${x5(l)}, before funding` : "Needs the leverage"); rows.liq.querySelector(".so-n").textContent = liq > 0 ? px5(liq) : "—"; err.textContent = "";
  };
  const go = cpBtn("Pin call", async (b) => {
    if (bad.size) { err.textContent = "Check the numbers"; return; }
    b.disabled = true;
    try { await api("POST", "/api/hl/calls", { chat, ...d }); closeBig(); toast(`Call pinned to ${titleOf(chat)}`); HL.at = 0; reloadPerps(); boardAt = 0; } catch (e) { err.textContent = errText(e); b.disabled = false; }
  }, true);
  const quote = text ? text.replace(/\s+/g, " ").trim() : "";
  body.replaceChildren(quote ? cpNote(idea ? `Filled in from “${quote.length > 80 ? quote.slice(0, 79) + "…" : quote}”. Check it, then pin.` : "Maces couldn’t read a coin and a side in that message. Fill it in yourself.") : "",
    cpSeg("Side", [["long", "Long"], ["short", "Short"]], d.side, (v) => { d.side = v; words(); }),
    cpBox(cpRow("Coin", null, pick), rows.leverage, rows.entry), cpBox(rows.target, rows.stop, rows.liq),
    ovAll() && chats.length > 1 ? cpBox(cpRow("Chat", null, el("select", { class: "field p5-pick", "aria-label": "Chat", onchange: (ev) => { chat = Number(ev.target.value); cpHead(body, "Pin a perp call", `To ${titleOf(chat)}`); } }, ...chats.map((c) => el("option", { value: String(c.id), text: c.title || "Chat", selected: c.id === chat }))))) : "",
    cpNote("This shares an idea. It doesn’t open a trade."), err, cpFoot(go, cpBtn("Cancel", closeBig)));
  words();
}

// 5. Track a call: where the price is between stop and target, and what a real trade would have made.
async function openPerpCall(id) {
  const body = cpCard("Perp call", "Hyperliquid", "The big number is how far the price moved since the call, and it's what counts in Top callers.\nThe box shows what a real trade with that leverage would have made. Funding and liquidation are estimates: they leave out trading fees, and a real position's liquidation moves as funding is paid or money is added.");
  body.append(el("p", { class: "muted small", text: "Loading…" }));
  let d; try { d = await api("GET", `/api/hl/calls/${id}`); } catch (e) { return body.isConnected && hlFail(body, e, () => openPerpCall(id)); }
  if (!body.isConnected) return;
  const c = d.call, r = d.real, lev = c.leverage ? x5(c.leverage) : null, away = c.liquidation && c.price ? (c.liquidation / c.price - 1) * 100 : null;
  cpHead(body, `${c.caller}, ${c.side} ${c.coin}${lev ? " " + lev : ""}`, `${d.chat} · called ${ago(c.at)}`); headCoin(body, perpIcon(c.coin, 32));
  const fits = c.stop && c.target && c.entry && c.price, place = (v) => Math.max(0, Math.min(1, (v - c.stop) / (c.target - c.stop))) * 100;
  const w = c.watch || { levels: false, liquidation: false };
  const flip = (k) => async (on, sw) => { sw.disabled = true; try { await api("PUT", `/api/hl/calls/${id}/watch`, { ...w, [k]: on }); w[k] = on; } catch (e) { sw.checked = !on; toast(errText(e)); } sw.disabled = false; };
  body.replaceChildren(el("div", { class: "p5-px" }, hlMove(c, true), el("span", { class: "muted small", text: c.entry == null ? `for ${px5(c.wanted)}. It counts from there.` : c.endedAt ? `${hlEnd[c.endedBy]} ${ago(c.endedAt)}` : "price move since the call" })),
    fits ? el("div", { class: "p5-rng", role: "img", "aria-label": `Stop ${px5(c.stop)}, entry ${px5(c.entry)}, now ${px5(c.price)}, target ${px5(c.target)}` }, el("i", { class: "e", style: `left:${place(c.entry)}%` }), el("i", { style: `left:${place(c.price)}%` }),
      el("span", { class: "now", style: `left:${place(c.price)}%`, text: `${c.endedAt ? "End" : "Now"} ${px5(c.price)}` }), el("span", { class: "s", text: `Stop ${px5(c.stop)}` }), el("span", { class: "en", style: `left:${place(c.entry)}%`, text: `Entry ${px5(c.entry)}` }), el("span", { class: "t", text: `Target ${px5(c.target)}` })) : hlLevels(c),
    r && lev && r.leveragedPct != null ? cpBox(cpRow(`At ${lev}`, "On the money put in, before funding", signedPct(r.leveragedPct), pctCls(r.leveragedPct)),
      cpRow(r.fundingPct < 0 ? "Funding received" : "Funding paid", r.fundingPct == null ? "Couldn’t be read right now" : `${nOf(r.fundingHours, "hour")}, estimated`, r.fundingPct == null ? "Unknown" : signedPct(-r.fundingPct, 2)),
      cpRow("After funding", `What a real ${lev} ${c.side} would show`, r.afterPct == null ? "Unknown" : signedPct(r.afterPct), pctCls(r.afterPct)),
      cpRow("Liquidation, estimated", c.liquidatedAt ? "The price has been there. A real trade would be closed" : c.liquidation ? c.endedAt ? null : `${Math.abs(away).toFixed(0)}% ${away < 0 ? "below" : "above"} the price now` : c.leverage > (c.maxLeverage || 1e9) ? `More than Hyperliquid allows on ${c.coin}` : "Can’t be reached at this leverage", c.liquidation ? px5(c.liquidation) : "None")) : "",
    c.endedAt || S.me?.judge ? "" : cpBox(cpSwitch("Tell me at target or stop", c.target || c.stop ? null : "This call has neither", w.levels, flip("levels")), c.liquidation ? cpSwitch("Tell me near liquidation", `Within ${c.nearPct}% of it`, w.liquidation, flip("liquidation")) : ""),
    cpFoot(cpBtn("View chart", () => openPerp(c.coin, c.chat), !(c.isYou && !c.endedAt)), c.isYou && !c.endedAt && !S.me?.judge ? cpBtn("Unpin", async (b) => { b.disabled = true; try { await api("DELETE", `/api/hl/calls/${id}`); closeBig(); toast(c.entry ? "Unpinned. The result stays on your record" : "Unpinned"); reloadPerps(); boardAt = 0; } catch (e) { toast(errText(e)); b.disabled = false; } }) : ""));
  if (!c.target && !c.stop) body.querySelector('[role="switch"]')?.setAttribute("disabled", "");
  // The entry's label goes when it would sit on a neighbour; the line below then says it instead.
  const bar = body.querySelector(".p5-rng");
  if (bar) { const [e, s, t] = [".en", ".s", ".t"].map((k) => bar.querySelector(k).getBoundingClientRect()); if (e.left < s.right + 8 || e.right > t.left - 8) { bar.querySelector(".en").remove(); bar.after(el("p", { class: "p5-ln p5-en" }, el("span", { text: "Entry" }), el("b", { text: px5(c.entry) }))); }
    const now = bar.querySelector(".now"), a = now.getBoundingClientRect(), b = bar.getBoundingClientRect(); if (a.left < b.left) now.style.transform = "none", now.style.left = "0"; else if (a.right > b.right) now.style.transform = "none", now.style.left = "auto", now.style.right = "0"; }
}

// 6. Your own positions, read from your linked address. Maces can't trade or move any of it.
async function openHlPositions() {
  const body = cpCard("Hyperliquid", "View only", "Maces asks Hyperliquid what anyone can see about the wallet address you linked. It holds no key, so it can't trade, close or move anything.\nThe warning comes when the price is within 10% of your liquidation price, or halfway there if you started closer than that.\nPositions on Hyperliquid's partner markets, like stocks, aren't shown here.\nSharing shows your chats the coin, side, leverage and percent, never dollars or your address, and only where you already share your portfolio.");
  body.append(el("p", { class: "muted small", text: "Loading…" }));
  let d; try { d = await api("GET", "/api/hl/positions"); } catch (e) { return body.isConnected && hlFail(body, e, openHlPositions); }
  if (!body.isConnected) return;
  if (!d.accounts.length) return body.replaceChildren(cpNote("Link the wallet you use on Hyperliquid and your open positions show here. You sign once to prove it’s yours. Maces can’t trade with it."), S.me?.judge ? "" : cpFoot(cpBtn("Add a wallet", () => { closeBig(); openAddWallet(); }, true)));
  const pref = (k) => async (on, sw) => { sw.disabled = true; try { await api("PUT", "/api/hl/prefs", { [k]: on }); } catch (e) { sw.checked = !on; toast(errText(e)); } sw.disabled = false; };
  const one = (p) => { const off = p.liquidation && p.price ? (p.liquidation / p.price - 1) * 100 : null; return cpBox(cpRow([perpIcon(p.coin, 24), " ", hlSide(p.side, p.leverage), " " + p.coin], `${usd(p.sizeUsd, { whole: p.sizeUsd >= 100 })} position · in at ${px5(p.entry)}`, cpUsd(p.pnlUsd), pctCls(p.pnlUsd)),
    cpRow("Liquidation", off == null ? "None right now" : `${Math.abs(off).toFixed(0)}% ${off < 0 ? "below" : "above"} the price now`, p.liquidation ? px5(p.liquidation) : "—"), cpRow("Funding so far", null, cpUsd(-p.fundingUsd))); };
  if (d.accounts.length === 1) cpHead(body, "Hyperliquid", `${d.accounts[0].address.slice(0, 4)}…${d.accounts[0].address.slice(-4)} · view only`);
  body.replaceChildren(...d.accounts.flatMap(({ address, account: a }) => [d.accounts.length > 1 ? el("h3", { class: "cp-l", text: short(address) }) : "",
    !a ? el("p", { class: "muted small", text: "Hyperliquid didn’t answer for this wallet. Try again in a moment." }) : a.valueUsd != null ? el("div", { class: "p5-px" }, el("b", { class: "p5-big xl", text: "$" + a.valueUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }), el("span", { class: "muted small", text: "account value" }))
      : el("p", { class: "muted small", text: a.shared ? "This account keeps one balance across all of Hyperliquid, so its total is only right there." : "The account value couldn’t be read right now." })]), el("div", { class: "p5-lock" }, cpTag("Maces can’t trade or move this", "lock")),
    ...d.accounts.flatMap(({ account: a }) => a?.positions.map(one) || []), d.accounts.every(({ account: a }) => a && !a.positions.length) ? cpNote("No open positions.") : "",
    S.me?.judge ? "" : cpBox(cpSwitch("Warn me near liquidation", "Within 10% of it", d.prefs.warn, pref("warn")), cpSwitch("Share with my chats", "Off until you turn it on", d.prefs.share, pref("share"))),
    cpFoot(el("a", { class: "btn", href: "https://app.hyperliquid.xyz/portfolio", target: "_blank", rel: "noopener noreferrer" }, "Manage on Hyperliquid", icon("out", 13))));
}

// ---- Prediction markets: public odds from Polymarket, and a record of what people here said ----
// A prediction is only ever made by tapping Predict. It can't be edited or deleted. Buying is separate, further down.
const PM = { trade: {}, more: new Set(), prefs: { shown: true, suggest: true, hidden: [] }, chat: null, cards: [], tab: "popular", topic: "", span: "30d", lists: {}, sparks: {} };
const PM_TOPICS = { crypto: "Crypto", sports: "Sports", politics: "Politics", tech: "Technology", economics: "Economics", entertainment: "Entertainment" };
const PM_TABS = [["popular", "Popular"], ["mine", "Your chats"], ["new", "New"], ["ending", "Ending soon"]];
const predsOn = () => !!S.me?.predictions && PM.prefs.shown;
const PM_INFO = "Odds are what people on Polymarket pay for an answer. 64% means they think it happens about 64 times in 100. They move all day and can be wrong.\nFree predictions use your Maces account. Only named picks count in Top callers. Real trades require a separate wallet sign-in to Polymarket.";
function pmLogo(z = 16) {
  const v = svgEl("svg", { viewBox: "0 0 20 20", width: z, height: z, role: "img", "aria-label": "Polymarket", class: "pm-logo" });
  v.append(svgEl("rect", { width: 20, height: 20, rx: 5, fill: "#2354e6" }), svgEl("path", { d: "M5 6.6 14.6 4v12L5 13.4ZM5 6.6 14.6 10 5 13.4", fill: "none", stroke: "#fff", "stroke-width": 1.6, "stroke-linejoin": "round" })); return v;
}
const odd = (v) => (v == null ? "—" : v > 0 && v < .01 ? "<1%" : v > .99 && v < 1 ? ">99%" : (v > .5 ? 100 - Math.round((1 - v) * 100 + 1e-9) : Math.round(v * 100 + 1e-9)) + "%"); // both sides always add up to 100
const points = (v) => { const n = Math.round(v * 100); return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)} ${Math.abs(n) === 1 ? "pt" : "pts"}`; };
// Polymarket's days end at midnight in New York, so midnight belongs to the day before; a bare date is just that date.
function pmDay(v) { if (!v) return "No date"; const bare = /T00:00:00/.test(v), d = new Date(+new Date(v) - (bare ? 0 : 60_000)), o = { day: "numeric", month: "short", timeZone: bare ? "UTC" : "America/New_York" }; if (+d - Date.now() > 300 * 86400e3) o.year = "numeric"; return d.toLocaleDateString("en-GB", o); }
const pmSaid = (p) => (p.side === "a" ? p.a : p.b), pmShort = (t, n = 22) => (t.length > n ? t.slice(0, n - 1) + "…" : t);
const pmBar = (v, a = "Yes", b = "No") => el("div", { class: "p6-bar", role: "img", "aria-label": `${a} ${odd(v)}, ${b} ${odd(1 - v)}` }, el("i", { style: `width:${v * 100}%` }));
const pmSides = (v, a, b) => el("div", { class: "p6-yn" }, el("span", { text: `${a} ${odd(v)}` }), el("span", { text: `${b} ${odd(1 - v)}` }));
const pmState = { checking: ["Being checked", "Polymarket is working out the answer. It can take a few days."], disputed: ["Being checked", "Someone disputed the answer. It can take days."], split: ["No result", "Polymarket split it 50/50, so it counts as neither right nor wrong."] };
const pmLinks = (...k) => el("div", { class: "p6-lk" }, ...k), pmLink = (t, fn) => el("button", { type: "button", class: "link", onclick: fn }, t);
const pmUrl = (url, c, many) => (many && c?.slug ? `${url}/${c.slug}` : url);

async function loadPredPrefs() {
  if (!S.me?.predictions) return;
  try { PM.prefs = (await api("GET", "/api/predictions/prefs")).prefs; } catch { /* the defaults are fine */ }
  if (S.me.predictionTrades) try { PM.trade = (await api("GET", "/api/predictions/trade")).trade; } catch { /* asked again when they open it */ }
  if (S.convoId) loadPredCards(S.convoId);
}
async function loadPredCards(id) {
  if (!id) return;
  const show = predsOn() && PM.prefs.suggest;
  if (!show && !PM.cards.length) return;
  const data = show ? await api("GET", "/api/predictions/chat/" + id).catch(() => null) : { cards: [] };
  if (!data || id !== S.convoId) return;
  if (PM.chat === id && JSON.stringify(PM.cards) === JSON.stringify(data.cards)) return;
  PM.chat = id; PM.cards = data.cards;
  const log = $("messages"), stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  for (const row of log.querySelectorAll(".msg[data-mid]")) { row.querySelectorAll(".p6-card").forEach((x) => x.remove()); predCard(row, Number(row.dataset.mid)); }
  if (stick) log.scrollTop = log.scrollHeight;
}

// 4. In the chat: a market that fits the message. Nobody has predicted anything yet.
function predCard(row, mid) {
  if (!predsOn() || !PM.prefs.suggest || PM.chat !== S.convoId) return;
  const c = PM.cards.find((x) => x.mid === mid); if (!c) return;
  const chat = S.convoId, view = () => openPred(c.event, { chat, market: c.market }), live = c.market && c.status === "open", judge = S.me?.judge;
  const away = pmLink("Not this", async () => { try { await api("POST", "/api/predictions/dismiss", { message: mid }); PM.cards = PM.cards.filter((x) => x !== c); row.querySelector(".p6-card")?.remove(); } catch (e) { toast(errText(e)); } });
  const card = el("div", { class: "p5-card p6-card" }, el("div", { class: "p5-hd" }, el("span", { class: "muted small", text: "Matching prediction" }), c.slug ? el("a", { class: "pm-out", href: "https://polymarket.com/event/" + c.slug, target: "_blank", rel: "noopener noreferrer", "aria-label": "Open on Polymarket", title: "Open on Polymarket" }, pmLogo(16), icon("out", 13)) : el("small", {}, pmLogo(14), "Polymarket")),
    el("p", { class: "p6-q", text: c.question || c.title }),
    ...(!c.market ? [el("p", { class: "muted small", text: "It has several answers to choose from." }), el("div", { class: "p5-act" }, el("button", { type: "button", class: "btn", onclick: view }, "See choices"))]
      : [c.result != null ? el("p", { class: "p6-done", text: c.result === .5 ? "No clear answer" : `Decided: ${c.result ? c.a : c.b}` }) : c.fresh ? pmSides(c.odds, c.a, c.b) : el("p", { class: "muted small", text: "Odds aren't up to date. Open the market to see them." }),
        c.result != null || !c.fresh ? "" : pmBar(c.odds, c.a, c.b), el("div", { class: "p6-ends muted small" }, el("span", { text: `Volume ${money(c.volume)}` }), el("span", { text: c.status === "open" ? `Ends ${pmDay(c.ends)}` : c.result == null ? "Being checked" : `Ended ${pmDay(c.ends)}` })),
        live && !judge ? el("div", { class: "p5-act" }, ...["a", "b"].map((s) => el("button", { type: "button", class: "btn", onclick: () => openPredict({ event: c.event, market: c.market, side: s, chat }) }, `Predict ${pmShort(c[s], 14)}`))) : ""]),
    pmLinks(c.market ? pmLink("View market", view) : "", c.market && !judge ? pmLink("Share", () => sharePost(c.question, pmText({ question: c.question, a: c.a, b: c.b, odds: c.odds, status: c.status, result: c.result }, `https://polymarket.com/event/${c.slug}`))) : "", judge ? "" : away),
    ...c.said.map((p) => el("button", { type: "button", class: "p6-said", onclick: () => openPrediction(p.id) }, avatar(p.who, "sm", false, p.isYou ? S.me?.pic : p.pic), el("span", {}, el("b", { text: p.who }), ` said ${pmSaid(p)} at ${odd(p.odds)}`))),
    c.more ? el("button", { type: "button", class: "link small p6-more", onclick: view }, `and ${c.more} more`) : "");
  (row.querySelector(".body") || row).after(card);
}
const pmText = (c, url) => `${c.question}\n${c.result != null ? (c.result === .5 ? "No clear answer" : `Decided: ${c.result ? c.a : c.b}`) : `${c.a} ${odd(c.odds)}, ${c.b} ${odd(1 - c.odds)} on Polymarket`}\n${url}`;
/** Anything Maces writes into a chat is shown in full first, and goes only when you say so.
 *  What other people predicted goes back to their own chat only (`only`), never to another one. */
function sharePost(title, text, back, only) {
  const chats = S.convos.filter((c) => c.kind !== "channel"); let to = only || (!ovAll() && S.convoId) || chats[0]?.id;
  if (!to) return toast("Follow a chat first, then you can share there");
  const name = () => S.convos.find((c) => c.id === to)?.title || "your chat", body = cpCard("Share", " "), who = el("b"), err = el("p", { class: "err small", role: "alert" });
  const say = () => { cpHead(body, "Share", `To ${name()}`); who.textContent = `Everyone in ${name()} will see this`; }; 
  body.append(!only && chats.length > 1 ? cpBox(cpRow("Chat", null, el("select", { class: "field p5-pick", "aria-label": "Chat", onchange: (ev) => { to = Number(ev.target.value); say(); } }, ...chats.map((c) => el("option", { value: String(c.id), text: c.title || "Chat", selected: c.id === to }))))) : "",
    el("div", { class: "so-post" }, who, el("p", { text })), err, cpFoot(cpBtn("Post now", async (b) => { b.disabled = true; err.textContent = ""; try { await api("POST", `/api/conversations/${to}/messages`, { body: text }); closeBig(); toast("Posted to " + name()); if (to === S.convoId) loadMessages(); } catch (e) { err.textContent = errText(e); b.disabled = false; } }, true), cpBtn(back ? "Back" : "Cancel", back || closeBig)));
  say();
}

// Pinned predictions sit in the same list as pinned coins.
const pinnedPreds = (all) => !predsOn() ? [] : all ? PM.mine || [] : PM.pinFor === S.convoId ? PM.pins || [] : [];
async function loadPinnedPreds(id) {
  if (id === 0 || !S.me?.predictions) return;
  const d = await api("GET", "/api/predictions/pinned" + (id ? "?chat=" + id : "")).catch(() => null);
  if (!d || (id && id !== S.convoId)) return;
  if (id) { PM.pinFor = id; PM.pins = d.pinned; } else PM.mine = d.pinned;
  if (S.gen) renderMarketRow();
  if (id) renderPinBar();
}
const predTone = (p) => p.right != null ? (p.right ? " win" : " loss") : "";
const predMoved = (p) => p.right != null ? (p.right ? "Right" : "Wrong") : p.result != null ? "No clear answer" : p.now == null || !p.fresh ? "" : `${points(p.now - p.odds)} since`;
function predRow(p, all) {
  const open = () => openPrediction(p.id), who = all ? S.convos.find((c) => c.id === p.chat)?.title || "A chat" : p.who;
  const row = el("div", { class: "mpin x-able", role: "listitem" },
    el("button", { type: "button", class: "mpin-main", "aria-label": `${pmSaid(p)}: ${p.question}. See the prediction`, onclick: open }, el("span", { class: "pin-pm cpic" }, pmLogo(34)), el("b", { class: "pin-q", text: p.question }),
      el("span", { class: "mpin-sub", text: `${who} · ${ago(p.at)}` }), el("span", { class: "mpin-meta" }, el("span", { text: `Said ${pmShort(pmSaid(p), 18)} at ${odd(p.odds)}` }))),
    el("span", { class: "mpin-spark", "aria-hidden": "true" }),
    el("span", { class: "mpin-fig" }, el("span", { class: "mpin-now", text: p.result != null ? "Decided" : odd(p.now) }), el("span", { class: "mpin-pct" + predTone(p), text: predMoved(p) })),
    el("span", { class: "pc-risk small muted", text: p.result != null ? "" : pmDay(p.ends) }),
    el("span", { class: "mpin-end" }, el("button", { type: "button", class: "mpin-q", "aria-label": "Open the market", title: "Open the market", onclick: () => openPred(p.event, { chat: p.chat, market: p.market }) }, icon("chart", 15), el("span", { text: "Market" })),
      all ? "" : el("button", { type: "button", class: "mpin-q", "aria-label": "Quote this prediction in chat", title: "Quote", onclick: () => quotePred(p) }, icon("quote", 15), el("span", { text: "Quote" }))));
  row.addEventListener("click", (ev) => { if (!ev.target.closest("button, a")) open(); });
  return row;
}
const quotePred = (p) => insertText(`${p.question}\n${p.isYou ? "I" : p.who} said ${pmSaid(p)} at ${odd(p.odds)}${p.result == null && p.now != null ? `, now ${odd(p.now)}` : ""}\n`);

// 1. Predictions in Market.
const pmMeta = (m, under) => [(m.league || PM_TOPICS[m.topic]) === under ? "" : m.league || PM_TOPICS[m.topic], m.result != null ? "decided" : pmWhen(m), `${money(m.volume)} traded`, m.choices > 1 && m.result == null ? `${m.choices} choices` : ""].filter(Boolean).join(" · ");
const pmLabel = (m) => m.result === .5 ? "No clear answer" : m.result != null ? "Decided" : m.label ?? m.a;
const pmFig = (m) => m.result != null ? (m.result === .5 ? "50/50" : pmShort(m.result ? m.a : m.b, 12)) : odd(m.odds);
const pmGo = (m) => openPred(m.event, { market: m.choices ? null : m.market });
const predItem = (m, under) => el("div", { class: "x-item" }, el("button", { type: "button", class: "p6-row", "aria-label": `${m.title} ${pmLabel(m)} ${pmFig(m)}`, onclick: () => pmGo(m) },
  el("span", {}, el("b", { text: m.title }), el("small", { text: pmMeta(m, under) }), m.predicted ? el("small", { class: "p5-said", text: `${nOf(m.predicted, "prediction")} in your chats` }) : ""),
  el("span", {}, el("b", { text: pmFig(m) }), el("small", { text: pmShort(pmLabel(m), 26) }), m.change24h == null || m.result != null ? "" : el("small", { class: "p6-ch", text: `${points(m.change24h)} 24h` }))), predActs(m));
/** The same actions as a coin. With several choices they are about the one shown, and each card names it. */
const predActs = (m, tools) => { const t = { event: m.event, market: m.market }; return S.me?.judge || m.result != null || !m.market ? "" : rowActs(!tools && ptState() !== "none" && ["swap", m.choices > 1 ? "Buy" : `Buy ${pmShort(m.a, 12)}`, () => (m.choices > 1 ? pmGo(m) : ptGo({ ...t, side: "a" })), m.choices > 1 ? "See the choices to buy" : `Buy ${m.a}`],
  ["pin", "Pin", () => openPredict({ ...t, side: "a" }), "Pin your prediction"], ["bell", "Alert", () => openPredAlert(t), "Set an alert"], ["share", "Share", () => sharePost(m.title, pmShare(m)), "Share in a chat"]); };
const pmShare = (m) => `${m.title}\n${m.choices > 1 && m.label ? m.label : m.a}: ${odd(m.odds)} on Polymarket\n${pmLinkOf(m)}`;
const pmLinkOf = (m) => (m.slug ? "https://polymarket.com/event/" + m.slug : "https://polymarket.com");
/** Alerts on a market, whether or not you predicted anything. */
async function openPredAlert({ event, market }, back) {
  const body = cpCard("Alerts", "Polymarket", "Sent to your own chat, never to a group. A big move means 10 points or more in a day."); body.append(el("p", { class: "muted small", text: "Loading…" }));
  let w; try { w = await api("GET", `/api/predictions/events/${event}/watch?market=${market}`); } catch (e) { return body.isConnected && hlFail(body, e, () => openPredAlert({ event, market }, back)); }
  if (!body.isConnected) return;
  const flip = (k) => async (on, sw) => { sw.disabled = true; try { await api("PUT", `/api/predictions/events/${event}/watch`, { market, [k]: on }); toast(on ? "Alert set" : "Alert off"); } catch (e) { sw.checked = !on; toast(errText(e)); } sw.disabled = false; };
  body.replaceChildren(el("p", { class: "p6-q", text: w.question }), cpBox(cpSwitch("When the odds move a lot", "10 points or more in a day", w.watch.moves, flip("moves")), cpSwitch("When it’s decided", null, w.watch.decided, flip("decided"))), cpFoot(cpBtn(back ? "Back" : "Done", back || closeBig, true)));
}
/** When a match starts, or how long is left. */
function pmWhen(m) {
  const d = new Date(m.starts || m.ends || NaN), left = d - Date.now(); if (isNaN(d)) return "no end date";
  if (m.starts) { const day = (x) => new Date(x).toDateString(), n = Date.now(); return left < 0 ? "playing now" : `${day(d) === day(n) ? "today" : day(d) === day(n + 86400e3) ? "tomorrow" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`; }
  return left < 0 ? `ended ${pmDay(m.ends)}` : left < 3600e3 ? "ends within the hour" : left < 86400e3 ? `ends in ${Math.floor(left / 3600e3)}h` : `ends ${pmDay(m.ends)}`;
}
/** A list in groups: by topic under Popular, by league under Sports, by day under Ending soon. */
function predGroups(rows, redraw, q) {
  const soon = (m) => { const h = (new Date(m.starts || m.ends) - Date.now()) / 36e5; return h < 24 ? "Next 24 hours" : h < 168 ? "This week" : "Later"; };
  const by = q || PM.tab === "new" || PM.tab === "mine" ? null : PM.tab === "ending" ? soon : !PM.topic ? (m) => m.topic : PM.topic === "sports" ? (m) => m.league || "More sports" : null;
  const out = [], put = (m) => { out.push({ m }); if (!m.more?.length) return; const on = PM.more.has(m.market); if (on) out.push(...m.more.map((x) => ({ m: x, sub: true }))); out.push({ m, like: on ? "Show fewer" : `${m.more.length} more like this` }); };
  if (!by) { rows.forEach(put); return out; }
  const g = new Map(); for (const m of rows) { const k = by(m); if (!g.has(k)) g.set(k, []); g.get(k).push(m); }
  const byTopic = PM.tab === "popular" && !PM.topic;
  for (const [k, list] of g) { out.push({ head: byTopic ? PM_TOPICS[k] : k, all: byTopic && list.length > 5 ? () => { PM.topic = k; redraw(); } : null }); (byTopic ? list.slice(0, 5) : list).forEach(put); }
  return out;
}
const pmHead = (x) => [el("b", { text: x.head }), x.all ? el("button", { type: "button", class: "link small", "aria-label": `See all ${x.head}`, onclick: x.all }, "See all") : ""];
const pmMore = (x, draw) => el("button", { type: "button", class: "link small p6-like", "aria-expanded": String(PM.more.has(x.m.market)), onclick: () => { PM.more.has(x.m.market) ? PM.more.delete(x.m.market) : PM.more.add(x.m.market); draw(); } }, x.like);
/** The same list in rows, for the side panel and for phones. */
function predListOf(rows, redraw, draw, q) {
  const all = predGroups(rows, redraw, q); let under = "";
  return [...all.slice(0, EXP.shown).map((x) => { if (x.head) { under = x.head; return el("div", { class: "p6-sec" }, ...pmHead(x)); } if (x.like) return pmMore(x, draw); const r = predItem(x.m, under); if (x.sub) r.classList.add("sub"); return r; }), moreRows(all.length, draw)];
}
async function predRows(fresh) {
  const k = PM.tab + "|" + PM.topic, had = PM.lists[k];
  if (!fresh && had && Date.now() - had.at < 60_000) return had.rows;
  const { markets } = await api("GET", PM.tab === "mine" ? "/api/predictions/mine" : `/api/predictions/markets?sort=${PM.tab}${PM.topic ? "&topic=" + PM.topic : ""}`);
  const rows = PM.tab === "mine" && PM.topic ? markets.filter((m) => m.topic === PM.topic) : markets; PM.lists[k] = { at: Date.now(), rows }; return rows;
}
const predTabs = (redraw) => el("div", { class: "cf-tabs set-app-tabs ex-tabs p6-tabs", role: "radiogroup", "aria-label": "Show predictions" }, ...PM_TABS.map(([k, t]) => el("button", { type: "button", role: "radio", class: "cf-tab" + (PM.tab === k ? " on" : ""), "aria-checked": String(PM.tab === k), onclick: () => { PM.tab = k; redraw(); } }, t)));
const predTopics = (redraw) => pickMenu({ label: "Topic", menu: "Show topics", value: PM.topic, change: (t) => { PM.topic = t; redraw(); }, items: [["", "All topics"], ...Object.entries(PM_TOPICS).filter(([k]) => !PM.prefs.hidden.includes(k))] });
const predSource = () => el("span", { class: "p6-src" }, pmLogo(), el("span", { text: "Odds from Polymarket" }), infoDot("Prediction markets", PM_INFO));
const predEmpty = () => (PM.tab === "mine" ? "No predictions in your chats yet. Open a market and tap Predict." : "Nothing here right now. Try another topic.");
async function drawPredList(pane) {
  EXP.shown = 40;
  const redraw = () => { pane.textContent = ""; drawPredList(pane); }, list = el("div", { class: "p6-list", "aria-live": "polite" }, el("p", { class: "muted small", text: "Loading…" }));
  pane.append(predTabs(redraw), el("div", { class: "p6-ctl" }, predSource(), predTopics(redraw), wide.matches ? compactSwitch(true, () => { closeDrawer(); openTerminal(); }) : ""), list);
  let rows; const live = () => list.isConnected && !$("drawer").hidden;
  const draw = () => list.replaceChildren(...(rows.length ? predListOf(rows, redraw, draw) : [el("p", { class: "muted", text: predEmpty() })]), el("p", { class: "drawer-foot", text: ptState() === "none" ? "Predictions here use no money. Odds from Polymarket." : "Prices from Polymarket. If you buy, you can lose what you put in." }));
  try { rows = await predRows(); if (live()) draw(); }
  catch (e) { if (live()) list.replaceChildren(el("p", { class: "err", text: errText(e) }), el("button", { type: "button", class: "btn small", text: "Try again", onclick: redraw })); return; }
  clearTimeout(EXP.live);
  const again = async () => { if (!live()) return; if (document.visibilityState === "visible") { try { rows = await predRows(true); } catch { /* keep the old rows */ } if (live()) draw(); } EXP.live = setTimeout(again, 60_000); };
  EXP.live = setTimeout(again, 60_000);
}
// The full-width table, for desktop with Compact off.
async function loadPredTable() {
  const T = TERM.el, req = TERM.request = {}, ok = () => TERM.el === T && TERM.request === req && TERM.view === "preds"; if (!T) return;
  if (!T.wrap.querySelector("table")) T.wrap.replaceChildren(exploreSkeleton());
  let rows; try { rows = TERM.q ? (await api("GET", "/api/predictions/search?q=" + encodeURIComponent(TERM.q))).markets : await predRows(TERM.at && Date.now() - TERM.at > 55_000); if (!ok()) return; TERM.at = Date.now(); TERM.failed = false; }
  catch (e) { if (!ok()) return; TERM.failed = true; drawLive(); if (!T.wrap.querySelector("table")) T.wrap.replaceChildren(el("p", { class: "err tm-empty", text: errText(e) }), el("button", { type: "button", class: "btn small", text: "Try again", onclick: loadPredTable })); return; }
  drawLive(); const regroup = () => { EXP.shown = 40; drawCtrl(); loadTerm(); };
  const th = (t, l) => el("th", { scope: "col", class: "p6-th" + (l ? " l" : "") }, t), judge = S.me?.judge;
  const row = (m, sub) => { const s = m.split, spark = el("td", { class: "p6-sp", "data-m": m.market }); pmSpark(spark, PM.sparks[m.market]);
    const share = s ? (s.a >= s.b ? [s.a / s.people, m.a] : [s.b / s.people, m.b]) : null, one = !(m.choices > 1) && m.result == null;
    return el("tr", { class: sub ? "sub" : null }, el("td", { class: "p6-tq" }, el("button", { type: "button", class: "tm-tok", onclick: () => pmGo(m) }, el("b", { text: m.title })), el("div", { class: "muted small", text: [m.league || PM_TOPICS[m.topic], m.choices > 1 ? `${m.choices} choices` : ""].filter(Boolean).join(" · ") })),
      el("td", {}, el("b", { class: "p6-od", text: pmFig(m) }), el("div", { class: "muted small", text: pmShort(pmLabel(m)) })), el("td", { text: m.change24h == null ? "—" : points(m.change24h) }), spark, el("td", { text: money(m.volume) }), el("td", { text: pmWhen(m).replace(/^ends (?!within)/, "") }),
      el("td", { class: "p6-tg" }, s ? [el("div", { class: "small", text: `${Math.round(share[0] * 100)}% ${pmShort(m.choices > 1 ? `${share[1]} on ${m.label}` : share[1], 26)} · ${s.people} ${s.people === 1 ? "person" : "people"}` }), pmBar(share[0], share[1], "the rest")] : el("span", { class: "muted small", text: m.predicted ? nOf(m.predicted, "prediction") : "Nobody yet" })),
      el("td", {}, one && !judge ? el("span", { class: "p6-two" }, ...["a", "b"].map((k) => ptState() !== "none" ? ptBuyBtn({ event: m.event, market: m.market }, k, pmShort(m[k], 12), k === "a" ? m.odds : 1 - m.odds, "small") : el("button", { type: "button", class: "btn small", onclick: () => openPredict({ event: m.event, market: m.market, side: k }) }, `Predict ${pmShort(m[k], 12)}`))) : el("button", { type: "button", class: "btn small", onclick: () => pmGo(m) }, m.choices > 1 ? "See choices" : "View")), el("td", { class: "p6-acts" }, predActs(m, true)));
  };
  const draw = () => {
    if (!ok()) return;
    const top = T.wrap.querySelector(".tm-scroll")?.scrollTop || 0, all = predGroups(rows, regroup, TERM.q), entries = all.slice(0, EXP.shown), shown = entries.filter((x) => x.m && !x.like).map((x) => x.m);
    if (narrowTerm.matches && rows.length) { T.wrap.replaceChildren(el("div", { class: "tm-scroll tm-list p6-list" }, ...predListOf(rows, regroup, draw, TERM.q))); T.wrap.firstChild.scrollTop = top; return; }
    T.wrap.replaceChildren(rows.length ? el("div", { class: "tm-scroll" }, el("table", { class: "tm-table p6-t" }, el("thead", {}, el("tr", {}, th("Question", 1), th("Odds"), th("24h"), th("7 days", 1), th("Traded"), th("When"), th("Your chats", 1), th(""), th(""))), el("tbody", {}, ...entries.map((x) => x.head ? el("tr", { class: "p6-tsec" }, el("th", { colspan: "9", scope: "colgroup" }, el("div", { class: "p6-sec" }, ...pmHead(x)))) : x.like ? el("tr", { class: "p6-tlike" }, el("td", { colspan: "9" }, pmMore(x, draw))) : row(x.m, x.sub)))), moreRows(all.length, draw)) : el("p", { class: "muted tm-empty", text: TERM.q ? termNone() : predEmpty() }));
    const sc = T.wrap.querySelector(".tm-scroll"); if (sc) sc.scrollTop = top;
    const need = PM.tab === "mine" && !TERM.q ? [] : shown.map((m) => m.market).filter((m) => !PM.sparks[m]);
    for (let i = 0; i < need.length; i += 20) { const part = need.slice(i, i + 20); api("GET", "/api/predictions/sparks?m=" + part.join(",")).then((r) => { Object.assign(PM.sparks, r.sparks); if (ok()) for (const td of T.wrap.querySelectorAll(".p6-sp")) if (part.includes(td.dataset.m)) pmSpark(td, PM.sparks[td.dataset.m]); }).catch(() => {}); }
  };
  draw();
}
function pmSpark(slot, v) {
  slot.textContent = ""; if (!v || v.length < 2) return;
  const lo = Math.min(...v), hi = Math.max(...v), r = Math.max(hi - lo, .04), mid = (lo + hi) / 2, svg = svgEl("svg", { viewBox: "0 0 110 30", width: 110, height: 30, role: "img", "aria-label": `Odds over 7 days: from ${odd(v[0])} to ${odd(v.at(-1))}` });
  svg.append(svgEl("path", { class: "p5-line", d: "M" + v.map((x, i) => `${(2 + i * 106 / (v.length - 1)).toFixed(1)} ${(15 - (x - mid) / r * 24).toFixed(1)}`).join("L") })); slot.append(svg);
}

// 2 and 3. One market, or the list of its choices.
async function openPred(event, { chat = ovAll() ? null : S.convoId, market = null, back = false } = {}) {
  const body = cpCard("Prediction", "Polymarket", PM_INFO);
  body.append(el("p", { class: "muted small", text: "Loading…" }));
  let d; try { d = await api("GET", `/api/predictions/events/${event}${chat ? "?chat=" + chat : ""}`); } catch (e) { return body.isConnected && hlFail(body, e, () => openPred(event, { chat, market, back })); }
  if (!body.isConnected) return;
  const e = d.event, sub = ["Polymarket", PM_TOPICS[e.topic]].filter(Boolean).join(" · "), c = market ? e.choices.find((x) => x.id === market) : e.choices.length === 1 ? e.choices[0] : null;
  return c ? predOne(body, e, c, d.said.filter((p) => p.market === c.id), chat, sub) : predChoices(body, e, chat, sub);
}
const pmRules = (text) => { const more = el("div", { class: "p6-rules", hidden: true, text: text || "Polymarket gives no rules for this one." }), b = el("button", { type: "button", class: "so-row", "aria-expanded": "false", onclick: () => { more.hidden = !more.hidden; b.setAttribute("aria-expanded", String(!more.hidden)); } }, el("span", { class: "so-t" }, el("b", { text: "How it’s decided" }), el("small", { text: "Polymarket’s exact rules for this market" })), icon("chev", 16)); return [b, more]; };
const pmOut = (url) => el("a", { class: "link", href: url, target: "_blank", rel: "noopener noreferrer" }, "View on Polymarket", icon("out", 13));
const pmTraded = (v) => cpRow("Traded so far", "Little money means odds move easily", money(v));
const pmGroup = (s, a, b, all) => el("div", { class: "p6-box" }, el("div", { class: "p6-gh" }, el("b", { text: all ? "Your chats" : "Your group" }), el("span", { class: "muted small", text: `${s.people} ${s.people === 1 ? "person" : "people"} predicted` })), pmSides(s.a / s.people, a, b), pmBar(s.a / s.people, a, b), el("div", { class: "p6-ends muted small" }, ...[s.a, s.b].map((n) => el("span", { text: `${n} ${n === 1 ? "person" : "people"}` }))));
const pmPeople = (list) => list.map((p) => el("button", { type: "button", class: "so-row", onclick: () => openPrediction(p.id) }, avatar(p.who, "sm", false, p.isYou ? S.me?.pic : p.pic), el("span", { class: "so-t" }, el("b", { text: p.who }), el("small", { text: `Said ${pmSaid(p)} at ${odd(p.odds)} · ${ago(p.at)}` })), p.right != null ? el("span", { class: "so-n" + (p.right ? " win" : " loss"), text: p.right ? "Right" : "Wrong" }) : el("span", { class: "so-n", text: p.result != null || !p.fresh || p.status !== "open" ? "" : points(p.now - p.odds) })));
function predOne(body, e, c, said, chat, sub) {
  const many = e.choices.length > 1, url = pmUrl(e.url, c, many), open = c.status === "open", game = c.a !== "Yes", plot = el("div", { class: "p5-chart" }), moved = el("span", { class: "muted small" }), base = `chance ${game ? "for " + c.a : "of Yes"}`;
  cpHead(body, c.question, sub); moved.textContent = base;
  const load = async () => {
    plot.replaceChildren(el("p", { class: "muted small", text: "Loading…" })); const span = PM.span;
    try {
      const { points: h } = await api("GET", `/api/predictions/events/${e.id}/history?market=${c.id}&span=${span}`); if (!plot.isConnected || span !== PM.span) return;
      const pts = h.map((p) => ({ t: p.t, v: p.odds })); if (open && pts.length) pts.push({ t: Date.now() / 1000, v: c.odds });
      const by = pts.length > 1 ? Math.round((pts.at(-1).v - pts[0].v) * 100) : 0; moved.textContent = base + (pts.length > 1 ? ` · ${by ? `${by > 0 ? "up" : "down"} ${nOf(Math.abs(by), "point")}` : "unchanged"}${span === "all" ? " since it started" : ` in ${{ "24h": "24 hours", "7d": "7 days", "30d": "30 days" }[span]}`}` : "");
      lineChart(plot, pts, { name: `Chance ${game ? "for " + c.a : "of Yes"}`, show: odd, clock: span === "24h", marks: said.map((p) => ({ v: p.side === "a" ? p.odds : 1 - p.odds, text: `${pmShort(p.who, 18)} said ${pmShort(pmSaid(p), 14)}, ${odd(p.odds)}` })) });
    } catch (x) { if (plot.isConnected) plot.replaceChildren(el("p", { class: "muted small", text: errText(x) })); }
  };
  const list = said.length ? cpBox(...pmPeople(said.slice(0, 6))) : "";
  body.replaceChildren(many ? el("button", { type: "button", class: "link small p6-back", onclick: () => openPred(e.id, { chat }) }, icon("chev", 14), "All choices") : "",
    c.result != null ? el("div", { class: "p5-px" }, el("b", { class: "p5-big xl", text: c.result === .5 ? "No clear answer" : `Decided: ${c.result ? c.a : c.b}` })) : el("div", { class: "p5-px" }, el("b", { class: "p5-big xl", text: odd(c.odds) }), moved),
    open ? "" : pmState[c.status] ? cpNote(`${pmState[c.status][0]}. ${pmState[c.status][1]}`) : "",
    cpSeg("Chart range", [["24h", "24h"], ["7d", "7d"], ["30d", "30d"], ["all", "All"]], PM.span, (v) => { PM.span = v; load(); }), plot,
    c.split ? pmGroup(c.split, c.a, c.b, !chat) : "", list, cpBox(pmTraded(c.volumeUsd), cpRow(open ? "Ends" : "Ended", null, pmDay(c.ends)), ...pmRules(c.rules)),
    open && !S.me?.judge ? el("div", { class: "pt-foot" }, c.tradable && ptState() !== "none" ? ptPair({ event: e.id, market: c.id, chat }, c.a, c.b, c.odds, true) : "",
      actBar(["pin", "Pin call", () => openPredict({ event: e.id, market: c.id, side: "a", chat }), !c.tradable || ptState() === "none"], ["bell", "Alert", () => openPredAlert({ event: e.id, market: c.id }, () => openPred(e.id, { chat, market: c.id }))], ["share", "Share", () => sharePost(c.question, pmText(c, url), () => openPred(e.id, { chat, market: c.id }))])) : "",
    pmLinks(pmOut(url), open || S.me?.judge ? "" : pmLink("Share", () => sharePost(c.question, pmText(c, url), () => openPred(e.id, { chat, market: c.id })))));
  load();
}
function predChoices(body, e, chat, sub) {
  const open = e.choices.filter((c) => c.status === "open"), real = open.filter((c) => c.odds > .03 && c.odds < .97), rest = open.filter((c) => !real.includes(c)), all = [...real, ...rest, ...e.choices.filter((c) => c.status !== "open")];
  let shown = Math.min(8, real.length || 4); const box = el("div", { class: "p6-box p6-ch-l" }), more = el("button", { type: "button", class: "link small", onclick: () => { shown += 10; draw(); } });
  cpHead(body, e.title, sub);
  const draw = () => { box.replaceChildren(...all.slice(0, shown).map((c) => el("button", { type: "button", class: "p6-row", onclick: () => openPred(e.id, { chat, market: c.id }) }, el("span", {}, el("b", { text: c.name || (c.a !== "Yes" ? `${c.a} or ${c.b}` : c.question) }), c.result != null ? "" : pmBar(c.odds, c.a, c.b), c.split ? el("small", { class: "p5-said", text: `${nOf(c.split.people, "prediction")} in ${chat ? "this chat" : "your chats"}` }) : ""),
    el("span", {}, el("b", { text: pmFig(c) }), el("small", { class: "p6-ch", text: c.result != null ? "Decided" : c.status !== "open" ? "Being checked" : c.change24h == null ? "" : `${points(c.change24h)} 24h` })))));
    more.hidden = shown >= all.length; more.textContent = shown >= real.length && rest.length ? `Show ${Math.min(10, all.length - shown)} that are nearly decided` : `Show ${Math.min(10, all.length - shown)} more`; };
  draw();
  body.replaceChildren(cpNote("Each one is its own Yes or No. Tap one to buy it, pin a call or set an alert."), box, more, cpBox(pmTraded(e.volume), ...pmRules(e.choices[0].rules)),
    cpFoot(el("a", { class: "btn primary", href: e.url, target: "_blank", rel: "noopener noreferrer" }, "View on Polymarket", icon("out", 13)), S.me?.judge ? "" : cpBtn("Share", () => sharePost(e.title, `${e.title}\n${all.slice(0, 3).map((c) => `${c.name || c.a} ${odd(c.odds)}`).join(", ")} on Polymarket\n${e.url}`, () => openPred(e.id, { chat })))));
}

// 5. Predict. The odds it counts from are read again on the server at that moment.
async function openPredict({ event, market, side, chat = ovAll() ? null : S.convoId }) {
  const chats = S.convos.filter((c) => c.kind !== "channel"); if (!chats.some((c) => c.id === chat)) chat = chats[0]?.id;
  if (!chat) return toast("Follow a chat first, then you can predict there");
  const titleOf = (id) => S.convos.find((c) => c.id === id)?.title || "your chat", body = cpCard("Make a prediction", `To ${titleOf(chat)}`, "Maces saves your choice, chat, time and live Polymarket odds under your Maces account. Turning off your name hides it from the chat.\nTop callers compares you with the odds: being right about something unlikely counts for more than a safe pick.");
  body.append(el("p", { class: "muted small", text: "Loading…" }));
  let d; try { d = await api("GET", `/api/predictions/events/${event}?chat=${chat}`); } catch (e) { return body.isConnected && hlFail(body, e, () => openPredict({ event, market, side, chat })); }
  const c = d.event.choices.find((x) => x.id === market); if (!body.isConnected) return;
  if (!c) return body.replaceChildren(cpNote("Polymarket doesn’t have that market any more."), cpFoot(cpBtn("Close", closeBig)));
  if (c.status !== "open") return openPred(event, { chat, market });
  let named = true, tell = true; const now = el("b"), err = el("p", { class: "err small", role: "alert" }), note = cpNote("");
  const go = cpBtn("", async (b) => { err.textContent = ""; b.disabled = true; try { const r = await api("POST", "/api/predictions", { chat, event, market, side, named, tell }); PM.lists = {}; toast(`Pinned: you said ${side === "a" ? c.a : c.b}`); loadPredCards(S.convoId); loadPinnedPreds(S.convoId); loadPinnedPreds(null); openPrediction(r.id); } catch (e) { err.textContent = errText(e); b.disabled = false; } }, true);
  const words = () => { go.textContent = `Predict ${pmShort(side === "a" ? c.a : c.b, 18)}`; now.textContent = odd(side === "a" ? c.odds : 1 - c.odds); note.textContent = "Free pick on your Maces account. No purchase or Polymarket login. " + (named ? "It counts in Top callers." : "Your name is hidden in chat and this pick is unranked.") + " Picks can’t be deleted."; };
  words();
  body.replaceChildren(el("p", { class: "p6-q", text: c.question }), cpSeg("Your side", [["a", pmShort(c.a, 24)], ["b", pmShort(c.b, 24)]], side, (v) => { side = v; words(); }),
    cpBox(cpRow("Odds now", "Your prediction counts from here", now), cpRow("Ends", "Then Polymarket decides the answer", pmDay(c.ends))),
    cpBox(ovAll() && chats.length > 1 ? cpRow("Chat", null, el("select", { class: "field p5-pick", "aria-label": "Chat", onchange: (ev) => { chat = Number(ev.target.value); cpHead(body, "Make a prediction", `To ${titleOf(chat)}`); } }, ...chats.map((x) => el("option", { value: String(x.id), text: x.title || "Chat", selected: x.id === chat })))) : "",
      cpSwitch("Show my name in this chat", "Off: only your side is counted", named, (v) => { named = v; words(); }), cpSwitch("Tell me when it’s decided", null, tell, (v) => { tell = v; })), note, err, cpFoot(go, cpBtn("Cancel", closeBig)));
}

// 6 and 7. One prediction: how the odds moved, and apart from that, who was right.
async function openPrediction(id) {
  const body = cpCard("Prediction", "Polymarket", "The big number is how far the odds moved towards what was said. That isn't the same as being right: only the final answer decides that, and only that counts in Top callers.");
  body.append(el("p", { class: "muted small", text: "Loading…" }));
  let d; try { d = await api("GET", `/api/predictions/${id}`); } catch (e) { return body.isConnected && hlFail(body, e, () => openPrediction(id)); }
  if (!body.isConnected) return;
  const p = d.prediction, s = d.split, view = () => openPred(p.event, { chat: p.chat, market: p.market }), judge = S.me?.judge, q = el("p", { class: "p6-q", text: p.question });
  const share = (t) => (judge ? "" : cpBtn(t, () => sharePost(p.question, `${p.question}\n${p.result != null ? `${p.result === .5 ? "No clear answer" : `Decided: ${p.result ? p.a : p.b}`}\nThis chat: ${s.right} of ${s.people} right` : `${p.isYou ? "I" : p.named ? p.who : "Someone"} said ${pmSaid(p)} at ${odd(p.odds)}, now ${odd(p.now)}`}\nOdds from Polymarket. No money used.`, () => openPrediction(id), p.result == null && p.isYou ? null : p.chat), p.result != null));
  if (p.result != null) {
    cpHead(body, p.result === .5 ? "No clear answer" : `Decided: ${p.result ? p.a : p.b}`, `Polymarket · ${pmDay(p.ends)}`);
    const rest = d.said.slice(2), n = rest.length + s.unnamed.people, ok = rest.filter((x) => x.right).length + s.unnamed.right, hid = el("div", { hidden: true }, ...pmPeople(rest), s.unnamed.people ? cpRow(`${s.unnamed.people} without a name`, null, p.result === .5 ? "" : `${s.unnamed.right} right`) : "");
    const more = n ? el("button", { type: "button", class: "so-row", "aria-expanded": "false", onclick: () => { hid.hidden = !hid.hidden; more.setAttribute("aria-expanded", String(!hid.hidden)); } }, el("span", { class: "so-t" }, el("b", { text: `${n} more` }), p.result === .5 ? "" : el("small", { text: `${ok} right, ${n - ok} wrong` })), icon("chev", 16)) : "";
    return body.replaceChildren(q, p.result === .5 ? cpNote(pmState.split[1]) : "", cpBox(...pmPeople(d.said.slice(0, 2)), more, hid),
      p.result === .5 ? "" : el("div", { class: "p6-box" }, el("div", { class: "p6-gh" }, el("b", { text: "Your group was right" }), el("span", { class: "muted small", text: `${s.right} of ${s.people}` })), pmSides(s.a / s.people, p.a, p.b), pmBar(s.a / s.people, p.a, p.b), el("p", { class: "muted small", text: `The market gave ${p.a} ${odd(s.typical)} when most of you predicted` })), cpFoot(share("Share result"), cpBtn("View market", view)));
  }
  cpHead(body, `${p.who} said ${pmSaid(p)}`, `${d.chat} · ${ago(p.at)}`);
  const by = Math.round((p.now - p.odds) * 100), w = d.watch, state = pmState[p.status], flip = (k) => async (on, sw) => { sw.disabled = true; try { Object.assign(w, (await api("PUT", `/api/predictions/${id}/watch`, { [k]: on })).watch); } catch (e) { sw.checked = !on; toast(errText(e)); } sw.disabled = false; };
  const place = (v) => `left:${v * 100}%`;
  body.replaceChildren(q, el("div", { class: "p5-px" }, el("b", { class: "p5-big xl" + pctCls(by), text: `${by > 0 ? "+" : by < 0 ? "−" : ""}${nOf(Math.abs(by), "point")}` }), el("span", { class: "muted small", text: by > 0 ? "odds moved their way".replace("their", p.isYou ? "your" : "their") : by < 0 ? "odds moved the other way" : "odds haven’t moved" })),
    el("div", { class: "p5-rng", role: "img", "aria-label": `${odd(p.odds)} when predicted, ${odd(p.now)} now` }, el("i", { class: "e", style: place(p.odds) }), el("i", { style: place(p.now) }), el("span", { class: "now", style: place(p.now), text: `Now ${odd(p.now)}` }), el("span", { class: "s", text: "0%" }), el("span", { class: "en", style: place(p.odds), text: `Then ${odd(p.odds)}` }), el("span", { class: "t", text: "100%" })),
    p.fresh ? "" : cpNote("The odds couldn’t be updated in the last few minutes, so “now” is the last one Maces read."),
    cpBox(cpRow("Odds when predicted", null, odd(p.odds)), cpRow("Odds now", null, odd(p.now)), cpRow("Highest since", null, odd(p.best)), cpRow("Final answer", state ? state[1] : "Kept apart from how the odds moved", state ? "Waiting" : "Not yet")),
    judge ? "" : cpBox(cpSwitch("Tell me when it’s decided", null, w.decided, flip("decided")), cpSwitch("Tell me on big moves", "10 points or more in a day", w.moves, flip("moves"))), cpFoot(cpBtn("View market", view, true), share("Share")));
  // Labels that would sit on each other: the ends give way first, and the numbers are in the list below.
  const bar = body.querySelector(".p5-rng"), R = (k) => bar.querySelector(k).getBoundingClientRect(), box = bar.getBoundingClientRect();
  for (const k of [".now", ".en"]) { const r = R(k), x = bar.querySelector(k); if (r.left < box.left) Object.assign(x.style, { transform: "none", left: "0" }); else if (r.right > box.right) Object.assign(x.style, { transform: "none", left: "auto", right: "0" }); }
  if (R(".s").right > R(".en").left - 6) bar.querySelector(".s").remove(); if (R(".t").left < R(".en").right + 6) bar.querySelector(".t").remove();
}

// 8. Who predicts well here, against what the odds alone would have got.
async function drawPredBoard(box, chat) {
  box.replaceChildren(el("p", { class: "muted small", text: "Loading…" }));
  let d; try { d = await api("GET", `/api/predictions/board/${chat}`); } catch (e) { return box.isConnected && box.replaceChildren(el("p", { class: "err small", text: errText(e) }), cpFoot(cpBtn("Try again", () => drawPredBoard(box, chat)))); }
  if (!box.isConnected) return;
  const NEED = 5, top = d.people[0], edge = (x) => { const n = Math.round(x.vsOdds); return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}`; }, of = (x) => `${x.right} of ${x.decided} right`;
  if (!top) return box.replaceChildren(el("p", { class: "muted", text: "No predictions in this chat yet. Open Market, then Predictions, and tap Predict on one." }), cpFoot(cpBtn("Open Predictions", () => { closeBig(); openMarketView("preds"); }, true)));
  const ranked = top.decided >= NEED, st = (v, t, cls = "") => el("div", {}, el("b", { class: "so-n" + cls, text: v }), el("span", { text: t }));
  const row = (x, i) => cpRow(x.decided >= NEED ? `${i + 1}  ${x.who}` : x.who, x.decided ? of(x) + (x.safe ? ", mostly safe picks" : "") : `${nOf(x.open, "prediction")} still open`, x.decided >= NEED ? edge(x) : `Needs ${NEED - x.decided} more`, "", avatar(x.who, "sm", false, x.isYou ? S.me?.pic : x.pic));
  const got = top.right - Math.round(top.vsOdds);
  const follow = top.isYou || S.me?.judge ? "" : cpBtn(top.follow ? "Following" : `Follow ${pmShort(top.who, 14)}`, async (b) => { b.disabled = true; try { top.follow = (await api("PUT", `/api/predictions/${top.id}/follow`, { on: !top.follow })).follow; b.textContent = top.follow ? "Following" : `Follow ${pmShort(top.who, 14)}`; boardAt = 0; if (top.follow) toast(`You'll hear about ${top.who}'s calls and predictions`); } catch (e) { toast(errText(e)); } b.disabled = false; }, true);
  box.replaceChildren(...(ranked ? [el("div", { class: "p6-top" }, avatar(top.who, "md", false, top.isYou ? S.me?.pic : top.pic), el("div", {}, el("b", { text: top.who }), el("small", { class: "muted", text: `${nOf(top.decided, "prediction")} decided, ${top.open} still open` }))),
    el("div", { class: "so-stats cp-st" }, st(String(top.right), "right"), st(String(top.wrong), "wrong"), st(edge(top), "vs the odds", pctCls(Math.round(top.vsOdds)))), cpNote(`The odds alone would get about ${got} of these ${top.decided} right. ${top.isYou ? "You" : top.who} got ${top.right}.`),
    d.people.length > 1 ? cpBox(...d.people.slice(1).map((x, i) => row(x, i + 1))) : "", top.topics.length ? el("h3", { class: "cp-l", text: `${top.isYou ? "You" : top.who} by topic` }) : "", top.topics.length ? cpBox(...top.topics.map((t) => cpRow(PM_TOPICS[t.topic] || "Other", of(t), edge(t)))) : "",
    cpFoot(follow, S.me?.judge ? "" : cpBtn("Share", () => sharePost("Top callers", `Best at predictions here: ${top.isYou ? "me" : top.who}\n${top.right} of ${top.decided} right, ${edge(top)} vs the odds\nOdds from Polymarket. No money used.`, openBoardBig, chat)))]
    : [cpNote(`Nobody is ranked until ${NEED} of their predictions are decided, so one lucky guess can't lead.`), cpBox(...d.people.map(row))]));
}

// 9. Settings for predictions.
function openPredSettings() {
  const body = cpCard("Predictions", "Settings", "Maces compares messages with a list of popular markets here, on its own server. Nothing you write is sent to Polymarket. What you type in Market's search is, without your name.\nSwitching this off hides markets and cards for you. Your record stays."), p = PM.prefs;
  const save = (patch) => async (on, sw) => { sw.disabled = true; try { PM.prefs = (await api("PUT", "/api/predictions/prefs", patch(on))).prefs; PM.lists = {}; if (!PM.prefs.shown && EXP.view === "preds") EXP.view = "explore"; if (PM.prefs.hidden.includes(PM.topic)) PM.topic = ""; loadPredCards(S.convoId); lock(); } catch (e) { sw.checked = !on; toast(errText(e)); } sw.disabled = false; lock(); };
  const lock = () => { for (const sw of [...body.querySelectorAll('[role="switch"]')].slice(2)) sw.disabled = !PM.prefs.shown; };
  const real = S.me?.predictionTrades, st = ptState();
  const money = !real ? cpRow("Trade with real money", "Not available on this server yet", el("input", { type: "checkbox", role: "switch", "aria-label": "Trade with real money", disabled: true })) : cpSwitch("Trade with real money", st === "closed" ? `Polymarket doesn’t allow it in ${ptPlace(PM.trade.country)}` : st === "on" ? `Buy and sell on Polymarket. On in ${ptPlace(PM.trade.country)}` : "Off. Checks your country, then shows the risks", st === "on", async (on, sw) => { if (on) { sw.checked = false; return openPtStart(() => openPredSettings()); } sw.disabled = true; try { PM.trade = (await api("PUT", "/api/predictions/trade", { on: false })).trade; ptRedraw(); toast("Trading is off. You can still sell and take money out."); openPredSettings(); } catch (e) { sw.checked = true; sw.disabled = false; toast(errText(e)); } });
  body.append(cpBox(money, real && PM.trade?.wallet ? el("button", { type: "button", class: "so-row pt-go", onclick: openPtTrades }, el("span", { class: "so-t" }, el("b", { text: "Your trades and balance" }), el("small", { text: "Sell, collect wins, or take money out" })), icon("chev", 16)) : ""), cpBox(cpSwitch("Predictions in Maces", "Markets, cards and records", p.shown, save((on) => ({ shown: on }))), cpSwitch("Suggest under messages", "Only when a message clearly matches a market", p.suggest, save((on) => ({ suggest: on })))),
    el("h3", { class: "cp-l", text: "Topics you want to see" }), cpBox(...Object.entries(PM_TOPICS).map(([k, t]) => cpSwitch(t, null, !p.hidden.includes(k), save((on) => ({ hidden: on ? PM.prefs.hidden.filter((x) => x !== k) : [...new Set([...PM.prefs.hidden, k])] }))))),
    cpNote("Predicting is free: Maces shows odds and keeps score. Buying is separate, and off until you turn it on."), cpFoot(cpBtn("Done", closeBig, true)));
  lock();
}

// ---- NFTs ----
// The floor is the cheapest one for sale in a collection. It is never shown as what someone's own NFT is worth.
const NF = { cards: [], chat: null, pins: [], pinFor: null, mine: [], tab: "volume", chain: "", lists: {}, own: null };
const nftsOn = () => !!S.me?.nfts;
const NF_TABS = [["volume", "Volume"], ["mine", "Your chats"], ["up", "Floor up"], ["down", "Floor down"]];
const NF_NETS = { solana: "Solana", ethereum: "Ethereum", base: "Base", sui: "Sui" };
const NF_INFO = "The floor is the cheapest one for sale right now. Rare ones sell for more, and any one may take time to sell.\nNumbers come from the marketplaces, and Maces keeps its own floor history from the first day someone here looked.";
const nfAmt = (v) => (v == null ? "—" : v >= 1000 ? Math.round(v).toLocaleString("en-US") : String(Number(v.toPrecision(v >= 1 ? 4 : 3)))), nfC = (v, c) => (v == null ? "—" : `${nfAmt(v)} ${c}`);
const nfPct = (v) => (v == null ? "—" : `${!Number(Math.abs(v).toFixed(1)) ? "" : v > 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}%`), nfTone = (v) => (v == null || !Number(Math.abs(v).toFixed(1)) ? "" : v > 0 ? "win" : "loss");
const nfPath = (c) => `/api/nfts/c/${c.network}/${encodeURIComponent(c.key)}`;
const nfOk = (c) => (c.verified ? el("span", { class: "nf-ok", role: "img", "aria-label": "Verified by " + c.source, title: "Verified by " + c.source }, icon("check", 11)) : "");
function nfImg(src, alt = "", cls = "") {
  const none = () => el("span", { class: "nf-none " + cls, "aria-hidden": "true" }, icon("nft", 18));
  if (!src) return none();
  const i = el("img", { src, alt, class: cls, loading: "lazy", decoding: "async" }); i.addEventListener("error", () => i.replaceWith(none()), { once: true }); return i;
}
const nfPic = (c, s = 44) => el("span", { class: "nf-pic", style: `--s:${s}px` }, nfImg(c.image), el("span", { class: "nf-net" }, chainLogo(c.network)));
const nfStrip = (c, five) => { const a = [...new Set([...(c.art || []), c.image].filter(Boolean))], k = five ? 5 : a.length > 2 ? 3 : 1; return a.length && (!five || a.length > 2) ? el("div", { class: "nf-strip" + (five ? " five" : k === 1 ? " one" : "") }, ...a.slice(0, k).map((x) => nfImg(x))) : ""; };
const nfStat = (k, v, s, cls = "") => el("div", { class: "nf-st" }, el("small", { text: k }), el("b", { class: cls, text: v }), s ? el("small", { text: s }) : "");
const nfFrom = (c) => `${c.source} · ${c.fresh ? ago(c.observed) : "last seen " + ago(c.observed)}`;
const nfOpen = (c) => { if (/^https:\/\//.test(c.url || "")) window.open(c.url, "_blank", "noopener,noreferrer"); };
const nfText = (c) => [c.name, c.floor == null ? "" : `Floor ${nfC(c.floor, c.coin)}${c.change24h == null || !nfTone(c.change24h) ? "" : `, ${c.change24h > 0 ? "up" : "down"} ${Math.abs(c.change24h).toFixed(1)}% today`}`,
  [c.volume24h == null ? "" : `24h volume ${nfC(c.volume24h, c.coin)}`, c.owners == null ? "" : `${c.owners.toLocaleString("en-US")} owners`].filter(Boolean).join(" · "), c.url].filter(Boolean).join("\n");
/** The same four actions as every listed thing in Maces. */
const nfActs = (c) => (S.me?.judge ? "" : rowActs(["out", "View", () => (c.url ? nfOpen(c) : openNft(c)), "View on the marketplace"], ["pin", "Pin", () => openNftPin(c), "Pin a call"], ["bell", "Alert", () => openNftTrack(c), "Floor alert"], ["share", "Share", () => (c.source ? sharePost(c.name, nfText(c)) : openNft(c)), "Share in a chat"]));
const nfItem = (c) => el("div", { class: "x-item" }, el("button", { type: "button", class: "nf-row", "aria-label": `${c.name}, floor ${nfC(c.floor, c.coin)}`, onclick: () => openNft(c) }, nfPic(c, 48),
  el("span", { class: "nf-tx" }, el("b", {}, el("span", { class: "nf-nm", text: c.name }), nfOk(c)), el("small", { text: c.source ? `24h volume ${nfC(c.volume24h, c.coin)}` : NF_NETS[c.network] + " collection" }), el("small", { text: !c.source ? "Tap to see its floor" : c.calls ? nOf(c.calls, "call") + " in your chats" : c.owners == null ? "Owners not known" : `${c.owners.toLocaleString("en-US")} owners` })),
  c.source ? el("span", { class: "nf-fl" }, el("small", { text: "Floor" }), el("b", { text: nfC(c.floor, c.coin) }), el("small", { class: nfTone(c.change24h), text: c.change24h == null ? "" : nfPct(c.change24h) + " 24h" })) : ""), nfActs(c));

// Market: the list in the side panel, and the full-screen table.
async function nfRows(fresh) {
  const k = NF.tab + "|" + NF.chain, had = NF.lists[k];
  if (!fresh && had && Date.now() - had.at < 60_000) return had.rows;
  const { rows } = await api("GET", `/api/nfts/list?sort=${NF.tab}${NF.chain ? "&chains=" + NF.chain : ""}`); NF.lists[k] = { at: Date.now(), rows }; return rows;
}
const nfTabs = (redraw) => el("div", { class: "cf-tabs set-app-tabs ex-tabs", role: "radiogroup", "aria-label": "Show NFTs" }, ...NF_TABS.map(([k, t]) => el("button", { type: "button", role: "radio", class: "cf-tab" + (NF.tab === k ? " on" : ""), "aria-checked": String(NF.tab === k), onclick: () => { NF.tab = k; redraw(); } }, t)));
const nfChains = (redraw) => pickMenu({ label: "Chain", menu: "Show chains", value: NF.chain, change: (n) => { NF.chain = n; redraw(); }, pic: (n) => (n ? chainLogo(n) : ""), face: NF.chain ? chainLogo(NF.chain) : "", items: [["", "All chains"], ["solana", "Solana"], ["ethereum", "Ethereum"], ["base", "Base"]] });
const nfSource = () => el("span", { class: "p6-src" }, el("span", { text: "Magic Eden, OpenSea, CoinGecko" }), infoDot("NFT collections", NF_INFO + "\nSui has no free source for floors yet, so your Sui NFTs show in your portfolio, without a floor."));
const nfEmpty = () => (NF.tab === "mine" ? "No NFTs in your chats yet. Share a collection link, or tap Pin on one." : NF.tab === "volume" ? "Maces is collecting floors. Check back in a few minutes, or search for a collection." : "Nothing here right now.");
async function drawNftList(pane) {
  const redraw = () => { pane.textContent = ""; drawNftList(pane); }, list = el("div", { class: "p6-list", "aria-live": "polite" }, el("p", { class: "muted small", text: "Loading…" }));
  pane.append(nfTabs(redraw), el("div", { class: "p6-ctl" }, nfSource(), nfChains(redraw), wide.matches ? compactSwitch(true, () => { closeDrawer(); openTerminal(); }) : ""), list);
  const live = () => list.isConnected && !$("drawer").hidden, draw = (rows) => list.replaceChildren(...(rows.length ? rows.map(nfItem) : [el("p", { class: "muted", text: nfEmpty() })]), el("p", { class: "drawer-foot", text: "The floor is the cheapest one for sale, not what every NFT is worth." }));
  try { const rows = await nfRows(); if (live()) draw(rows); }
  catch (e) { if (live()) list.replaceChildren(el("p", { class: "err", text: errText(e) }), el("button", { type: "button", class: "btn small", text: "Try again", onclick: redraw })); return; }
  clearTimeout(EXP.live);
  const again = async () => { if (!live()) return; if (document.visibilityState === "visible") { try { const rows = await nfRows(true); if (live()) draw(rows); } catch { /* keep the old rows */ } } EXP.live = setTimeout(again, 60_000); };
  EXP.live = setTimeout(again, 60_000);
}
function nfSpark(v, name) {
  if (!v || v.length < 3) return el("small", { class: "muted", text: "Too new to draw" });
  const lo = Math.min(...v), r = Math.max(Math.max(...v) - lo, lo * .02), svg = svgEl("svg", { viewBox: "0 0 90 26", width: 90, height: 26, role: "img", "aria-label": `${name}: floor from ${nfAmt(v[0])} to ${nfAmt(v.at(-1))}` });
  svg.append(svgEl("path", { class: "p5-line", d: "M" + v.map((x, i) => `${(2 + i * 86 / (v.length - 1)).toFixed(1)} ${(23 - (x - lo) / r * 20).toFixed(1)}`).join("L") })); return svg;
}
async function loadNftTable() {
  const T = TERM.el, req = TERM.request = {}, ok = () => TERM.el === T && TERM.request === req && TERM.view === "nfts"; if (!T) return;
  if (!T.wrap.querySelector("table,.nf-row")) T.wrap.replaceChildren(exploreSkeleton());
  let rows; try { rows = TERM.q ? (await api("GET", `/api/nfts/search?q=${encodeURIComponent(TERM.q)}${NF.chain ? "&chains=" + NF.chain : ""}`)).rows : await nfRows(TERM.at && Date.now() - TERM.at > 55_000); if (!ok()) return; TERM.at = Date.now(); TERM.failed = false; }
  catch (e) { if (!ok()) return; TERM.failed = true; drawLive(); if (!T.wrap.querySelector("table,.nf-row")) T.wrap.replaceChildren(el("p", { class: "err tm-empty", text: errText(e) }), el("button", { type: "button", class: "btn small", text: "Try again", onclick: loadNftTable })); return; }
  drawLive();
  if (!rows.length) return T.wrap.replaceChildren(el("p", { class: "muted tm-empty", text: TERM.q ? termNone() : nfEmpty() }));
  const top = T.wrap.querySelector(".tm-scroll")?.scrollTop || 0;
  if (narrowTerm.matches) T.wrap.replaceChildren(el("div", { class: "tm-scroll tm-list p6-list" }, ...rows.map(nfItem)));
  else {
    const th = (t, r) => el("th", { scope: "col", class: r ? "nf-r" : null, text: t }), td = (r, ...k) => el("td", { class: r ? "nf-r" : null }, ...k), whole = (v) => (v == null ? "—" : v.toLocaleString("en-US"));
    T.wrap.replaceChildren(el("div", { class: "tm-scroll" }, el("table", { class: "tm-table nf-tb" }, el("thead", {}, el("tr", {}, th("Collection"), th("Floor", 1), th("24h", 1), th("30 days"), th("24h volume", 1), th("Owners", 1), th("For sale", 1), th("Your chats", 1), th(""))),
      el("tbody", {}, ...rows.map((c) => el("tr", {}, td(0, el("button", { type: "button", class: "tm-tok nf-cl", onclick: () => openNft(c) }, nfPic(c, 40), el("span", {}, el("b", {}, c.name, nfOk(c)), el("small", { text: NF_NETS[c.network] })))),
        td(1, el("b", { text: nfC(c.floor, c.coin) }), c.floorUsd ? el("small", { text: usd(c.floorUsd) }) : ""), td(1, el("b", { class: nfTone(c.change24h), text: nfPct(c.change24h) })), td(0, nfSpark(c.spark, c.name)), td(1, nfC(c.volume24h, c.coin)), td(1, whole(c.owners)), td(1, whole(c.listed)), td(1, c.calls ? nOf(c.calls, "call") : "None yet"), td(1, nfActs(c))))))));
  }
  T.wrap.querySelector(".tm-scroll").scrollTop = top;
}

// One collection.
const nfHead = (body, c, sub) => { cpHead(body, c.name, sub || `NFT collection · ${NF_NETS[c.network]}`); const h = body.parentElement.querySelector(".xc-top h2"); h.replaceChildren(nfPic(c, 40), el("span", {}, c.name, nfOk(c))); h.classList.add("nf-t"); };
const nfW = (t, cls) => el("b", { class: "so-n nf-w " + cls, text: t });
const NF_STATE = { ok: ["Good", ""], care: ["Caution", "nf-mid"], bad: ["Warning", "nf-bad"], none: ["Not checked", "muted"] };
async function openNft(c, { chat = ovAll() ? null : S.convoId } = {}) {
  const body = cpCard(c.name || "Collection", "NFT collection · " + NF_NETS[c.network], NF_INFO); if (c.name) nfHead(body, c);
  body.append(el("p", { class: "muted small", text: "Loading…" }));
  let d; try { d = await api("GET", nfPath(c) + (chat ? "?chat=" + chat : "")); } catch (e) { return body.isConnected && hlFail(body, e, () => openNft(c, { chat })); }
  if (!body.isConnected) return;
  c = d.collection; nfHead(body, c);
  const judge = S.me?.judge, passed = d.checks.filter((x) => x.state === "ok").length, flags = d.checks.filter((x) => x.state === "care" || x.state === "bad"), none = d.checks.filter((x) => x.state === "none").length, copy = d.twin;
  const num0 = (v) => (v == null ? "Not available" : v.toLocaleString("en-US")), plot = el("div", { class: "p5-chart" }), since = el("p", { class: "nf-src c", text: nfFrom(c) }); let span = "30d";
  const draw = async () => {
    const want = span; plot.replaceChildren(el("p", { class: "muted small", text: "Loading…" }));
    let h; try { h = await api("GET", `${nfPath(c)}/history?span=${want}`); } catch { h = { points: [] }; }
    if (!plot.isConnected || want !== span) return;
    if (h.points.length < 3) return plot.replaceChildren(el("div", { class: "nf-empty" }, el("b", { text: "Not enough floor history yet" }), el("small", { text: "Maces keeps it from the day someone here first looked." })));
    const last = d.calls.filter((x) => x.pct != null).slice(0, 1);
    lineChart(plot, h.points, { name: "Floor", show: (v) => nfC(v, c.coin), clock: want === "24h", marks: last.map((x) => ({ v: x.calledAt, text: `${x.who}, ${nfAmt(x.calledAt)}` })) });
    since.textContent = `${nfFrom(c)}${h.ours ? " · history kept by Maces" : ""}`;
  };
  const checks = el("button", { type: "button", class: "so-row pt-go", "aria-label": "See the checks", onclick: () => openNftChecks(c, d, () => openNft(c, { chat })) }, el("span", { class: "pt-ic" }, icon(flags.length ? "warn" : "lock", 17)), el("span", { class: "so-t" }, el("b", { text: flags.length ? `${nOf(flags.length, "thing")} to look at` : `${passed} of ${d.checks.length} checks passed` }), el("small", { text: flags[0]?.text || (none ? `${none} couldn’t be checked` : "From public numbers") })), icon("chev", 16));
  body.replaceChildren(copy ? el("div", { class: "nf-warn", role: "alert" }, icon("warn", 18), el("span", {}, el("b", { text: "Looks like a copy" }), el("small", { text: "A verified collection has the same name." }), el("button", { type: "button", class: "link", onclick: () => openNft(copy, { chat }) }, "Open the verified one"))) : "",
    el("div", { class: "p5-px" }, el("b", { class: "p5-big xl", text: nfC(c.floor, c.coin) }), c.change24h == null ? "" : el("span", { class: nfTone(c.change24h), text: nfPct(c.change24h) + " 24h" }), el("span", { class: "muted small", text: "floor" + (c.floorUsd ? ` · ${usd(c.floorUsd)}` : "") })),
    c.fresh ? "" : cpNote(`${c.source} isn’t answering, so these are the last numbers Maces saw, ${ago(c.observed)}.`),
    cpSeg("Range", [["24h", "24h"], ["7d", "7d"], ["30d", "30d"]], span, (v) => { span = v; draw(); }), plot, nfStrip(c, true),
    cpBox(cpRow("24h volume", null, c.volume24h == null ? "Not available" : nfC(c.volume24h, c.coin)), cpRow("Owners", null, num0(c.owners)), cpRow("For sale", c.supply ? `Of ${c.supply.toLocaleString("en-US")}` : null, num0(c.listed))), cpBox(checks),
    d.calls.length ? cpBox(...d.calls.slice(0, 6).map((x) => cpRow(x.who, `Called at ${nfC(x.calledAt, c.coin)} · ${ago(x.at)}`, nfW(nfPct(x.pct), nfTone(x.pct))))) : "",
    actBar(["out", "View", () => nfOpen(c), 1], !judge && ["pin", "Pin call", () => openNftPin(c, () => openNft(c, { chat }))], !judge && ["bell", "Track", () => openNftTrack(c, () => openNft(c, { chat }))], !judge && ["share", "Share", () => sharePost(c.name, nfText(c), () => openNft(c, { chat }))]), since);
  draw();
}
function openNftChecks(c, d, back) {
  const body = cpCard(c.name, "Checks", "Checks use public numbers. Passing them doesn’t make a collection safe.\n“Not checked” means nobody told Maces, not that it’s fine."); nfHead(body, c, "Checks");
  body.append(cpBox(...d.checks.map((x) => cpRow(x.text, null, nfW(...NF_STATE[x.state])))), cpFoot(cpBtn("Back", back)));
}

// A call: only ever made by tapping Pin, and it stays.
function openNftPin(c, back) {
  const chats = S.convos.filter((x) => x.kind !== "channel"); let to = (!ovAll() && chats.find((x) => x.id === S.convoId)?.id) || chats[0]?.id;
  if (!to) return toast("Follow a chat first, then you can pin there");
  const name = () => S.convos.find((x) => x.id === to)?.title || "your chat", body = cpCard(c.name, " ", "Maces notes the floor now, and shows how it moved since. It counts in Top callers, under NFTs, in the collection’s own coin.\nA higher floor doesn’t mean anyone could sell at that price."), err = el("p", { class: "err small", role: "alert" });
  const say = () => nfHead(body, c, `Pin to ${name()}`); say();
  body.append(cpBox(cpRow("Floor now", "Your call counts from here", c.floor == null ? "Checked when you pin" : nfC(c.floor, c.coin)), chats.length > 1 ? cpRow("Chat", null, el("select", { class: "field p5-pick", "aria-label": "Chat", onchange: (ev) => { to = Number(ev.target.value); say(); } }, ...chats.map((x) => el("option", { value: String(x.id), text: x.title || "Chat", selected: x.id === to })))) : ""),
    cpNote("Shown in Maces only, with your name. Calls can’t be deleted."), err, cpFoot(cpBtn("Pin call", async (b) => { b.disabled = true; err.textContent = ""; try { await api("POST", "/api/nfts/calls", { chat: to, network: c.network, key: c.key }); NF.lists = {}; closeBig(); toast("Pinned in " + name()); loadNftChat(S.convoId); loadNftPins(); } catch (e) { err.textContent = errText(e); b.disabled = false; } }, true), cpBtn(back ? "Back" : "Cancel", back || closeBig)));
}
async function openNftTrack(c, back) {
  const body = cpCard(c.name, " ", "Only you get these. They come as Maces notifications, and to your own WhatsApp or Telegram if you turned that on."); nfHead(body, c, "Track"); body.append(el("p", { class: "muted small", text: "Loading…" }));
  let d; try { d = await api("GET", nfPath(c)); } catch (e) { return body.isConnected && hlFail(body, e, () => openNftTrack(c, back)); }
  if (!body.isConnected) return;
  c = d.collection; nfHead(body, c, c.floor == null ? "No floor right now" : `Floor ${nfC(c.floor, c.coin)} now`);
  const was = d.watch, on = was.moves || was.sales || was.above != null || was.below != null, w = { moves: on ? was.moves : true, sales: was.sales }; let way = was.above != null && was.below == null ? "above" : "below"; const at = { above: was.above, below: was.below };
  const inp = el("input", { class: "field", inputmode: "decimal", autocomplete: "off", placeholder: "None", "aria-label": `Floor in ${c.coin}`, value: at[way] == null ? "" : String(at[way]) }), note = cpNote(""), err = el("p", { class: "err small", role: "alert" });
  const read = () => { const v = inp.value.replace(",", ".").trim(); return !v ? null : /^\d*\.?\d+$/.test(v) && Number(v) > 0 ? Number(v) : NaN; };
  const say = () => { const v = at[way]; note.textContent = v == null ? "Leave it empty if you don’t want one. It tells you once, then switches off." : Number.isNaN(v) ? "Type a number." : c.floor ? `That is ${Math.abs((v / c.floor - 1) * 100).toFixed(1)}% ${v < c.floor ? "below" : "above"} today’s floor.` : ""; };
  inp.addEventListener("input", () => { at[way] = read(); say(); }); say();
  const save = async (b, patch, done) => { b.disabled = true; err.textContent = ""; try { await api("PUT", nfPath(c) + "/watch", patch); toast(done); NF.lists = {}; back ? back() : closeBig(); } catch (e) { err.textContent = errText(e); b.disabled = false; } };
  body.replaceChildren(cpBox(cpSwitch("When the floor moves a lot", "15% or more in a day", w.moves, (v) => { w.moves = v; }), cpSwitch("When sales take off", "3 times the usual volume", w.sales, (v) => { w.sales = v; })),
    el("h3", { class: "cp-l", text: "Or at a floor you pick" }), el("div", { class: "nf-at" }, cpSeg("Way", [["above", "Above"], ["below", "Below"]], way, (v) => { way = v; inp.value = at[way] == null || Number.isNaN(at[way]) ? "" : String(at[way]); say(); }), el("label", { class: "nf-in" }, inp, el("span", { class: "muted", text: c.coin }))), note, err,
    cpFoot(cpBtn(on ? "Save" : "Track", (b) => { if (Number.isNaN(at.above) || Number.isNaN(at.below)) { err.textContent = "Type the floor as a number"; return; } save(b, { ...w, above: at.above, below: at.below }, w.moves || w.sales || at.above != null || at.below != null ? `Tracking ${c.name}` : "Tracking is off"); }, true), on ? cpBtn("Stop tracking", (b) => save(b, { moves: false, sales: false, above: null, below: null }, "Tracking is off")) : cpBtn(back ? "Back" : "Cancel", back || closeBig)));
}

// In the chat: a card under a marketplace link, and calls in the pinned list.
async function loadNftChat(id) {
  if (!id || !nftsOn()) return;
  const d = await api("GET", "/api/nfts/chat/" + id).catch(() => null);
  if (!d || id !== S.convoId) return;
  const same = NF.chat === id && JSON.stringify(NF.cards) === JSON.stringify(d.cards);
  NF.chat = NF.pinFor = id; NF.cards = d.cards; NF.pins = d.calls;
  if (S.gen) renderMarketRow(); renderPinBar();
  if (same) return;
  const log = $("messages"), stick = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  for (const row of log.querySelectorAll(".msg[data-mid]")) { row.querySelectorAll(".nf-card").forEach((x) => x.remove()); nftCard(row, Number(row.dataset.mid)); }
  if (stick) log.scrollTop = log.scrollHeight;
}
async function loadNftPins() { if (!nftsOn()) return; const d = await api("GET", "/api/nfts/calls").catch(() => null); if (d) { NF.mine = d.calls; if (S.gen) renderMarketRow(); } }
const pinnedNfts = (all) => (!nftsOn() ? [] : all ? NF.mine : NF.pinFor === S.convoId ? NF.pins : []);
function nftCard(row, mid) {
  if (!nftsOn() || NF.chat !== S.convoId) return;
  const c = NF.cards.find((x) => x.mid === mid); if (!c) return;
  const chat = S.convoId, judge = S.me?.judge;
  const away = pmLink("Not this", async () => { try { await api("POST", "/api/nfts/dismiss", { message: mid }); NF.cards = NF.cards.filter((x) => x !== c); row.querySelector(".nf-card")?.remove(); } catch (e) { toast(errText(e)); } });
  const card = el("div", { class: "p5-card nf-card" }, nfStrip(c), el("div", { class: "nf-h" }, el("span", {}, el("b", {}, c.name, nfOk(c)), el("small", { text: `NFT collection · ${NF_NETS[c.network]}` })), infoDot("Floor", "The cheapest one for sale right now. It isn’t what any single NFT is worth.")),
    el("div", { class: "nf-g" }, nfStat("Floor", nfC(c.floor, c.coin), c.floorUsd ? usd(c.floorUsd) : ""), nfStat("Floor change", nfPct(c.change24h), "24h", nfTone(c.change24h)), nfStat("24h volume", nfC(c.volume24h, c.coin)), nfStat("Owners", c.owners == null ? "—" : c.owners.toLocaleString("en-US"))),
    el("div", { class: "p5-act" }, judge ? "" : el("button", { type: "button", class: "btn primary", onclick: () => openNftTrack(c) }, "Track"), el("button", { type: "button", class: "btn", onclick: () => openNft(c, { chat }) }, "Collection"), judge ? "" : el("button", { type: "button", class: "btn", onclick: () => sharePost(c.name, nfText(c)) }, "Share")),
    el("div", { class: "nf-ft" }, el("small", { class: "nf-src", text: nfFrom(c) }), judge ? "" : away));
  (row.querySelector(".body") || row).after(card);
}
const quoteNft = (c) => insertText(`${c.name}\n${c.isYou ? "I" : c.who} called it at ${nfC(c.calledAt, c.coin)}${c.floor == null ? "" : `, floor now ${nfC(c.floor, c.coin)}`}\n`);
function nftRow(c, all) {
  const open = () => openNft(c, { chat: c.chat }), who = all ? S.convos.find((x) => x.id === c.chat)?.title || "A chat" : c.who;
  const row = el("div", { class: "mpin x-able", role: "listitem" },
    el("button", { type: "button", class: "mpin-main", "aria-label": `${c.name}, called at ${nfC(c.calledAt, c.coin)}. See the collection`, onclick: open }, el("span", { class: "cpic nf-pin" }, nfPic(c, 34)), el("b", {}, c.name, nfOk(c)), el("span", { class: "mpin-sub", text: `${who} · ${ago(c.at)}` }), el("span", { class: "mpin-meta" }, el("span", { text: `Floor was ${nfC(c.calledAt, c.coin)}` }))),
    el("span", { class: "mpin-spark", "aria-hidden": "true" }), el("span", { class: "mpin-fig" }, el("span", { class: "mpin-now", text: nfC(c.floor, c.coin) }), el("span", { class: "mpin-pct " + nfTone(c.pct), text: c.pct == null ? "" : `${nfPct(c.pct)} floor` })), el("span", { class: "pc-risk small muted", text: "NFT" }),
    el("span", { class: "mpin-end" }, el("button", { type: "button", class: "mpin-q", "aria-label": "Open the collection", title: "Open the collection", onclick: open }, icon("chart", 15), el("span", { text: "Market" })), all ? "" : el("button", { type: "button", class: "mpin-q", "aria-label": "Quote this call in chat", title: "Quote", onclick: () => quoteNft(c) }, icon("quote", 15), el("span", { text: "Quote" }))));
  row.addEventListener("click", (ev) => { if (!ev.target.closest("button, a")) open(); });
  return row;
}
async function drawNftBoard(box, chat) {
  box.replaceChildren(el("p", { class: "muted small", text: "Loading…" }));
  let d; try { d = await api("GET", "/api/nfts/board/" + chat); } catch (e) { return box.isConnected && box.replaceChildren(el("p", { class: "err small", text: errText(e) }), cpFoot(cpBtn("Try again", () => drawNftBoard(box, chat)))); }
  if (!box.isConnected) return;
  if (!d.people.length) return box.replaceChildren(el("p", { class: "muted", text: "No NFT calls in this chat in the last 30 days. Open Market, then NFTs, and tap Pin on one." }), cpFoot(cpBtn("Open NFTs", () => { closeBig(); openMarketView("nfts"); }, true)));
  box.replaceChildren(cpBox(...d.people.map((x, i) => cpRow(`${i + 1}  ${x.who}`, `${nOf(x.calls, "call")} · ${x.up} up`, nfW(x.avgPct == null ? "No floor" : nfPct(x.avgPct), nfTone(x.avgPct)), null, avatar(x.who, "sm", false, x.isYou ? S.me?.pic : x.pic)))), cpNote("Average floor change since each call, in the collection’s own coin. A higher floor doesn’t mean anyone could sell at that price."));
}

// Your own: the gallery, one of yours, sending and receiving.
const nfTag = (p) => (/#\s*\d+$/.exec(p.name)?.[0] || p.name), nfHide = () => localStorage.getItem("maces.nftTotal") === "hide";
/** Only what every visible one would fetch at today's floor, for the ones that have a floor. */
function nfTotal(groups) { let sum = 0, priced = 0, all = 0; for (const g of groups) for (const p of g.pieces) if (!p.hidden) { all++; if (g.c?.floorUsd && g.c.fresh) { sum += g.c.floorUsd * p.quantity; priced++; } } return { sum, priced, all }; }
async function nfMine(fresh) { if (!fresh && NF.own && Date.now() - NF.own.at < 45_000) return NF.own.d; const d = await api("GET", "/api/nfts/mine"); NF.own = { at: Date.now(), d }; return d; }
const nfThumb = (p, g, back) => el("button", { type: "button", class: "nf-it", "aria-label": p.name, onclick: () => openMyNft(p, g, back) }, nfImg(p.image), el("small", { text: nfTag(p) + (p.quantity > 1 ? ` ×${p.quantity}` : "") }));
async function openMyNfts(hiddenOnly = false) {
  const body = cpCard(hiddenOnly ? "Hidden NFTs" : "Your NFTs", " ", "Your NFTs aren’t added to your portfolio total, because a floor isn’t a sale.\nHidden ones came from strangers and look like spam. Never open links written in them."); body.append(el("p", { class: "muted small", text: "Loading…" }));
  let d; try { d = await nfMine(); } catch (e) { return body.isConnected && hlFail(body, e, () => openMyNfts(hiddenOnly)); }
  if (!body.isConnected) return;
  const groups = d.groups.map((g) => ({ ...g, pieces: g.pieces.filter((p) => p.hidden === hiddenOnly) })).filter((g) => g.pieces.length), hid = d.groups.flatMap((g) => g.pieces).filter((p) => p.hidden).length, t = nfTotal(groups), back = () => openMyNfts(hiddenOnly);
  cpHead(body, hiddenOnly ? "Hidden NFTs" : "Your NFTs", `${nOf(groups.length, "collection")} · ${nOf(new Set(d.wallets.map((w) => w.address)).size, "wallet")}`);
  const sum = el("b"), eye = cpBtn("", () => { localStorage.setItem("maces.nftTotal", nfHide() ? "show" : "hide"); show(); }), show = () => { sum.textContent = nfHide() ? "••••" : usd(t.sum); eye.textContent = nfHide() ? "Show" : "Hide"; }; eye.classList.add("small"); show();
  body.replaceChildren(hiddenOnly ? "" : el("div", { class: "nf-top" }, cpBtn("Receive", () => openNftReceive(back), true), cpBtn("Add a Sui wallet", () => openNftSui(back))),
    t.priced && !hiddenOnly ? el("div", { class: "pt-bal" }, el("span", {}, el("small", { text: `If all sold at the floor${t.priced < t.all ? ` (${t.priced} of ${t.all} have one)` : ""}` }), sum), eye) : "",
    d.missing.length ? cpNote(`Couldn’t read ${d.missing.map((n) => NF_NETS[n]).join(" and ")} just now, so those aren’t shown.`) : "",
    ...groups.flatMap((g) => { let n = 9; const grid = el("div", { class: "nf-gal" }), more = el("button", { type: "button", class: "link small", onclick: () => { n = 999; fill(); } }, `Show ${g.pieces.length - 9} more`), fill = () => { grid.replaceChildren(...g.pieces.slice(0, n).map((p) => nfThumb(p, g, back))); more.hidden = g.pieces.length <= n; }; fill();
      return [el("div", { class: "nf-gh" }, el(g.c ? "button" : "span", g.c ? { type: "button", class: "nf-gn", onclick: () => openNft(g.c) } : { class: "nf-gn" }, el("b", {}, g.c?.name || g.name, g.c ? nfOk(g.c) : ""), el("small", {}, chainLogo(g.network), ` You own ${g.pieces.reduce((a, p) => a + p.quantity, 0)}`)), el("span", { class: "nf-fl" }, el("small", { text: "Floor" }), el("b", { text: g.c?.floor ? nfC(g.c.floor, g.c.coin) : "Not known" }))), grid, more]; }),
    groups.length ? "" : el("div", { class: "nf-empty" }, el("b", { text: hiddenOnly ? "Nothing hidden" : "No NFTs in your wallets" }), el("small", { text: hiddenOnly ? "Anything that looks like spam ends up here." : "Tap Receive to get an address someone can send one to." })),
    d.more ? cpNote("You have more than Maces shows here. The rest are safe in your wallet.") : "",
    hid && !hiddenOnly ? el("button", { type: "button", class: "so-row pt-go nf-hid", onclick: () => openMyNfts(true) }, el("span", { class: "pt-ic" }, icon("eyeoff", 17)), el("span", { class: "so-t" }, el("b", { text: `${hid} hidden` }), el("small", { text: "Looks like spam. Never open links in them" })), icon("chev", 16)) : "", hiddenOnly ? cpFoot(cpBtn("Back", () => openMyNfts())) : "");
}
async function openMyNft(p, g, back) {
  const body = cpCard(p.name, `Yours · ${NF_NETS[p.network]} · ${short(p.wallet)}`, "The floor is the cheapest one for sale in the whole collection. Yours can be worth more or less, and only a buyer decides.\nMaces shows an offer when the marketplace has one, never a guess."), offer = el("span", { class: "so-n", text: "Checking…" }), again = () => openMyNft(p, g, back), c = g.c;
  const label = p.hidden ? "Not spam, show it" : "Hide from my NFTs";
  body.append(p.image ? nfImg(p.image, p.name, "nf-big") : "", p.stuck ? cpNote(p.stuck) : "", cpBox(p.network === "sui" ? "" : cpRow("This one", "Best offer right now", offer), c ? cpRow("Collection floor", "The cheapest one, not this one", nfC(c.floor, c.coin)) : cpRow("Collection floor", null, p.network === "sui" ? "No source on Sui yet" : "Not known"),
      p.image && !p.hidden ? cpRow("Your Maces picture", null, cpBtn("Use this", () => openNftPicture(p, again))) : ""),
    actBar(!p.stuck && !p.hidden && ["send", "Send", () => openNftSend(p, again), 1], c && ["out", "Collection", () => openNft(c)], c && ["bell", "Track", () => openNftTrack(c, again)], c && ["share", "Share", () => sharePost(p.name, `${p.name}\n${nfText(c)}`, again)]),
    cpFoot(cpBtn(back ? "Back" : "Close", back || closeBig), cpBtn(label, async (b) => { b.disabled = true; try { await api("PUT", "/api/nfts/hidden", { network: p.network, id: p.id, hidden: !p.hidden }); NF.own = null; toast(p.hidden ? "Shown again" : "Hidden"); openMyNfts(); } catch (e) { toast(errText(e)); b.disabled = false; } })));
  if (p.network !== "sui") api("GET", `/api/nfts/offer?network=${p.network}&id=${encodeURIComponent(p.id)}`).then((r) => { offer.textContent = r.offer ? nfC(r.offer.price, r.offer.coin) : "None seen"; }, () => { offer.textContent = "Not available"; });
}
/** The last look before an NFT becomes your picture, from its own page or from Settings. */
function openNftPicture(p, back, done) {
  const name = S.me?.displayName || "You", body = cpCard("Use as your picture", p.name, "Maces keeps a small copy. If the NFT leaves your wallets, you go back to your WhatsApp picture within a day or so."), err = el("p", { class: "err small", role: "alert" });
  body.append(el("div", { class: "nf-dp" }, avatar(name, "xl", false, p.image), avatar(name, "md", false, p.image), avatar(name, "sm", false, p.image)),
    cpBox(cpRow("Everyone in your chats sees it", "In Maces only. Your WhatsApp picture stays as it is"), cpRow("It can point to your wallet", "NFT owners are public, so someone who knows this one can look up the wallet holding it")), err,
    cpFoot(cpBtn("Use this picture", async (b) => { b.disabled = true; err.textContent = ""; try { const r = await api("PUT", "/api/nfts/picture", { network: p.network, id: p.id }); S.me.avatar = r.avatar; S.me.pic = r.pic; renderMe(); toast("Picture updated"); if (done) { closeBig(); done(); } else back(); } catch (e) { err.textContent = errText(e); b.disabled = false; } }, true), cpBtn("Back", back)));
}
const nfScan = (n, h) => (n === "solana" ? "https://solscan.io/tx/" : n === "sui" ? "https://suiscan.xyz/mainnet/tx/" : EVM_INFO[n].scan + "/tx/") + h;
const nfMini = (p) => el("div", { class: "nf-mini" }, nfPic(p, 56), el("span", {}, el("b", { text: p.name }), el("small", { class: "muted", text: `On ${NF_NETS[p.network]}` })));
// In even blocks, so the middle gets read too: scam addresses copy the ends.
const nfAddr = (a) => el("span", { class: "nf-ad" }, ...a.match(/.{1,4}/g).map((x) => el("span", { text: x })));
function openNftSend(p, back, to = "") {
  const body = cpCard("Send NFT", "From your own wallet", "Maces prepares it and your wallet sends it. Maces can’t send without your signature.\nSending can’t be undone, by anyone. A person will never ask you to send an NFT to “verify” a wallet."), err = el("p", { class: "err small", role: "alert" });
  const inp = el("textarea", { class: "field nf-to", rows: "2", autocomplete: "off", spellcheck: "false", autocapitalize: "off", placeholder: `Their ${NF_NETS[p.network]} address`, "aria-label": `Their ${NF_NETS[p.network]} address`, maxlength: "100" }); inp.value = to;
  const mine = (NF.own?.d.wallets || []).filter((w) => w.network === p.network && w.address !== p.wallet);
  body.append(nfMini(p), el("h3", { class: "cp-l", text: "Send to" }), inp, mine.length ? el("div", { class: "mk-chips" }, ...mine.map((w) => el("button", { type: "button", class: "mk-chip", onclick: () => { inp.value = w.address; } }, `Your ${w.label || short(w.address)}`))) : "", cpNote(`Paste the whole address. It must be a ${NF_NETS[p.network]} wallet, or the NFT is lost.`), err,
    cpFoot(cpBtn("Review", async (b) => { err.textContent = ""; const a = inp.value.trim(); if (a.length < 20) { err.textContent = "Paste the address it should go to"; return; } b.disabled = true; b.textContent = "Checking…"; try { nfReview(p, await api("POST", "/api/nfts/send", { network: p.network, id: p.id, to: a }), back, a); } catch (e) { err.textContent = errText(e); b.disabled = false; b.textContent = "Review"; } }, true), cpBtn("Back", back)));
}
function nfReview(p, r, back, typed) {
  const body = cpCard("Check before you sign", `${p.name} · ${NF_NETS[p.network]}`, "Compare the whole address with the one they gave you, not only the ends: scammers make addresses with the same ends.\nMaces already did a test run where the chain allows it. Your wallet has the last word."), err = el("p", { class: "err small", role: "alert" });
  const known = { own: "One of your own wallets", sent: "You sent an NFT here before", new: "You haven’t sent an NFT here before" }[r.before];
  const sign = cpBtn("Sign and send", async (b) => {
    err.textContent = ""; b.disabled = true; b.textContent = "Approve in your wallet…"; let hash;
    try {
      const done = {};
      if (p.network === "solana") done.signed = await signWithWallet(r.step.tx, r.from);
      else if (p.network === "sui") done.hash = await suiSend(r);
      else done.hash = await (await evmSender(r.from, p.network)).send(r.step.tx);
      b.textContent = "Sending…"; hash = done.hash;
      hash = (await api("POST", "/api/nfts/send/" + r.id, done)).hash;
      nfSending(p, r, hash);
    } catch (e) {
      // Already out on the chain: never offer to send it a second time.
      if (hash) return nfSending(p, { ...r, id: null }, hash);
      err.textContent = errText(e); b.disabled = false; b.textContent = "Sign and send";
    }
  }, true);
  body.append(nfMini(p), r.warn ? el("div", { class: "nf-warn", role: "alert" }, icon("warn", 18), el("span", {}, el("b", { text: "Not an ordinary wallet" }), el("small", { text: r.warn }))) : "",
    el("div", { class: "so-card nf-sendto" }, el("small", { class: "muted", text: "To" }), nfAddr(r.to), el("small", { class: r.before === "new" ? "nf-mid" : "muted", text: known })), cpBox(cpRow("From", null, short(r.from)), cpRow("Fee", r.fee)), cpNote("This can’t be undone."), err, cpFoot(sign, cpBtn("Back", () => openNftSend(p, back, typed))));
}
function nfSending(p, r, hash) {
  const body = cpCard("Sending", `${p.name} · ${NF_NETS[p.network]}`), say = el("b", { text: "Waiting for the chain…" }), link = el("a", { href: nfScan(p.network, hash), target: "_blank", rel: "noopener noreferrer", class: "mk-link" }, "See it on the explorer", icon("out", 12)), line = el("p", { class: "cp-ok", role: "status" }, say); let n = 0; NF.own = null;
  body.append(nfMini(p), line, cpBox(cpRow("To", null, short(r.to))), link, cpFoot(cpBtn("Your NFTs", () => openMyNfts(), true), cpBtn("Close", closeBig)));
  const look = async () => {
    const s = r.id ? await api("GET", "/api/nfts/send/" + r.id).catch(() => null) : null; if (!body.isConnected) return;
    if (s?.status === "success") { NF.own = null; cpHead(body, "Sent", `${p.name} · ${NF_NETS[p.network]}`); line.replaceChildren(successCheck(18), el("b", { text: "It’s in their wallet" })); return; }
    if (s?.status === "failed") { cpHead(body, "Not sent", `${p.name} · ${NF_NETS[p.network]}`); say.textContent = "The chain didn’t take it. It’s still yours."; return; }
    if (!r.id || s?.status === "unread" || ++n > 40) { say.textContent = "Sent to the chain. Check the explorer to see it land."; return; }
    setTimeout(look, n < 10 ? 2500 : 8000);
  };
  setTimeout(look, 2000);
}
// Receiving: an address to give someone. Only for wallets you added.
async function openNftReceive(back, pick) {
  const body = cpCard("Receive an NFT", "Give them this address", "Each chain has its own address. An NFT sent on the wrong chain can be lost.\nAn address is public: anyone who has it can see what’s in that wallet."); body.append(el("p", { class: "muted small", text: "Loading…" }));
  let d; try { d = await nfMine(); } catch (e) { return body.isConnected && hlFail(body, e, () => openNftReceive(back, pick)); }
  if (!body.isConnected) return;
  const nets = Object.keys(NF_NETS); let net = pick || nets.find((n) => d.wallets.some((w) => w.network === n)) || "solana"; const pane = el("div");
  const draw = async (wallet) => {
    const ws = d.wallets.filter((w) => w.network === net), w = ws.find((x) => x.id === wallet) || ws[0], want = net;
    if (!w) return pane.replaceChildren(el("div", { class: "nf-empty" }, el("b", { text: `No ${NF_NETS[net]} wallet yet` }), el("small", { text: "Add yours, and its address shows here." })), cpFoot(cpBtn(net === "sui" ? "Add a Sui wallet" : "Add a wallet", () => (net === "sui" ? openNftSui(() => openNftReceive(back, "sui")) : (closeBig(), openAddWallet())), true)));
    pane.replaceChildren(el("p", { class: "muted small", text: "Loading…" }));
    let r; try { r = await api("GET", `/api/nfts/receive?network=${net}&wallet=${w.id}`); } catch (e) { return pane.isConnected && pane.replaceChildren(el("p", { class: "err small", text: errText(e) })); }
    if (!pane.isConnected || want !== net) return;
    pane.replaceChildren(ws.length > 1 ? cpBox(cpRow("Wallet", null, el("select", { class: "field p5-pick", "aria-label": "Wallet", onchange: (ev) => draw(Number(ev.target.value)) }, ...ws.map((x) => el("option", { value: String(x.id), text: x.label || short(x.address), selected: x === w }))))) : "",
      el("img", { class: "nf-qr", src: r.qr, alt: `QR code of your ${NF_NETS[net]} address` }), el("div", { class: "so-card nf-sendto" }, el("small", { class: "muted", text: `Your ${NF_NETS[net]} address` }), nfAddr(r.address)), cpNote(`Only send ${NF_NETS[net]} NFTs and coins here.`),
      cpFoot(cpBtn("Copy address", async () => { try { await navigator.clipboard.writeText(r.address); toast("Copied"); } catch { toast("Couldn't copy. Hold the address to copy it."); } }, true), S.me?.judge ? "" : cpBtn("Share in a chat", () => sharePost("My address", `My ${NF_NETS[net]} address for NFTs\n${r.address}\nSend on ${NF_NETS[net]} only`, () => openNftReceive(back, net)))));
  };
  body.replaceChildren(cpSeg("Chain", nets.map((n) => [n, NF_NETS[n]]), net, (v) => { net = v; draw(); }), pane, back ? el("div", { class: "nf-bk" }, pmLink("Back", back)) : ""); draw();
}
// Sui: Maces only reads the address. Signing happens in the Sui wallet.
const suiFound = () => { discoverWallets(); return [...SUI_WALLETS]; };
async function openNftSui(back) {
  const body = cpCard("Add a Sui wallet", "To see, send and receive Sui NFTs", "Maces reads what’s in the address. It can’t move anything: your Sui wallet signs every send.\nOnly you see this address in Maces."), err = el("p", { class: "err small", role: "alert" }), list = suiFound(), inp = el("textarea", { class: "field nf-to", rows: "2", placeholder: "Or paste your Sui address, 0x…", "aria-label": "Your Sui address", maxlength: "100", autocomplete: "off", spellcheck: "false" });
  const add = async (address) => { await api("POST", "/api/nfts/sui", { address }); NF.own = null; toast("Sui wallet added"); (back || openMyNfts)(); }, have = (NF.own?.d.wallets || []).filter((w) => w.network === "sui");
  body.append(have.length ? cpBox(...have.map((w) => cpRow(short(w.address), null, cpBtn("Remove", async (b) => { b.disabled = true; try { await api("DELETE", "/api/nfts/sui/" + w.id); NF.own = null; await nfMine().catch(() => {}); openNftSui(back); } catch (e) { toast(errText(e)); b.disabled = false; } })))) : "",
    ...list.map((w) => cpBtn(`Connect ${w.name}`, async (b) => { b.disabled = true; err.textContent = ""; try { const { accounts } = await w.features["standard:connect"].connect(), a = accounts.find((x) => /^0x[0-9a-f]{64}$/i.test(x.address)); if (!a) throw new Error("That wallet didn’t share a Sui address"); await add(a.address); } catch (e) { err.textContent = errText(e); b.disabled = false; } }, true)),
    list.length ? "" : cpNote("No Sui wallet found in this browser. Paste your address to see your NFTs. To send, open Maces in a browser that has your Sui wallet."), inp, err, cpFoot(cpBtn("Add address", async (b) => { b.disabled = true; err.textContent = ""; try { await add(inp.value.trim()); } catch (e) { err.textContent = errText(e); b.disabled = false; } }, !list.length), cpBtn("Back", back || (() => openMyNfts()))));
}
/** One plain transfer, written out by hand: this object, to this address. The wallet fills in the fee and shows it before signing. */
const suiTx = (from, to, object) => JSON.stringify({ version: 2, sender: from, expiration: null, gasData: { budget: null, price: null, owner: null, payment: null },
  inputs: [{ UnresolvedObject: { objectId: object } }, { Pure: { bytes: bytesToB64(Uint8Array.from(to.slice(2).match(/../g), (x) => parseInt(x, 16))) } }],
  commands: [{ TransferObjects: { objects: [{ Input: 0, type: "object" }], address: { Input: 1, type: "pure" } } }] });
async function suiSend(r) {
  const json = suiTx(r.from, r.to, r.step.object);
  for (const w of suiFound()) {
    const has = (l) => l?.find((a) => a.address.toLowerCase() === r.from), account = has(w.accounts) || has((await w.features["standard:connect"].connect()).accounts);
    if (!account) continue;
    const out = await w.features["sui:signAndExecuteTransaction"].signAndExecuteTransaction({ account, chain: "sui:mainnet", transaction: { toJSON: async () => json } });
    if (!out?.digest) throw new Error("Your wallet didn’t say it was sent. Look there before trying again.");
    return out.digest;
  }
  throw new Error(suiFound().length ? `Switch your Sui wallet to ${short(r.from)}, then try again.` : "Open Maces in a browser that has your Sui wallet, then try again.");
}
/** The NFTs card in the portfolio: a few pictures and the way in. */
function nftPortfolio() {
  if (!nftsOn() || S.me?.judge) return null;
  const box = el("div", {}, el("p", { class: "muted small", text: "Loading…" })), card = meCard("NFTs", "Kept out of your total, because a floor isn’t a sale. The floor is the cheapest one for sale in a collection, not what yours is worth.", box);
  nfMine().then((d) => {
    const groups = d.groups.map((g) => ({ ...g, pieces: g.pieces.filter((p) => !p.hidden) })).filter((g) => g.pieces.length), all = groups.flatMap((g) => g.pieces.map((p) => [p, g])), t = nfTotal(groups);
    box.replaceChildren(all.length ? el("div", { class: "nf-gal nf-few" }, ...all.slice(0, 6).map(([p, g]) => nfThumb(p, g, () => openMyNfts()))) : el("p", { class: "muted small", text: d.missing.length ? "Couldn’t read every chain just now." : "No NFTs in your wallets yet." }),
      all.length ? el("p", { class: "muted small", text: `${nOf(all.length, "NFT")} in ${nOf(groups.length, "collection")}${t.priced && !nfHide() ? ` · ${usd(t.sum)} if all sold at the floor` : ""}` }) : "", cpFoot(cpBtn("See all", () => openMyNfts(), true), cpBtn("Receive", () => openNftReceive())));
  }, (e) => box.replaceChildren(el("p", { class: "err small", text: errText(e) }), cpBtn("Try again", () => { const n = nftPortfolio(); if (n) card.replaceWith(n); })));
  return card;
}

// ---- Buying predictions with real money, on Polymarket ----
// Off until someone switches it on in Settings, after a location check and the risks. Orders go straight from this
// browser to Polymarket: Maces never holds the money, the wallet or the order.
const PT = { lib: null, on: null, acct: null, at: 0 };
/** none: not available on this server. off: not switched on. closed: Polymarket doesn't allow it where they are. */
const ptState = () => (!S.me?.predictionTrades || !predsOn() ? "none" : PM.trade?.on ? "on" : PM.trade?.closed ? "closed" : "off");
const ptCents = (v) => odd(v).replace("%", "¢"), usd2 = (v) => "$" + (Math.floor(v * 100 + 1e-6) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ptGain = (v) => `${v >= .005 ? "+" : v <= -.005 ? "−" : ""}$${Math.abs(v).toFixed(2)}`, ptShares = (n) => `${n.toLocaleString("en-US", { maximumFractionDigits: 1 })} ${n === 1 ? "share" : "shares"}`;
const ptPlace = (c) => { try { return new Intl.DisplayNames(["en"], { type: "region" }).of(c) || "your country"; } catch { return "your country"; } };
const ptErr = (e) => {
  const m = errText(e).replace(/\s*\(https?:[^)]*\)/g, "").trim();
  if (e?.cancelled) return "You cancelled in your wallet. Nothing was bought or sold.";
  if (/fully filled|fok|killed|no match|liquidity/i.test(m)) return "The price moved before your order got there, so nothing happened. Try again.";
  if (/not enough balance|allowance|insufficient/i.test(m)) return "Your Polymarket balance is too low for that.";
  if (/geoblock|restricted in your region|trading restricted/i.test(m)) return "Polymarket doesn’t allow trading where you are.";
  return m.slice(0, 200) || "That didn’t work. Try again.";
};
const ptLib = () => (PT.lib ??= import("/assets/polymarket.js?v=%PMV%").catch(() => { PT.lib = null; throw new Error("Couldn't load trading. Check your connection and try again."); }));
async function ptAccount(fresh) {
  if (!PM.trade?.wallet) return (PT.acct = { balance: null, trades: [] });
  if (!fresh && PT.acct && Date.now() - PT.at < 20_000) return PT.acct;
  PT.acct = await api("GET", "/api/predictions/trade/account"); PT.at = Date.now(); return PT.acct;
}
/** Asks Polymarket where this person is. In a closed country it switches trading off and says so; false means stop. */
async function ptHere(back) {
  const at = await (await ptLib()).where();
  if (!at.blocked) return at;
  try { await api("PUT", "/api/predictions/trade", { on: true, country: at.country, blocked: true }); } catch { /* it answers "closed" */ }
  Object.assign(PM.trade, { on: false, closed: true, country: at.country }); ptRedraw(); ptClosed(back); return false;
}
/** Signed in to Polymarket with their own wallet. The sign-in stays in this tab. */
async function ptOpen(address = PM.trade?.signer) {
  if (PT.on?.address === address) return PT.on;
  const lib = await ptLib(), key = "maces.pm." + address; await evmSender(address, "polygon"); let login; try { login = JSON.parse(sessionStorage.getItem(key)); } catch { /* sign in again */ }
  const c = await lib.open({ address, ask: async (m, p) => (await evmSender(address, "polygon")).ask(m, p), approve: (r) => api("POST", "/api/predictions/trade/sign", r), wallet: PM.trade?.signer === address ? PM.trade.wallet : undefined, login: login || undefined });
  try { sessionStorage.setItem(key, JSON.stringify(c.login)); } catch { /* asks again next time */ }
  return (PT.on = { address, ...c });
}
const ptBusy = (b, text) => { b.disabled = true; b.textContent = text; };

/** The price of one side as a button. Greyed with a lock until trading is on; tapping it then says how. */
function ptBuyBtn(t, side, label, p, cls = "") {
  const locked = ptState() !== "on";
  return el("button", { type: "button", class: `btn pt-b ${cls}${locked ? " locked" : ""}`, "aria-label": `${label} ${ptCents(p)}${locked ? ", trading is off" : ""}`, onclick: () => ptGo({ ...t, side }) }, el("span", { text: label }), el("b", {}, locked ? icon("lock", 13) : "", ptCents(p)));
}
const ptPair = (t, a, b, p, big) => el("div", { class: "pt-2" }, ptBuyBtn(t, "a", big ? `Buy ${pmShort(a, 14)}` : pmShort(a, 16), p, big ? "primary" : ""), ptBuyBtn(t, "b", big ? `Buy ${pmShort(b, 14)}` : pmShort(b, 16), 1 - p));
function ptGo(t) {
  const s = ptState(); if (S.me?.judge) return toast("Judges can look but not trade");
  if (s === "on") return openPtBuy(t);
  if (s === "closed") return ptClosed();
  const body = cpCard("Trading is off", "Polymarket", "Predicting for free always works. Trading uses real money, so you switch it on yourself.");
  body.append(el("p", { class: "p6-q", text: "You can see prices here, but you can’t buy yet." }), cpNote("Turn it on in Settings. Maces checks that Polymarket allows it in your country, and shows you the risks first."),
    cpFoot(cpBtn("Turn on in Settings", () => openPredSettings(), true), cpBtn("Predict for free", () => openPredict(t))));
}
function ptClosed(back) {
  const c = PM.trade?.country, body = cpCard("Not available in your country", "Trading on Polymarket", "Polymarket decides which countries can trade, and checks each person’s own connection. Maces follows its answer and can’t get around it.");
  body.append(el("div", { class: "pt-shut" }, icon("lock", 22), el("p", { class: "p6-q", text: c ? `Polymarket doesn’t allow trading from ${ptPlace(c)}.` : "Polymarket doesn’t allow trading where you are." })),
    cpNote(PM.trade?.wallet ? "You can still sell what you hold, collect wins and take your money out." : "You can still see the odds, and predict for free on your record."),
    cpFoot(PM.trade?.wallet ? cpBtn("Your trades", () => openPtTrades(), true) : cpBtn("OK", closeBig, true), cpBtn("Check again", () => openPtStart(back))));
}

// Switching on: where you are, what you agree to, then your wallet.
async function openPtStart(back) {
  const body = cpCard("Trade with real money", "On Polymarket", "Your order goes straight from this browser to Polymarket. Maces never holds your money, and adds no fee.\nPolymarket reads your location from your connection. Maces keeps only the country.");
  body.append(el("p", { class: "muted small", text: "Checking where you are…" }));
  let at; try { if (!PM.trade.notice) PM.trade = (await api("GET", "/api/predictions/trade")).trade; at = await ptHere(back); } catch (e) { return body.isConnected && hlFail(body, e, () => openPtStart(back)); }
  if (!at || !body.isConnected) return;
  const err = el("p", { class: "err small", role: "alert" }), ok = el("input", { type: "checkbox", onchange: () => { go.disabled = !ok.checked; } });
  const go = cpBtn("Turn on", async (b) => {
    ptBusy(b, "Turning on…"); err.textContent = "";
    try { PM.trade = (await api("PUT", "/api/predictions/trade", { on: true, country: at.country, blocked: false, notice: PM.trade?.notice || 1 })).trade; ptRedraw(); if (PM.trade.wallet) { toast("Trading is on"); back ? back() : closeBig(); } else openPtWallet(back); }
    catch (e) { if (e?.status === 403) { Object.assign(PM.trade, { on: false, closed: true, country: at.country }); ptRedraw(); return ptClosed(back); } err.textContent = errText(e); b.disabled = !ok.checked; b.textContent = "Turn on"; }
  }, true); go.disabled = true;
  body.replaceChildren(cpBox(cpRow("Your location", "Checked with Polymarket just now", ptPlace(at.country))),
    el("h3", { class: "cp-l", text: "Before you start" }),
    el("ul", { class: "pt-risk" }, ...["You can lose everything you put in. If your side is wrong, your shares are worth nothing.", "Whether this is legal, and how it’s taxed, depends on your country. Some treat it as gambling. Checking is up to you.", "Hiding your location, with a VPN for example, breaks Polymarket’s rules and can lock your money.", "Polymarket runs the markets, holds the money and decides the answers. Maces can’t undo a trade or get money back.", "Odds aren’t advice. Only use money you can afford to lose."].map((t) => el("li", { text: t }))),
    el("label", { class: "pt-ok" }, ok, el("span", {}, "I’m 18 or older, this is allowed where I live, and I accept ", el("a", { href: "https://polymarket.com/tos", target: "_blank", rel: "noopener noreferrer", class: "link", text: "Polymarket’s terms" }), ".")),
    err, cpFoot(go, cpBtn("Not now", closeBig)));
}
function openPtWallet(back) {
  const ws = evmWallets(); let w = ws.find((x) => x.address.toLowerCase() === PM.trade?.signer) || ws[0];
  const body = cpCard("Set up your wallet", "Once only", "Polymarket makes a wallet that only yours controls. Your balance and shares live there.\nYou sign a few messages: one to sign in, and one to let Polymarket’s own contracts trade that balance. They can’t touch your other coins.");
  if (!w) return void body.append(el("p", { class: "p6-q", text: "You need an Ethereum-type wallet for this." }), cpNote("Polymarket runs on Polygon, so a Solana address alone can’t sign in. Phantom has both: add its Ethereum address and you’re set. You can still pay with SOL."), cpFoot(cpBtn("Add a wallet", () => { closeBig(); openAddWallet(); }, true), cpBtn("Later", closeBig)));
  const err = el("p", { class: "err small", role: "alert" }), addr = (x) => x.address.toLowerCase();
  const go = cpBtn("Set up with your wallet", async (b) => {
    err.textContent = ""; ptBusy(b, "Approve in your wallet…");
    try {
      if (!(await ptHere(back))) return;
      const c = await ptOpen(addr(w)); b.textContent = "One more approval…"; await c.prepare();
      PM.trade = (await api("PUT", "/api/predictions/trade/wallet", { signer: addr(w), wallet: c.wallet })).trade; PT.acct = null; ptRedraw(); toast("Your Polymarket wallet is ready");
      if (body.isConnected) back ? back() : openPtAdd();
    } catch (e) { err.textContent = ptErr(e); b.disabled = false; b.textContent = "Set up with your wallet"; }
  }, true);
  body.append(el("p", { class: "p6-q", text: "Your wallet is your account. No email, no password." }),
    cpBox(cpRow("Your wallet", ws.length > 1 ? "This one signs your trades" : null, ws.length > 1 ? el("select", { class: "field p5-pick", "aria-label": "Your wallet", onchange: (ev) => { w = ws[Number(ev.target.value)]; } }, ...ws.map((x, i) => el("option", { value: String(i), text: x.label || short(x.address), selected: x === w }))) : short(w.address)), cpRow("Network costs", "Polymarket pays them", "$0")), err, cpFoot(go, cpBtn("Later", closeBig)));
}

// Buy. The price is read again right before the order, and the order can't go past the limit shown.
async function openPtBuy(t) {
  const back = () => openPtBuy({ ...t, side, usd }), chat = t.chat ?? (ovAll() ? null : S.convoId); let side = t.side || "a", usd = t.usd ?? 10, q = null, seq = 0, tell = false, timer, ways = [], from = null, chose = false;
  const body = cpCard("Buy", "Polymarket", "Each share pays $1 if your side is right, and nothing if it isn’t. The price is what people are selling for right now.\nYou can sell before it’s decided, at the price then."); body.parentElement.classList.add("pt-ticket");
  body.append(el("p", { class: "muted small", text: "Loading…" }));
  let e; try { [{ event: e }] = await Promise.all([api("GET", `/api/predictions/events/${t.event}`), ptAccount().catch(() => null)]); } catch (x) { return body.isConnected && hlFail(body, x, back); }
  const c = e.choices.find((x) => x.id === t.market); if (!body.isConnected) return;
  if (!c || c.status !== "open" || !c.tradable) return body.replaceChildren(cpNote("Polymarket isn’t taking trades on this one right now."), cpFoot(cpBtn("Close", closeBig)));
  cpHead(body, "Buy", ["Polymarket", PM_TOPICS[e.topic]].filter(Boolean).join(" · "));
  const name = () => pmShort(side === "a" ? c.a : c.b, 18), have = () => PT.acct?.balance, err = el("p", { class: "err small", role: "alert" }), limit = el("p", { class: "muted small pt-lim" }), win = el("b", { class: "so-n" }), lose = el("b", { class: "so-n" }), fee = el("b", { class: "so-n" }), winT = el("span"), winS = el("span"), bal = el("span");
  const inp = el("input", { inputmode: "decimal", value: String(usd), "aria-label": "Amount in dollars", autocomplete: "off", maxlength: "9", oninput: () => { inp.value = inp.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1").replace(/(\.\d\d)\d+/, "$1"); usd = Number(inp.value) || 0; fit(); ask(350); } });
  const fit = () => { inp.style.width = Math.max(1, inp.value.length) + .3 + "ch"; for (const b of quick.children) b.classList.toggle("on", Number(b.dataset.v) === usd); };
  const quick = el("div", { class: "pt-q" }, ...[5, 10, 25].map((v) => el("button", { type: "button", class: "btn", "data-v": String(v), text: "$" + v, onclick: () => { usd = v; inp.value = String(v); fit(); ask(); } })), el("button", { type: "button", class: "btn", text: "Max", onclick: () => { usd = Math.floor((have() || 0) * 100) / 100; inp.value = String(usd); fit(); ask(); } }));
  const go = cpBtn("", (b) => act(b), true); let pick = null;
  const addLink = el("button", { type: "button", class: "link", text: "Add money", onclick: () => openPtAdd(back) }), payEnd = el("span", { class: "pt-pay" }, addLink);
  // Your own coins can pay too. They show up a moment later and never hold the ticket up.
  if (PM.trade?.wallet) ptPayWays().then((k) => { if (!body.isConnected || !k.length) return; ways = k;
    pick = el("select", { class: "field p5-pick", "aria-label": "Pay with", onchange: () => { if (pick.value === "add") return openPtAdd(back); chose = true; from = ways.find((x) => x.w[0] === pick.value) || null; words(); } }, el("option", { value: "", text: "Balance" }), ...ways.map((x) => el("option", { value: x.w[0], text: `${x.w[1]} · ${x.w[2] === "bsc" ? "BNB" : networks[x.w[2]]}` })), el("option", { value: "add", text: "Add money…" }));
    payEnd.replaceChildren(pick); words(); }).catch(() => {});
  const words = () => {
    winT.textContent = `If ${name()} wins`; winS.textContent = q ? `${ptShares(q.shares)}, each pays $1` : "Each share pays $1"; win.textContent = q ? usd2(q.shares) : "—"; win.classList.toggle("win", !!q && q.shares > usd); lose.textContent = usd ? usd2(usd) : "—"; fee.textContent = q ? usd2(q.fee + .004999) : "—";
    bal.textContent = !PM.trade?.wallet ? "Not set up yet" : have() == null ? "Couldn’t read your balance" : `Polymarket balance, ${usd2(have())}`; limit.textContent = q ? `If the price moves above ${+(q.limit * 100).toFixed(1)}¢ first, it won’t go through.` : "";
    const short = have() != null && usd > have() + 1e-9; if (!chose) from = short ? ways.find((k) => k.has >= usd * 1.03) || null : null; if (pick) pick.value = from ? from.w[0] : "";
    if (from && PM.trade?.wallet) { bal.textContent = `${from.w[1]} on ${networks[from.w[2]]}, ${usd2(from.has)}`; limit.textContent = "Sent to your own Polymarket wallet first, then you buy. Two approvals."; }
    const need = !PM.trade?.wallet ? "Set up your wallet" : from ? `Pay ${usd2(usd)} with ${from.w[1]}` : short ? "Add money" : null; go.dataset.need = need || ""; go.textContent = need || `Buy ${name()} for ${usd2(usd)}`; go.disabled = need ? !!from && !(usd >= 1) : !q;
  };
  const ask = (wait = 0) => { const n = ++seq; q = null; clearTimeout(timer); words(); if (!(usd >= 1)) { err.textContent = usd ? "The smallest trade is $1" : ""; return; } err.textContent = "";
    timer = setTimeout(async () => { try { const r = (await api("GET", `/api/predictions/trade/quote?event=${e.id}&market=${c.id}&side=${side}&usd=${usd}`)).quote; if (n !== seq || !body.isConnected) return; q = r; words(); timer = setTimeout(() => again(n), 12_000); } catch (x) { if (n === seq && body.isConnected) err.textContent = errText(x); } }, wait); };
  const again = async (n) => { if (n !== seq || !body.isConnected || go.dataset.busy) return; if (document.visibilityState === "visible") { try { const r = (await api("GET", `/api/predictions/trade/quote?event=${e.id}&market=${c.id}&side=${side}&usd=${usd}`)).quote; if (n !== seq || !body.isConnected || go.dataset.busy) return; q = r; words(); } catch { /* the limit still protects them */ } } timer = setTimeout(() => again(n), 12_000); };
  const act = async (b) => {
    if (b.dataset.need === "Set up your wallet") return openPtWallet(back); if (from) return ptSend(from.w, from.x, from.min, back, usd); if (b.dataset.need) return openPtAdd(back);
    const ord = q, amount = usd, said = name(), s = side; err.textContent = ""; b.dataset.busy = "1"; body.inert = true; ptBusy(b, "Checking…");
    try {
      if (!(await ptHere(back))) return;
      const w = await ptOpen(); b.textContent = "Approve in your wallet…"; const r = await w.buy({ token: ord.token, usd: amount, limit: ord.limit, code: PM.trade.code }); PT.acct = null; ptLater();
      if (!body.isConnected) return toast(`You bought ${said}`);
      const post = () => sharePost(c.question, `I bought ${s === "a" ? c.a : c.b} at ${ptCents(ord.price)} on “${c.question}”\n${pmUrl(e.url, c, e.choices.length > 1)}`, openPtTrades, chat);
      if (tell && chat) return post();
      cpHead(body, `You bought ${said}`, "Polymarket"); body.inert = false;
      body.replaceChildren(el("p", { class: "p6-q", text: c.question }), cpBox(cpRow("You paid", null, usd2(amount)), cpRow("Your shares", r.status === "matched" ? null : "Polymarket is still filling it", ptShares(r.got || ord.shares)), cpRow(`If ${said} wins`, null, usd2(r.got || ord.shares))), cpNote("It can take a minute to show under Your trades."), cpFoot(cpBtn("Your trades", () => openPtTrades(), true), cpBtn("Done", closeBig)));
    } catch (x) {
      // Past the wallet, no answer doesn't mean no trade.
      const lost = /Transport|Timeout/.test(x?.name || "") || /failed to fetch|timed out/i.test(errText(x)); err.textContent = lost ? "Polymarket didn’t answer, so it isn’t clear if this went through. Look at Your trades before you try again." : ptErr(x);
      body.inert = false; delete b.dataset.busy; ask();
    } finally { body.inert = false; }
  };
  body.replaceChildren(el("p", { class: "p6-q", text: c.question }), cpSeg("Your side", [["a", `${pmShort(c.a, 16)} ${ptCents(c.odds)}`], ["b", `${pmShort(c.b, 16)} ${ptCents(1 - c.odds)}`]], side, (v) => { side = v; ask(); }),
    el("label", { class: "pt-amt" }, el("i", { text: "$" }), inp), quick,
    cpBox(cpRow(winT, winS, win), cpRow("If it doesn’t", "The most you can lose", lose), cpRow("Polymarket’s fee", "Included. Maces adds nothing", fee)),
    cpBox(cpRow("Pay with", bal, PM.trade?.wallet ? payEnd : null), chat && S.convos.some((x) => x.id === chat && x.kind !== "channel") ? cpSwitch(`Show it in ${pmShort(S.convos.find((x) => x.id === chat).title || "this chat", 20)}`, "Off: Maces tells nobody. On: you see the post first", tell, (v) => { tell = v; }) : ""),
    err, cpFoot(go), limit);
  fit(); ask();
}
/** A trade takes a few seconds to settle: look again a little later. */
const ptLater = () => { for (const s of [4, 15]) setTimeout(() => { PT.at = 0; ptRedraw(); }, s * 1000); };
const ptRedraw = () => { document.dispatchEvent(new Event("maces-trades")); if (TERM.open && TERM.view === "preds") loadPredTable(); };

// Add money: from a linked wallet, or sent from anywhere to their own address.
const PT_WAYS = [["solana:SOL", "SOL", "solana"], ["solana:USDC", "USDC", "solana"], ["base:USDC", "USDC", "base"], ["base:ETH", "ETH", "base"], ["ethereum:USDC", "USDC", "ethereum"], ["ethereum:ETH", "ETH", "ethereum"], ["bsc:USDC", "USDC", "bsc"], ["bsc:BNB", "BNB", "bsc"]];
const PT_USDC = () => ({ solana: USDC_MINT, base: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", ethereum: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", bsc: "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d" });
const ptHeld = (coins, [, sym, net]) => coins.find((x) => (x.network || "solana") === net && (sym === "USDC" ? String(x.address).toLowerCase() === PT_USDC()[net].toLowerCase() : x.isNative || (net === "solana" && x.address === SOL_MINT)));
/** What someone can pay from in their own wallets right now: each coin worth at least the smallest amount Polymarket takes. */
async function ptPayWays() {
  const [ways, coins] = await Promise.all([api("GET", "/api/predictions/trade/ways"), allCoins()]);
  return PT_WAYS.filter((w) => ways.mins[w[0]]).map((w) => { const x = ptHeld(coins, w); return x && { w, x, min: ways.mins[w[0]], has: num(x.valueUsd) || 0 }; }).filter((k) => k && k.has >= k.min * 1.05).sort((a, b) => (b.w[1] === "USDC") - (a.w[1] === "USDC") || b.has - a.has);
}
async function openPtAdd(back) {
  if (!PM.trade?.wallet) return openPtWallet(() => openPtAdd(back));
  const body = cpCard("Add money", "To your Polymarket balance", "Polymarket changes what you send into dollars (pUSD, worth $1 each) in your own Polymarket wallet. Its converter takes a small cost, shown before you send.\nBelow the smallest amount, money can get stuck.");
  body.append(el("p", { class: "muted small", text: "Loading…" }));
  let ways, coins, card; try { [ways, coins, card] = await Promise.all([api("GET", "/api/predictions/trade/ways"), allCoins(), S.me?.card ? api("GET", "/api/card").catch(() => null) : null]); } catch (e) { return body.isConnected && hlFail(body, e, () => openPtAdd(back)); }
  if (!body.isConnected) return;
  const held = (w) => ptHeld(coins, w);
  const row = (w) => { const x = held(w), min = ways.mins[w[0]], net = w[2]; return el("button", { type: "button", class: "so-row", disabled: !x, onclick: () => ptSend(w, x, min, back) }, tokenIcon({ symbol: w[1], network: net, address: w[1] === "USDC" ? PT_USDC()[net] : net === "solana" ? SOL_MINT : EVM_NATIVE, imageUrl: x?.imageUrl }, 36), el("span", { class: "so-t" }, el("b", { text: w[1] }), el("small", { text: x ? `You have ${x.valueUsd != null ? usd2(num(x.valueUsd)) : coinAmt(x.amount, w[1])} on ${networks[net]}` : `None on ${networks[net]}` })), el("span", { class: "so-n", text: `From $${min}` })); };
  const open = PT_WAYS.filter((w) => ways.mins[w[0]]), main = open.filter((w) => w[2] === "solana"), other = open.filter((w) => w[2] !== "solana").sort((a, b) => !!held(b) - !!held(a)), more = el("div", { hidden: true }, ...other.map(row)), flip = el("button", { type: "button", class: "so-row", "aria-expanded": "false", onclick: () => { more.hidden = !more.hidden; flip.setAttribute("aria-expanded", String(!more.hidden)); } }, el("span", { class: "pt-ic" }, icon("coin", 17)), el("span", { class: "so-t" }, el("b", { text: "Other chains" }), el("small", { text: "Base, Ethereum, BNB Chain" })), icon("chev", 16));
  body.replaceChildren(el("h3", { class: "cp-l", text: "From your wallet" }), main.length + other.length ? cpBox(...main.map(row), other.length ? flip : "", more) : cpNote("Polymarket isn’t taking deposits right now. Try again later."),
    ...(card && ways.into ? [el("h3", { class: "cp-l", text: "With a card" }), cpBox(cardRow(card, ways.mins, back))] : []),
    ways.into ? el("h3", { class: "cp-l", text: "From an exchange" }) : "", ways.into ? cpBox(el("button", { type: "button", class: "so-row pt-go", onclick: () => ptAddress(ways, back) }, el("span", { class: "pt-ic" }, icon("copy", 17)), el("span", { class: "so-t" }, el("b", { text: "Your deposit address" }), el("small", { text: "Buy USDC on an exchange that takes your currency, then send it here" })), icon("chev", 16))) : "",
    cpNote("The money goes to your own Polymarket wallet. Maces can’t move it, and you can take it out at any time."), back ? cpFoot(cpBtn("Back", back)) : "");
}
// Buy with card: Stripe's own page sells the coin and sends it to the person's own wallet. Maces never sees a card.
function cardRow(card, mins, back) {
  const here = PM.trade?.country, away = here && !card.countries.includes(here);
  return el("button", { type: "button", class: "so-row pt-go", disabled: !!away, onclick: () => openCard(mins, back) }, el("span", { class: "pt-ic" }, icon(away ? "lock" : "card", 17)), el("span", { class: "so-t" }, el("b", { text: "Buy with card" }), el("small", { text: away ? `Not in ${ptPlace(here)} yet. Stripe sells crypto in the US and the EU` : "On Stripe’s page, sent to your own wallet" })), away ? "" : icon("chev", 16));
}
function openCard(mins, back) {
  const ws = [...solWallets(), ...evmWallets()], again = () => openPtAdd(back); let to = ws[0], usd = 25;
  const body = cpCard("Buy with card", "Stripe", "Stripe sells you the coin and sends it straight to your own wallet. Maces never sees your card or ID, and adds no fee.\nStripe’s fee is shown on its page before you pay. The first time, it asks who you are, as the law requires.");
  if (!to) return body.append(cpNote("Add a wallet first. The coin is sent there."), cpFoot(cpBtn("Back", again)));
  const err = el("p", { class: "err small", role: "alert" }), sym = () => (to.network === "evm" ? "ETH" : "SOL"), what = el("b", { class: "so-n" }), quick = el("div", { class: "pt-q" }, ...[25, 50, 100, 200].map((v) => el("button", { type: "button", class: "btn", "data-v": String(v), text: "$" + v, onclick: () => { usd = v; inp.value = String(v); fit(); } })));
  const inp = el("input", { inputmode: "numeric", value: "25", "aria-label": "Amount in dollars", autocomplete: "off", maxlength: "4", oninput: () => { inp.value = inp.value.replace(/\D/g, ""); usd = Number(inp.value) || 0; fit(); } });
  const go = cpBtn("Continue", async (b) => {
    err.textContent = ""; body.inert = true; ptBusy(b, "Opening Stripe…");
    try { const p = await api("POST", "/api/card", { walletId: to.id, usd }); if (body.isConnected) cardPay(p, to, back); }
    catch (e) { err.textContent = errText(e); b.disabled = false; b.textContent = "Continue"; }
    body.inert = false;
  }, true);
  const fit = () => {
    const min = Math.max(10, Math.ceil((mins[to.network === "evm" ? "ethereum:ETH" : "solana:SOL"] || 0) * 1.3)); inp.style.width = Math.max(1, inp.value.length) + .3 + "ch"; what.textContent = sym(); go.disabled = usd < min || usd > 2000;
    for (const b of quick.children) b.classList.toggle("on", Number(b.dataset.v) === usd);
    err.textContent = usd && usd < min ? `Buy at least $${min}, so enough is left after fees.` : usd > 2000 ? "Up to $2,000 at a time." : "";
  };
  body.append(el("label", { class: "pt-amt" }, el("i", { text: "$" }), inp), quick, cpBox(cpRow("You get", "Sent by Stripe", what), cpRow("Into", null, ws.length > 1 ? el("select", { class: "field p5-pick", "aria-label": "Into wallet", onchange: (ev) => { to = ws[Number(ev.target.value)]; fit(); } }, ...ws.map((q, i) => el("option", { value: String(i), text: q.label || short(q.address) }))) : short(to.address))),
    cpNote("Then you move it to Polymarket with one approval in your wallet."), err, cpFoot(go, cpBtn("Back", again)));
  fit();
}
function cardPay(p, to, back) {
  const start = Date.now(), into = to.label || short(to.address), body = cpCard("Pay on Stripe", `${p.symbol} into ${into}`, "The page belongs to Stripe, at crypto.link.com. Check the address before you type your card."), line = el("p", { class: "muted small", role: "status", text: "Pay on Stripe’s page, then come back here." });
  body.append(p.test ? cpNote("Stripe is in test mode. No real money moves, and nothing arrives.") : "", line, cpFoot(el("a", { class: "btn primary", href: p.url, target: "_blank", rel: "noopener noreferrer", text: "Open Stripe ↗" }), cpBtn("Close", closeBig)));
  const look = async () => {
    if (Date.now() - start > 60 * 60_000 || !body.isConnected) return;
    if (document.visibilityState === "visible") try {
      const s = await api("GET", "/api/card/" + p.id); if (!body.isConnected) return;
      if (s.status === "refused") return body.replaceChildren(cpNote("Stripe couldn’t take this payment. Its page says why."), cpFoot(cpBtn("Back", () => openPtAdd(back), true)));
      if (s.status === "arrived") {
        myCoinsP = null; cpHead(body, `Your ${p.symbol} is here`, into);
        return body.replaceChildren(s.got ? el("div", { class: "p5-px" }, el("b", { class: "p5-big xl", text: coinAmt(s.got, p.symbol) })) : "", cpNote("One more step: move it to your Polymarket balance."), cpFoot(cpBtn("Move to Polymarket", () => openPtAdd(back), true), cpBtn("Later", closeBig)));
      }
      if (s.status === "paid") line.textContent = `Paid. Stripe is sending your ${p.symbol}, usually within a few minutes.`;
    } catch { /* look again */ }
    setTimeout(look, 8000);
  };
  setTimeout(look, 8000);
}
function ptAddress(ways, back) {
  const body = cpCard("Your deposit address", "Only for your Polymarket balance", "Polymarket made this address for your wallet. Whatever arrives is changed into dollars in your balance, usually within a few minutes."); let net = "solana";
  const draw = () => {
    const at = ways.into[net === "solana" ? "solana" : "evm"], can = PT_WAYS.filter((w) => w[2] === net && ways.mins[w[0]]), min = Math.max(...can.map((w) => ways.mins[w[0]]));
    body.replaceChildren(cpSeg("Send on", [["solana", "Solana"], ["base", "Base"], ["ethereum", "Ethereum"], ["bsc", "BNB"]].filter(([n]) => PT_WAYS.some((w) => w[2] === n && ways.mins[w[0]])), net, (v) => { net = v; draw(); }), el("code", { class: "pt-addr", text: at }),
      cpBox(cpRow("Send only", `On ${networks[net]}`, can.map((w) => w[1]).join(" or ")), cpRow("Smallest amount", "Less than this can get stuck", `$${min}`)), el("p", { class: "pt-warn" }, icon("warn", 16), el("span", { text: `Pick ${networks[net]} as the network on the exchange. Another coin or network can be lost for good.` })),
      cpFoot(cpBtn("Copy address", async () => { try { await navigator.clipboard.writeText(at); toast("Address copied"); } catch { toast("Couldn’t copy. Hold the address to select it."); } }, true), cpBtn("Back", () => openPtAdd(back))));
  }; draw();
}
function ptSend(w, x, min, back, pay) {
  const [key, sym, net] = w, ws = net === "solana" ? solWallets() : evmWallets(), price = num(x.priceUsd) || (sym === "USDC" ? 1 : 0), most = num(x.amount) - (sym === "USDC" ? 0 : net === "solana" ? .003 : .0015); let from = ws[0], dec = sym === "USDC" ? 6 : net === "solana" ? 9 : 12;
  const body = cpCard(pay ? `Pay with ${sym}` : `Add ${sym}`, `From your wallet on ${networks[net]}`, "You see exactly what arrives before you sign. Maces builds the transfer to your own Polymarket wallet, and checks it again before it’s sent."), err = el("p", { class: "err small", role: "alert" }), got = el("b", { class: "so-n", text: "—" }), send = el("b", { class: "so-n", text: "—" }); let usd = 0, plan = null, seq = 0, timer;
  if (!price || !from) return body.append(cpNote(from ? "There’s no price for that coin right now." : "Link the wallet that holds it first."), cpFoot(cpBtn("Back", () => openPtAdd(back))));
  const coin = () => Math.min(usd / price, Math.max(0, most)).toFixed(dec).replace(/\.?0+$/, ""), top = Math.floor(Math.max(0, most) * price * 100) / 100, inp = el("input", { inputmode: "decimal", value: "", placeholder: "0", "aria-label": "Amount in dollars", autocomplete: "off", maxlength: "9", oninput: () => { inp.value = inp.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1").replace(/(\.\d\d)\d+/, "$1"); set(Number(inp.value) || 0, 500, true); } });
  const go = cpBtn("Add money", async (b) => {
    const p = plan; clearTimeout(timer); seq++; body.inert = true; err.textContent = ""; ptBusy(b, "Approve in your wallet…");
    try {
      if (p.network === "solana") { const signed = await signWithWallet(p.tx, p.wallet); b.textContent = "Sending…"; await api("POST", "/api/predictions/trade/deposit/send", { hold: p.hold, signedTransaction: signed }); }
      else { const s = await evmSender(from.address.toLowerCase(), net); await s.send(p.tx); }
      myCoinsP = null; ptArrive(p, back, !!pay);
    } catch (e) { body.inert = false; err.textContent = e?.cancelled ? "You cancelled in your wallet. Nothing was sent." : errText(e); set(usd, 0, true); }
  }, true); go.disabled = true;
  const set = (v, wait = 0, typed) => { usd = Math.min(v, 1e7); if (!typed) inp.value = v ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : ""; inp.style.width = Math.max(1, inp.value.length) + .3 + "ch"; plan = null; const n = ++seq; clearTimeout(timer); go.disabled = true; go.textContent = "Add money"; got.textContent = "—"; send.textContent = usd ? coinAmt(coin(), sym) : "—"; if (!usd) return; 
    if (usd < min * 1.05) return void (err.textContent = `Send at least ${usd2(min * 1.05 + .004999)}. Less can get stuck.`); if (usd > top + .01) return void (err.textContent = `You can send up to ${usd2(top)} from here.`); err.textContent = "";
    timer = setTimeout(async () => { got.textContent = "…"; try { const p = await api("POST", "/api/predictions/trade/deposit", { walletId: from.id, asset: key, amount: coin() }); if (n !== seq || !body.isConnected) return; plan = p; got.textContent = `About ${usd2(p.gets)}`; go.disabled = false; go.textContent = `Add ${usd2(p.gets)}`; timer = setTimeout(() => { if (n === seq && body.isConnected) set(usd, 0, true); }, 75_000); } catch (e) { if (n === seq && body.isConnected) { got.textContent = "—"; err.textContent = errText(e); } } }, wait); };
  body.append(el("label", { class: "pt-amt" }, el("i", { text: "$" }), inp), el("div", { class: "pt-q" }, ...[10, 25, 50].map((v) => el("button", { type: "button", class: "btn", text: "$" + v, disabled: v > top, onclick: () => set(v) })), el("button", { type: "button", class: "btn", text: "Max", onclick: () => set(top) })),
    cpBox(ws.length > 1 ? cpRow("From", null, el("select", { class: "field p5-pick", "aria-label": "From wallet", onchange: (ev) => { from = ws[Number(ev.target.value)]; set(usd, 0, true); } }, ...ws.map((q, i) => el("option", { value: String(i), text: q.label || short(q.address) })))) : "", cpRow("You send", `You have ${coinAmt(x.amount, sym)}`, send), cpRow("Arrives", "After Polymarket’s conversion", got)), err, cpFoot(go, cpBtn("Back", () => (pay ? back() : openPtAdd(back)))));
  if (pay) { body.prepend(cpNote(`Your wallet asks twice: once to send this, then once to buy when it arrives, usually about a minute later. Anything left over stays in your Polymarket balance.`)); set(Math.min(top, Math.ceil(Math.max(min * 1.05 + .01, pay * 1.03) * 100) / 100)); return; }
  inp.style.width = "1.3ch"; if (matchMedia("(hover: hover)").matches) inp.focus();
}
async function ptArrive(p, back, buying) {
  const was = PT.acct?.balance ?? 0, start = Date.now(), body = cpCard("On its way", "To your Polymarket balance", buying ? "Keep this open and the ticket comes back by itself. If you close it, the money still arrives in your Polymarket balance." : "You can close this. The money arrives either way."), line = el("p", { class: "muted small", role: "status", text: `Usually takes about ${p.seconds < 90 ? "a minute" : Math.ceil(p.seconds / 60) + " minutes"}.` });
  body.append(el("div", { class: "p5-px" }, el("b", { class: "p5-big xl", text: usd2(p.gets) })), line, cpFoot(cpBtn("Close", closeBig)));
  const look = async () => {
    if (Date.now() - start > 15 * 60_000) return;
    try {
      const [a, { moves }] = await Promise.all([ptAccount(true), api("GET", "/api/predictions/trade/moves")]), m = moves.find((v) => !v.at || v.at > start - 30_000);
      if (a.balance != null && a.balance > was + p.gets * .5) { ptRedraw(); if (!body.isConnected) return toast(`${usd2(a.balance - was)} arrived on Polymarket`); if (buying) { toast("It arrived. Check the price, then buy"); return back(); } cpHead(body, "Money added", "Your Polymarket balance"); return body.replaceChildren(el("div", { class: "p5-px" }, el("b", { class: "p5-big xl", text: usd2(a.balance) }), el("span", { class: "muted small", text: "ready to use" })), cpFoot(cpBtn(back ? "Continue" : "Done", back || closeBig, true))); }
      if (m?.state === "failed") return void line.replaceChildren("Polymarket’s converter couldn’t finish this one. Its support can trace it: ", el("a", { class: "link", href: "https://intercom.help/funxyz/en/articles/10732578-contact-us", target: "_blank", rel: "noopener noreferrer", text: "contact them" }), ".");
      if (m && body.isConnected) line.textContent = "Polymarket has seen it and is changing it into dollars.";
    } catch { /* look again */ }
    setTimeout(look, 10_000);
  };
  setTimeout(look, 6000);
}

// Your trades, one trade, and taking money out.
const ptTrade = (t, all) => el("button", { type: "button", class: "so-row", onclick: () => openPtTrade(t) }, el("span", { class: "so-t" }, el("b", { text: all ? t.title : pmShort(t.title, 54) }), el("small", { text: `${pmShort(t.said, 18)} · ${ptShares(t.shares)} · bought at ${ptCents(t.bought)}` })), t.collect ? el("span", { class: "so-n win", text: `Collect ${usd2(t.value)}` }) : el("span", { class: "so-n" + (t.pnl >= .005 ? " win" : t.pnl <= -.005 ? " loss" : ""), text: ptGain(t.pnl) }));
const ptBal = (a) => el("div", { class: "pt-bal" }, el("span", {}, el("small", { text: "Polymarket balance" }), PM.trade?.wallet ? el("b", { text: a?.balance == null ? "—" : usd2(a.balance) }) : el("b", { class: "pt-t", text: "Not set up yet" })), a?.balance >= .01 ? el("button", { type: "button", class: "btn small", text: "Take out", onclick: () => openPtOut() }) : "", ptState() === "on" ? el("button", { type: "button", class: "btn small", text: PM.trade?.wallet ? "Add money" : "Set up", onclick: () => openPtAdd() }) : "");
async function openPtTrades() {
  const body = cpCard("Open positions", PM.trade?.wallet ? "Polymarket · " + short(PM.trade.wallet) : "Polymarket", "These positions come from your Polymarket wallet. They are public on-chain. Free Maces predictions are scored separately.");
  body.append(el("p", { class: "muted small", text: "Loading…" })); let a; try { a = await ptAccount(true); } catch (e) { return body.isConnected && hlFail(body, e, openPtTrades); }
  if (!body.isConnected) return;
  const ts = [...(a.trades || [])].sort((x, y) => y.collect - x.collect || y.value - x.value);
  body.replaceChildren(ptBal(a), a.trades == null ? cpNote("Couldn’t read your trades from Polymarket. Try again in a moment.") : ts.length ? cpBox(...ts.map((t) => ptTrade(t, true))) : cpNote("No open positions in this Polymarket wallet."), cpFoot(cpBtn("Done", closeBig, true)));
}
async function openPtTrade(t) {
  const body = cpCard(t.title, "Your trade · Polymarket", "What you’d get by selling all of it now, from the best offers on Polymarket. It changes all the time."), err = el("p", { class: "err small", role: "alert" }), big = el("b", { class: "p5-big xl", text: usd2(t.value) });
  const doing = (label, wait, work) => cpBtn(label, async (b) => { err.textContent = ""; body.inert = true; ptBusy(b, wait); try { await work(b); PT.acct = null; ptLater(); } catch (e) { err.textContent = ptErr(e); b.disabled = false; b.textContent = label; } body.inert = false; }, true);
  const done = (title, line) => { if (!body.isConnected) return toast(title); cpHead(body, title, "Polymarket"); body.replaceChildren(el("p", { class: "p6-q", text: line }), cpNote("Your balance updates within a minute."), cpFoot(cpBtn("Your trades", openPtTrades, true), cpBtn("Done", closeBig))); };
  const foot = cpFoot(t.collect ? doing(`Collect ${usd2(t.value)}`, "Approve in your wallet…", async () => { await (await ptOpen()).collect(t.condition); done("Collected", `${usd2(t.value)} is back in your Polymarket balance.`); }) : cpBtn("Getting a price…", () => {}, true), t.event && !t.collect && ptState() === "on" ? cpBtn("Buy more", () => openPred(t.event)) : cpBtn("Back", openPtTrades));
  if (!t.collect) foot.firstChild.disabled = true;
  body.append(el("div", { class: "p5-px" }, big, el("span", { class: "p5-ch" + (t.pnl >= .005 ? " win" : t.pnl <= -.005 ? " loss" : ""), text: `${ptGain(t.pnl)} since you bought` })),
    cpBox(cpRow("Your side", null, `${pmShort(t.said, 18)}, ${ptShares(t.shares)}`), cpRow("Bought at", null, ptCents(t.bought)), cpRow("Price now", null, ptCents(t.now)), cpRow(`If ${pmShort(t.said, 18)} wins`, null, usd2(t.shares)), cpRow("Ends", "Then Polymarket decides the answer", pmDay(t.ends && t.ends + "T00:00:00Z"))), cpNote(t.collect ? "You were right. Collect it to get your dollars." : "If you win, a Collect button appears here and the money goes back to your balance."), err, foot);
  if (t.collect) return;
  try {
    const { quote: q } = await api("GET", "/api/predictions/trade/quote-sell?token=" + t.token); if (!body.isConnected) return;
    foot.firstChild.replaceWith(doing(`Sell for about ${usd2(q.total)}`, "Approve in your wallet…", async (b) => { const w = await ptOpen(); b.textContent = "Selling…"; const r = await w.sell({ token: t.token, shares: q.shares, limit: q.limit, code: PM.trade.code }); done("Sold", `You got about ${usd2(r.got || q.total)} for ${ptShares(q.shares)}.`); }));
  } catch (e) { if (body.isConnected) { err.textContent = errText(e); foot.firstChild.textContent = "Can’t sell now"; } }
}
async function openPtOut() {
  const ways = [...solWallets().map((w) => ["solana:USDC", w, "Solana"]), ...evmWallets().map((w) => ["base:USDC", w, "Base"])], body = cpCard("Take money out", "From your Polymarket balance", "It arrives as USDC in one of your own linked wallets, usually within a few minutes. Polymarket pays the network costs."), err = el("p", { class: "err small", role: "alert" });
  let a; try { a = await ptAccount(true); } catch (e) { return hlFail(body, e, openPtOut); } if (!body.isConnected) return;
  const top = Math.floor((a.balance || 0) * 100) / 100; let to = ways[0], usd = top;
  const inp = el("input", { inputmode: "decimal", value: String(top), "aria-label": "Amount in dollars", autocomplete: "off", maxlength: "9", oninput: () => { inp.value = inp.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1").replace(/(\.\d\d)\d+/, "$1"); usd = Number(inp.value) || 0; fit(); } }), fit = () => { inp.style.width = Math.max(1, inp.value.length) + .3 + "ch"; go.disabled = !(usd > 0 && usd <= top); go.textContent = `Take out ${usd2(usd)}`; };
  const go = cpBtn("", async (b) => {
    err.textContent = ""; body.inert = true; ptBusy(b, "Approve in your wallet…"); const amount = usd;
    try { const r = await api("POST", "/api/predictions/trade/withdraw", { walletId: to[1].id, asset: to[0], usd: amount }); await (await ptOpen()).send(r.to, r.amount); PT.acct = null; ptLater(); myCoinsP = null; if (!body.isConnected) return toast("Money is on its way"); cpHead(body, "On its way", `To ${to[1].label || short(to[1].address)}`); body.replaceChildren(el("p", { class: "p6-q", text: `${usd2(amount)} will arrive as USDC on ${to[2]}, usually within a few minutes.` }), cpFoot(cpBtn("Done", closeBig, true))); }
    catch (e) { err.textContent = e?.cancelled ? "You cancelled in your wallet. Nothing was sent." : ptErr(e); fit(); } body.inert = false;
  }, true);
  if (!to) return void body.append(cpNote("Link a wallet to send it to first."), cpFoot(cpBtn("Close", closeBig)));
  body.append(el("label", { class: "pt-amt" }, el("i", { text: "$" }), inp), cpBox(cpRow("You have", null, usd2(top)), cpRow("To", `As USDC on ${to[2]}`, ways.length > 1 ? el("select", { class: "field p5-pick", "aria-label": "To wallet", onchange: (ev) => { to = ways[Number(ev.target.value)]; ev.target.closest(".so-row").querySelector("small").textContent = `As USDC on ${to[2]}`; } }, ...ways.map((w, i) => el("option", { value: String(i), text: w[1].label || short(w[1].address) }))) : short(to[1].address))), err, cpFoot(go, cpBtn("Back", openPtTrades)));
  fit();
}

/** Predictions inside Trade: your balance, your trades, and a few popular markets to buy. */
async function drawPtTab(pane, all) {
  const mine = el("div"), hot = el("div", {}, el("p", { class: "muted small", text: "Loading…" })), s = ptState();
  pane.replaceChildren(s === "on" || PM.trade?.wallet ? mine : el("div", { class: "pt-bal" }, el("span", {}, el("b", { class: "pt-t", text: s === "closed" ? "Not available in your country" : "Trading is off" }), el("small", { text: s === "closed" ? "You can still predict for free" : "Turn it on to buy with real money" })), el("button", { type: "button", class: "btn small", text: s === "closed" ? "Why" : "Turn on", onclick: () => (s === "closed" ? ptClosed() : openPredSettings()) })),
    el("div", { class: "p6-sec" }, el("b", { text: "Popular now" }), el("button", { type: "button", class: "link small", text: "All predictions", onclick: all })), hot, el("p", { class: "drawer-foot", text: "Prices from Polymarket. You can lose what you put in." }));
  const sig = () => ptState() + PM.trade?.wallet, was = sig();
  const you = async () => { if (!hot.isConnected) return document.removeEventListener("maces-trades", you); if (sig() !== was) { document.removeEventListener("maces-trades", you); return drawPtTab(pane, all); } if (!mine.isConnected) return; const a = await ptAccount().catch(() => null), ts = a?.trades || []; mine.replaceChildren(ptBal(a), ...(ts.length ? [el("div", { class: "p6-sec" }, el("b", { text: "Open positions" }), el("button", { type: "button", class: "link small", text: "See all", onclick: openPtTrades })), cpBox(...[...ts].sort((x, y) => y.collect - x.collect || y.value - x.value).slice(0, 3).map((t) => ptTrade(t)))] : [])); };
  you(); document.addEventListener("maces-trades", you);
  try {
    const { markets } = await api("GET", "/api/predictions/markets?sort=popular"); if (!hot.isConnected) return;
    hot.replaceChildren(...markets.slice(0, 8).map((m) => el("div", { class: "pt-row" }, el("button", { type: "button", class: "pt-qn", onclick: () => pmGo(m) }, el("b", { text: m.title }), el("small", { text: pmMeta(m) })), m.choices > 1 ? el("button", { type: "button", class: "btn pt-b pt-see", onclick: () => pmGo(m) }, el("span", { text: pmShort(pmLabel(m), 30) }), el("b", { text: ptCents(m.odds) })) : ptPair({ event: m.event, market: m.market }, m.a, m.b, m.odds))));
  } catch (e) { if (hot.isConnected) hot.replaceChildren(el("p", { class: "err", text: errText(e) })); }
}

// ---- Private notes for this chat: a dated list, only you can see it ----
// Each note can carry a tag, tick-box lines ("[ ] " and "[x] "), a linked token with its
// price when linked, and a quoted call or message. Unsent typing is kept per chat.
const NOTE_MAX = 4000;
const NOTE_TAGS = [["idea", "Idea"], ["entry", "Entry"], ["exit", "Exit"], ["watch", "Watch"]];
const TAG_NAME = Object.fromEntries(NOTE_TAGS);
S.noteDrafts = {}; S.notes = []; S.noteFilter = null;
async function loadNote() {
  if (ovAll()) return renderNotesAll();
  const id = S.convoId; const box = $("note");
  if (!id) { box.hidden = true; return; }
  box.hidden = false;
  let r = { notes: [] };
  try { r = await api("GET", `/api/notes?conversationId=${id}`); } catch { /* show it empty */ }
  if (id !== S.convoId) return;
  S.notes = Array.isArray(r?.notes) ? r.notes : [];
  renderNotes();
}
function noteWhen(t) {
  const d = new Date(t); const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return "Today " + time;
  if (d.toDateString() === new Date(Date.now() - 86400_000).toDateString()) return "Yesterday " + time;
  return d.toLocaleDateString([], { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" }) + ", " + time;
}
function draftFor(id) { return (S.noteDrafts[id] ||= { body: "", tag: null, token: null, quote: null, editing: null }); }
function renderNotes() {
  if (ovAll()) return renderNotesAll();
  const box = $("note"); const id = S.convoId; const d = draftFor(id);
  const list = el("div", { class: "nt-list" });
  const shown = S.notes.filter((n) => !S.noteFilter || n.tag === S.noteFilter);
  const used = new Set(S.notes.map((n) => n.tag).filter(Boolean));
  box.replaceChildren(
    el("div", { class: "note-head" }, el("h3", { id: "note-h" }, icon("note", 16), "Notes"),
      el("span", { class: "note-priv" }, icon("lock", 12), "Only you can see these"),
      el("button", { type: "button", class: "link small nt-all", onclick: openAllNotes }, "All notes", icon("out", 13))),
    noteComposer(id, d, false),
    used.size ? el("div", { class: "nt-filter", role: "group", "aria-label": "Show notes tagged" },
      el("button", { type: "button", class: "nt-chip" + (!S.noteFilter ? " on" : ""), "aria-pressed": String(!S.noteFilter), onclick: () => { S.noteFilter = null; renderNotes(); } }, `All ${S.notes.length}`),
      ...NOTE_TAGS.filter(([k]) => used.has(k)).map(([k, l]) => el("button", { type: "button", class: `nt-chip tag-${k}` + (S.noteFilter === k ? " on" : ""), "aria-pressed": String(S.noteFilter === k), onclick: () => { S.noteFilter = S.noteFilter === k ? null : k; renderNotes(); } }, l))) : "",
    list);
  // The newest 3 (a note being edited always shows). The rest are one tap away under "All notes" in the header.
  const first = shown.filter((n, i) => i < 3 || d.editing === n.id);
  for (const n of first) list.append(d.editing === n.id ? noteComposer(id, d, true) : noteItem(n, false));
}
// The writing box: text, then a row to tag it, add a tick box, link a token or a quote.
function noteComposer(convoId, d, editing, { redraw = renderNotes, onSaved, canLinkQuote = true } = {}) {
  const ta = el("textarea", { class: "note-in", rows: editing ? "3" : "2", maxlength: String(NOTE_MAX), "aria-label": editing ? "Edit note" : "New note",
    placeholder: "Write a note…" });
  ta.value = editing ? d.editBody : d.body;
  ta.addEventListener("input", () => { if (editing) d.editBody = ta.value; else d.body = ta.value; });
  const cur = editing ? d.edit : d;
  const save = async () => {
    const body = ta.value;
    if (btn.disabled || (editing && d.saving)) return;
    if (!body.trim() && !cur.token && !cur.quote) { ta.focus(); return; }
    btn.disabled = true;
    if (editing) d.saving = true;
    const payload = { body, tag: cur.tag, tokenAddress: cur.token?.address ?? null, tokenSymbol: cur.token?.symbol ?? null, quote: cur.quote };
    try {
      if (editing) {
        const r = await api("PUT", `/api/notes/${d.editing}`, payload);
        S.notes = S.notes.map((n) => n.id === r.note.id ? r.note : n);
        if (S.gen.notes) S.gen.notes = S.gen.notes.map((n) => n.id === r.note.id ? r.note : n);
        d.saving = false;
        d.editing = null;
        if (onSaved) return onSaved(r.note);
      } else {
        const r = await api("POST", `/api/conversations/${convoId}/notes`, payload);
        S.notes.unshift(r.note); Object.assign(d, { body: "", tag: null, token: null, quote: null });
      }
      if (convoId === S.convoId) renderNotes();
    } catch (e) {
      if (editing) d.saving = false;
      btn.disabled = false;
      if (!btn.isConnected && editing) redraw();
      toast(errText(e));
    }
  };
  ta.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); save(); } });
  const btn = el("button", { type: "button", class: "btn primary small nt-save", disabled: editing && !!d.saving, onclick: save }, editing ? "Save" : "Add note");
  const attached = el("div", { class: "nt-attached" },
    cur.token ? el("span", { class: "nt-att" }, icon("coin", 14), el("b", { text: cur.token.symbol || short(cur.token.address) }),
      el("button", { type: "button", class: "x", "aria-label": "Unlink token", onclick: () => { cur.token = null; redraw(); } }, icon("x", 13))) : "",
    cur.quote ? el("span", { class: "nt-att q" }, el("span", { class: "qc" }, ...quoteCard(parseQuote(cur.quote))),
      el("button", { type: "button", class: "x", "aria-label": "Remove quote", onclick: () => { cur.quote = null; redraw(); } }, icon("x", 13))) : "");
  const tool = (ic, label, fn) => el("button", { type: "button", class: "nt-tool", "aria-label": label, title: label, onclick: fn }, icon(ic, 16));
  return el("div", { class: "nt-comp" + (editing ? " editing" : "") }, ta, attached,
    el("div", { class: "nt-bar" },
      el("div", { class: "nt-tags", role: "group", "aria-label": "Tag" }, ...NOTE_TAGS.map(([k, l]) => el("button", { type: "button", class: `nt-chip tag-${k}` + (cur.tag === k ? " on" : ""), "aria-pressed": String(cur.tag === k),
        onclick: () => { if (editing) d.editBody = ta.value; else d.body = ta.value; cur.tag = cur.tag === k ? null : k; redraw(); } }, l))),
      el("div", { class: "nt-tools" },
        tool("check", "Add a tick box", () => { const a = ta.selectionStart; const start = ta.value.lastIndexOf("\n", a - 1) + 1; ta.value = ta.value.slice(0, start) + "[ ] " + ta.value.slice(start); ta.focus(); ta.selectionStart = ta.selectionEnd = a + 4; ta.dispatchEvent(new Event("input")); }),
        tool("coin", "Link a token", () => { if (editing) d.editBody = ta.value; pickNoteToken((t) => { cur.token = t; redraw(); }); }),
        canLinkQuote ? tool("quote", "Link a call or message", () => { if (editing) d.editBody = ta.value; pickNoteQuote((q) => { cur.quote = q; redraw(); }); }) : "",
        editing ? el("button", { type: "button", class: "btn small", onclick: () => { if (d.saving) return; d.editing = null; redraw(); } }, "Cancel") : "", btn)));
}
function noteItem(n, all, onGone, onEdit) {
  const body = el("div", { class: "nt-body" });
  n.body.split("\n").forEach((line, i, lines) => {
    const m = line.match(/^\[( |x)\] (.*)$/i);
    if (!m) { body.append(el("div", { class: "nt-line", text: line || " " })); return; }
    const cb = el("input", { type: "checkbox" }); cb.checked = m[1].toLowerCase() === "x";
    cb.addEventListener("change", async () => {
      const next = lines.slice(); next[i] = `[${cb.checked ? "x" : " "}] ${m[2]}`;
      try { const r = await api("PUT", `/api/notes/${n.id}`, { body: next.join("\n") }); Object.assign(n, r.note); all ? null : renderNotes(); }
      catch (e) { cb.checked = !cb.checked; toast(errText(e)); }
    });
    body.append(el("label", { class: "nt-check" + (cb.checked ? " done" : "") }, cb, el("span", { text: m[2] })));
  });
  const t = n.token;
  const chg = t && t.priceAtUsd != null && t.priceNowUsd != null && Number(t.priceAtUsd) ? String((Number(t.priceNowUsd) / Number(t.priceAtUsd) - 1) * 100) : null;
  const q = n.quote ? parseQuote(n.quote) : null;
  const item = el("article", { class: "nt-item" },
    el("header", { class: "nt-meta" },
      n.tag ? el("span", { class: `nt-chip tag-${n.tag} on static` }, TAG_NAME[n.tag]) : "",
      all ? el("b", { class: "nt-chat", text: n.chatTitle || "Chat" }) : "",
      el("time", { datetime: n.createdAt, title: n.updatedAt !== n.createdAt ? "Edited " + noteWhen(n.updatedAt) : "", text: noteWhen(n.createdAt) + (new Date(n.updatedAt) - new Date(n.createdAt) > 60_000 ? " · edited" : "") }),
      el("span", { class: "nt-acts" },
        !all || onEdit ? el("button", { type: "button", "aria-label": "Edit note", title: "Edit", onclick: () => { if (onEdit) return onEdit(n); const d = draftFor(S.convoId); d.editing = n.id; d.editBody = n.body; d.edit = { tag: n.tag, token: n.token, quote: n.quote }; renderNotes(); } }, icon("note", 15)) : "",
        el("button", { type: "button", "aria-label": "Delete note", title: "Delete", onclick: async () => {
          if (!(await confirmBox({ title: "Delete this note?", body: "It can't be brought back.", ok: "Delete" }))) return;
          try { await api("DELETE", `/api/notes/${n.id}`); S.notes = (S.notes || []).filter((x) => x.id !== n.id); if (all) { item.remove(); onGone?.(n.id); toast("Note deleted"); } else renderNotes(); } catch (e) { toast(errText(e)); } } }, icon("trash", 15)))),
    n.body.trim() ? body : "",
    t ? el("button", { type: "button", class: "nt-tok", onclick: () => openMarket(null, t.address), title: `Open ${t.symbol || "token"} in Market` },
      el("span", { class: "qc-ic" }, icon("coin", 14)), el("b", { text: t.symbol || short(t.address) }),
      el("span", { class: "muted small", text: t.priceAtUsd != null ? `${price(t.priceAtUsd)} then · ${t.priceNowUsd != null ? price(t.priceNowUsd) + " now" : "no price now"}` : "No price when linked" }),
      chg != null ? el("span", { class: "nt-chg" }, pctEl(chg)) : "") : "",
    q ? (q.address || callFromQuote(n.quote) ? el("button", { type: "button", class: "quote qc " + q.kind, onclick: () => openMarket(null, q.address || callFromQuote(n.quote).token.address) }, ...quoteCard(q)) : el("div", { class: "quote qc " + q.kind }, ...quoteCard(q))) : "");
  return item;
}
// Pickers open as a small dialog, so they work the same in the side column and on a phone.
function pickerDialog(title, fill) {
  const md = $("modal"); md.textContent = "";
  const card = el("div", { class: "card nt-pick" }, el("div", { class: "nt-pick-h" }, el("h2", { text: title }), el("button", { type: "button", class: "mk-close mk-away down", "aria-label": "Close", title: "Close", onclick: () => closeModal() }, icon("chev", 18))));
  md.append(card); fill(card, (v) => closeModal() || v); showDialog(md);
}
function pickNoteToken(done) {
  pickerDialog("Link a token", (card, close) => {
    const input = el("input", { type: "search", placeholder: "Search tokens", autocomplete: "off", "aria-label": "Search tokens" });
    const list = el("div", { class: "at-list" });
    card.append(el("label", { class: "at-search" }, icon("search", 16), input), list);
    const row = (x, why) => el("button", { type: "button", class: "at-call", onclick: () => { close(); done({ address: x.address, symbol: x.symbol || null }); } },
      tokenIcon(x), el("span", { class: "at-t" }, el("b", {}, x.symbol || short(x.address), x.verified ? verifiedMark(x.verifiedBy) : ""), el("span", { class: "muted small", text: why })));
    let t = null, seq = 0;
    const draw = async (q) => {
      const my = ++seq; list.textContent = "";
      const mine = chatTokens().filter((x) => !q || (x.symbol || "").toLowerCase().includes(q.toLowerCase()));
      if (mine.length) list.append(el("div", { class: "cpop-h", text: "In this chat" }), ...mine.slice(0, 6).map((x) => row(x, x.why)));
      if (q.length < 2) { if (!mine.length) list.append(el("p", { class: "at-hint", text: "Type a name, ticker or contract address." })); return; }
      const box = el("div", {}, el("p", { class: "at-hint", text: "Searching…" })); list.append(box);
      try { const r = await api("GET", "/api/market/search?q=" + encodeURIComponent(q)); if (my !== seq) return;
        box.replaceChildren(el("div", { class: "cpop-h", text: "All tokens" }), ...r.results.slice(0, 6).map((x) => row(x, (x.name || "") + (x.possibleCopy ? " · possible copy" : "")))); }
      catch (e) { if (my === seq) box.replaceChildren(el("p", { class: "at-hint err", text: errText(e) })); }
    };
    input.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => draw(input.value.trim()), 300); });
    draw(""); setTimeout(() => input.focus(), 50);
  });
}
function pickNoteQuote(done) {
  pickerDialog("Link a call or message", (card, close) => {
    const list = el("div", { class: "at-list" }); card.append(list);
    if (S.calls.length) list.append(el("div", { class: "cpop-h", text: "Pinned calls" }), ...S.calls.slice(0, 6).map((c) => el("button", { type: "button", class: "at-call", onclick: () => { close(); done(quoteLine(c)); } },
      tokenIcon(c.token, 28), el("b", {}, callTitle(c)), el("span", { class: "muted small", text: c.caller.isYou ? "you" : c.caller.name || "member" }))));
    const msgs = (S.messages || []).filter((m) => msgText(m)).slice(-8).reverse();
    if (msgs.length) list.append(el("div", { class: "cpop-h", text: "Recent messages" }), ...msgs.map((m) => el("button", { type: "button", class: "at-msg", onclick: () => { close(); done(`💬 ${m.isYou ? "You" : m.senderName || "Member"}: ${clip(msgText(m))}`); } },
      el("span", { class: "qc-ic" }, icon("reply", 14)), el("span", { class: "at-t" }, el("b", { text: m.isYou ? "You" : m.senderName || "Member" }), el("span", { class: "muted small", text: clip(msgText(m), 90) })))));
    if (!S.calls.length && !msgs.length) list.append(el("p", { class: "at-hint", text: "No pinned calls or messages in this chat yet." }));
  });
}
// Every note from every chat, newest first, with search and tag filters.
async function openAllNotes() {
  const body = openDrawer(); $("drawer").classList.add("notes-all");
  let tag = null, q = "", notes = [], t = null, request = 0;
  let editor = null;
  const input = el("input", { type: "search", placeholder: "Search your notes", autocomplete: "off", "aria-label": "Search your notes" });
  const chips = el("div", { class: "nt-filter", role: "group", "aria-label": "Show notes tagged" });
  const list = el("div", { class: "nt-list" });
  body.append(el("header", { class: "mk-head" },
    el("div", { class: "mk-title" }, el("h2", { text: "All notes" }), el("button", { class: "mk-close mk-away", "aria-label": "Close", title: "Close", onclick: closeDrawer }, icon("chev", 22))),
    el("p", { class: "note-priv", style: "margin:0 0 8px" }, icon("lock", 12), "Only you can see these"),
    el("label", { class: "mk-search" }, icon("search", 17), input)), chips, list);
  const beginEdit = (note) => {
    if (editor?.saving) return;
    editor = { editing: note.id, editBody: note.body, edit: { tag: note.tag, token: note.token, quote: note.quote } };
    draw();
    list.querySelector(".nt-comp textarea")?.focus();
  };
  const draw = () => {
    chips.replaceChildren(el("button", { type: "button", class: "nt-chip" + (!tag ? " on" : ""), onclick: () => { tag = null; draw(); } }, "All"),
      ...NOTE_TAGS.map(([k, l]) => el("button", { type: "button", class: `nt-chip tag-${k}` + (tag === k ? " on" : ""), "aria-pressed": String(tag === k), onclick: () => { tag = tag === k ? null : k; draw(); } }, l)));
    const shown = notes.filter((n) => !tag || n.tag === tag);
    list.replaceChildren(...(shown.length ? shown.map((n) => {
      if (editor?.editing !== n.id) return noteItem(n, true, (gone) => {
        notes = notes.filter((x) => x.id !== gone);
        draw();
      }, beginEdit);
      return noteComposer(n.conversationId, editor, true, {
        redraw: draw,
        canLinkQuote: n.conversationId === S.convoId,
        onSaved: (saved) => {
          notes = notes.map((entry) => entry.id === saved.id ? saved : entry);
          renderNotes();
          draw();
          load();
        },
      });
    }) : [el("p", { class: "nt-empty", text: q || tag ? "No notes match." : "No notes yet. Write one from any chat's Notes card." })]));
  };
  const load = async () => {
    const seq = ++request;
    try {
      const result = await api("GET", "/api/notes" + (q ? "?q=" + encodeURIComponent(q) : ""));
      if (seq !== request) return;
      notes = result.notes;
      draw();
    } catch (e) {
      if (seq === request) list.replaceChildren(el("p", { class: "err", text: errText(e) }));
    }
  };
  input.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { q = input.value.trim(); load(); }, 300); });
  list.append(el("p", { class: "muted", text: "Loading…" }));
  load(); if (!phone.matches) input.focus();
}
// Unsent typing stays in memory per chat, so switching chats never loses it.
function flushNote() {}
window.addEventListener("pagehide", flushNote);
async function loadPriceAlerts() {
  const key = () => (ovAll() ? "all" : S.convoId), k = key();
  try { const r = await api("GET", k === "all" ? "/api/coin-alerts" : `/api/coin-alerts?conversationId=${k}`); if (k !== key()) return; S.coins = { pins: [], own: [], levels: [], history: [], ...r }; }
  catch { S.coins = { pins: [], own: [], levels: [], history: [], defaultMovePct: 10, ownLimit: 10 }; }
  renderPriceAlerts(); renderHistory();
  if (alertsBig?.isConnected) renderPriceAlerts(alertsBig);
}
const MOVE_STEPS = [5, 10, 15, 20, 25, 50, 100];
const dirLabel = (d) => ({ buy: "Buy", long: "Long", short: "Short", sell: "Sell" }[d] || "Call");
// Choose a coin's % from a small menu under its button.
function movePicker(anchor, cur, onPick) {
  document.querySelector(".ci-menu")?.remove();
  const close = () => { menu.remove(); document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc); };
  const away = (ev) => { if (!menu.contains(ev.target)) close(); };
  const esc = (ev) => { if (ev.key === "Escape") { close(); anchor.focus(); } };
  const menu = el("div", { class: "ci-menu mv-menu", role: "menu", "aria-label": "Alert when it moves" }, el("div", { class: "ci-mh mv-h", text: "Alert when it moves up or down" }),
    ...MOVE_STEPS.map((v) => el("button", { type: "button", role: "menuitemradio", "aria-checked": String(Number(cur) === v), class: "ci-mi" + (Number(cur) === v ? " on" : ""), onclick: () => { close(); onPick(v); } },
      Number(cur) === v ? icon("check", 16) : el("i", { class: "ci-mi-sp" }), el("span", { text: `${v}%` }))));
  document.body.append(menu);
  const r = anchor.getBoundingClientRect(), mw = menu.offsetWidth, mh = menu.offsetHeight;
  menu.style.left = Math.max(8, Math.min(innerWidth - mw - 8, r.right - mw)) + "px";
  menu.style.top = (r.bottom + mh + 8 > innerHeight ? Math.max(8, r.top - mh - 6) : r.bottom + 6) + "px";
  menu.querySelector("[aria-checked=true]")?.focus() || menu.querySelector("button")?.focus();
  setTimeout(() => { document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc); }, 0);
}
// Price alerts: a list of coins. Pinned coins join on their own; you add others. Each has a % trigger.
function renderPriceAlerts(big) {
  const full = !!big;
  const box = big || $("price-alerts"); box.textContent = ""; if (!full) box.className = "card alert-card al-list";
  const d = S.coins || { pins: [], own: [], levels: [] };
  const rows = [...d.pins.map((x) => ({ ...x, kind: "pin" })), ...d.own.map((x) => ({ ...x, kind: "own" }))];
  const total = rows.length + d.levels.length;
  const addBtn = el("button", { type: "button", class: "btn small al-add", onclick: () => openMarket(null, null, "alert") }, icon("plus", 14), "Add coins");
  if (!full) {
    box.append(el("div", { class: "al-top" }, el("div", {}, el("h4", {}, xTitle(box, "Price alerts", total ? openAlertsBig : null, "Price alerts")), el("p", { class: "muted small", text: total ? `${total} coin${total === 1 ? "" : "s"} · alerts on ${platformLabel()}` : `Alerts on ${platformLabel()}` })), addBtn));
  }
  if (!total) {
    box.append(el("p", { class: "muted al-empty", text: ovAll() ? "Coins pinned in your chats show up here on their own. Add any other coin to watch it too." : "Coins pinned in this chat show up here on their own. Add any other coin to watch it too." }));
    return;
  }
  const list = el("ul", { class: "al-rows", "aria-label": "Price alert coins" });
  const shown = S.alertsAll || full ? rows : rows.slice(0, 6);
  for (const x of shown) {
    const ch = x.changePct != null ? Number(x.changePct) : null;
    const prog = ch != null ? Math.min(100, Math.abs(ch) / Number(x.movePct) * 100) : 0;
    const who = x.kind === "pin" ? `${dirLabel(x.direction)} · ${x.mine ? "you" : x.caller || "a member"}` : "Added by you";
    const fired = x.firedAt ? el("span", { class: "al-fired" }, icon("check", 12), `Alert sent ${ago(x.firedAt)}`) : "";
    const pctBtn = el("button", { type: "button", class: "al-pct", "aria-haspopup": "menu", "aria-label": `Alert at ${x.movePct}% move. Change`, title: "Alert when it moves this much, up or down",
      onclick: (ev) => movePicker(ev.currentTarget, x.movePct, async (v) => {
        try { await api("PUT", x.kind === "pin" ? `/api/coin-alerts/pins/${x.callId}` : `/api/coin-alerts/${x.id}`, { movePct: v }); toast(`${x.symbol || "Coin"}: alert at ${v}%`); loadPriceAlerts(); }
        catch (e) { toast(errText(e)); }
      }) }, `±${Number(x.movePct)}%`);
    const mute = x.kind === "pin" ? el("button", { type: "button", class: "al-ic" + (x.muted ? " off" : ""), "aria-pressed": String(!x.muted), "aria-label": x.muted ? `Messages off for ${x.symbol}. Turn on` : `Messages on for ${x.symbol}. Turn off`, title: x.muted ? "Messages off" : "Messages on",
      onclick: async () => { try { await api("PUT", `/api/coin-alerts/pins/${x.callId}`, { muted: !x.muted }); toast(x.muted ? "Messages on" : "Messages off for this coin"); loadPriceAlerts(); } catch (e) { toast(errText(e)); } } }, icon(x.muted ? "bell-off" : "bell", 16)) : "";
    const remove = el("button", { type: "button", class: "al-ic", "aria-label": `Remove ${x.symbol || "this coin"}`, title: "Remove", onclick: () => {
      if (x.kind === "pin") S.coins.pins = S.coins.pins.filter((p) => p.callId !== x.callId); else S.coins.own = S.coins.own.filter((p) => p.id !== x.id);
      renderPriceAlerts(); if (full) renderPriceAlerts(box);
      toast(`${x.symbol || "Coin"} removed`, { label: "Undo", onClick: () => loadPriceAlerts(),
        onTimeout: () => (x.kind === "pin" ? api("PUT", `/api/coin-alerts/pins/${x.callId}`, { removed: true }) : api("DELETE", `/api/coin-alerts/${x.id}`)).catch((e) => { toast(errText(e)); loadPriceAlerts(); }) });
    } }, icon("x", 16));
    list.append(el("li", { class: "al-row" + (x.firedAt ? " fired" : "") + (x.muted ? " muted" : "") },
      el("button", { type: "button", class: "al-coin", title: "Open in Market", onclick: () => openCoin(x.tokenAddress) },
        tokenIcon({ symbol: x.symbol, ...coinOf(x.tokenAddress) }, 32), el("b", { text: x.symbol || short(coinOf(x.tokenAddress).address) }), el("span", { class: "muted small", text: who })),
      el("div", { class: "al-move" },
        el("span", { class: "al-ch" }, ch != null ? pctEl(x.changePct) : el("span", { class: "muted", text: "No price" }), el("span", { class: "muted small", text: x.kind === "pin" ? " since pin" : " since added" })),
        el("span", { class: "al-track", role: "img", "aria-label": ch != null ? `${Math.round(prog)}% of the way to the alert` : "No price yet" }, el("i", { style: `width:${prog}%` })),
        fired,
        // Larger view: the two prices that would send the alert, from the price it started at.
        full && x.baseUsd ? el("span", { class: "muted small xa-at", text: `From ${price(x.baseUsd)} · alerts at ${price(Number(x.baseUsd) * (1 + Number(x.movePct) / 100))} or ${price(Number(x.baseUsd) * (1 - Number(x.movePct) / 100))}` }) : null),
      el("div", { class: "al-acts" }, pctBtn, mute, remove)));
  }
  for (const l of d.levels) list.append(el("li", { class: "al-row" },
    el("div", { class: "al-coin" }, el("b", { text: l.symbol || short(l.tokenAddress) }), el("span", { class: "muted small", text: `Price level: ${l.direction === "below" ? "below" : "above"} ${price(l.targetUsd)}` })),
    el("div", { class: "al-move" }, el("span", { class: "muted small", text: l.priceNowUsd ? `Now ${price(l.priceNowUsd)}` : "No price yet" })),
    el("div", { class: "al-acts" }, el("button", { type: "button", class: "al-ic", "aria-label": `Remove the ${l.symbol || ""} price level`, title: "Remove", onclick: async () => {
      try { await api("DELETE", `/api/price-alerts/${l.id}`); loadPriceAlerts(); } catch (e) { toast(errText(e)); } } }, icon("x", 16)))));
  box.append(list);
  if (full) {
    const h = ovAll() ? [] : S.coins?.history || [];
    if (h.length) box.append(el("h3", { class: "xa-h", text: "History" }), el("ul", { class: "al-rows" }, ...h.map((x) => el("li", { class: "al-row hist" },
      el("button", { type: "button", class: "al-coin", title: "Open in Market", onclick: () => { closeBig(); openMarket(null, x.tokenAddress); } },
        tokenIcon({ symbol: x.symbol, address: x.tokenAddress }, 32), el("b", { text: `${dirLabel(x.direction)} ${x.symbol || short(x.tokenAddress)}` }), el("span", { class: "muted small", text: `${x.mine ? "You" : x.caller || "A member"} · ${x.unpinned ? "unpinned" : "ended"} ${ago(x.endedAt)}` })),
      el("div", { class: "al-move" }, el("span", { class: "al-ch" }, x.resultPct != null ? pctEl(x.resultPct) : el("span", { class: "muted", text: "No price" }), el("span", { class: "muted small", text: " result" })))))));
    return;
  }
  if (rows.length > 6) box.append(el("button", { type: "button", class: "link small al-more", onclick: () => { S.alertsAll = !S.alertsAll; renderPriceAlerts(); } }, S.alertsAll ? "Show fewer" : `Show all ${rows.length}`));
}
// History: calls in this chat that were unpinned or ended, last 30 days, until you clear them.
function renderHistory() {
  const box = $("alert-history"); if (!box) return;
  const h = ovAll() ? [] : S.coins?.history || [];
  box.hidden = !h.length; box.textContent = "";
  if (!h.length) return;
  const hide = async (callId) => {
    try { await api("POST", "/api/coin-alerts/history/hide", { conversationId: S.convoId, callId }); loadPriceAlerts(); } catch (e) { toast(errText(e)); }
  };
  box.append(el("div", { class: "al-top" }, el("div", {}, el("h4", { class: "rk-wrap" }, "History", infoDot("About History", "Calls in this chat that were unpinned or ended in the last 30 days. Clearing them only changes your view."))),
    el("button", { type: "button", class: "link small", onclick: async () => { if (await confirmBox({ title: "Clear history?", body: "Clears these calls from your History in this chat. Nobody else's changes.", ok: "Clear history" })) hide(null); } }, "Clear history")));
  const list = el("ul", { class: "al-rows" });
  for (const x of h) list.append(el("li", { class: "al-row hist" },
    el("button", { type: "button", class: "al-coin", title: "Open in Market", onclick: () => openMarket(null, x.tokenAddress) },
      tokenIcon({ symbol: x.symbol, address: x.tokenAddress }, 32), el("b", { text: `${dirLabel(x.direction)} ${x.symbol || short(x.tokenAddress)}` }), el("span", { class: "muted small", text: `${x.mine ? "You" : x.caller || "A member"} · ${x.unpinned ? "unpinned" : "ended"} ${ago(x.endedAt)}` })),
    el("div", { class: "al-move" }, el("span", { class: "al-ch" }, x.resultPct != null ? pctEl(x.resultPct) : el("span", { class: "muted", text: "No price" }), el("span", { class: "muted small", text: " result" })),
      el("span", { class: "muted small", text: `Entry ${price(x.baseUsd)} · ${x.unpinned ? "unpinned at" : "now"} ${x.endPriceUsd ? price(x.endPriceUsd) : "no price"}` })),
    el("div", { class: "al-acts" }, el("button", { type: "button", class: "al-ic", "aria-label": "Remove from History", title: "Remove from History", onclick: () => hide(x.callId) }, icon("x", 16)))));
  box.append(list);
}

// ================= Drawers =================
// Linking WhatsApp and adding chats open in the drawer, so you never leave the workspace.
// The onboarding cards' own contents are borrowed and put back when the drawer closes.
let borrowed = [];
function borrow(cardId, title) {
  const body = openDrawer(); const card = $(cardId);
  borrowed = [...card.children].filter((n) => n.tagName !== "H2" && !n.classList.contains("onb-art")).map((n) => [n, card]);
  body.append(el("h2", { text: title }), ...[...card.children].filter((n) => n.tagName !== "H2" && !n.classList.contains("onb-art")));
  obStep = 0; return body;
}
function giveBack() { for (const [n, card] of borrowed) card.append(n); borrowed = []; }
function openAddChats() {
  borrow("ob-3", "Add chats");
  $("ob-continue").textContent = "Follow selected"; $("ob-skip").hidden = true; $("ob-3-err").textContent = "";
  $("ob-find").value = ""; loadObChats();
}
function openLinkWa() { $("ob-pick").hidden = true; $("ob-wa").hidden = false; $("ob-2-note").hidden = false; $("ob-2-lead").textContent = OB_LEAD; borrow("ob-2", "Link WhatsApp"); $("drawer").classList.add("wa-link"); $("ob-2-err").textContent = ""; waAuto = false; delete $("ob-wa").dataset.mode; renderObWa(); }
// ---- Dialogs: the drawer and the modal ----
// While one is open, everything else is inert (unreachable by Tab, hidden from screen readers),
// focus moves inside, and it returns to whatever opened it on close.
const dialogOpener = new Map();
function setInert() {
  // Market docked in the right column is not a dialog: the rest of the page stays usable.
  const open = [$("modal"), $("drawer")].find((d) => !d.hidden && !d.classList.contains("docked"));
  for (const n of document.body.children) {
    if (n.id === "drawer" || n.id === "modal" || n.id === "toast" || n.id === "dim" || n.tagName === "SCRIPT") continue;
    n.inert = !!open;
  }
  if (open === $("modal")) $("drawer").inert = true; else $("drawer").inert = false;
}
function showDialog(d) {
  if (d.hidden && !dialogOpener.has(d)) dialogOpener.set(d, document.activeElement);
  // One card taking the place of another only changes what's inside: it doesn't come in again.
  if (d.id === "modal") { const card = d.firstElementChild; if (!d.hidden || performance.now() - (d._shut || -1e9) < 60) card?.classList.add("swap"); else { d.hidden = false; if (card) growFrom(card); } }
  d.hidden = false; setInert();
  // Content often renders a moment later: name the dialog by its heading, then focus inside it.
  setTimeout(() => {
    if (d.hidden) return;
    const h = d.querySelector("h2, h3");
    if (h) { h.id = h.id || d.id + "-title"; d.setAttribute("aria-labelledby", h.id); d.removeAttribute("aria-label"); }
    // Land on the heading (read out first), never on an action like "Allow" that Enter would trigger.
    if (!d.contains(document.activeElement)) {
      if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } else d.focus({ preventScroll: true });
    }
  }, 0);
}
function hideDialog(d) {
  if (d.hidden) return;
  d.hidden = true; d._shut = performance.now(); d.removeAttribute("aria-labelledby"); setInert();
  const back = dialogOpener.get(d); dialogOpener.delete(d);
  if (back && back.isConnected && !back.closest("[inert]")) back.focus({ preventScroll: true });
}
function closeModal() { const m = $("modal"); const cb = m._onClose; m._onClose = null; hideDialog(m); cb?.(); }
// ---- Market in the right column (wide screens): it takes the place of the group data ----
const wide = matchMedia("(min-width: 1101px)");
let drawerNew = false;
function dockDrawer() {
  const d = $("drawer"), r = $("data-panel").getBoundingClientRect();
  d.classList.add("docked"); d.setAttribute("aria-modal", "false"); $("dim").hidden = true;
  $("workspace").classList.add("mk-docked");
  Object.assign(d.style, { left: r.left + "px", top: "0px", width: r.width + "px", height: innerHeight + "px", right: "auto", bottom: "auto" });
  setInert();
  if (drawerNew) unfold(d);
  drawerNew = false;
}
function undockDrawer() {
  const d = $("drawer"); if (!d.classList.contains("docked")) return;
  d.classList.remove("docked"); d.setAttribute("aria-modal", "true"); d.removeAttribute("style");
  $("workspace").classList.remove("mk-docked");
}
addEventListener("resize", () => {
  const d = $("drawer"); if (!d.classList.contains("docked") || d.hidden) return;
  if (!wide.matches) { undockDrawer(); $("dim").hidden = false; setInert(); return; }
  $("workspace").classList.remove("mk-docked"); dockDrawer();
});
// The column moves when you drag the divider or swap columns: keep Market on top of it.
new ResizeObserver(() => { const d = $("drawer"); if (d.classList.contains("docked") && !d.hidden && wide.matches) { $("workspace").classList.remove("mk-docked"); dockDrawer(); } }).observe($("data-panel"));
function openDrawer() {
  // Opened from Settings (Link WhatsApp, Follow more chats, a help page): offer a way back to it.
  const fromSettings = !$("drawer").hidden && $("drawer").classList.contains("settings");
  const body = openDrawerRaw();
  if (fromSettings) body.append(el("button", { type: "button", class: "set-back", onclick: () => openSettings("about") }, icon("back", 18), "Settings"));
  return body;
}
function openDrawerRaw() { $("drawer")._out?.cancel(); undockDrawer(); giveBack(); $("ob-continue").textContent = "Continue"; $("dim").hidden = false; $("drawer").classList.remove("market", "pnl", "settings", "notes-all", "wa-link", "perp-pos"); $("drawer-body").textContent = ""; $("drawer").scrollTop = 0; drawerNew = $("drawer").hidden; showDialog($("drawer")); return $("drawer-body"); }
// Market keeps its place in the column while it fades, with the overview already back underneath.
function closeDrawer() {
  const d = $("drawer"), tidy = () => { undockDrawer(); d.classList.remove("settings"); giveBack(); }; navBack();
  if (d.hidden || !motionOk()) tidy(); else { if (d.classList.contains("docked")) d._out = d.animate(foldBack(d), { duration: 260, easing: EASE }); $("workspace").classList.remove("mk-docked"); setTimeout(() => { if (d.hidden) tidy(); }, 300); }
  clearTimeout(timers.wa); clearTimeout(timers.tg); clearInterval(timers.tgTick); $("ob-continue").textContent = "Continue"; $("dim").hidden = true; hideDialog(d); drawerToken = null;
}
// ---- Phone sheets: pull down to close ----
// Drag from the handle area, or pull down when the sheet is already scrolled to the top. The
// sheet follows your finger and the dim fades with it. Let go past a quarter of its height, or
// flick down, and it slides away; otherwise it springs back.
(() => {
  const d = $("drawer"), dim = $("dim");
  let y0 = null, x0 = 0, dy = 0, dragging = false, fromTop = false, last = [];
  d.addEventListener("touchstart", (e) => {
    if (!phone.matches || e.touches.length !== 1 || d.classList.contains("docked")) return;
    if (e.target.closest("input, textarea, select, [type=range], .fthumb, .set-jump, .av-packs, .cf-scroll, .cf-tabs")) return;
    const t = e.touches[0];
    fromTop = t.clientY - d.getBoundingClientRect().top < 64;
    if (!fromTop && d.scrollTop > 0) return;
    y0 = t.clientY; x0 = t.clientX; dy = 0; dragging = false; last = [[performance.now(), t.clientY]];
  }, { passive: true });
  d.addEventListener("touchmove", (e) => {
    if (y0 == null) return;
    const t = e.touches[0], ddy = t.clientY - y0, ddx = t.clientX - x0;
    if (!dragging) {
      if (ddy < -4 || Math.abs(ddx) > 10 && Math.abs(ddx) > ddy) { y0 = null; return; } // scrolling up or sideways: not a close
      if (ddy < 8) return;
      if (!fromTop && d.scrollTop > 0) { y0 = null; return; }
      dragging = true; d.classList.add("dragging"); dim.classList.add("dragging");
    }
    e.preventDefault();
    dy = Math.max(0, ddy);
    d.style.transform = `translateY(${dy}px)`;
    dim.style.opacity = String(Math.max(0, 1 - dy / (d.offsetHeight * 0.9)));
    last.push([performance.now(), t.clientY]); if (last.length > 5) last.shift();
  }, { passive: false });
  const end = () => {
    if (y0 == null) return;
    y0 = null;
    if (!dragging) return;
    dragging = false; d.classList.remove("dragging"); dim.classList.remove("dragging");
    const [ta, ya] = last[0], [tb, yb] = last[last.length - 1];
    const v = (yb - ya) / Math.max(1, tb - ta); // px per ms, downward is positive
    if (dy > d.offsetHeight * 0.25 || (v > 0.5 && dy > 30)) {
      d.style.transform = "translateY(100%)"; dim.style.opacity = "0";
      setTimeout(() => { closeDrawer(); d.style.transform = ""; dim.style.opacity = ""; }, 280);
    } else { d.style.transform = ""; dim.style.opacity = ""; }
  };
  d.addEventListener("touchend", end); d.addEventListener("touchcancel", end);
})();
$("dim").addEventListener("click", closeDrawer);
$("drawer-x").addEventListener("click", closeDrawer);
// Escape closes the top dialog only: the modal first, then the drawer.
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") { if (!$("modal").hidden) closeModal(); else closeDrawer(); } });

// ---- Member holdings: P&L over a range, stats, holdings, share ----
const PNL_RANGES = [["24h", "24H"], ["7d", "7D"], ["30d", "30D"], ["90d", "90D"], ["all", "All"]];
const RANGE_WORDS = { "24h": "24 hours", "7d": "7 days", "30d": "30 days", "90d": "90 days", all: "year" };
S.pnlRange = "30d"; S.pnlFrom = ""; S.pnlTo = "";
// Dates as YYYY-MM-DD in the person's own time zone (what a date field gives).
const dayStr = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
const dayLabel = (s2) => new Date(s2 + "T12:00:00").toLocaleDateString([], { month: "short", day: "numeric", year: new Date(s2).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
// "last 30 days", or "Mar 1 to Mar 9" for picked dates.
function rangePhrase(st) { return st.range === "custom" ? `${dayLabel(st.from)} to ${dayLabel(st.to || dayStr(Date.now()))}` : `last ${RANGE_WORDS[st.range] || st.range}`; }
function rangeQs(st) { return st.range === "custom" ? `from=${st.from}&to=${st.to || dayStr(Date.now())}` : `range=${st.range}`; }
/**
 * Quick picks plus "Dates": a from/to pair (at most a year back, the end day included).
 * st is { range, from, to }; onChange(st) runs with the new choice.
 */
function rangeBar(st, onChange, quick = PNL_RANGES) {
  const wrap = el("div", { class: "rbar" });
  const today = dayStr(Date.now()), yearAgo = dayStr(Date.now() - 365 * 86400_000);
  const from = el("input", { type: "date", class: "rb-d", min: yearAgo, max: today, value: st.from || dayStr(Date.now() - 30 * 86400_000), "aria-label": "From" });
  const to = el("input", { type: "date", class: "rb-d", min: yearAgo, max: today, value: st.to || today, "aria-label": "To" });
  const err = el("span", { class: "err small", hidden: true });
  const custom = el("div", { class: "rb-custom", hidden: st.range !== "custom" }, from, el("span", { class: "muted small", text: "to" }), to,
    el("button", { type: "button", class: "btn small primary", text: "Apply", onclick: () => {
      if (!from.value || (to.value && from.value > to.value)) { err.hidden = false; err.textContent = "The start must be before the end"; return; }
      err.hidden = true; onChange({ range: "custom", from: from.value, to: to.value || today });
    } }), err);
  const seg = el("div", { class: "seg pnl-seg", role: "group", "aria-label": "Date range" },
    ...quick.map(([k, label]) => el("button", { type: "button", class: st.range === k ? "on" : "", "aria-pressed": String(st.range === k), text: label,
      onclick: () => { if (st.range !== k) onChange({ range: k, from: "", to: "" }); } })),
    el("button", { type: "button", class: "rb-dates" + (st.range === "custom" ? " on" : ""), "aria-expanded": String(!custom.hidden), "aria-label": "Pick dates", title: "Pick dates",
      onclick: (ev) => { custom.hidden = !custom.hidden; ev.currentTarget.setAttribute("aria-expanded", String(!custom.hidden)); if (!custom.hidden) from.focus(); } }, icon("calendar", 15)));
  wrap.append(seg, custom);
  return wrap;
}
function mult(x) { if (x == null || !Number.isFinite(Number(x))) return "—"; const n = Number(x); return (n >= 10 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toFixed(2)).replace(/\.?0+$/, (m) => (m.startsWith(".") ? "" : m)) + "x"; }
function multCls(x) { const n = Number(x); return !Number.isFinite(n) || x == null ? "" : n > 1.0005 ? "win" : n < 0.9995 ? "loss" : ""; }
function signedUsd(v) { const n = Number(v); if (!Number.isFinite(n)) return "—"; return (n > 0 ? "+" : n < 0 ? "−" : "") + usd(Math.abs(n)); }

// The value line with a hover readout. Green when the range ended up, red when down.
function pnlChart(points) {
  const wrap = el("div", { class: "pnl-chart" });
  const vals = points.map((p) => Number(p.v));
  if (vals.length < 2 || vals.every((v) => v === 0)) { wrap.append(el("p", { class: "muted small pnl-empty", text: "Not enough price history for this range yet." })); return wrap; }
  const W = 600, H = 170, P = 8;
  const hi = Math.max(...vals), lo = Math.min(...vals), span = hi - lo || hi || 1;
  const x = (i) => (i / (vals.length - 1)) * W, y = (v) => P + (H - 2 * P) * (1 - (v - lo) / span);
  const line = vals.map((v, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1)).join(" ");
  const up = vals.at(-1) >= vals[0];
  wrap.classList.add(up ? "up" : "down");
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", height: H, preserveAspectRatio: "none", "aria-hidden": "true" });
  const base = svgEl("line", { x1: 0, x2: W, y1: y(vals[0]).toFixed(1), y2: y(vals[0]).toFixed(1), class: "pc-base" });
  const dot = svgEl("circle", { r: 4, class: "pc-dot", cx: -10, cy: -10 });
  const cross = svgEl("line", { y1: 0, y2: H, x1: -10, x2: -10, class: "pc-cross" });
  svg.append(svgEl("path", { d: `${line} L${W} ${H} L0 ${H} Z`, class: "pc-area" }), base, svgEl("path", { d: line, class: "pc-line" }), cross, dot);
  const tip = el("div", { class: "pnl-tip", hidden: true });
  wrap.append(svg, tip);
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", `Portfolio value went from ${usd(vals[0])} to ${usd(vals.at(-1))}`);
  const at = (ev) => {
    const r = svg.getBoundingClientRect(); const fx = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
    const i = Math.round(fx * (vals.length - 1)); const p = points[i];
    cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(vals[i]));
    const d = new Date(p.t); const ch = vals[i] - vals[0];
    tip.hidden = false; tip.textContent = "";
    tip.append(el("b", { text: usd(vals[i]) }), el("span", { class: ch >= 0 ? "win" : "loss", text: ` ${signedUsd(ch)}` }),
      el("small", { text: d.toLocaleString([], new Date(points.at(-1).t) - new Date(points[0].t) <= 8 * 86400_000 ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric", year: "numeric" }) }));
    tip.style.left = Math.min(r.width - 150, Math.max(0, fx * r.width - 75)) + "px";
  };
  svg.addEventListener("pointermove", at); svg.addEventListener("pointerdown", at);
  svg.addEventListener("pointerleave", () => { tip.hidden = true; dot.setAttribute("cx", -10); cross.setAttribute("x1", -10); cross.setAttribute("x2", -10); });
  return wrap;
}

function statTile(k, v, sub, cls = "") {
  return el("div", { class: "pnl-tile" }, el("span", { class: "pt-k", text: k }), el("b", { class: "pt-v " + cls, text: v }), sub ? el("span", { class: "pt-s", text: sub }) : "");
}

// Portfolio quotes carry percentages only, never dollar amounts, and only for portfolios
// the viewer can already open here.
const signPct = (v) => `${Number(v) > 0 ? "+" : ""}${Number(v).toFixed(1)}%`;
const whose = (m) => (m.isYou ? "My" : `${m.name || "A member"}'s`);
function quotePortfolio(m, p, h) {
  const total = num(p.totalValueUsd) || 1;
  const top = [...p.holdings].sort((a, b) => num(b.valueUsd) - num(a.valueUsd)).slice(0, 3).map((x) => `${x.symbol} ${Math.round((num(x.valueUsd) / total) * 100)}%`);
  const bits = [h && h.changePct != null ? `${signPct(h.changePct)} · ${rangePhrase({ range: S.pnlRange, from: S.pnlFrom, to: S.pnlTo })}` : null, top.length ? "top " + top.join(", ") : null].filter(Boolean);
  closeDrawer(); setQuote(`📊 ${whose(m)} portfolio · ${bits.join(" · ") || "shared in Maces"}`);
}
function quoteHolding(m, x, share) {
  const bits = [x.unrealizedPnlPct != null && x.avgBuyUsd ? `${signPct(x.unrealizedPnlPct)} since entry` : null, `${share.toFixed(0)}% of portfolio`].filter(Boolean);
  closeDrawer(); setQuote(`📊 ${whose(m)} ${x.symbol} · ${bits.join(" · ")}`);
}
async function openHoldings(m) {
  const body = openDrawer(); $("drawer").classList.add("pnl");
  body.append(el("p", { class: "muted", text: "Loading…" }));
  let p;
  try { p = await api("GET", `/api/conversations/${S.convoId}/members/${m.userId}/portfolio`); }
  catch (e) { body.replaceChildren(el("p", { class: "err", text: errText(e) })); return; }
  body.textContent = "";
  const chat = S.convos.find((c) => c.id === S.convoId);
  body.append(el("div", { class: "head" }, m.userId ? profileFace(m,"lg",S.convoId,m.userId) : avatar(m.name, "lg", false, m.pic), el("div", {}, el("h2", { text: (m.name || "Member") + (m.isYou ? " (you)" : "") }),
    el("div", { class: "muted small", text: m.isYou ? "What this chat sees of your portfolio · your wallet address is hidden from them" : `Shared with ${chat?.title || "this chat"} · wallet address hidden` }))));

  const hero = el("section", { class: "pnl-hero", "aria-label": "Profit and loss" });
  const tiles = el("div", { class: "pnl-tiles" });
  const hold = el("section", { class: "pnl-hold", "aria-label": "Holdings" });
  body.append(hero, tiles, hold);
  let h = null;
  const draw = () => {
    hero.textContent = "";
    const seg = rangeBar({ range: S.pnlRange, from: S.pnlFrom, to: S.pnlTo }, (st) => { S.pnlRange = st.range; S.pnlFrom = st.from; S.pnlTo = st.to; load(); });
    const top = el("div", { class: "pnl-top" },
      el("div", { class: "pnl-fig" },
        el("span", { class: "pt-k", text: `P&L · ${rangePhrase({ range: S.pnlRange, from: S.pnlFrom, to: S.pnlTo })}` }),
        h ? el("div", { class: "pnl-big " + multCls(h.multiple) }, el("b", { text: mult(h.multiple) }),
          el("span", { text: h.changePct == null ? "" : `${signedUsd(h.changeUsd)} · ${Number(h.changePct) > 0 ? "+" : ""}${Number(h.changePct).toFixed(1)}%` }))
          : el("div", { class: "pnl-big" }, el("b", { class: "muted", text: h === null ? "…" : "—" }))),
      el("div", { class: "pnl-acts" },
        el("button", { type: "button", class: "btn pnl-share", title: "Quote this portfolio in the chat, percent only", onclick: () => quotePortfolio(m, p, h) }, icon("quote", 16), "Quote"),
        m.isYou && h && h.multiple != null ? el("button", { type: "button", class: "btn pnl-share", onclick: () => openShareCard(h) }, icon("share", 16), "Share") : ""));
    hero.append(top, seg, h ? pnlChart(h.points) : el("div", { class: "pnl-chart pnl-wait", "aria-hidden": "true" }),
      el("div", { class: "pnl-sub" },
        el("span", {}, "Value ", el("b", { text: usd(p.totalValueUsd, { whole: num(p.totalValueUsd) >= 100 }) })),
        el("span", {}, "Unrealized ", el("b", { class: Number(p.unrealizedPnlUsd) >= 0 ? "win" : "loss", text: signedUsd(p.unrealizedPnlUsd) })),
        el("span", {}, "Realized ", el("b", { class: Number(p.realizedPnlUsd) >= 0 ? "win" : "loss", text: signedUsd(p.realizedPnlUsd) })),
        el("span", { class: "pnl-risk" }, badge(p.level, riskWhy(p.level, p.summary)))));
    tiles.textContent = "";
    if (h) {
      const st = h.streak;
      tiles.append(
        statTile("Green-day streak", `${st.current} day${st.current === 1 ? "" : "s"}`, `Best ${st.best} · ${st.green} of last ${st.days} days green`, st.current > 0 ? "win" : ""),
        statTile("Best coin", h.best ? `${h.best.symbol} ${mult(h.best.multiple)}` : "—", h.best ? "price now over your average buy" : "no buys recorded", multCls(h.best?.multiple)),
        statTile("Worst coin", h.worst ? `${h.worst.symbol} ${mult(h.worst.multiple)}` : "—", h.worst ? "price now over your average buy" : "", multCls(h.worst?.multiple)),
        statTile("Win rate", h.winRate ? `${h.winRate.pct}%` : "—", h.winRate ? `${h.winRate.wins} of ${h.winRate.closed} sold coins in profit` : "nothing sold yet"),
        statTile("Biggest win", h.biggestWin ? h.biggestWin.symbol : "—", h.biggestWin ? signedUsd(h.biggestWin.pnlUsd) : "", h.biggestWin ? "win" : ""));
    }
  };
  const load = async () => {
    h = null; draw(); drawHoldings();
    const want = rangeQs({ range: S.pnlRange, from: S.pnlFrom, to: S.pnlTo }), cur = () => rangeQs({ range: S.pnlRange, from: S.pnlFrom, to: S.pnlTo });
    try { const r = await api("GET", `/api/conversations/${S.convoId}/members/${m.userId}/pnl?${want}`); if (want !== cur()) return; h = r; }
    catch (e) { if (want !== cur()) return; h = undefined; if (S.pnlRange === "custom") toast(errText(e)); }
    draw();
  };
  const since = () => S.pnlRange === "custom" ? new Date(S.pnlFrom + "T00:00:00").toISOString() : new Date(Date.now() - { "24h": 1, "7d": 7, "30d": 30, "90d": 90, all: 365 }[S.pnlRange] * 86400_000).toISOString();
  const drawHoldings = () => {
    hold.textContent = "";
    hold.append(el("div", { class: "pnl-h" }, el("h3", { text: "Holdings" }), el("span", { class: "muted small", text: `${p.holdings.length} token${p.holdings.length === 1 ? "" : "s"} · graphs ${S.pnlRange === "custom" ? "since " + dayLabel(S.pnlFrom) : "over " + RANGE_WORDS[S.pnlRange]}` })));
    const list = el("ul", { class: "hl" });
    const total = num(p.totalValueUsd) || 1;
    for (const x of p.holdings) {
      const addr = addrOf(x), net = { network: x.network };
      const share = Math.max(0, Math.min(100, (num(x.valueUsd) / total) * 100));
      const pnlPct = x.unrealizedPnlPct;
      const xm = x.avgBuyUsd && x.priceUsd ? Number(x.priceUsd) / Number(x.avgBuyUsd) : null;
      list.append(el("li", { class: "hl-row" },
        el("button", { type: "button", class: "hl-tok", "aria-label": `Open ${x.symbol} in Market`, onclick: () => openMarket(null, addr, null, net) },
          tokenIcon(x, 34), el("b", {}, x.symbol),
          el("span", { class: "muted small", text: `${compact(x.amount)} · ${share.toFixed(0)}% of portfolio` }),
          el("i", { class: "hl-bar", "aria-hidden": "true" }, el("i", { style: `width:${share.toFixed(1)}%` }))),
        evmNet(x) ? el("span", { class: "mpin-spark" }) : sparkSlot({ token: { address: addr }, calledAt: since() }),
        el("div", { class: "hl-fig" }, el("b", { text: usd(x.valueUsd, { whole: num(x.valueUsd) >= 100 }) }),
          xm != null ? el("span", { class: "hl-pnl " + (Number(pnlPct) >= 0 ? "win" : "loss"), text: `${mult(xm)} · ${Number(pnlPct) > 0 ? "+" : ""}${Number(pnlPct).toFixed(1)}%` })
            : el("span", { class: "muted small", title: "Received without a recorded buy, so there is no entry price to measure from", text: "No buy recorded" }),
          x.avgBuyUsd ? el("span", { class: "muted small", text: `Entry ${price(x.avgBuyUsd)}${x.entrySource === "maces" ? " · from transactions" : ""}` }) : ""),
        el("span", { class: "hl-risk", title: riskWhy(x.risk.level, x.risk.reasons) }, badge(x.risk.level)),
        el("button", { type: "button", class: "mpin-q hl-q", "aria-label": `Quote ${x.symbol} in the chat`, title: "Quote in chat", onclick: () => quoteHolding(m, x, share) }, icon("quote", 14)),
        el("button", { type: "button", class: "mpin-q mpin-sw hl-sw", "aria-label": `Swap ${x.symbol}`, onclick: () => openMarket(null, addr, "swap", net) }, icon("swap", 15))));
    }
    hold.append(list);
    // Leveraged trades: market, side, leverage and percent only. Dollar sizes stay private.
    if (p.perps?.length) hold.append(el("div", { class: "pp-shared" }, el("div", { class: "pnl-h" }, el("h3", { text: "Leveraged trades" }), el("span", { class: "muted small", text: "Jupiter Perps · percent only" })),
      el("ul", { class: "pp-list" }, ...p.perps.map((x) => perpRow(x)))));
    const notes = p.holdings.filter((x) => x.risk.level === "danger" || x.risk.level === "caution");
    if (notes.length) {
      const d = el("details", { class: "hl-notes" }, el("summary", { text: `Why ${notes.length === 1 ? "1 holding is" : notes.length + " holdings are"} flagged` }));
      for (const x of notes) d.append(el("p", { class: "small lvl-" + x.risk.level, text: `${x.symbol}: ${riskWhy(x.risk.level, x.risk.reasons)}` }));
      hold.append(d);
    }
    if (p.spam?.length) hold.append(el("p", { class: "muted small", text: "Not counted (no price or dust): " + p.spam.map((s) => s.symbol).join(", ") }));
  };
  load();

  const acts = S.activity.filter((a) => (m.isYou ? a.isYou : a.who === m.name && !a.isYou));
  if (acts.length) {
    const list = el("ul", { class: "pnl-log" });
    for (const a of acts.slice(0, 6)) list.append(el("li", {}, el("i", { class: "ldot lvl-" + a.risk.level, "aria-hidden": "true" }), tokenIcon(a.token, 26), el("span", { text: `${a.side === "bought" ? "Bought" : "Sold"} ${compact(a.amount)} ${a.token.symbol}` }), el("b", { text: usd(a.valueUsd) }), el("span", { class: "muted small", text: ago(a.at) })));
    body.append(el("h3", { class: "pnl-h3", text: "Recent activity" }), list);
  }
  const row = el("div", { class: "row pnl-actions" },
    el("button", { class: "btn", text: "Watch a position in price alerts", onclick: () => openMarket(null, p.holdings.find((x) => !evmNet(x) && !x.isNative)?.address || SOL_MINT, "alert") }));
  if (m.isYou && S.me?.wallets?.length) {
    const ids = S.me.wallets.filter((w) => w.enabled !== false).map((w) => w.id);
    row.append(el("button", { class: "btn", text: "Sync now", onclick: async (ev) => { ev.target.disabled = true; try { for (const w of ids) await api("POST", `/api/wallets/${w}/sync`); await loadConvo(); openHoldings(m); } catch (e) { toast(errText(e)); ev.target.disabled = false; } } }),
      el("button", { class: "btn", text: "Read past swaps", onclick: async (ev) => { ev.target.disabled = true; try { let n = 0; for (const w of ids) n += (await api("POST", `/api/wallets/${w}/backfill`)).added; toast(n + " past swaps added"); openHoldings(m); } catch (e) { toast(errText(e)); ev.target.disabled = false; } } }));
  }
  body.append(row, el("p", { class: "drawer-foot", text: `Amounts from ${m.isYou ? "your" : (m.name || "their") + "'s"} linked wallets · prices and risk by ${dataSrc()}, fetched ${ago(p.fetchedAt)} · the P&L line replays swaps, transfers in or out are not counted` }));
}

// Only the linked WhatsApp nickname is eligible. Account labels can contain phone numbers.
async function shareProfile(me) {
  const nick = (me?.waNickname || "").trim().replace(/\s+/g, " ");
  const name = !nick || /@|[1-9A-HJ-NP-Za-km-z]{32,}|(?:\d[\s()+.-]*){7}/.test(nick) ? "My portfolio" : nick;
  for (const src of [me?.avatar && me.pic, me?.waPic]) {
    if (!src || !/^\/(?:assets\/av\/|api\/wa-pic\/)/.test(src)) continue;
    const photo = new Image();
    photo.src = src;
    let timeout;
    try {
      const ready = await Promise.race([photo.decode().then(() => true),
        new Promise(resolve => { timeout = setTimeout(() => resolve(false), 1800); })]);
      if (ready && photo.naturalWidth) return { name, photo };
    } catch { /* Private or missing picture. */ }
    finally { clearTimeout(timeout); }
  }
  return { name, photo: null };
}
function drawShareCard(h, { name, photo }) {
  const mobile = matchMedia("(max-width: 520px)").matches;
  const canvas = document.createElement("canvas");
  canvas.width = 1200; canvas.height = mobile ? 1050 : 675;
  const g = canvas.getContext("2d");
  const white = "#f5f9ff", soft = "#b5c9df", mint = "#71e4cf";
  const multiple = num(h.multiple);
  const accent = multiple == null || multiple === 1 ? soft : multiple > 1 ? mint : "#ff998c";
  const period = rangePhrase({ range: h.range, from: h.from && dayStr(h.from), to: h.to && dayStr(h.to) });
  function text(value, x, y, width, size, weight, color, right = false) {
    do { g.font = weight + " " + size-- + "px Inter, Arial, sans-serif"; }
    while (g.measureText(value).width > width && size > 25);
    g.fillStyle = color;
    g.textAlign = right ? "right" : "left";
    g.fillText(value, x, y, width);
  }
  const bg = g.createLinearGradient(0, 0, 1100, 675);
  bg.addColorStop(0, "#102941"); bg.addColorStop(0.62, "#0c1b32"); bg.addColorStop(1, "#102c3b");
  g.fillStyle = bg; g.fillRect(0, 0, 1200, canvas.height);
  const logo = document.querySelector("#maces-logo path")?.getAttribute("d");
  if (logo) {
    g.save(); g.translate(55, 44); g.scale(0.32, 0.32);
    g.fillStyle = white; g.fill(new Path2D(logo), "evenodd"); g.restore();
  } else text("Maces", 56, 89, 220, 50, 900, white);
  text((mobile ? "" : "Solana P&L  ·  ") + period[0].toUpperCase() + period.slice(1), 1144, 85, 805, mobile ? 44 : 35, 600, soft, true);
  const radius = mobile ? 62 : 36, cy = mobile ? 240 : 187;
  g.save();
  g.beginPath(); g.arc(56 + radius, cy, radius, 0, 2 * Math.PI); g.clip();
  if (photo) {
    const side = Math.min(photo.naturalWidth, photo.naturalHeight);
    g.drawImage(photo, (photo.naturalWidth-side)/2, (photo.naturalHeight-side)/2, side, side, 56, cy-radius, 2*radius, 2*radius);
  } else {
    g.fillStyle = mint; g.fill();
    g.fillStyle = "#102941"; g.textAlign = "center"; g.font = "700 " + radius + "px Inter, sans-serif";
    g.fillText(Array.from(name)[0].toUpperCase(), 56+radius, cy+radius*0.35, radius*1.6);
  }
  g.restore();
  const label = Array.from(name);
  text(label.length > 19 ? label.slice(0,18).join("") + "…" : name, mobile ? 207 : 148, mobile ? 232 : 201, mobile ? 505 : 410, mobile ? 57 : 41, 700, white);
  if (mobile) text("Solana P&L", 207, 293, 440, 43, 500, soft);
  if (mobile) text(mult(h.multiple), 1144, 287, 395, 145, 850, white, true);
  else text(mult(h.multiple), 48, 385, 490, 173, 850, white);

  const values = h.points.map(p => num(p.v)).filter(Number.isFinite);
  if (values.length > 1) {
    const low = Math.min(...values), high = Math.max(...values);
    const span = Math.max(high - low, Math.abs(high) * 0.001, Number.EPSILON);
    const left = mobile ? 64 : 594, right = 1136, mid = mobile ? 510 : 265;
    const half = mobile ? 132 : 97, base = mid + half + 48;
    g.save();
    g.strokeStyle = "#ffffff26"; g.lineWidth = 2; g.setLineDash([6, 10]);
    for (const y of [mid-half, mid, mid+half]) {
      g.beginPath(); g.moveTo(left, y); g.lineTo(right, y); g.stroke();
    }
    g.setLineDash([]);
    const line = new Path2D();
    let end;
    values.forEach((v, i) => {
      const x = left + (right - left) * i / (values.length - 1);
      end = mid - 2 * half * (v - (high + low) / 2) / span;
      if (i) line.lineTo(x, end); else line.moveTo(x, end);
    });
    const area = new Path2D(line);
    area.lineTo(right, base); area.lineTo(left, base); area.closePath();
    const fade = g.createLinearGradient(0, mid-half, 0, base);
    fade.addColorStop(0, accent + "59"); fade.addColorStop(1, accent + "00");
    g.fillStyle = fade; g.fill(area);
    g.strokeStyle = accent; g.lineWidth = 8; g.lineJoin = g.lineCap = "round"; g.stroke(line);
    for (const radius of [20, 10]) {
      g.fillStyle = radius === 20 ? accent + "40" : accent;
      g.beginPath(); g.arc(right, end, radius, 0, 2 * Math.PI); g.fill();
    }
    g.restore();
  } else text("Chart unavailable", mobile ? 56 : 620, mobile ? 500 : 275, 500, 34, 500, soft);
  const offset = mobile ? 290 : 0;
  g.fillStyle = "#ffffff20"; g.fillRect(56, offset + 434, 1088, 2);
  const stats = [
    ["Best coin", h.best ? h.best.symbol + " " + mult(h.best.multiple) : "—", 56, 388],
    ["Green streak", h.streak.current + (h.streak.current === 1 ? " day" : " days"), 490, 300],
    ["Win rate", h.winRate ? h.winRate.pct + "%" : "—", 886, 256],
  ];
  for (const [label, value, x, width] of stats) {
    text(label, x, offset + (mobile ? 515 : 492), width, mobile ? 44 : 34, 500, soft);
    text(value, x, offset + (mobile ? 593 : 558), width, mobile ? 62 : 52, 750, white);
  }
  text(location.host, 56, canvas.height - 48, 660, mobile ? 36 : 28, 600, mint);
  text("Not financial advice", 1144, canvas.height - 48, 415, mobile ? 36 : 28, 500, soft, true);
  return canvas;
}
function shareText(h) {
  return `${mult(h.multiple)} on my Solana bag, ${rangePhrase({ range: h.range, from: h.from && dayStr(h.from), to: h.to && dayStr(h.to) })}${h.best ? `. Best coin: ${h.best.symbol} ${mult(h.best.multiple)}` : ""}. Tracked with Maces ${location.origin}`;
}
async function openShareCard(h) {
  const me = S.me;
  const profile = await shareProfile(me);
  if (S.me !== me) return;
  const canvas = drawShareCard(h, profile);
  const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
  const file = new File([blob], "maces-pnl.png", { type: "image/png" });
  const text = shareText(h);
  const url = URL.createObjectURL(blob);
  const canFiles = !!navigator.canShare?.({ files: [file] });
  const copyImage = async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); return true; } catch { return false; }
  };
  const m2 = $("modal"); m2.textContent = "";
  const box = el("div", { class: "card share-card" }); m2.append(box);
  box.append(el("div", { class: "share-top" }, el("h2", { class: "rk-wrap" }, "Share your P&L", infoDot("What the card shows", "This image includes your WhatsApp nickname and your Maces or WhatsApp picture when available. It excludes dollar balances and wallet addresses.")), el("button", { type: "button", class: "mk-close", "aria-label": "Close", onclick: closeModal }, icon("x", 18))),
    el("img", { class: "share-img", src: url, alt: `P&L card: ${mult(h.multiple)} ${rangePhrase({ range: h.range, from: h.from && dayStr(h.from), to: h.to && dayStr(h.to) })}` }),
    el("div", { class: "share-acts" },
      el("button", { type: "button", class: "btn share-x", onclick: async () => {
        if (canFiles) { try { await navigator.share({ files: [file], text }); return; } catch { /* cancelled */ } }
        const ok = await copyImage(); if (ok) toast("Image copied: paste it into your post");
        window.open("https://twitter.com/intent/tweet?text=" + encodeURIComponent(text), "_blank", "noopener");
      } }, "Post on X"),
      el("button", { type: "button", class: "btn share-wa", onclick: async () => {
        if (canFiles) { try { await navigator.share({ files: [file], text }); return; } catch { /* cancelled */ } }
        const ok = await copyImage(); if (ok) toast("Image copied: paste it into the chat");
        window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank", "noopener");
      } }, "WhatsApp"),
      el("button", { type: "button", class: "btn", onclick: async () => {
        if (await copyImage()) toast("Image copied");
        else { try { await navigator.clipboard.writeText(text); toast("Copied the text (this browser can't copy images)"); } catch { toast("Couldn't copy, use Download"); } }
      } }, icon("copy", 15), "Copy"),
      el("a", { class: "btn", href: url, download: "maces-pnl.png" }, "Download")));
  m2._onClose = () => URL.revokeObjectURL(url);
  showDialog(m2);
}

// ---- Market drawer ----
// Same mints the server confirms for name searches; one tap opens the real contract.
const MAJOR_PICKS = [["SOL", "So11111111111111111111111111111111111111112"], ["cbBTC", "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij"], ["ETH", "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs"],
  ["USDC", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"], ["USDT", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"], ["JUP", "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"],
  ["BONK", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"], ["WIF", "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"]];
let drawerToken = null;
// ---- Market terminal: Explore in full screen, live ----
// A sortable table that refreshes itself every 30 s while it's open and the tab is visible.
// Changed prices flash for a moment. Star coins into a Watchlist, tick up to 3 to compare them
// side by side, and Buy, Pin, Alert or Copy from any row.
const TERM = { open: false, q: "", found: null, rows: [], prev: new Map(), sort: null, dir: -1, picks: new Map(), timer: null, tick: null, at: 0, el: null };
const watchList = () => { try { return JSON.parse(localStorage.getItem("maces.watch") || "[]").filter((a) => typeof a === "string").slice(0, 30); } catch { return []; } };
function toggleWatch(a) {
  const w = watchList(); const i = w.indexOf(a);
  if (i >= 0) w.splice(i, 1); else if (w.length >= 30) { toast("Your watchlist holds 30 coins"); return false; } else w.push(a);
  localStorage.setItem("maces.watch", JSON.stringify(w)); return i < 0;
}
const TERM_COLS = [
  ["sym", "Token", (x) => (x.symbol || "").toLowerCase()],
  ["price", "Price", (x) => num(x.priceUsd)],
  ["ch5m", "5m", (x) => num(x.ch5m)], ["ch1h", "1h", (x) => num(x.ch1h)], ["ch6h", "6h", (x) => num(x.ch6h)], ["ch24h", "24h", (x) => num(x.ch24h)],
  ["liq", "Liquidity", (x) => num(x.liquidityUsd)], ["vol", "Vol 24h", (x) => num(x.vol24hUsd)], ["fdv", "FDV", (x) => num(x.fdvUsd)],
  ["tx", "Buys / sells", (x) => (x.buys24h ?? 0) + (x.sells24h ?? 0)], ["age", "Age", (x) => (x.createdAt ? -new Date(x.createdAt).getTime() : null)],
];
/** Opens Market the way you left it: the side panel, or full screen with Compact off. */
function openMarketView(view) { EXP.view = view; if (exploreCompact()) openMarket(); else openTerminal(); }
const termNone = () => `Nothing found for “${TERM.q}”.`;
// Full-screen search looks through the tab you're on, and keeps your words when you change tab.
function termSearch() {
  let t = null;
  const go = () => { TERM.q = input.value.trim().length > 1 ? input.value.trim().slice(0, 80) : ""; TERM.at = 0; TERM.found = null; EXP.shown = 40; TERM.rows = []; TERM.el.wrap.textContent = ""; drawCtrl(); loadTerm(); };
  const set = () => { clear.hidden = !input.value; clearTimeout(t); t = setTimeout(() => { if (TERM.el) go(); }, 350); };
  const input = el("input", { type: "search", autocomplete: "off", maxlength: "80", oninput: set });
  const clear = el("button", { type: "button", class: "mk-clear", "aria-label": "Clear search", hidden: true, onclick: () => { input.value = ""; set(); input.focus(); } }, icon("x", 16));
  return el("label", { class: "mk-search tm-search" }, icon("search", 17), input, clear);
}
async function loadFound() {
  const T = TERM.el, q = TERM.q, key = q + askChains(); if (TERM.found === key) return;
  const req = TERM.request = {}, ok = () => TERM.el === T && TERM.request === req && TERM.view === "explore";
  T.wrap.replaceChildren(exploreSkeleton());
  try {
    const r = await api("GET", "/api/market/search?q=" + encodeURIComponent(q.slice(0, 64)) + (mc.on ? askChains() : "")); if (!ok()) return;
    TERM.found = key; TERM.at = Date.now(); TERM.failed = false;
    T.wrap.replaceChildren(el("div", { class: "tm-scroll tm-found" }, r.missing?.length ? el("p", { class: "muted small", text: missingText(r.missing) }) : "", ...r.results.map((x) => coinFound(x, () => openMarket(null, x.address, null, { explore: true, network: x.network }))), r.results.length ? "" : el("p", { class: "muted tm-empty", text: termNone() + " Try the contract address." })));
  } catch (e) { if (!ok()) return; TERM.failed = true; T.wrap.replaceChildren(el("p", { class: "err tm-empty", text: errText(e) }), el("button", { type: "button", class: "btn small", text: "Try again", onclick: loadFound })); }
  drawLive();
}
const missingText = (n) => `Couldn't reach ${n.map((x) => networks[x]).join(" or ")}, so its coins aren't listed. Try again in a moment.`;
/** One coin in a list of search results. */
const coinFound = (x, onclick) => el("button", { type: "button", class: "res" + (coinKey(x) === drawerToken ? " on" : ""), onclick },
  tokenIcon(x), el("span", { class: "grow" }, el("b", { class: "mk-res-t" }, `${x.symbol || "?"} · ${x.name || ""}`, x.verified ? verifiedMark(x.verifiedBy) : "", evmNet(x) ? "" : levTag(x)), el("div", { class: "small muted" }, el("span", { class: "ca", text: short(x.address) }), ` · Liquidity ${usd(x.liquidityUsd, { whole: true })}`, x.possibleCopy ? el("span", { class: "lvl-danger", text: " · possible copy, check contract" }) : null)),
  num(x.liquidityUsd) < 10000 ? badge("danger", "Low liquidity") : num(x.liquidityUsd) < 50000 ? badge("caution", "Thin pool") : null);
function openTerminal() {
  if (TERM.open) return;
  TERM.open = true; TERM.prev = new Map(); TERM.view = EXP.view === "nfts" && nftsOn() ? "nfts" : EXP.view === "preds" && predsOn() ? "preds" : EXP.view === "perps" && perpsOn() ? "perps" : "explore"; TERM.at = 0; TERM.q = ""; TERM.found = null; EXP.shown = 40;
  const close = el("button", { type: "button", class: "x-close", "aria-label": "Close the terminal", onclick: closeTerminal }, icon("x", 18));
  const live = el("span", { class: "tm-live", role: "status" }, el("i", { class: "tm-dot" }), el("span", { text: "Live" }));
  const filterPanel = el("div", { id: "terminal-explore-filters" });
  const head = el("header", { class: "tm-head" },
    el("div", { class: "tm-title" }, el("h2", { text: "Market" }), live, termSearch(), close),
    el("div", { class: "tm-ctrl-l" }), filterPanel);
  const wrap = el("div", { class: "tm-wrap" });
  const bar = el("div", { class: "tm-cmpbar", hidden: true });
  const root = el("div", { class: "term", id: "term", role: "dialog", "aria-modal": "true", "aria-label": "Market terminal" }, head, wrap, bar,
    el("p", { class: "tm-foot muted small" }, el("span", { class: "tm-foot-wide", text: "Tick the box beside up to 3 coins to compare them. " }),
      el("span", { class: "tm-foot-phone", text: "Tap a coin for Pin, Alert, Copy, Watchlist and Compare. " }), "Live from " + dataSrc() + ", refreshed every 30 seconds. Not financial advice."), el("p", { class: "tm-foot tm-foot2 muted small", hidden: true }));
  TERM.el = { root, head, wrap, bar, live, filterPanel, ctrl: head.querySelector(".tm-ctrl-l") };
  document.body.append(root); document.body.classList.add("term-on"); unfold(root);
  TERM.onKey = (ev) => { if (ev.key === "Escape" && $("drawer").hidden && $("modal").hidden) { const sh = root.querySelector(".tm-sheet-wrap"), c = root.querySelector(".tc"); if (sh) sh.remove(); else if (c) c.remove(); else if (root.querySelector(".tm-search input").value) root.querySelector(".tm-search .mk-clear").click(); else closeTerminal(); } };
  addEventListener("keydown", TERM.onKey);
  TERM.onVis = () => { if (document.visibilityState === "visible" && Date.now() - TERM.at > 30_000) loadTerm(); };
  document.addEventListener("visibilitychange", TERM.onVis);
  TERM.timer = setInterval(() => { if (document.visibilityState === "visible") loadTerm(); }, 30_000);
  TERM.tick = setInterval(drawLive, 1000);
  drawCtrl(); loadTerm(); close.focus();
}
function closeTerminal() {
  if (!TERM.open) return;
  TERM.open = false; clearInterval(TERM.timer); clearInterval(TERM.tick);
  removeEventListener("keydown", TERM.onKey); document.removeEventListener("visibilitychange", TERM.onVis);
  if (TERM.el) leave(TERM.el.root, foldBack(TERM.el.root), 260, EASE); TERM.el = null; document.body.classList.remove("term-on");
}
function drawLive() {
  if (!TERM.el) return;
  const s = TERM.at ? Math.round((Date.now() - TERM.at) / 1000) : null;
  TERM.el.live.lastChild.textContent = s == null ? "Loading…" : TERM.failed ? "Offline · retrying" : s < 5 ? "Live · just now" : `Live · ${s}s ago`;
  TERM.el.live.classList.toggle("off", !!TERM.failed);
}
// Compact (the default) keeps Explore in the side panel; off opens it full screen. Remembered on this device for every visit.
const exploreCompact = () => localStorage.getItem("maces.exploreFull") !== "1";
function compactSwitch(on, go) {
  return el("label", { class: "ex-switch tm-compact", title: "Compact keeps Explore in the side panel. Turn it off for the full-screen view." },
    el("input", { type: "checkbox", role: "switch", "aria-label": "Compact view", checked: on,
      onchange: (ev) => { localStorage.setItem("maces.exploreFull", ev.target.checked ? "0" : "1"); go(); } }), el("span", { text: "Compact" }));
}
function drawCtrl() {
  const c = TERM.el.ctrl;
  const go = () => { EXP.shown = 40; TERM.rows = []; TERM.found = null; TERM.prev = new Map(); TERM.sort = null; TERM.el.wrap.textContent = ""; drawCtrl(); loadTerm(); };
  const views = predsOn() || perpsOn() || nftsOn() ? el("div", { class: "cf-tabs set-app-tabs ex-tabs", role: "tablist", "aria-label": "Market view" }, ...[["explore", "Tokens"], ...(perpsOn() ? [["perps", "Perps"]] : []), ...(predsOn() ? [["preds", "Predictions"]] : []), ...(nftsOn() ? [["nfts", "NFTs"]] : [])].map(([v, t]) => el("button", { type: "button", role: "tab", class: "cf-tab" + ((TERM.view || "explore") === v ? " on" : ""), "aria-selected": String((TERM.view || "explore") === v),
    onclick: () => { TERM.view = v; EXP.view = v; TERM.at = 0; go(); } }, t))) : "";
  const coins = TERM.view === "explore", foot2 = TERM.el.root.querySelector(".tm-foot2"), box = TERM.el.root.querySelector(".tm-search input"), small = compactSwitch(false, () => { EXP.view = TERM.view; closeTerminal(); openMarket(); });
  box.placeholder = coins ? "Search by name, ticker or contract" : TERM.view === "perps" ? "Search perps" : TERM.view === "nfts" ? "Search NFT collections" : "Search all of Polymarket"; box.setAttribute("aria-label", box.placeholder);
  TERM.el.root.querySelector(".tm-foot").hidden = !coins || !!TERM.q; foot2.hidden = coins; foot2.textContent = TERM.view === "perps" ? "Not financial advice. Prices from Hyperliquid." : TERM.view === "nfts" ? "The floor is the cheapest one for sale, not what every NFT is worth." : ptState() === "none" ? "Odds from Polymarket. Predictions here use no money." : "Prices from Polymarket. If you buy, you can lose what you put in.";
  if (!coins || TERM.q) { TERM.el.filterPanel.textContent = ""; TERM.el.bar.hidden = true; }
  if (TERM.view === "perps") return c.replaceChildren(views, perpTabs(go), perpSource(), small);
  if (TERM.view === "nfts") return c.replaceChildren(views, TERM.q ? "" : nfTabs(go), nfChains(go), nfSource(), small);
  if (TERM.view === "preds") return c.replaceChildren(views, ...(TERM.q ? [] : [predTabs(go), predTopics(go)]), predSource(), small);
  if (TERM.q) return c.replaceChildren(views, chainMenu(EXP.chain, (n) => { EXP.chain = n; go(); }), small);
  const timed = exploreTimed();
  c.replaceChildren(views,
    el("div", { class: "cf-tabs set-app-tabs ex-tabs", role: "radiogroup", "aria-label": "Show" }, ...EXPLORE_LIST_TABS.map(([t, label]) =>
      el("button", { type: "button", role: "radio", class: "cf-tab" + (EXP.tab === t ? " on" : ""), "aria-checked": String(EXP.tab === t), onclick: () => { EXP.tab = t; go(); } }, t === "watch" ? icon("star", 13) : "", label))),
    timed ? el("div", { class: "mk-tf ex-win", role: "group", "aria-label": "Time window" }, ...["5m", "1h", "6h", "24h"].map((w) =>
      el("button", { type: "button", class: exploreWindow() === w ? "on" : null, "aria-pressed": String(exploreWindow() === w), onclick: () => { setExploreWindow(w); go(); } }, w))) : "",
    chainMenu(EXP.chain, (n) => { EXP.chain = n; go(); }),
    small,
    exploreFilterControls(TERM.el.filterPanel, drawTerm));
}
function exploreSkeleton() {
  return el("div", { class: "explore-skeleton", role: "status" },
    el("span", { class: "muted small", text: "Loading…" }),
    ...Array.from({ length: 3 }, () => el("div", { "aria-hidden": "true" }, ...Array.from({ length: 3 }, () => el("span", { class: "pnl-wait" })))));
}
async function loadTerm() {
  if (!TERM.el) return;
  if (TERM.view === "nfts") return loadNftTable();
  if (TERM.view === "preds") return loadPredTable();
  if (TERM.view === "perps") return loadPerpTable();
  if (TERM.q) return loadFound();
  const terminal = TERM.el, key = exploreListUrl(), request = TERM.request = {};
  const current = () => TERM.el === terminal && TERM.request === request && key === exploreListUrl();
  if (!TERM.rows.length) terminal.wrap.replaceChildren(exploreSkeleton());
  try {
    const rows = await fetchExploreRows(key);
    if (!current()) return;
    TERM.rows = rows; TERM.at = Date.now(); TERM.failed = false;
  } catch (e) {
    if (!current()) return;
    TERM.failed = true; drawLive();
    if (!TERM.rows.length) terminal.wrap.replaceChildren(el("p", { class: "err tm-empty", text: errText(e) }), el("button", { type: "button", class: "btn small", text: "Try again", onclick: loadTerm }));
    return;
  }
  drawLive(); drawTerm();
}
function drawTerm() {
  if (!TERM.el) return;
  const rows = filterExploreRows(TERM.rows);
  if (TERM.sort) { const get = TERM_COLS.find((c) => c[0] === TERM.sort)[2]; rows.sort((a, b) => { const va = get(a), vb = get(b); if (va == null) return 1; if (vb == null) return -1; return (va < vb ? -1 : va > vb ? 1 : 0) * TERM.dir; }); }
  if (!rows.length) {
    TERM.el.wrap.replaceChildren(el("p", { class: "muted tm-empty", text: exploreEmptyText() }));
    return drawCmpBar();
  }
  const watched = new Set(watchList());
  const th = (k, label) => {
    const on = TERM.sort === k;
    return el("th", { scope: "col", class: "tm-" + k, "aria-sort": on ? (TERM.dir > 0 ? "ascending" : "descending") : null },
      el("button", { type: "button", class: "tm-sort" + (on ? " on" : ""), onclick: () => { if (TERM.sort === k) TERM.dir = -TERM.dir; else { TERM.sort = k; TERM.dir = k === "sym" ? 1 : -1; } drawTerm(); } },
        label, on ? icon(TERM.dir > 0 ? "tri-up" : "tri-down", 8) : ""));
  };
  const pc = (v) => (v == null ? el("span", { class: "muted", text: "—" }) : pctEl(v));
  const body = el("tbody", {}, ...rows.slice(0, EXP.shown).map((x, i) => {
    const was = TERM.prev.get(coinKey(x)); const now = num(x.priceUsd);
    const flash = was != null && now != null && now !== was ? (now > was ? " up" : " down") : "";
    const tag = exploreRiskBadge(x);
    const star = watched.has(coinKey(x));
    const picked = TERM.picks.has(coinKey(x));
    return el("tr", { class: picked ? "picked" : null },
      el("td", { class: "tm-lead" }, el("div", { class: "tm-lead-in" },
        el("input", { type: "checkbox", class: "tm-pick", checked: picked, title: "Compare", "aria-label": `Compare ${x.symbol || "token"}`,
          onchange: (ev) => { if (ev.target.checked) { if (TERM.picks.size >= 3) { ev.target.checked = false; return toast("Compare up to 3 coins"); } TERM.picks.set(coinKey(x), x); } else TERM.picks.delete(coinKey(x)); drawTerm(); } }),
        el("button", { type: "button", class: "tm-star" + (star ? " on" : ""), "aria-pressed": String(star), "aria-label": `${star ? "Remove" : "Add"} ${x.symbol || "token"} ${star ? "from" : "to"} your watchlist`,
          onclick: () => { toggleWatch(coinKey(x)); if (EXP.tab === "watch") loadTerm(); else drawTerm(); } }, icon("star", 15)),
        el("span", { class: "tm-n", text: String(i + 1) }),
        el("button", { type: "button", class: "tm-tok", "aria-haspopup": narrowTerm.matches ? "dialog" : null, onclick: () => (narrowTerm.matches ? termSheet(x) : openMarket(null, x.address, null, { explore: true, network: x.network })) }, tokenIcon(x),
          el("span", { class: "tm-tok-t" }, el("b", {}, x.symbol || "?"), el("span", { class: "muted small", text: x.chats ? chatTalk(x) + " · " + chatRank(x) : x.name || "" }), x.chats ? chatEarly(x, true) : "")))),
      el("td", { class: "tm-price" + flash }, x.priceUsd ? price(x.priceUsd) : "—"),
      el("td", { class: "tm-num" }, pc(x.ch5m)), el("td", { class: "tm-num" }, pc(x.ch1h)), el("td", { class: "tm-num" }, pc(x.ch6h)), el("td", { class: "tm-num" }, pc(x.ch24h)),
      el("td", { class: "tm-num" }, money(x.liquidityUsd)), el("td", { class: "tm-num" }, money(x.vol24hUsd)), el("td", { class: "tm-num" }, money(x.fdvUsd)),
      el("td", { class: "tm-num" }, x.buys24h != null ? `${compactN(x.buys24h)} / ${compactN(x.sells24h ?? 0)}` : "—"),
      el("td", { class: "tm-num muted" }, x.createdAt ? ago(x.createdAt).replace(" ago", "") : "—"),
      el("td", {}, tag),
      el("td", { class: "tm-acts" }, el("div", { class: "tm-acts-in" },
        el("button", { type: "button", class: "btn small primary ex-buy", "aria-label": `Buy ${x.symbol || "this token"}`, title: "Buy", onclick: () => buyCoin(x) }, icon("swap", 13), el("span", { class: "tm-buy-t", text: "Buy" })),
        el("button", { type: "button", class: "nt-tool", title: "Pin call", "aria-label": `Pin a call on ${x.symbol || "this token"}`, onclick: () => openMarket(null, x.address, "pin", { network: x.network }) }, icon("pin", 15)),
        el("button", { type: "button", class: "nt-tool", title: "Price alert", "aria-label": `Price alert for ${x.symbol || "this token"}`, onclick: () => openMarket(null, x.address, "alert", { network: x.network }) }, icon("bell", 15)),
        el("button", { type: "button", class: "nt-tool", title: "Copy contract", "aria-label": `Copy ${x.symbol || "token"} contract`, onclick: copyContract(x.address) }, icon("copy", 15)))));
  }));
  const table = el("table", { class: "tm-table" + (EXP.tab === "chats" ? " tm-chats" : "") },
    el("thead", {}, el("tr", {}, ...TERM_COLS.map(([k, label]) => th(k, label)), el("th", { scope: "col", text: "Risk" }), el("th", { scope: "col", class: "tm-acts-h", "aria-label": "Actions" }))), body);
  const scroll = TERM.el.wrap.querySelector(".tm-scroll")?.scrollLeft || 0;
  const box = el("div", { class: "tm-scroll" + (scroll > 8 ? " scrolled" : "") }, table);
  // Phones: once you swipe sideways, the name column lets go and scrolls away, so the numbers get the room.
  box.addEventListener("scroll", () => box.classList.toggle("scrolled", box.scrollLeft > 8), { passive: true });
  const loading = TERM.el.wrap.firstElementChild?.classList.contains("explore-skeleton");
  TERM.el.wrap.replaceChildren(missingNote(exploreListUrl()), box, moreRows(rows.length, drawTerm)); box.scrollLeft = scroll;
  if (loading) feedback(box, { opacity: [.5, 1] });
  TERM.prev = new Map(TERM.rows.map((x) => [coinKey(x), num(x.priceUsd)]));
  // Picked rows stay current with the newest numbers.
  for (const x of TERM.rows) if (TERM.picks.has(coinKey(x))) TERM.picks.set(coinKey(x), x);
  drawCmpBar();
}
// Phones: the row keeps one pinned Buy button; everything else lives in this sheet, so the numbers keep the screen.
const narrowTerm = matchMedia("(max-width: 760px)");
function termSheet(x) {
  TERM.el?.root.querySelector(".tm-sheet-wrap")?.remove();
  const sym = x.symbol || "this token";
  const close = () => { wrap.remove(); };
  const act = (ic, label, fn) => el("button", { type: "button", class: "tm-sheet-act", onclick: () => { close(); fn(); } }, icon(ic, 18), el("span", { text: label }));
  const starred = watchList().includes(coinKey(x)), picked = TERM.picks.has(coinKey(x));
  const sheet = el("div", { class: "tm-sheet", role: "dialog", "aria-modal": "true", "aria-label": `${sym} actions` },
    el("div", { class: "tm-sheet-head" }, tokenIcon(x), el("span", { class: "tm-tok-t" }, el("b", { text: x.symbol || "?" }), el("span", { class: "muted small", text: x.chats ? chatTalk(x) + " · " + chatRank(x) : x.name || "" })),
      el("span", { class: "tm-sheet-px" }, el("b", { text: x.priceUsd ? price(x.priceUsd) : "" }), x.ch24h != null ? el("span", { class: "small" }, pctEl(x.ch24h), " 24h") : "")),
    el("button", { type: "button", class: "btn primary tm-sheet-buy", onclick: () => { close(); buyCoin(x); } }, icon("swap", 16), `Buy ${sym}`),
    el("div", { class: "tm-sheet-grid" },
      act("chart", "Open", () => openMarket(null, x.address, null, { explore: true, network: x.network })),
      act("pin", "Pin call", () => openMarket(null, x.address, "pin", { network: x.network })), act("bell", "Alert", () => openMarket(null, x.address, "alert", { network: x.network })),
      act("copy", "Copy", () => navigator.clipboard?.writeText(x.address).then(() => toast("Contract copied"), () => toast("Couldn't copy"))),
      act("star", starred ? "Unwatch" : "Watch", () => { const on = toggleWatch(coinKey(x)); toast(on ? "Added to your watchlist" : "Removed from your watchlist"); if (EXP.tab === "watch") loadTerm(); else drawTerm(); }),
      act(picked ? "x" : "plus", picked ? "Uncompare" : "Compare", () => {
        if (picked) TERM.picks.delete(coinKey(x)); else if (TERM.picks.size >= 3) return toast("Compare up to 3 coins"); else TERM.picks.set(coinKey(x), x);
        drawTerm(); })));
  const wrap = el("div", { class: "tm-sheet-wrap", onclick: (ev) => { if (ev.target === wrap) close(); } }, sheet);
  wrap.addEventListener("keydown", (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); close(); } });
  TERM.el.root.append(wrap); sheet.querySelector(".tm-sheet-buy").focus();
}
function compactN(n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e4 ? (n / 1e3).toFixed(1) + "k" : String(n); }
function drawCmpBar() {
  const bar = TERM.el.bar; const n = TERM.picks.size;
  bar.hidden = !n;
  bar.replaceChildren(el("span", { class: "tm-cmp-names" }, ...[...TERM.picks.values()].map((x, i) => el("span", { class: "tm-chip" }, el("i", { class: "tm-sw c" + (i + 1) }), x.symbol || "?"))),
    el("button", { type: "button", class: "link small", onclick: () => { TERM.picks.clear(); drawTerm(); } }, "Clear"),
    el("button", { type: "button", class: "btn small primary", disabled: n < 2, onclick: openCompare }, n < 2 ? "Pick one more to compare" : `Compare ${n}`));
}
// Compare: % change from the start of the range for each coin (one shared axis), plus key numbers side by side.
async function openCompare() {
  TERM.el.root.querySelector(".tc")?.remove();
  const picks = [...TERM.picks.values()];
  const details = new Map(picks.map(x => [coinKey(x),
    api("GET", tokenUrl(x)).then(r => r.token).catch(() => null)]));
  let frame = "1d";
  const chart = el("div", { class: "tc-chart", role: "img" });
  const frames = el("div", { class: "mk-tf", role: "group", "aria-label": "Range" });
  const drawFrames = () => frames.replaceChildren(...[["1d", "1D"], ["1w", "1W"]].map(([f, l]) => el("button", { type: "button", class: frame === f ? "on" : null, "aria-pressed": String(frame === f), onclick: () => { frame = f; drawFrames(); load(); } }, l)));
  drawFrames();
  const stat = (label, f) => el("tr", {}, el("th", { scope: "row", text: label }), ...picks.map((x) => el("td", {}, f(x))));
  const riskStat = (label, id, format) => stat(label, x => {
    const value = el("button", { type: "button", class: "link", text: "…", onclick: () => openMarket(null, x.address, null, { network: x.network }) });
    details.get(coinKey(x)).then(t => {
      const check = t?.risk?.checks?.find(c => c.id === id);
      value.textContent = check ? format(check) : "Unknown";
      value.title = check?.reason || "Check unavailable";
      if (check && ["caution","danger"].includes(check.level)) value.classList.add("lvl-" + check.level);
    });
    return value;
  });
  const table = el("table", { class: "tc-table" },
    el("thead", {}, el("tr", {}, el("th", {}), ...picks.map((x, i) => el("th", { scope: "col" }, el("i", { class: "tm-sw c" + (i + 1) }), x.symbol || "?")))),
    el("tbody", {}, stat("Price", (x) => (x.priceUsd ? price(x.priceUsd) : "—")), stat("1h", (x) => (x.ch1h == null ? "—" : pctEl(x.ch1h))), stat("24h", (x) => (x.ch24h == null ? "—" : pctEl(x.ch24h))),
      stat("Liquidity", (x) => money(x.liquidityUsd)), stat("Vol 24h", (x) => money(x.vol24hUsd)), stat("FDV", (x) => money(x.fdvUsd)),
      stat("Buys / sells 24h", (x) => (x.buys24h != null ? `${compactN(x.buys24h)} / ${compactN(x.sells24h ?? 0)}` : "—")), stat("Pool age", (x) => (x.createdAt ? ago(x.createdAt).replace(" ago", "") : "—")),
      riskStat("Sell check", "honeypot", c => c.level === "ok" ? "No flag" : c.level === "not_checked" ? "Unverified" : LEVEL[c.level]),
      riskStat("Top 10", "top10_holders", c => c.reason.match(/[\d.]+%/)?.[0] || "Unknown"),
      stat("Coin age", (x) => {
        const value = el("span", { text: "…" });
        details.get(coinKey(x)).then(t => { value.textContent = coinAge(t); });
        return value;
      }),
      stat("", (x) => el("button", { type: "button", class: "btn small primary ex-buy", onclick: () => (canSwapOn(x) ? buyCoin(x) : shareCoin(x)) }, icon(canSwapOn(x) ? "swap" : "share", 13), canSwapOn(x) ? "Buy" : "Share"))));
  const panel = el("section", { class: "tc", "aria-label": "Compare coins" },
    el("div", { class: "tc-top" }, el("h3", { text: "Compare" }), frames, el("button", { type: "button", class: "x-close", "aria-label": "Close compare", onclick: () => panel.remove() }, icon("x", 16))),
    chart, el("div", { class: "tc-tablewrap" }, table), el("p", { class: "muted small", text: "Lines show each coin's % change from the start of the range, so very different prices share one scale. " + credit + "." }));
  TERM.el.root.append(panel);
  async function load() {
    chart.replaceChildren(el("p", { class: "muted small", text: "Loading charts…" }));
    const series = await Promise.all(picks.map(async (x) => {
      try {
        let pool = x.pool;
        if (!pool) pool = (await details.get(coinKey(x)))?.chartPool;
        if (!pool) return null;
        const cs = (await api("GET", tokenUrl(x, "/candles", `pool=${pool}&frame=${frame}`))).candles || [];
        const base = cs.find((c) => c.c > 0)?.c;
        return base ? cs.filter((c) => c.c > 0).map((c) => ({ t: c.t, v: (c.c / base - 1) * 100 })) : null;
      } catch { return null; }
    }));
    if (!panel.isConnected) return;
    drawCompareChart(chart, picks, series);
  }
  load();
}
function drawCompareChart(box, picks, series) {
  const ok = series.map((s, i) => ({ s, i })).filter((x) => x.s && x.s.length > 1);
  if (!ok.length) return box.replaceChildren(el("p", { class: "muted small", text: "No chart data for these coins yet." }));
  // Drawn at the box's real width so text stays a readable size on phones.
  const W = Math.max(300, Math.round(box.clientWidth || 640)), H = W < 500 ? 190 : 230, L = 40, R = 92, T = 10, B = 12;
  const ts = ok.flatMap((x) => x.s.map((p) => p.t)), vs = ok.flatMap((x) => x.s.map((p) => p.v));
  const t0 = Math.min(...ts), t1 = Math.max(...ts); let v0 = Math.min(0, ...vs), v1 = Math.max(0, ...vs); if (v1 - v0 < 1) { v0 -= 0.5; v1 += 0.5; }
  const X = (t) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L - R), Y = (v) => T + (1 - (v - v0) / (v1 - v0)) * (H - T - B);
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "tc-svg", "aria-hidden": "true" });
  const step = niceStep((v1 - v0) / 4);
  for (let g = Math.ceil(v0 / step) * step; g <= v1 + 1e-9; g += step) {
    svg.append(svgEl("line", { x1: L, x2: W - R, y1: Y(g), y2: Y(g), class: Math.abs(g) < 1e-9 ? "tc-zero" : "tc-grid" }));
    const lab = svgEl("text", { x: L - 6, y: Y(g) + 4, class: "tc-ax", "text-anchor": "end" }); lab.textContent = `${g > 0 ? "+" : ""}${+g.toFixed(Math.abs(step) < 1 ? 1 : 0)}%`; svg.append(lab);
  }
  const ends = [];
  for (const { s, i } of ok) {
    svg.append(svgEl("path", { d: s.map((p, k) => `${k ? "L" : "M"}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(""), class: "tc-line c" + (i + 1) }));
    const last = s[s.length - 1]; ends.push({ i, y: Y(last.v), v: last.v });
  }
  // Direct labels at the line ends, nudged apart so they never overlap.
  ends.sort((a, b) => a.y - b.y); for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
  for (const e of ends) { const t = svgEl("text", { x: W - R + 6, y: e.y + 4, class: "tc-end" }); t.textContent = `${picks[e.i].symbol || "?"} ${e.v > 0 ? "+" : ""}${e.v.toFixed(1)}%`; svg.append(t); }
  // Hover: a crosshair and every coin's value at that time.
  const cross = svgEl("line", { y1: T, y2: H - B, class: "tc-cross", visibility: "hidden" }); svg.append(cross);
  const tip = el("div", { class: "tc-tip", hidden: true });
  const legend = el("div", { class: "tc-legend" }, ...picks.map((x, i) => el("span", {}, el("i", { class: "tm-sw c" + (i + 1) }), x.symbol || "?", series[i] ? "" : el("span", { class: "muted", text: " (no chart)" }))));
  const hit = el("div", { class: "tc-hit" });
  const move = (ev) => {
    const r = svg.getBoundingClientRect(); const px = ((ev.clientX - r.left) / r.width) * W;
    if (px < L || px > W - R) { cross.setAttribute("visibility", "hidden"); tip.hidden = true; return; }
    const t = t0 + ((px - L) / (W - L - R)) * (t1 - t0);
    cross.setAttribute("x1", px); cross.setAttribute("x2", px); cross.setAttribute("visibility", "visible");
    const near = (s) => s.reduce((a, p) => (Math.abs(p.t - t) < Math.abs(a.t - t) ? p : a), s[0]);
    tip.replaceChildren(el("b", { text: new Date((t > 1e12 ? t : t * 1000)).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) }),
      ...ok.map(({ s, i }) => { const p = near(s); return el("span", {}, el("i", { class: "tm-sw c" + (i + 1) }), `${picks[i].symbol || "?"} `, el("b", { text: `${p.v > 0 ? "+" : ""}${p.v.toFixed(2)}%` })); }));
    tip.hidden = false; tip.style.left = Math.min(r.width - 150, Math.max(0, ev.clientX - r.left + 12)) + "px";
  };
  hit.addEventListener("pointermove", move); hit.addEventListener("pointerdown", move);
  hit.addEventListener("pointerleave", () => { cross.setAttribute("visibility", "hidden"); tip.hidden = true; });
  box.setAttribute("aria-label", "Percent change: " + ends.map((e) => `${picks[e.i].symbol} ${e.v.toFixed(1)}%`).join(", "));
  box.replaceChildren(legend, el("div", { class: "tc-plot" }, svg, hit, tip));
}
function niceStep(x) { const p = Math.pow(10, Math.floor(Math.log10(Math.max(x, 1e-6)))); const m = x / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }
// Jupiter's routers by their API names; anything new shows as Jupiter returns it.
function routerName(r) { const k = String(r || "").toLowerCase(); return k === "iris" || k === "metis" ? "Jupiter" : k === "jupiterz" ? "JupiterZ market makers" : k === "dflow" ? "DFlow" : k === "okx" ? "OKX" : r ? String(r) : "Jupiter"; }
function routeText(q) { return q?.route?.length ? q.route.join(" + ") : routerName(q?.router); }
// Explore state, kept while the app is open: view, tab, window, and a 30 s copy per list.
const EXPLORE_LIST_TABS = [["trending", "Trending"], ["chats", "Your chats"], ["new", "New"], ["gainers", "Gainers"], ["volume", "Volume"], ["watch", "Watchlist"]];
const defaultExploreFilters = () => ({ search: "", liquidity: "", age: "", volume: "", hideFlagged: false });
const EXP = { shown: 40, chain: "", view: "explore", tab: "trending", w: "1h", cw: "24h", cache: {}, filters: defaultExploreFilters(), filtersOpen: false };
// Long lists grow as you reach their end, so they open fast.
function moreRows(total, draw) {
  if (total <= EXP.shown) return "";
  const go = () => { EXP.shown += 40; draw(); };
  const b = el("button", { type: "button", class: "link small ex-more", onclick: go }, `Show more (${total - EXP.shown} left)`);
  const seen = new IntersectionObserver((es) => { if (!b.isConnected) return seen.disconnect(); if (es.some((e) => e.isIntersecting)) { seen.disconnect(); go(); } }, { rootMargin: "300px" });
  setTimeout(() => seen.observe(b), 0);
  return b;
}
const exploreTimed = () => EXP.tab === "trending" || EXP.tab === "gainers" || EXP.tab === "chats";
// Your chats keep their own window: an hour is plenty for the market and too short for most chats.
const exploreWindow = () => EXP.tab === "chats" ? EXP.cw : exploreTimed() ? EXP.w : "24h";
const setExploreWindow = (w) => { if (EXP.tab === "chats") EXP.cw = w; else EXP.w = w; };
const chatTalk = (x) => `${nOf(x.chats, "chat")} · ${nOf(x.mentions, "mention")}`;
const chatRank = (x) => (x.rank ? `#${x.rank} trending` : x.rankKnown ? "Not trending" : "Trending not known");
const chatEarly = (x, brief) => (x.earlyHours ? el("span", { class: "so-tag", title: "Your chats had it first: the time between the first post there and the first time Maces saw it trending" }, icon("clock", 12), brief ? `${x.earlyHours}h early` : `Your chats were ${x.earlyHours}h early`) : "");
const exploreFilterCount = () => Object.values(EXP.filters).filter(Boolean).length;
const showIn = (n) => (EXP.chain ? EXP.chain === n : !mc.on ? n === "solana" : enabledChain(n));
function exploreListUrl() {
  if (EXP.tab === "chats") return "/api/market/chats?w=" + EXP.cw + askChains();
  if (EXP.tab !== "watch") return "/api/market/explore?tab=" + EXP.tab + "&w=" + exploreWindow() + askChains();
  const addresses = watchList().filter((a) => showIn(a.includes(":") ? a.split(":")[0] : "solana"));
  return addresses.length ? "/api/market/watch?explore=1&a=" + addresses.join(",") : "";
}
async function fetchExploreRows(url) {
  if (!url) return [];
  const r = await api("GET", url), rows = r.rows || [];
  (EXP.gaps ||= {})[url] = r.missing || [];
  return rows;
}
// A chain whose list is still loading is named, so its coins don't just seem to be gone.
function missingNote(url) {
  const gone = (EXP.gaps?.[url] || []).map((n) => networks[n] || n);
  return gone.length ? el("p", { class: "muted small", role: "status", text: `${gone.join(", ")} still loading. It fills in by itself.` }) : "";
}
function exploreNumber(value) {
  if (value == null || String(value).trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function filterExploreRows(rows, now = Date.now()) {
  const { search, liquidity, age, volume, hideFlagged } = EXP.filters;
  const q = search.toLowerCase();
  const minimum = (value, limit) => {
    if (limit === "") return true;
    const actual = exploreNumber(value);
    return actual != null && actual >= Number(limit);
  };
  return rows.filter((row) => {
    const hours = (now - Date.parse(row.createdAt)) / 3_600_000;
    const matchesSearch = !q || row.symbol?.toLowerCase().includes(q) || row.name?.toLowerCase().includes(q) || row.address === (/^0x/i.test(search) ? q : search);
    const windowVolume = exploreWindow() === "24h" || EXP.tab === "chats" ? row.vol24hUsd : row.volumeUsd;
    return matchesSearch && minimum(row.liquidityUsd, liquidity) && minimum(hours, age) && minimum(windowVolume, volume)
      && !(hideFlagged && row.riskLevel === "danger");
  });
}
function exploreEmptyText() {
  if (exploreFilterCount()) return "No tokens match your filters.";
  if (EXP.tab === "chats") return `Nobody in your chats talked about a coin in the last ${{ "5m": "5 minutes", "1h": "hour", "6h": "6 hours", "24h": "24 hours" }[EXP.cw]}. A coin counts once its contract or a call has been posted in the chat.`;
  return EXP.tab === "watch" ? "Star tokens in full-screen Explore to see them here." : "Nothing here right now.";
}
function exploreRiskBadge(row) {
  if (row.riskLevel === "danger") return badge("danger", row.riskReason || "Flagged");
  if (row.riskLevel === "caution") return badge("caution", row.riskReason || "Caution");
  return row.riskChecked && row.riskLevel === "ok" ? "" : badge("not_checked", "Not checked");
}
function exploreFilterControls(panel, onChange) {
  const inputs = {};
  const label = (key, text, type) => {
    const field = el("input", { class: "field small", type, value: EXP.filters[key],
      inputmode: type === "number" ? "decimal" : "search", min: type === "number" ? 0 : null, step: type === "number" ? "any" : null,
      placeholder: key === "search" ? "Name, ticker or contract" : "Any",
      oninput: () => {
        EXP.filters[key] = type === "search" ? field.value.trim() : exploreNumber(field.value) == null ? "" : field.value;
        update();
      } });
    inputs[key] = field;
    return el("label", { class: "ex-filter-field" }, el("span", { text }), field);
  };
  const hide = el("input", { type: "checkbox", checked: EXP.filters.hideFlagged, onchange: () => {
    EXP.filters.hideFlagged = hide.checked; update();
  } });
  const setOpen = (open) => {
    EXP.filtersOpen = open;
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  };
  const countLabel = el("span", { class: "ex-filter-count", hidden: true });
  const toggle = el("button", { type: "button", class: "btn small ex-filter-toggle", "aria-controls": panel.id,
    onclick: () => setOpen(panel.hidden) }, icon("filter", 14), "Filters", countLabel);
  const reset = el("button", { type: "button", class: "link small", onclick: () => {
    EXP.filters = defaultExploreFilters();
    for (const [key, field] of Object.entries(inputs)) field.value = EXP.filters[key];
    hide.checked = false;
    toggle.focus();
    update();
  } }, "Reset filters");
  const update = (draw = true) => {
    const count = exploreFilterCount();
    countLabel.textContent = String(count);
    countLabel.hidden = !count;
    reset.hidden = !count;
    if (draw) onChange();
  };
  panel.classList.add("ex-filter-panel");
  panel.replaceChildren(
    el("h3", { text: "Market activity" }),
    el("div", { class: "ex-filter-grid" }, label("liquidity", "Minimum liquidity (USD)", "number"),
      label("age", "Pool age (min. hours)", "number"), label("volume", "Minimum " + (EXP.tab === "chats" ? "24h" : exploreWindow()) + " volume (USD)", "number")),
    el("h3", { text: "Risk" }),
    el("label", { class: "ex-filter-risk" }, hide, "Hide flagged"),
    el("p", { class: "muted small ex-filter-note", text: "Hides tokens with a red risk check. Tokens marked Not checked stay visible and may still be risky." }),
    label("search", "Filter by name or ticker", "search"),
    el("p", { class: "muted small ex-filter-note", text: "Filters apply to the loaded results." }));
  setOpen(EXP.filtersOpen);
  update(false);
  return el("div", { class: "ex-filter-actions" }, toggle, reset);
}
async function openMarket(query, address, focus, { explore = false, network = null, preds = false } = {}) {
  if (preds) EXP.view = "preds";
  if (network === PERP && address) return openPerp(address);
  const body = openDrawer(); $("drawer").classList.add("market");
  if (wide.matches && !TERM.open) dockDrawer();
  const trading = !address && focus === "trade", pinning = !address && focus === "pin", narrowed = () => focus && !(pinning && focus === "pin");
  const spotChains = ["solana", ...EVM_CHAINS].filter(n => enabledChain(n) && canSwapOn({network:n}));
  const tabs = [["spot","Spot"], ...(enabledChain("solana") ? [["lev","Leverage"]] : []), ...(predsOn() ? [["pred","Predictions"]] : [])];
  let tab = "spot", levOn = "phx", activeChain = spotChains[0], searchChain = "";
  const spot = () => (trading && tab === "spot") || focus === "swap";
  const input = el("input", { type: "search", value: query || "", placeholder: narrowed() || !(perpsOn() || predsOn() || nftsOn()) ? "Search by name, ticker or contract" : nftsOn() ? "Search coins, NFTs and more" : `Search coins${perpsOn() ? predsOn() ? ", perps" : " and perps" : ""}${predsOn() ? " and predictions" : ""}`, autocomplete: "off", "aria-label": "Search Market" });
  const results = el("div", { class: "mk-results" }); const detail = el("div", { class: "mk-body" });
  body.append(el("header", { class: "mk-head" },
    el("div", { class: "mk-title" }, el("h2", { text: !address && focus === "swap" ? "Swap" : !address && focus === "alert" ? "Add coins" : !address && focus === "trade" ? "Trade" : pinning ? "Pin a call" : "Market" }), el("button", { class: "mk-close mk-away", "aria-label": "Close", title: "Close", onclick: closeDrawer }, icon("chev", 22))),
    el("label", { class: "mk-search" }, icon("search", 17), input,
      el("button", { type: "button", class: "mk-clear", "aria-label": "Clear search", hidden: !query, onclick: () => {
        input.value = "";
        input.dispatchEvent(new Event("input"));
        input.focus();
      } }, icon("x", 16)))), results, detail);
  const searchBox = input.parentElement;
  if (trading && tabs.length > 1) searchBox.before(cpSeg("Trade", tabs, tab, v => {
    if(tab===v)return;
    tab=v; clearTimeout(t); input.value=""; body.querySelector(".mk-clear").hidden=true;
    detail.replaceChildren(); results.replaceChildren(); drawerToken=null; quick();
  }));
  let t = null, asked = 0, found = "";
  const quick = () => {
    asked++;
    if (address || detail.childElementCount) return;
    if(trading){
      searchBox.hidden=tab==="lev";
      input.placeholder=tab==="pred"?"Search prediction markets":"Search by name, ticker or contract";
      if(tab==="lev"){
        const pane=el("div",{},cpNote("Loading markets…"));
        if(perpsOn())results.append(cpSeg("Where to trade",[["phx","Solana"],["hl","Hyperliquid"]],levOn,v=>{levOn=v;results.replaceChildren();quick()}));
        if(perpsOn()&&levOn==="hl"){
          results.append(cpNote("Live prices, calls and alerts for every Hyperliquid market. Trade opens on Phoenix when the coin is there too. The arrow opens Hyperliquid itself."),pane);
          pane.replaceChildren(); return drawPerpList(pane);
        }
        results.append(el("div",{class:"trade-venue"},chainLogo("solana"),"Phoenix · paid in USDC on Solana"),pane);
        return phxMarkets().then(markets=>{
          if(!pane.isConnected)return;
          const f=phxForm(markets.some(m=>m.symbol==="SOL")?"SOL":null,ovAll()?null:S.convos.find(c=>c.id===S.convoId),null);
          f.form.hidden=false; f.form.classList.add("ps-solo");
          pane.replaceChildren(f.form);
        });
      }
      if(tab==="pred"){
        const pane=el("div",{class:"pt-pane"});
        results.append(cpNote("Free picks use your Maces account. Buying shares requires a wallet sign-in to Polymarket."),pane);
        if(ptState()==="none")return drawPredList(pane);
        return drawPtTab(pane,()=>openMarket("",null,null,{preds:true}));
      }
    }
    if(spot()){
      if(!activeChain)return results.append(cpNote("Swaps are unavailable on your enabled networks."));
      const formBox=el("div",{class:"sw-any"}), mine=el("div",{class:"ps-mine",role:"listbox","aria-label":"Your coins"});
      let form;
      const swapOn=n=>{
        if(!spotChains.includes(n))return;
        activeChain=n;
        form=n==="solana"?swapForm(null,ovAll()?null:S.convos.find(c=>c.id===S.convoId)):evmSwapForm(null,n);
        form.form.hidden=false;form.form.classList.add("ps-solo");
        const row=el("div",{class:"sw-chains",role:"radiogroup","aria-label":"Swap on"},...spotChains.map(c=>
          el("button",{type:"button",role:"radio",class:"sw-chain"+(c===n?" on":""),"aria-checked":String(c===n),onclick:()=>{if(c!==activeChain)swapOn(c)}},chainLogo(c),c==="bsc"?"BNB":networks[c])));
        formBox.replaceChildren(row,form.form);
      };
      swapOn(activeChain);
      results.append(el("div",{class:"mk-quick"},formBox,el("h3",{text:"Your coins"}),mine));
      allCoins().then(cs=>{
        const coins=cs.filter(x=>spotChains.includes(x.network||"solana"));
        if(!coins.length)return mine.append(cpNote("Search above to find a coin."));
        mine.replaceChildren(...coins.slice(0,8).map(x=>coinRow(x,c=>{
          const n=c.network||"solana"; if(activeChain!==n)swapOn(n);
          form.setPay(c); form.form.scrollIntoView({block:"nearest",behavior:"smooth"});
        })));
      });
      return;
    }
    const pick = (label, a) => el("button", { type: "button", class: "mk-chip", onclick: () => { input.value = label; body.querySelector(".mk-clear").hidden = false; showToken(detail, a, focus); } }, label);
    const called = [...new Map(S.calls.map((c) => [c.token.address, c.token.symbol])).entries()].slice(0, 6);
    // Leverage on Phoenix: a few big markets up front, all of them one tap away.
    const openPhx = (sym) => { results.textContent = ""; const f = phxForm(sym, null, null); f.form.hidden = false; f.form.classList.add("ps-solo"); detail.replaceChildren(f.form); };
    const lev = el("div", { class: "lv-picks" }, ...PHX_TOP.map((sym) => el("button", { type: "button", class: "lv-pick", "data-a": sym, onclick: () => openPhx(sym) },
      el("b", { text: sym }), el("span", { class: "lv-p", text: "…" }), el("span", { class: "lv-c" }))));
    phxMarkets().then((ms) => {
      for (const b of lev.querySelectorAll(".lv-pick")) {
        const m = ms.find((x) => x.symbol === b.dataset.a);
        if (!m) { b.remove(); continue; }
        b.querySelector("b").replaceChildren(phxIcon(m), m.symbol);
        b.querySelector(".lv-p").textContent = price(m.price);
        b.querySelector(".lv-c").replaceChildren(m.change24hPct == null ? "" : pctEl(m.change24hPct));
      }
      allBtn.lastChild.textContent = ms.length ? `All ${ms.length} markets` : "All markets";
      if (!ms.length) lev.querySelectorAll(".lv-p").forEach((x) => { x.textContent = "Long or short"; });
    });
    const allBtn = el("button", { type: "button", class: "link small lv-all", onclick: () => openPhx(null) }, icon("search", 13), el("span", { text: "All markets" }));
    const levSec = [el("div", { class: "lv-h" }, el("h3", { text: "Trade with leverage" }), el("span", { class: "muted small", text: "Phoenix · crypto, stocks, gold" })), lev, allBtn];
    const open = (x) => { input.value = x.symbol || short(x.address); body.querySelector(".mk-clear").hidden = false; results.textContent = ""; showToken(detail, x.address, focus); };
    const mine = el("div", { class: "ps-mine", role: "listbox", "aria-label": "Your coins" });
    const mineSec = [el("h3", { text: "Your coins" }), mine];
    myCoins().then((cs) => {
      if (!cs.length) { mine.replaceChildren(el("p", { class: "muted small", text: "No coins in your wallet yet. Search any coin above." })); return; }
      mine.replaceChildren(...cs.slice(0, 8).map((x) => coinRow(x, open)));
    });
    const popular = MAJOR_PICKS.filter(([, a]) => a !== SOL_MINT && a !== USDC_MINT).map(([sym, a]) => ({ address: a, symbol: sym }));
    const shortcuts = (el("div", { class: "mk-quick" }, ...mineSec, ...levSec,
      called.length ? el("h3", { text: "Called in this chat" }) : "",
      called.length ? el("div", { class: "mk-chips" }, ...called.map(([a, sym]) => pick(sym || short(a), a))) : "",
      el("h3", { text: "Popular" }),
      el("div", { class: "mk-chips ps-pop" }, ...popular.map((x) => el("button", { type: "button", class: "mk-chip", onclick: () => open(x) }, tokenIcon(x), x.symbol)))));
    if (narrowed()) return results.append(shortcuts);
    const pane = el("div", { class: "ex-pane" });
    const viewBtn = (v, label) => el("button", { type: "button", role: "tab", class: "cf-tab" + (EXP.view === v ? " on" : ""), "aria-selected": String(EXP.view === v),
      onclick: () => { EXP.view = v; results.textContent = ""; quick(); } }, label);
    results.append(el("div", { class: "cf-tabs set-app-tabs ex-views", role: "tablist", "aria-label": "Market view" }, viewBtn("explore", "Tokens"), perpsOn() ? viewBtn("perps", "Perps") : "", predsOn() ? viewBtn("preds", "Predictions") : "", nftsOn() ? viewBtn("nfts", "NFTs") : "", viewBtn("mine", "Shortcuts")), pane);
    if (EXP.view === "mine") pane.append(shortcuts); else if (EXP.view === "perps" && perpsOn()) drawPerpList(pane); else if (EXP.view === "preds" && predsOn()) drawPredList(pane); else if (EXP.view === "nfts" && nftsOn()) drawNftList(pane); else drawExplore(pane);
  };
  // Explore: trending, new, gainers or volume. Every row can be bought,
  // pinned or alerted in one tap; tapping the row opens the full token page with every risk check.
  const openFrom = (x, f) => {
    results.replaceChildren(el("button", { type: "button", class: "link small ex-back", onclick: () => { detail.textContent = ""; drawerToken = null; input.value = ""; body.querySelector(".mk-clear").hidden = true; results.textContent = ""; quick(); } }, "Back to Explore"));
    input.value = x.symbol || short(x.address); body.querySelector(".mk-clear").hidden = false; showToken(detail, x.address, f, { explore: !f, network: x.network });
  };
  const drawExplore = async (pane) => {
    const redraw = () => { EXP.shown = 40; pane.textContent = ""; drawExplore(pane); };
    const tabEl = el("div", { class: "cf-tabs set-app-tabs ex-tabs", role: "radiogroup", "aria-label": "Show" }, ...EXPLORE_LIST_TABS.map(([t, label]) =>
      el("button", { type: "button", role: "radio", class: "cf-tab" + (EXP.tab === t ? " on" : ""), "aria-checked": String(EXP.tab === t), onclick: () => { EXP.tab = t; redraw(); } }, label)));
    const timed = exploreTimed();
    const winEl = timed ? el("div", { class: "mk-tf ex-win", role: "group", "aria-label": "Time window" }, ...["5m", "1h", "6h", "24h"].map((w) =>
      el("button", { type: "button", class: exploreWindow() === w ? "on" : null, "aria-pressed": String(exploreWindow() === w), onclick: () => { setExploreWindow(w); redraw(); } }, w))) : "";
    const list = el("div", { class: "ex-list", role: "list", "aria-live": "polite" }, exploreSkeleton());
    const full = compactSwitch(true, () => { closeDrawer(); openTerminal(); });
    const panel = el("div", { id: "compact-explore-filters" });
    let rows;
    const win = exploreWindow();
    const drawRows = () => {
      if (!rows) return;
      const visible = filterExploreRows(rows);
      if (!visible.length) return list.replaceChildren(el("p", { class: "muted", text: exploreEmptyText() }));
      list.replaceChildren(...visible.slice(0, EXP.shown).map((x) => {
        const tag = exploreRiskBadge(x);
        return el("div", { class: "ex-row", role: "listitem" },
          el("button", { type: "button", class: "ex-main", "aria-label": `Open ${x.symbol || "token"}`, onclick: () => openFrom(x, pinning ? "pin" : null) },
            tokenIcon(x),
            el("span", { class: "grow" }, el("span", { class: "ex-id" }, el("b", { class: "mk-res-t" }, x.symbol || "?"), x.name && x.name !== x.symbol ? el("span", { class: "muted small ex-name", text: x.name }) : ""),
              x.chats ? el("span", { class: "small muted ex-figs" }, el("span", { text: chatTalk(x) }), el("span", { text: chatRank(x), title: x.rank ? `On ${networks[x.network || "solana"]}'s trending list` : null }), chatEarly(x)) : el("span", { class: "small muted ex-figs" }, el("span", { text: x.createdAt ? ago(x.createdAt).replace(" ago", " old") : "" }), el("span", { text: `Liq ${money(x.liquidityUsd)}` }),
                el("span", { text: `Vol ${money(x.volumeUsd)}` }), x.buys != null ? el("span", { text: `${x.buys}/${x.sells ?? 0} buys/sells` }) : "")),
            el("span", { class: "ex-side" }, el("b", { text: x.priceUsd ? price(x.priceUsd) : "" }), x.changePct != null ? el("span", { class: "small" }, pctEl(x.changePct), " " + win) : "", tag)),
          el("span", { class: "ex-acts" },
            pinning ? el("button", { type: "button", class: "btn small primary ex-buy", onclick: () => openFrom(x, "pin") }, icon("pin", 14), "Pin")
              : el("button", { type: "button", class: "btn small primary ex-buy", onclick: () => openFrom(x, "swap") }, icon("swap", 14), "Buy"),
            pinning ? "" : el("button", { type: "button", class: "nt-tool", "aria-label": `Pin a call on ${x.symbol || "this token"}`, title: "Pin call", onclick: () => openFrom(x, "pin") }, icon("pin", 15)),
            el("button", { type: "button", class: "nt-tool", "aria-label": `Price alert for ${x.symbol || "this token"}`, title: "Price alert", onclick: () => openFrom(x, "alert") }, icon("bell", 15)),
            el("button", { type: "button", class: "nt-tool", "aria-label": `Copy ${x.symbol || "token"} contract`, title: "Copy contract", onclick: copyContract(x.address) }, icon("copy", 15))));
      }), moreRows(visible.length, drawRows), missingNote(exploreListUrl()), el("p", { class: "drawer-foot", text: "Not financial advice. " + credit + "." }));
    };
    const filters = exploreFilterControls(panel, drawRows);
    pane.append(tabEl, el("div", { class: "ex-bar" }, winEl, chainMenu(EXP.chain, (n) => { EXP.chain = n; redraw(); }), filters, phone.matches ? "" : full), panel, list);
    if (phone.matches) panel.append(full);
    const key = exploreListUrl();
    const current = () => list.isConnected && !$("drawer").hidden && exploreListUrl() === key;
    const fetchRows = async () => {
      const fresh = await fetchExploreRows(key);
      EXP.cache[key] = { at: Date.now(), rows: fresh };
      return fresh;
    };
    try {
      const saved = EXP.cache[key];
      rows = saved && Date.now() - saved.at < 30_000 ? saved.rows : await fetchRows();
    } catch (e) {
      if (current()) list.replaceChildren(el("p", { class: "err", text: errText(e) }), el("button", { type: "button", class: "btn small", text: "Try again", onclick: redraw }));
      return;
    }
    if (!current()) return;
    drawRows();
    if (list.querySelector(".ex-row")) feedback(list, { opacity: [.5, 1] });
    clearTimeout(EXP.live);
    const refresh = async () => {
      if (!current()) return;
      if (document.visibilityState === "visible") {
        try { rows = await fetchRows(); } catch { /* keep the old rows */ }
        if (!current()) return;
        drawRows();
      }
      EXP.live = setTimeout(refresh, 30_000);
    };
    EXP.live = setTimeout(refresh, 30_000);
  };
  // Market and spot search use enabled chains. Leverage uses the Phoenix market picker.
  const run = async (q) => {
    const mine = ++asked, wide = mc.on && (!narrowed() || spot());
    // A new search always starts clean: the last coin never stays under the results.
    detail.replaceChildren(); drawerToken = null; address = null;
    results.textContent = "";
    if (q.length < 2) return quick();
    $("drawer").scrollTop = 0;
    results.append(el("p", { class: "muted small", text: "Searching…" }));
    const top = (t) => el("div", { class: "mk-found" }, el("p", { class: "caps muted", text: t }), wide && !(trading&&tab==="pred") ? chainMenu(spot()?searchChain:EXP.chain, (n) => { if(spot())searchChain=n;else EXP.chain=n; run(q); }) : "");
    try {
      if(trading&&tab==="pred"){
        const {markets}=await api("GET","/api/predictions/search?q="+encodeURIComponent(q.slice(0,80)));
        if(mine===asked)results.replaceChildren(top(markets.length?"Predictions":"No matching predictions"),...markets.map(m=>predItem(m)));
        return;
      }
      const isAddress = /^(0x[a-f0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/i.test(q), mixed = !narrowed() && !isAddress, words = encodeURIComponent(q.slice(0, 80));
      // Each kind fills its own part when it arrives, so a slow one never holds up the others. Predictions come last,
      // unless they're the tab you searched from. The buttons on top show one kind on its own.
      const part = (key, name, few) => ({ key, name, few, box: el("section", { class: "p6-list mk-part" }), rows: null, open: false });
      const parts = [part("coin", "Coins", mixed ? 6 : 20), ...(mixed && wide && perpsOn() ? [part("perp", "Perps", 3)] : []), ...(mixed && nftsOn() ? [part("nft", "NFTs", 4)] : []), ...(mixed && predsOn() ? [part("pred", "Predictions", 4)] : [])];
      const from = { perps: "perp", nfts: "nft", preds: "pred" }[EXP.view], ordered = [...parts].sort((x, y) => mixed ? (y.key === from) - (x.key === from) : 0);
      if (!parts.some((x) => x.key === found)) found = "";
      const seg = parts.length > 1 ? cpSeg("Show", [["", "All"], ...parts.map((x) => [x.key, x.name])], found, (v) => { found = v; $("drawer").scrollTop = 0; for (const x of parts) paint(x); }) : null; seg?.classList.add("mk-kinds");
      const paint = (x) => {
        const only = found === x.key, all = only || x.open, rows = x.rows || [];
        x.box.hidden = found ? !only : x.key !== "coin" && !rows.length;
        if (!x.rows) { x.box.replaceChildren(el("p", { class: "muted small", text: "Searching…" })); return; }
        const head = `${x.key === "coin" ? nOf(rows.length, "coin") + " · verified first" : x.name}`;
        x.box.replaceChildren(x.key === "coin" ? top(head) : el("p", { class: "caps muted", text: head }), x.note ? el("p", { class: "muted small", text: x.note }) : "",
          ...(all ? rows : rows.slice(0, x.few)).map(x.draw), rows.length || x.failed ? "" : el("p", { class: "muted", text: x.none }),
          x.failed ? el("p", { class: "err small", text: x.failed }) : "", !all && rows.length > x.few ? el("button", { type: "button", class: "link small", onclick: () => { x.open = true; paint(x); } }, `Show ${rows.length - x.few} more`) : "");
      };
      const fill = (x, ask, draw, none) => { x.draw = draw; x.none = none; paint(x); return ask.then((rows) => { x.rows = rows; }, (e) => { x.rows = []; x.failed = errText(e); }).then(() => { if (mine === asked) paint(x); }); };
      results.replaceChildren(seg || "", ...ordered.map((x) => x.box));
      const load = { coin: (x) => api("GET", "/api/market/search?q=" + encodeURIComponent(q) + (wide ? spot() ? "&chains=" + (searchChain || mc.enabled.join(",")) : askChains() : "")).then((r) => { if (r.missing?.length) x.note = missingText(r.missing); return r.results; }),
        perp: () => perpMarkets().then(() => perpMatches(q)), nft: () => api("GET", "/api/nfts/search?q=" + words).then((r) => r.rows), pred: () => api("GET", "/api/predictions/search?q=" + words).then((r) => r.markets) };
      const draws = { coin: (x) => coinFound(x, () => { results.textContent = ""; input.value = x.symbol || input.value; showToken(detail, x.address, spot() ? "swap" : focus, { network: x.network }); }), perp: perpItem, nft: nfItem, pred: (m) => predItem(m) };
      for (const x of parts) void fill(x, load[x.key](x), draws[x.key], x.key === "coin" ? `Nothing found on ${!wide ? "Solana" : networks[spot() ? searchChain : EXP.chain] || "your chains"}. Try the contract address.` : `No ${x.key === "nft" ? "NFTs" : x.name.toLowerCase()} match “${q.slice(0, 40)}”.`);
    } catch (e) { if (mine === asked) results.replaceChildren(top("Search"), el("p", { class: "err", text: errText(e) })); }
  };
  input.addEventListener("input", () => { body.querySelector(".mk-clear").hidden = !input.value; clearTimeout(t); t = setTimeout(() => run(input.value.trim()), 400); });
  if (query) run(query); else quick();
  if (address) showToken(detail, address, focus, { explore, network });
  // Phones: opening Explore shouldn't throw up the keyboard over the list. Search still focuses when you tap it,
  // and a typed query or the Swap / Add coins pickers (which are searches) still focus straight away.
  if (!address && !trading && !(EXP.view !== "mine" && !query && !narrowed() && matchMedia("(max-width: 760px), (pointer: coarse)").matches)) input.focus();
}
// $294.68M, $1.17B: short money for the stat tiles.
function money(s) {
  const n = num(s); if (n == null || !isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return "$" + (n / 1e3).toFixed(1) + "k";
  return usd(n, { whole: true });
}
function count(n) { if (n == null) return "—"; return n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e4 ? (n / 1e3).toFixed(1) + "k" : n.toLocaleString(); }
// A coin everywhere in Maces: its own picture, with the chain it lives on as a small badge on the corner.
// `size` is for places without their own size. A coin that came without a picture asks for one.
const COIN_PICS = new Map(); // "chain:address" (Solana: the address) to a picture, or null when nobody has one
let picAsk = null;
function findPic(key) {
  if (!picAsk) {
    const keys = new Set();
    picAsk = { keys, done: new Promise((go) => setTimeout(go, 60)).then(async () => {
      picAsk = null; const all = [...keys], groups = [];
      for (let i = 0; i < all.length; i += 30) groups.push(all.slice(i, i + 30));
      await Promise.all(groups.map(async (g) => {
        const r = await api("GET", "/api/market/pictures?a=" + g.join(",")).catch(() => null);
        if (r) for (const k of g) if (k in r.pictures) COIN_PICS.set(k, r.pictures[k]);
      }));
    }) };
  }
  picAsk.keys.add(key);
  return picAsk.done.then(() => COIN_PICS.get(key));
}
const NATIVE_COIN = { ethereum: "ETH", base: "ETH", bsc: "BNB", hyperevm: "HYPE" };
function tokenIcon(tk, size) {
  const n = tk.network || "solana", evm = !!NATIVE_COIN[n], raw = String(tk.address || "");
  const own = tk.isNative || raw === EVM_NATIVE || raw === "11111111111111111111111111111111";
  const address = own && n === "solana" ? SOL_MINT : evm ? raw.toLowerCase() : raw, key = evm ? n + ":" + address : address;
  const known = tk.imageUrl || (n === PERP ? perpPic(tk.symbol || "") : own && evm ? perpPic(NATIVE_COIN[n]) : COIN_PICS.get(key));
  let face = coinFace({ ...tk, address, imageUrl: known });
  const box = el("span", { class: "cpic", style: size ? `--s:${size}px` : null }, face);
  if (networks[n] || n === PERP) box.append(el("span", { class: "cpic-n" }, chainLogo(n)));
  if (!known && !COIN_PICS.has(key) && (evm ? /^0x[0-9a-f]{40}$/ : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/).test(address))
    findPic(key).then((u) => { if (u) { const f = coinFace({ ...tk, address, imageUrl: u }); face.replaceWith(f); face = f; } });
  return box;
}
function coinFace(tk) {
  const sym = (tk.symbol || "?").replace(/^\$/, "");
  if (tk.imageUrl) return el("img", { class: "mk-icon img", loading: "lazy", decoding: "async", src: tk.imageUrl, alt: "", referrerpolicy: "no-referrer", onerror: (ev) => ev.target.replaceWith(coinFace({ ...tk, imageUrl: null })) });
  let h = 0; for (const c of tk.address || "") h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const bg = /^USD/i.test(sym) ? "#2874b4" : ["#2874b4", "#173b56", "#2e6b4f", "#7b3fb0", "#0f7c8c", "#b8336a"][h % 6];
  return el("span", { class: "mk-icon", style: `background:${bg}`, "aria-hidden": "true", text: /^USD/i.test(sym) ? "$" : ([...sym][0] || "?").toUpperCase() });
}
// Puts the coin in front of an opened card's title.
const headCoin = (body, pic) => { const h = body?.parentElement?.querySelector(".xc-top h2"); if (h) { h.classList.add("cpic-l"); h.prepend(pic); } };
const perpIcon = (coin, size) => tokenIcon({ symbol: coin, address: coin, network: PERP }, size);
// The answer first: one line saying if this token looks safe, before any chart or stats.
function riskVerdict(tk, onGo) {
  const lvl = tk.risk?.level || "not_checked";
  const flagged = (tk.risk?.checks || []).filter((c) => c.level !== "ok").sort((a,b) => Number(b.level === lvl) - Number(a.level === lvl)).map((c) => c.reason);
  const passed = (tk.risk?.checks || []).filter((c) => c.level === "ok").length;
  const total = tk.risk?.checks?.length || 0;
  const text = lvl === "ok" && passed === total && total ? `Checks clear · ${passed} of ${total} passed`
    : (lvl === "ok" || lvl === "not_checked") && total ? `${passed} of ${total} passed · ${flagged[0] || NO_DATA}` : riskWhy(lvl, flagged.slice(0, 2));
  return el("button", { type: "button", class: "mk-verdict " + lvl, title: "See every check",
    onclick: onGo || (() => document.querySelector("#drawer .mk-risk")?.scrollIntoView({ behavior: "smooth", block: "start" })) },
    badge(lvl), el("span", { class: "mk-verdict-t", text }), icon("up", 14));
}
function coinAge(tk) {
  const time = Date.parse(tk?.tokenCreatedAt);
  const seconds = (Date.now() - time) / 1000;
  if (!Number.isFinite(seconds) || seconds < 0) return "Unavailable";
  for (const [scale, unit] of [[31557600, "yr"], [86400, "day"], [3600, "hr"], [60, "min"]]) {
    if (seconds >= scale) {
      const value = unit === "yr" ? Math.floor(seconds / scale * 10) / 10 : Math.floor(seconds / scale);
      return value + " " + unit + (value !== 1 && unit === "day" ? "s" : "");
    }
  }
  return "<1 min";
}
function evidenceDot(title, text) {
  return popDot(title, () => [el("b", { class: "rk-h", text: title }), el("div", { text })]);
}

function publicProfiles(box, tk) {
  const content = el("div", { role: "status" });
  const panel = el("details", {}, el("summary", { text: "Public profiles & project links" }), content);
  box.append(panel);
  let loaded = false;
  panel.addEventListener("toggle", async () => {
    if (!panel.open || loaded) return;
    loaded = true;
    content.textContent = "Checking public links…";
    const external = (url, text) => el("a", { href: url, class: "link", text, target: "_blank", rel: "noopener noreferrer nofollow", style: "overflow-wrap:anywhere" });
    try {
      const data = await api("GET", "/api/market/tokens/" + tk.address + "/socials");
      content.replaceChildren(el("h4", {}, "Developer wallet ", evidenceDot("Wallet links", "Solana Name Service records can change. A linked handle does not verify anyone’s real-world identity.")));
      if (data.developer) {
        content.append(external("https://solscan.io/account/" + data.developer, short(data.developer)));
        if (data.profile?.domain) content.append(" · " + data.profile.domain);
        if (data.profile?.x) content.append(el("div", {}, "X via SNS · ", external(data.profile.x.url, data.profile.x.label)));
        else content.append(el("div", { text: !data.profile || data.profile.partial ? "SNS lookup incomplete" : "No matching X record" }));
      } else content.append("Developer unavailable");
      content.append(el("h4", {}, "Project links ", evidenceDot("Project links", "Listed by " + data.source + ". These may belong to the project or be copied. Check the destination before connecting a wallet.")));
      for (const item of data.project) content.append(el("div", {}, item.kind + " · ", external(item.url, item.label)));
      if (!data.project.length) content.append(data.unavailable ? "Links unavailable" : "No public links found");
      if (data.matches.length) {
        content.append(el("h4", {}, "Other tokens sharing links ", evidenceDot("Shared links", "Up to five matches among 500 recently checked tokens. Shared links do not prove shared ownership.")));
        for (const match of data.matches) content.append(el("div", { style:"overflow-wrap:anywhere" },
          external("https://solscan.io/token/" + match.mint, short(match.mint)), " · " + match.labels.join(", "),
          match.differentWallet ? " · Different developer wallet listed" : ""));
      }
    } catch { loaded = false; content.textContent = "Links unavailable. Reopen to retry."; }
  });
}

function walletTrail(box, tk) {
  const records = el("div", { role: "status" });
  const link = (type, value, label) => el("a", { class: "link", href: "https://solscan.io/" + type + "/" + encodeURIComponent(value),
    target: "_blank", rel: "noopener noreferrer", text: label, title: value });
  const button = el("button", { type: "button", class: "link small mk-help", text: "Trace wallet activity", onclick: async () => {
    button.disabled = true;
    records.textContent = "Checking public transactions…";
    try {
      const { trace } = await api("GET", "/api/market/tokens/" + tk.address + "/trace");
      if (!trace) { records.textContent = "Developer wallet unavailable."; return; }
      if (!trace.reviewed) { records.textContent = "No transactions available to review. Try again later."; return; }
      records.replaceChildren(el("p", {}, "Starting wallet ", link("account", trace.developer, short(trace.developer))),
        el("p", { text: trace.reviewed + " transactions sampled · " + new Date(trace.checkedAt).toLocaleString() }),
        el("p", { text: "Transfers alone cannot establish shared ownership." }));
      if (trace.path?.length) {
        records.append(el("strong", { text: "SOL funding path" }));
        for (const step of trace.path) {
          const line = el("div", {}, el("div", {}, link("account", step.sender, short(step.sender)), " → ",
            link("account", step.recipient, short(step.recipient))), link("tx", step.signature, step.lamports / 1e9 + " SOL"),
            step.payments > 1 ? " · " + step.payments + " transfers observed" : "");
          if (step.returnSignature) line.append(el("div", {}, link("tx", step.returnSignature, "Later transfer back")));
          for (const launch of step.launches) line.append(el("div", {}, "Earlier Pump launch ", link("account", launch.mint, short(launch.mint)),
            " · ", link("tx", launch.signature, "View launch")));
          const tokens = (trace.known || []).filter(t => t.wallet === step.sender && !step.launches.some(l => l.mint === t.mint));
          if (tokens.length) line.append(el("div", {}, "Other tokens recorded for this sender ",
            ...tokens.map(t => link("account", t.mint, short(t.mint) + " "))));
          records.append(el("div", { class: "mk-ck" }, line));
        }
      }
      const activity = el("details", {}, el("summary", { text: "Transaction evidence (" + trace.events.length + ")" }));
      if (trace.events.length) records.append(activity);
      if (!trace.events.length) records.append("No supported activity in this sample.");
      for (const e of trace.events) {
        const launch = e.kind === "launch";
        if (e.kind === "sale" || e.kind === "withdraw") {
          const target = e.pool || e.mint;
          activity.append(el("div", { class: "mk-ck" }, el("div", {},
            el("strong", { text: e.pool ? "Raydium liquidity withdrawal" : "Pump sale" }),
            el("div", {}, link("account", e.wallet, short(e.wallet)), e.pool ? " · Pool " : " · Token ", link("account", target, short(target)))),
            link("tx", e.signature, new Date(e.at).toLocaleDateString())));
          continue;
        }
        const from = e.kind === "in" ? e.other : e.wallet;
        const to = launch ? e.mint : e.kind === "in" ? e.wallet : e.other;
        activity.append(el("div", { class: "mk-ck" }, el("div", {},
          el("strong", { text: launch ? (from === trace.developer ? "Pump launch" : "Other wallet’s Pump launch") : e.lamports / 1e9 + " SOL" }),
          el("div", {}, link("account", from, short(from)), launch ? " created " : " → ", link("account", to, short(to)))),
          link("tx", e.signature, new Date(e.at).toLocaleDateString())));
      }
      if (trace.limited) records.append(el("p", { text: "Partial history. Some transactions were outside the scan." }));
    } catch { records.textContent = "Wallet history unavailable. Try again later."; }
    finally { button.disabled = false; }
  } });
  box.append(button, evidenceDot("Wallet activity", "Samples direct SOL transfers, Pump launches and sales, and Raydium CPMM withdrawals across up to three wallets. Withdrawals can be routine. Follows the earliest sampled incoming payment of at least 0.01 SOL from a new wallet. Busy intermediaries stop the trace. A sender could be a shared service. Tap a date for the transaction."), records);
}

function riskRows(box, tk) {
  const checks = tk.risk.checks;
  const rank = { danger: 0, caution: 1, not_checked: 2, ok: 3 };
  const rows = [];
  function row(name, status, level, help, expandable = false) {
    const line = el("div", { class: "risk-line" });
    const label = el("span", { text: name });
    const value = el("b", { class: level ? "mk-pill " + level : "", text: status });
    const body = el("div", { class: "risk-body", hidden: true });
    let onOpen;
    if (expandable) {
      const toggle = el("button", { type: "button", "aria-expanded": "false", onclick: () => {
        body.hidden = !body.hidden;
        toggle.setAttribute("aria-expanded", String(!body.hidden));
        if (!body.hidden) onOpen?.();
      } }, label, value);
      line.append(toggle);
    } else line.append(label, value);
    if (help) line.append(evidenceDot(name, help));
    rows.push({ priority: level ? rank[level] : 2, node: el("div", {}, line, body) });
    return { body, value, load(fn) { onOpen = fn; } };
  }
  const hp = checks.find(c => c.id === "honeypot");
  const sell = hp && row("Can I sell?", hp.level === "not_checked" ? "Unverified" : hp.level === "ok" ? "No flag" : LEVEL[hp.level], hp.level,
    "A transfer check, a recent sale or a Jupiter quote cannot guarantee your sale. The route check requests a quote for about $0.10 without signing or trading.", true);
  const sample = el("div", { role: "status" });
  if (sell) {
    sell.body.append(el("div", { text: hp.reason }), sample);
    addSellPreview(sell.body, tk);
  }
  const trades = row("Developer & top 10 sales", "Check", null, "A sample of trades from the past 24 hours. Includes holders ranked now or in the 24 hours before a sale.", true);
  const prior = row("Developer history", "Explore", null, "Returns use the first observation or the earliest complete 30-day price pair in the past year. Three measured tokens are required for a summary. Holder overlap does not establish common ownership.", true);
  const history = el("div");
  publicProfiles(prior.body, tk);
  prior.body.append(history);
  walletTrail(prior.body, tk);
  let pending;
  function load() {
    if (pending) return;
    sample.textContent = trades.body.textContent = history.textContent = "Checking…";
    pending = api("GET", "/api/market/tokens/" + tk.address + "/sales").then(data => {
      sample.textContent = data.sales + " sales sampled · " + data.sellers + " identified sellers · 24h";
      trades.value.textContent = data.matches.length ? data.matches.length + " matched" :
        data.developerKnown && data.holdersKnown ? "No sample matches" : "Partial data";
      trades.body.textContent = data.sales + " sales in " + data.tradeCount + " trades sampled · " + new Date(data.sampledAt).toLocaleTimeString();
      if (data.sellersInMinute > 1) trades.body.append(el("p", { text: data.sellersInMinute + " tracked wallets sold within one minute." }));
      if (!data.developerKnown) trades.body.append(el("p", { text: "Developer unknown." }));
      if (!data.holdersKnown) trades.body.append(el("p", { text: "Top holders unavailable." }));
      for (const m of data.matches.slice(0, 5)) trades.body.append(el("div", { class: "mk-ck" },
        el("span", { text: (m.developer ? "Developer" : (m.previousRank ? "Former holder #" : "Holder #") + m.rank) + " sold" + (m.usd ? " " + money(m.usd) : "") }),
        el("time", { text: new Date(m.at).toLocaleTimeString() })));
      const count = data.history?.find(r => r.category === "creator")?.found;
      prior.value.textContent = count ? count + " prior " + (count === 1 ? "token" : "tokens") : "Limited data";
      history.replaceChildren();
      renderPriorTokens(history, data);
    }).catch(() => {
      sample.textContent = trades.body.textContent = history.textContent = "Sample unavailable. Reopen to retry.";
      pending = null;
    });
  }
  sell?.load(load);
  trades.load(load);
  prior.load(load);
  const controls = checks.filter(c => ["mint_authority", "freeze_authority"].includes(c.id));
  const revoked = controls.length === 2 && controls.every(c => c.level === "ok" && c.reason.endsWith("revoked"));
  if (revoked) {
    const controlsRow = row("Token controls", "Revoked", null, "The issuer cannot mint more tokens or freeze accounts with these authorities.", true);
    controlsRow.body.append(...controls.map(c => el("div", { text: c.reason })));
  }
  for (const c of checks) {
    if (c === hp || (revoked && controls.includes(c))) continue;
    const help = RISK_HELP[c.id]?.long;
    if (c.id === "top10_holders" && c.level === "ok") row("Top 10 wallets", c.reason.match(/[\d.]+%/)?.[0] || c.reason, null, help);
    else if (c.id === "pool_liquidity" && c.level === "ok") row("Liquidity", money(tk.liquidityUsd), null, help);
    else row(c.reason, LEVEL[c.level], c.level, help);
  }
  row("Coin age", coinAge(tk), null, tk.tokenCreatedAt ? "Created " + new Date(tk.tokenCreatedAt).toLocaleDateString() + " · Jupiter" : "Creation date unavailable.");
  box.append(el("div", { class: "risk-list" }, ...rows.sort((a,b) => a.priority - b.priority).map(r => r.node)));
}

// The same risk list for a coin on Ethereum, Base or BNB Chain: every check, worst first, with its reason.
const NET_RISK = { sell_tax: "Sell tax", blacklist: "Blacklist", proxy: "Changeable contract", honeypot: "Can I sell?", mint_authority: "New tokens", top10_holders: "Top 10 wallets", pool_liquidity: "Liquidity", price_age: "Price", lookalike: "Copied name", hidden_characters: "Hidden characters" };
const NET_HELP = {
  honeypot: "Some contracts let you buy but block selling. Every security source Maces has is asked; a flag from any one counts. No flag still can't promise your sale will work.",
  sell_tax: "Some contracts keep a share of every sale. Checked by GoPlus.",
  mint_authority: "If the creator can make more tokens, each one you hold can lose value.",
  blacklist: "The contract has a way to stop chosen wallets from trading.",
  proxy: "The code behind this contract can be replaced, so today's checks may not hold later.",
};
function netRiskRows(box, tk) {
  const rank = { danger: 0, caution: 1, not_checked: 2, ok: 3 };
  box.append(el("div", { class: "risk-list" }, ...[...tk.risk.checks].sort((a, b) => rank[a.level] - rank[b.level]).map((c) => {
    const name = NET_RISK[c.id] || c.id, help = NET_HELP[c.id] || RISK_HELP[c.id]?.long;
    return el("div", {}, el("div", { class: "risk-line" }, el("span", { text: name }), el("b", { class: "mk-pill " + c.level, text: c.level === "not_checked" ? "Not checked" : c.reason }), help ? evidenceDot(name, help) : ""));
  })));
}
function renderPriorTokens(sales, data) {
  const account = address => el("a", { href: "https://solscan.io/account/" + address,
    target: "_blank", class: "link", rel: "noopener noreferrer", text: short(address) + " on Solscan", title: address });
  if (data.developerAddress) sales.append(el("p", {}, "Developer · " + data.developerSource + " ", account(data.developerAddress)));
  sales.append(el("h4", { text: "Prior tokens · 30-day returns" }));
  if (!data.history) return sales.append(el("p", { text: "Token history unavailable. Try again later." }));
  const groups = { creator: "Same developer", linked: "Verified linked developers", holder: "Same top holders" };
  const pct = n => (n > 0 ? "+" : "") + n.toFixed(1) + "%";
  for (const row of data.history) {
    const missing = row.category === "holder" ? "Holder data unavailable" :
      !data.developerKnown ? "Developer unknown" : "No verified links";
    const status = !row.available ? missing : !row.found ? "No other tokens found in Maces" :
      row.score == null ? row.found + " found · " + row.total + " measured · 3 needed" :
      row.score + "% up (" + row.up + "/" + row.total + ") · Median " + pct(row.median);
    const line = el("div", { class: "mk-ck" }, el("div", {}, el("strong", { text: groups[row.category] }),
      el("div", { text: status })));
    if (row.tokens?.length) {
      const list = el("details", {}, el("summary", { text: "View tokens (" + row.tokens.length + " of " + row.found + ")" }));
      for (const t of row.tokens) list.append(el("div", { class: "mk-ck" }, account(t.mint),
        el("span", { text: t.gain == null ? "No 30-day pair yet" : pct(t.gain) })));
      line.firstChild.append(list);
    }
    sales.append(line);
  }

}

function addSellPreview(risk, tk) {
  if (S.me?.judge || tk.address === SOL_MINT || tk.risk.checks.some(c => c.id === "honeypot" && c.level === "danger")) return;
  if (!Number.isInteger(tk.decimals) || tk.decimals < 0 || !(Number(tk.priceUsd) > 0)) return;
  const amount = Math.floor(0.10 * 10 ** tk.decimals / Number(tk.priceUsd));
  if (!Number.isSafeInteger(amount) || amount < 1) {
    risk.append(el("div", { text: "A $0.10 check is unavailable at this token’s precision." }));
    return;
  }
  const result = el("div", { class: "mk-sub", role: "status" });
  const button = el("button", { type: "button", class: "link small mk-help", text: "Check sell route to SOL", onclick: async () => {
    button.disabled = true;
    result.textContent = "Checking Jupiter…";
    try {
      const params = new URLSearchParams({ preview: "1", inputMint: tk.address, outputMint: SOL_MINT, amount: String(amount) });
      const data = await api("GET", "/api/swap/quote?" + params);
      result.textContent = data.routeQuoted ? "Jupiter quoted a route. A quote does not guarantee a sale." :
        "No quote at $0.10. The amount may be too small.";
    } catch { result.textContent = "Route check unavailable. Sellability remains unverified."; }
    finally { button.disabled = false; }
  } });
  risk.append(button, result);
  const wallet = swapWallet();
  if (!wallet || wallet.enabled === false || wallet.network !== "solana") return;
  const report = el("div", { class: "mk-sub", role: "status" });
  const simulate = el("button", { type: "button", class: "link small mk-help", text: "Simulate sale · " + short(wallet.address),
    onclick: async () => {
      simulate.disabled = true;
      report.textContent = "Simulating without signing…";
      try {
        const r = await api("POST", "/api/swap/simulate-sale", { mint: tk.address, walletId: Number(wallet.id), cap: String(amount) });
        const size = r.amount ? fromBase(r.amount, tk.decimals) + " " + (tk.symbol || "tokens") : "";
        report.textContent = ({
          passed: "Simulation passed for " + size + ". A live sale can still fail.",
          failed: "Simulation failed for " + size + ". This alone cannot confirm a honeypot.",
          no_balance: "No tokens in this wallet’s associated account. You can still check the route.",
          frozen: "This wallet’s token account is frozen.",
          fees: "Insufficient SOL for fees.",
          no_order: "Jupiter could not prepare this small sale. Sellability is unverified.",
        })[r.status] || "Simulation unavailable. Try again later.";
      } catch { report.textContent = "Simulation unavailable. Try again later."; }
      finally { simulate.disabled = false; }
    } });
  risk.append(el("div", {}, simulate, evidenceDot("Simulate sale", "Uses the displayed wallet’s public address with Jupiter and Solana. Tests up to about $0.10 of available tokens. No signature, trade or fee.")), report);
}

function coinAlertForm(tk) {
  // Price alerts: add this coin to your list with a move trigger (pinned coins are on it already).
  const inList = [...(S.coins?.pins || []), ...(S.coins?.own || [])].find((x) => x.tokenAddress === coinKey(tk));
  let movePick = Number(inList?.movePct) || S.coins?.defaultMovePct || 10;
  const steps = el("div", { class: "al-steps", role: "radiogroup", "aria-label": "Alert when it moves" }, ...MOVE_STEPS.map((v) =>
    el("button", { type: "button", role: "radio", class: "mk-chip al-step" + (v === movePick ? " on" : ""), "aria-checked": String(v === movePick), onclick: (ev) => {
      movePick = v; steps.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b === ev.currentTarget); b.setAttribute("aria-checked", String(b === ev.currentTarget)); }); syncAl();
    } }, `${v}%`)));
  const alPreview = el("p", { class: "al-preview" });
  const syncAl = () => {
    const p = num(inList?.baseUsd) || num(tk.priceUsd);
    alPreview.textContent = p ? `Maces messages your WhatsApp if ${tk.symbol || "it"} goes above ${price(String(p * (1 + movePick / 100)))} or below ${price(String(p * (1 - movePick / 100)))}.` : "Maces messages your WhatsApp when it moves this much.";
  };
  const saveAl = el("button", { class: "btn primary", text: inList ? "Update alert" : "Add coin", onclick: async () => {
    saveAl.disabled = true;
    try {
      if (inList?.callId) await api("PUT", `/api/coin-alerts/pins/${inList.callId}`, { movePct: movePick });
      else await api("POST", "/api/coin-alerts", { tokenAddress: tk.address, ...(evmNet(tk) ? { network: tk.network } : {}), movePct: movePick });
      toast(`${tk.symbol || "Coin"} added to price alerts at ±${movePick}%`); closeDrawer(); loadPriceAlerts();
    } catch (e) { toast(errText(e)); saveAl.disabled = false; }
  } });
  syncAl();
  const alertForm = el("section", { class: "mk-form", hidden: true }, el("h3", { text: inList ? `${tk.symbol || "This coin"} is in your price alerts` : `Add ${tk.symbol || "this coin"} to price alerts` }),
    el("p", { class: "small muted al-q", text: inList?.callId ? "It's here because it's pinned in this chat. Change how much it has to move:" : "Alert me when it moves up or down by:" }),
    steps, alPreview, el("div", { class: "row al-foot" }, saveAl),
    el("p", { class: "mk-sub", text: (inList?.callId ? "Measured from the price when it was pinned." : inList ? "Measured from the price when you added it." : "Measured from today's price.") + (evmNet(tk) ? " Up to 10 coins." : " Coins pinned in your chats join your list on their own and don't count toward your 10.") }));
  return { form: alertForm, steps };
}
/** Pin a call on a coin outside Solana. The message with its contract is the call, so the whole message is shown before it goes. */
function chainPinForm(tk, chat, after) {
  const n = tk.network, sym = String(tk.symbol || "").replace(/[^\w$-]/g, "").slice(0, 16), chats = S.convos.filter((c) => c.kind !== "channel" && !c.archived);
  let to = chats.some((c) => c.id === chat?.id) ? chat.id : chats[0]?.id;
  const note = el("input", { class: "field", placeholder: "Note (optional)", maxlength: "140", "aria-label": "Note" }), who = el("b"), msg = el("p"), err = el("p", { class: "err small", role: "alert" });
  const text = () => `Calling ${sym || "a coin"} on ${networks[n]}\n${networks[n]} ${tk.address}${note.value.trim() ? "\n" + note.value.trim() : ""}`, title = () => chats.find((c) => c.id === to)?.title || "your chat";
  const draw = () => { who.textContent = `Everyone in ${title()} will see this`; msg.textContent = text(); };
  const go = el("button", { type: "button", class: "btn primary", disabled: !to, onclick: async () => {
    go.disabled = true; err.textContent = "";
    try { await api("POST", `/api/conversations/${to}/messages`, { body: text() }); toast(`Call posted to ${title()}`); if (to === S.convoId) { loadMessages(); setTimeout(() => loadNetworkCalls(S.convoId), 2500); } note.value = ""; draw(); after(); }
    catch (e) { err.textContent = errText(e); } go.disabled = false;
  } }, "Post now");
  note.addEventListener("input", draw); if (to) draw();
  const pick = chats.length > 1 ? el("select", { class: "field", "aria-label": "Chat", onchange: (ev) => { to = Number(ev.target.value); draw(); } }, ...chats.map((c) => el("option", { value: String(c.id), text: c.title || "Chat", selected: c.id === to }))) : "";
  const form = el("section", { class: "mk-form cp-pin", hidden: true }, el("h3", {}, `Pin a call on ${tk.symbol || "this token"}`, infoDot("Pin a call", `On ${networks[n]} the message itself is the call. It counts in Top callers from the first price after you post it, and it always counts as a call to buy.`)),
    to ? el("div", { class: "cp-pin-in" }, pick, note, el("div", { class: "so-post" }, who, msg), err, go) : el("p", { class: "muted small", text: "Follow a chat first, then you can pin calls there." }));
  return { form, note };
}

async function showToken(box, address, focus, { explore = false, network = null } = {}) {
  const evm = evmNet({ network }), key = coinKey({ network, address });
  drawerToken = key;
  box.replaceChildren(el("p", { class: "muted", text: "Loading token…" }));
  let tk;
  try { [tk] = await Promise.all([api("GET", tokenUrl({ network, address })).then((r) => r.token), evm ? null : phxMarkets()]); } catch (e) { if (drawerToken === key) box.replaceChildren(el("p", { class: "err", text: errText(e) })); return; }
  if (drawerToken !== key) return;
  box.textContent = "";
  const chat = S.convos.find((c) => c.id === S.convoId);
  // Swaps offer to become a call only when you're looking at one chat, never from the General overview.
  const swapChat = ovAll() ? null : chat;

  // Overview
  const ch = num(tk.change24hPct);
  const chart = el("div", { class: "mk-chart" });
  const tf = el("div", { class: "mk-tf", role: "group", "aria-label": "Time range" });
  const lastPin = Math.max(0, ...S.calls.filter((c) => c.token.address === address).map((c) => new Date(c.calledAt).getTime()));
  const age = lastPin ? (Date.now() - lastPin) / 3600_000 : 0;
  const start = !lastPin ? "1d" : age < 0.9 ? "1h" : age < 3.8 ? "4h" : age < 23 ? "1d" : age < 168 ? "1w" : age < 720 ? "1m" : "1y";
  for (const f of ["1h", "4h", "1d", "1w", "1m", "1y"]) tf.append(el("button", { class: f === start ? "on" : null, text: f.toUpperCase(), "aria-pressed": String(f === start), onclick: (ev) => { tf.querySelectorAll("button").forEach((b) => { b.classList.remove("on"); b.setAttribute("aria-pressed", "false"); }); ev.target.classList.add("on"); ev.target.setAttribute("aria-pressed", "true"); drawChart(chart, tk, f); } }));
  // One card like a trading app: who it is, the price and its move, then the chart.
  box.append(el("section", { class: "mk-card mk-over" },
    el("div", { class: "mk-id" }, tokenIcon(tk), el("b", { text: tk.name || "Token" }), el("span", { class: "mk-sym", text: `(${tk.symbol || "?"})` }), tk.verified ? verifiedMark(tk.verifiedBy) : "", el("span", { class: "mk-net" }, evm ? networks[evm] : "Solana")),
    el("div", { class: "mk-price" },
      el("span", { class: "mk-big", text: price(tk.priceUsd) }),
      ch != null ? el("span", { class: "mk-chg" + (ch < 0 ? " down" : "") }, icon(ch < 0 ? "tri-down" : "tri-up", 9), pct(Math.abs(ch)).replace("+", "") + " 24h") : "",
      el("span", { class: "grow" }), tf),
    riskVerdict(tk),
    chart));
  drawChart(chart, tk, start);
  if (!S.me?.judge && !evm) box.append(el("button",{type:"button",class:"link wg-pin-action",onclick:()=>pinWidgetToken(address)},icon("pin",14),"Pin to widget"));
  // Your running trade plans on this coin, if any. Nothing shows otherwise.
  const planSlot = el("div", { class: "mk-plans" });
  box.append(planSlot);
  const fillPlans = () => Promise.all([myPlans(), api("GET", `/api/dca?token=${address}`).catch(() => ({ orders: [] }))]).then(([r, d]) => {
    if (planSlot.isConnected) planSlot.replaceChildren(...r.plans.filter((x) => x.token === address).map((x) => el("div", { class: "mk-card" }, planCard(x, fillPlans))),
      ...d.orders.map((o) => el("div", { class: "mk-card" }, dcaCard(o, tk, fillPlans))));
  });
  if (!evm) fillPlans();

  // Stats
  const liqLvl = (tk.risk.checks.find((c) => c.id === "pool_liquidity") || {}).level;
  const score = tk.gtScore;
  const stat = (label, value, cls) => el("div", {}, el("div", { class: "mk-lbl", text: label }), el("div", { class: "mk-val" + (cls ? " " + cls : ""), text: value }));
  box.append(el("section", { class: "mk-card mk-stats" },
    stat(tk.marketCapIsFdv ? "Market cap (FDV)" : "Market cap", money(tk.marketCapUsd)),
    stat("Liquidity", money(tk.liquidityUsd), liqLvl === "danger" || liqLvl === "caution" ? "lvl-" + liqLvl : ""),
    stat("24h volume", money(tk.volume24hUsd)),
    stat("Holders", count(tk.holders)),
    stat("GeckoTerminal score", score != null ? Math.round(score) + " / 100" : "—", score != null && score < 30 ? "lvl-danger" : ""),
    evm ? "" : stat("Coin age", coinAge(tk)),
    el("div", { class: "mk-ca" }, el("span", { class: "mk-lbl", text: "Contract" }), el("span", { class: "mk-ca-v", text: tk.address }),
      el("button", { type: "button", class: "mk-copy", "aria-label": "Copy contract address", onclick: async (ev) => { const b = ev.currentTarget; try { await navigator.clipboard.writeText(tk.address); copiedIcon(b); b.lastChild.textContent = "Copied"; setTimeout(() => { b.lastChild.textContent = "Copy"; }, 1600); } catch { toast("Couldn't copy, select the address instead"); } } }, icon("copy", 14), el("span", { text: "Copy" }))),
    tokenLinks(tk.address, evm)));

  // Risk checks
  const risk = el("section", { class: "mk-card mk-risk" }, el("div", { class: "mk-row" }, el("h3", { text: "Risk checks" }), el("span", { class: "rk-wrap" }, badge(tk.risk.level), riskKey())));
  if (evm === "hyperevm") risk.append(el("p", { class: "small muted", text: `Only ${tk.risk.checks.filter((c) => c.level !== "not_checked").length} of ${tk.risk.checks.length} could be checked. Our checkers don’t cover HyperEVM.` }));
  if (evm) netRiskRows(risk, tk); else riskRows(risk, tk);
  risk.append(el("button", { type: "button", class: "link small mk-help", onclick: openRiskHelp }, "How risk checks work"));
  box.append(risk);
  if (evm) {
    // The open chat's own calls on this coin, with their results and an alert on each.
    const said = mc.chat === S.convoId && !ovAll() ? mc.group.filter((c) => c.network === evm && c.address === tk.address) : mc.mine.filter((c) => c.network === evm && c.address === tk.address);
    if (evm === "hyperevm" && said.length) box.append(el("section", { class: "mk-card" }, el("h3", { text: "Calls" }), el("div", { class: "so-list" }, ...said.slice(0, 5).map((c) => { const r = evmReturn(c); return el("button", { type: "button", class: "so-row", onclick: () => networkDetail(c, ovAll() ? null : S.convoId) }, avatar(c.caller, "sm"),
      el("span", { class: "so-t" }, el("b", { text: c.caller }), el("small", { text: `Called ${ago(c.posted_at)}${c.entry ? " at " + price(c.entry) : ""}` })), el("span", { class: "so-n" + pctCls(r), text: r == null ? "No price" : signedPct(r) })); }))));
  }
  // Other chains: the same bar as on Solana. Trade plans and leverage run on Solana only.
  if (evm) {
    const judge = S.me?.judge, sw = canSwapOn({ network: evm }) && !judge ? evmSwapForm(tk, evm) : null, alarm = judge ? null : coinAlertForm(tk);
    const pin = judge ? null : chainPinForm(tk, chat, () => { if (sw && askTradeAfterPin()) { show(sw.form, true); sw.form.querySelector(".sw-next")?.remove(); sw.form.prepend(el("p", { class: "sw-next", text: `Call posted. Buy ${tk.symbol || "it"} now? Optional.` })); } else show(pin.form, false); });
    const pairs = [sw && [sw.form, "swap", "Swap", sw.amount], pin && [pin.form, "pin", "Pin call", pin.note], alarm && [alarm.form, "bell", "Price alert", null]].filter(Boolean).map(([form, ic, t, first]) => {
      form.prepend(el("button", { type: "button", class: "mk-form-x", "aria-label": "Close this panel", onclick: () => show(form) }, icon("x", 18)));
      return { form, first, btn: el("button", { type: "button", class: "mk-btn" + (t === "Swap" ? " swap" : ""), "aria-expanded": "false", onclick: () => show(form) }, icon(ic, 16), t) };
    });
    const show = (f, open = f.hidden) => {
      for (const { form, btn } of pairs) { form.hidden = form !== f || !open; btn.setAttribute("aria-expanded", String(!form.hidden)); btn.classList.toggle("on", !form.hidden); }
      if (open) (f === alarm?.form ? alarm.steps.querySelector(".on") : pairs.find((x) => x.form === f)?.first)?.focus({ preventScroll: true });
    };
    const last = judge ? el("button", { type: "button", class: "mk-btn", onclick: copyContract(tk.address) }, icon("copy", 16), "Copy") : el("button", { type: "button", class: "mk-btn", onclick: () => shareCoin(tk) }, icon("share", 16), "Share");
    box.append(el("footer", { class: "mk-actions" }, ...pairs.map((x) => x.form), el("p", { class: "mk-sub rk-wrap" }, `${credit}  ·  Fetched ${ago(tk.fetchedAt)}`,
      infoDot("Trading on " + networks[evm], (evm === "hyperevm" ? "None of the risk checkers Maces uses cover HyperEVM, so a coin here can be a trap that lets you buy and not sell. Start small and check the coin yourself.\n" : "") + "Swaps go through KyberSwap and your own wallet signs them. " + (evm === "hyperevm" ? "Network fees are paid in HYPE. " : "") + "Trade plans and leverage work on Solana coins for now.")),
      el("div", { class: "mk-btns " + ["", "two", "two", "three", "four"][pairs.length + 1] }, ...pairs.map((x) => x.btn), last)));
    const f = { swap: sw, pin, alert: alarm }[focus]?.form; if (f) show(f, true);
    return;
  }

  // Forms that the action bar opens
  const pin = callPinForm(tk, chat, (dir, plan) => {
    // Buy and Sell offer the real trade next; nothing happens unless you swap.
    if ((dir === "buy" || dir === "sell") && askTradeAfterPin()) { swap.setMode(dir); show(swap.form); swap.skipAsk(); if (plan) swap.setPlan(plan); swap.form.prepend(el("p", { class: "sw-next", text: dir === "buy" ? `Call pinned. Buy ${tk.symbol || "it"} now? Optional.` : `Call pinned. Sell your ${tk.symbol || "tokens"} now? Optional.` })); }
    else closeDrawer();
  });
  const pinForm = pin.form, note = pin.note;
  const { form: alertForm, steps } = coinAlertForm(tk);
  const swap = swapForm(tk, swapChat, { exploreMint: explore ? address : null });
  const swapBtn = el("button", { class: "mk-btn swap", "aria-expanded": "false", onclick: () => {
    const wasComparing = swap.setComparing(false);
    show(swap.form, wasComparing || swap.form.hidden);
  } }, icon("swap", 16), "Swap");
  if (explore) box.querySelector(".mk-over").append(el("div", { class: "ex-trade-options" },
    el("button", { type: "button", class: "btn small", onclick: () => {
      swap.setComparing(true);
      show(swap.form, true);
      swap.form.scrollIntoView({ block: "start" });
    } }, "Compare trade options")));
  // Leverage runs on Phoenix: the coin's own market when it has one, else any of the others.
  const pm = phxFor(tk);
  const perp = phxForm(pm?.symbol || null, swapChat, tk, pm ? null : `${tk.symbol || "This coin"} isn't on Phoenix, so it can't be traded with leverage. You can still swap it, or trade any Phoenix market below.`);
  const tradeBtn = el("button", { class: "mk-btn trade", "aria-expanded": "false", onclick: () => show(perp.form) }, icon("lever", 16), "Trade");
  const pinBtn = el("button", { class: "mk-btn", "aria-expanded": "false", onclick: () => show(pinForm) }, icon("pin", 16), "Pin call");
  const alertBtn = el("button", { class: "mk-btn", "aria-expanded": "false", onclick: () => show(alertForm) }, icon("bell", 16), "Price alert");
  // The forms open inside the sticky action bar, so nothing can ever sit on top of them.
  const pairs = [[swap.form, swapBtn], [perp.form, tradeBtn], [pinForm, pinBtn], [alertForm, alertBtn]];
  // Every panel has its own close button too.
  for (const [form] of pairs) form.prepend(el("button", { type: "button", class: "mk-form-x", "aria-label": "Close this panel", onclick: () => show(form) }, icon("x", 18)));
  const show = (f, open = f.hidden) => {
    if (f !== swap.form || !open) swap.setComparing(false);
    for (const [form, btn] of pairs) { form.hidden = form !== f || !open; btn.setAttribute("aria-expanded", String(!form.hidden)); btn.classList.toggle("on", !form.hidden); }
    if (open) (f === alertForm ? steps.querySelector(".on") : f === pinForm ? note : f === perp.form ? perp.amount : swap.amount).focus({ preventScroll: true });
  };

  // Action bar, pinned to the bottom of the drawer
  box.append(el("footer", { class: "mk-actions" }, swap.form, perp.form, pinForm, alertForm,
    el("p", { class: "mk-sub", text: `${credit}  ·  Fetched ${ago(tk.fetchedAt)}` }),
    el("div", { class: "mk-btns four" }, swapBtn, tradeBtn, pinBtn, alertBtn)));
  if (focus === "alert") show(alertForm); else if (focus === "pin") show(pinForm); else if (focus === "swap") show(swap.form); else if (focus === "trade") show(perp.form);
}
// Listed on CoinGecko (or a well-known mint like SOL or USDC). Not a safety verdict: risk checks still apply.
// Verified: a blue 20-point starburst with a square-ended white tick.
const STARBURST = Array.from({ length: 40 }, (_, i) => { const a = (i * Math.PI) / 20 - Math.PI / 2, r = i % 2 ? 9.2 : 11.2; return `${(12 + r * Math.cos(a)).toFixed(2)},${(12 + r * Math.sin(a)).toFixed(2)}`; }).join(" ");
function verifiedMark(by = ["coingecko"]) {
  const src = by.map((b) => (b === "jupiter" ? "verified by Jupiter" : "listed on CoinGecko")).join(" and ") || "a well-known token";
  const seal = svgEl("svg", { viewBox: "0 0 24 24", width: 17, height: 17, "aria-hidden": "true" });
  seal.append(svgEl("polygon", { class: "vm-seal", points: STARBURST }), svgEl("path", { class: "vm-tick", d: "M7.3 12.2l3.4 3.4 6.2-6.4" }));
  return el("span", { class: "vmark", role: "img", title: `Verified: ${src}. Still check the risk.`, "aria-label": `Verified, ${src}` }, seal);
}
// Pin a call on a token in the open chat: Buy, Long, Short or Sell, with a note and an end time.
// Used by the Market drawer and by the Pin call button on a token card in the chat.
function callPinForm(tk, chat, after) {
  // Call types: Buy and Long win when the price rises, Short and Sell when it falls.
  // SOL itself is bought and sold with USDC; everything else with SOL (same as the swap box).
  const payWith = tk.address === SOL_MINT ? "USDC" : "SOL";
  let dir = "buy";
  const seg = el("div", { class: "seg pin-seg", role: "radiogroup", "aria-label": "Call type" });
  for (const d of ["buy", "long", "short", "sell"]) seg.append(el("button", { type: "button", role: "radio", "aria-checked": String(d === dir), class: d === dir ? "on" : null, text: dirLabel(d), onclick: (ev) => {
    dir = d; drawPlanPick(); seg.querySelectorAll("button").forEach((b) => { b.classList.remove("on"); b.setAttribute("aria-checked", "false"); }); ev.currentTarget.classList.add("on"); ev.currentTarget.setAttribute("aria-checked", "true");
    pinHint.textContent = d === "buy" ? `After pinning you can buy ${tk.symbol || "it"} with ${payWith} from your wallet.` : d === "sell" ? `After pinning you can sell your ${tk.symbol || "tokens"} for ${payWith}.` : "Long and Short are calls. Nothing is traded unless members choose to, with your plan or their own.";
  } }));
  const pinHint = el("p", { class: "small muted pin-hint", text: `After pinning you can buy ${tk.symbol || "it"} with ${payWith} from your wallet.` });
  // Buy, Long and Short calls can carry a plan: members see it and choose to follow it, change it,
  // or just buy or trade. Long and Short plans are exits only, in profit on the money put in.
  let planOn = false;
  const plans = { buy: null, lev: null };
  const eds = {};
  for (const k of ["buy", "lev"]) { eds[k] = planEditor(k === "lev" ? { buys: [{ at: 0, part: 100 }], sells: [{ up: 50, part: 50 }, { up: 100, part: 50 }], stops: [{ down: 40, part: 100 }] } : null, (x) => { plans[k] = x; }, k === "lev"); }
  const kind = () => (dir === "buy" ? "buy" : dir === "long" || dir === "short" ? "lev" : null);
  const planTog = el("button", { type: "button", class: "link small pl-add", onclick: () => { planOn = !planOn; drawPlanPick(); } }, icon("target", 13), el("span"));
  const planWrap = el("div", { class: "pl-pin" }, planTog, eds.buy.el, eds.lev.el);
  function drawPlanPick() {
    planWrap.hidden = !kind();
    eds.buy.el.hidden = !planOn || kind() !== "buy"; eds.lev.el.hidden = !planOn || kind() !== "lev";
    planTog.lastChild.textContent = planOn ? "Remove the plan" : "Add a trade plan";
  }
  drawPlanPick();
  // Pin the same call in more chats: the open chat is ticked; the arrow shows the others.
  const picked = new Set(chat ? [chat.id] : []);
  const others = el("div", { class: "pin-more", hidden: true, role: "group", "aria-label": "Also pin in" });
  // The chat name can be cut short; the "+2" for the other chats never is.
  const label = () => { const n = picked.size - (chat && picked.has(chat.id) ? 1 : 0);
    return [el("span", { class: "pin-t", text: !chat ? "Pin call" : picked.has(chat.id) ? `Pin to ${chat.title}` : `Pin to ${picked.size} chat${picked.size === 1 ? "" : "s"}` }), n && picked.has(chat.id) ? el("b", { class: "pin-n", text: `+${n}` }) : ""]; };
  const fillOthers = () => others.replaceChildren(el("p", { class: "muted small", text: "Also pin this call in" }),
    ...S.convos.filter((c) => !c.archived).map((c) => { const box = el("input", { type: "checkbox", checked: picked.has(c.id), onchange: () => { box.checked ? picked.add(c.id) : picked.delete(c.id); pinGo.replaceChildren(...label()); pinGo.disabled = !picked.size; } });
      return el("label", { class: "pin-chat nt-check" }, box, el("span", { text: c.title || "Chat" })); }));
  const moreBtn = el("button", { type: "button", class: "btn primary pin-arrow", "aria-label": "Pin in more chats", "aria-expanded": "false", disabled: !chat, onclick: () => { others.hidden = !others.hidden; moreBtn.setAttribute("aria-expanded", String(!others.hidden)); if (!others.hidden) fillOthers(); } }, icon("chev", 16));
  const note = el("input", { class: "field", placeholder: "Note (optional)", maxlength: "140", style: "flex:1;min-width:140px" });
  const expiry = el("select", { class: "field", "aria-label": "How long the call stays pinned" },
    el("option", { value: "", text: "Until I unpin it" }), el("option", { value: "24", text: "Ends in 24h" }),
    el("option", { value: "72", text: "Ends in 3 days" }), el("option", { value: "168", text: "Ends in 7 days" }));
  const pinGo = el("button", { class: "btn primary", disabled: !chat, onclick: async () => {
    pinGo.disabled = true;
    const k = kind(), plan = planOn && k ? plans[k] : null;
    if (planOn && k && !plan) { toast("Fix the plan, or remove it"); pinGo.disabled = false; return; }
    const body = { tokenAddress: tk.address, direction: dir, note: note.value.trim() || undefined, expiresInHours: expiry.value ? Number(expiry.value) : null, plan };
    const chats = S.convos.filter((c) => picked.has(c.id));
    const failed = [];
    for (const c of chats) { try { await api("POST", `/api/conversations/${c.id}/calls`, body); } catch (e) { failed.push(`${c.title}: ${errText(e)}`); } }
    const ok = chats.length - failed.length;
    if (failed.length) toast(ok ? `Pinned in ${ok}. Not in ${failed.join("; ")}` : failed.join("; "));
    else toast(`${dirLabel(dir)} call pinned in ${chats.length === 1 ? chats[0].title : chats.length + " chats"}`);
    if (!ok) { pinGo.disabled = false; return; }
    loadCalls(); loadPriceAlerts();
    after(dir, plan);
  } }, ...label());
  const form = el("section", { class: "mk-form", hidden: true }, el("h3", { text: `Pin a call on ${tk.symbol || "this token"}` }),
    seg, pinHint, planWrap, el("div", { class: "row pin-row" }, note, expiry, el("span", { class: "pin-go" }, pinGo, moreBtn)), others,
    el("p", { class: "mk-sub", text: chat ? "Price and risk are saved with the call and can't be edited. You can unpin your own call any time; nothing is posted in the chat. Calls are opinions, not financial advice." : "Follow a chat to pin calls." }));
  return { form, note };
}
// Pin a call, buy, or trade with leverage, straight from a token card in the chat. Opens over the
// chat and stays there: confirm, sign, done, without going to Market.
async function openTokenSheet(address, mode, opts = {}) {
  const md = $("modal"); md.textContent = "";
  const body = el("div", { class: "tks-body" }, el("p", { class: "muted", text: "Loading token…" }));
  const card = el("div", { class: "card tks", role: "document" }, body);
  md.append(card); showDialog(md);
  let tk;
  try { [tk] = await Promise.all([api("GET", `/api/market/tokens/${address}`).then((r) => r.token), phxMarkets()]); }
  catch (e) { body.replaceChildren(el("p", { class: "err", text: errText(e) }), el("div", { class: "row" }, el("button", { class: "btn", text: "Close", onclick: closeModal }))); return; }
  if (md.hidden || !md.contains(card)) return;
  const chat = S.convos.find((c) => c.id === S.convoId) || null;
  const swap = swapForm(tk, chat, opts.side ? {} : opts);
  const pm = phxFor(tk);
  const perp = phxForm(pm?.symbol || null, chat, tk, pm ? null : `${tk.symbol || "This coin"} isn't on Phoenix, so it can't be traded with leverage. You can still buy it, or trade any Phoenix market below.`, opts);
  const pin = callPinForm(tk, chat, (dir, plan) => {
    if ((dir === "buy" || dir === "sell") && askTradeAfterPin()) { swap.setMode(dir); go("buy"); swap.skipAsk(); if (plan) swap.setPlan(plan); swap.form.prepend(el("p", { class: "sw-next", text: dir === "buy" ? `Call pinned. Buy ${tk.symbol || "it"} now? Optional.` : `Call pinned. Sell your ${tk.symbol || "tokens"} now? Optional.` })); }
    else closeModal();
  });
  const forms = { pin: pin.form, buy: swap.form, trade: perp.form };
  const focusOf = { pin: pin.note, buy: swap.amount, trade: perp.amount };
  const tabs = el("div", { class: "seg tks-tabs", role: "tablist", "aria-label": "What to do" });
  const go = (k) => {
    for (const [key, f] of Object.entries(forms)) { f.hidden = key !== k; }
    tabs.querySelectorAll("button").forEach((b) => { const on = b.dataset.k === k; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); });
    if (k === "buy") swap.setMode("buy");
    focusOf[k]?.focus({ preventScroll: true });
  };
  for (const [k, ic, t] of [["pin", "pin", "Pin call"], ["buy", "swap", "Buy"], ["trade", "lever", "Trade"]]) tabs.append(el("button", { type: "button", role: "tab", "data-k": k, onclick: () => go(k) }, icon(ic, 15), t));
  for (const f of Object.values(forms)) f.classList.add("tks-form");
  const ch = num(tk.change24hPct);
  body.replaceChildren(
    el("header", { class: "tks-head" },
      tokenIcon(tk), el("div", { class: "tks-id" }, el("h2", { text: tk.symbol || "Token" }), el("span", { class: "tks-px" }, price(tk.priceUsd), ch != null ? pctEl(ch) : "")),
      el("button", { type: "button", class: "mk-close", "aria-label": "Close", onclick: closeModal }, icon("x", 18))),
    riskVerdict(tk, () => { closeModal(); openMarket(null, address); }), tabs, el("div", { class: "mk-actions" }, pin.form, swap.form, perp.form),
    el("button", { type: "button", class: "link small tks-more", onclick: () => { closeModal(); openMarket(null, address); } }, icon("chart", 14), "Chart and every risk check"));
  go(mode);
}
// ---- Outside token pages: open in a new tab, nothing is embedded ----
const EXPLORERS = { ethereum: ["eth", "ethereum", "etherscan.io", "Etherscan"], base: ["base", "base", "basescan.org", "BaseScan"], bsc: ["bsc", "bsc", "bscscan.com", "BscScan"], hyperevm: ["hyperevm", "hyperevm", "hyperevmscan.io", "HyperEVMScan"] };
function tokenLinks(address, network) {
  const a = (href, text) => el("a", { class: "mk-link", href, target: "_blank", rel: "noopener noreferrer" }, text, icon("out", 12));
  return el("div", { class: "mk-links" }, el("span", { class: "mk-lbl", text: "View on" }), ...(EXPLORERS[network] ? (([gt, ds, host, name]) => [
    a(`https://www.geckoterminal.com/${gt}/tokens/${address}`, "GeckoTerminal"), a(`https://dexscreener.com/${ds}/${address}`, "DexScreener"), a(`https://${host}/token/${address}`, name)])(EXPLORERS[network]) : [
    a(`https://www.geckoterminal.com/solana/tokens/${address}`, "GeckoTerminal"),
    a(`https://dexscreener.com/solana/${address}`, "DexScreener"),
    a(`https://solscan.io/token/${address}`, "Solscan")]));
}

// ---- Swapping through Jupiter ----
// Jupiter finds the route and builds the transaction; the user's own wallet signs it here.
// Maces never holds keys or funds.
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BASES = [{ mint: SOL_MINT, symbol: "SOL", decimals: 9 }, { mint: USDC_MINT, symbol: "USDC", decimals: 6 }];
// "1.5" with 9 decimals -> "1500000000", exactly, no floating point.
function toBase(str, d) {
  const v = String(str).trim().replace(/,/g, "");
  if (!/^\d*\.?\d*$/.test(v) || v === "" || v === ".") return null;
  const [w, f = ""] = v.split(".");
  const out = ((w || "0") + f.padEnd(d, "0").slice(0, d)).replace(/^0+/, "");
  return out || null;
}
function fromBase(str, d) {
  const s0 = String(str).padStart(d + 1, "0");
  const w = s0.slice(0, s0.length - d), f = s0.slice(s0.length - d).replace(/0+$/, "");
  return f ? `${w}.${f}` : w;
}
function fmtAmt(str, d) { const n = Number(fromBase(str, d)); return n >= 1 ? n.toLocaleString(undefined, { maximumFractionDigits: 4 }) : n.toPrecision(4).replace(/0+$/, "").replace(/\.$/, ""); }
const b64ToBytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
function bytesToB64(u) { let s1 = ""; for (let i = 0; i < u.length; i += 0x8000) s1 += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s1); }
// Prepare the local Android bridge ahead of the approval tap. Sign-in uses its own wallet flow.
const androidWallet = /Android/i.test(navigator.userAgent) || navigator.userAgentData?.platform === "Android";
const mobileSigner = androidWallet && import("/assets/mobile-signing.js?v=%MWA%").catch(() => null);
async function signWithWallet(txB64, want = swapWallet()?.address) {
  discoverWallets();
  const ws = [...TRANSACTION_WALLETS];
  if (!ws.length) {
    if (androidWallet && want) {
      const mobile = await mobileSigner;
      if (!mobile) throw new Error("Couldn't load wallet approval. Reload Maces and try again.");
      return mobile.signOnAndroid(txB64, want);
    }
    throw new Error("No wallet here can sign. Connect a Solana wallet to approve this transaction.");
  }
  const connected = (w) => w.accounts?.some((a) => a.address === want);
  ws.sort((a, b) => Number(!!connected(b)) - Number(!!connected(a)));
  for (const w of ws) {
    let accounts = w.accounts?.length ? w.accounts : null;
    if (!accounts?.some((a) => a.address === want)) accounts = (await w.features["standard:connect"].connect()).accounts;
    const account = accounts.find((a) => a.address === want);
    if (!account) continue;
    const [out] = await w.features["solana:signTransaction"].signTransaction({ account, transaction: b64ToBytes(txB64), chain: "solana:mainnet" });
    return bytesToB64(out.signedTransaction);
  }
  throw new Error(`Switch your wallet app to ${short(want || "")}, the wallet picked for this swap, then try again.`);
}
// Settings: every linked wallet. Switched-on wallets add up into one portfolio; the last
// wallet cannot be removed because it is how you sign in.
function walletList() {
  const ws = S.me?.wallets || [];
  const box = el("div", { class: "wl" }, el("div", { class: "wl-h" }, el("b", { text: "Your wallets" }),
    el("span", { class: "muted small", text: ws.length > 1 ? "Switched-on wallets add up into one portfolio. Only you see addresses." : "Only you see the address." })));
  const reload = async () => { S.me = await api("GET", "/api/me"); openSettings("accounts"); };
  ws.forEach((w, i) => {
    const sw = el("input", { type: "checkbox", role: "switch", "aria-label": `Count ${walletName(w, i)} in my portfolio` }); sw.checked = w.enabled !== false;
    sw.addEventListener("change", async () => { try { await api("PUT", `/api/wallets/${w.id}`, { enabled: sw.checked }); await reload(); } catch (e) { sw.checked = !sw.checked; toast(errText(e)); } });
    box.append(el("div", { class: "wl-row" },
      el("span", { class: "wl-ic" }, icon("wallet", 16)),
      el("div", { class: "wl-t" }, el("b", { text: walletName(w, i) }), el("span", { class: "muted small ca", text: short(w.address) + (w.enabled === false ? " · left out of portfolio" : "") })), chainLogos(walletChains(w)),
      ws.length > 1 ? el("label", { class: "wl-sw", title: "Count in my portfolio" }, sw) : "",
      el("button", { type: "button", class: "nt-tool", "aria-label": `Rename ${walletName(w, i)}`, title: "Rename", onclick: (ev) => {
        const t = ev.currentTarget.parentElement.querySelector(".wl-t b");
        const input = el("input", { class: "field small wl-name", value: w.label || "", maxlength: "24", placeholder: walletName(w, i), "aria-label": "Wallet name" });
        const save = async () => { input.disabled = true; try { await api("PUT", `/api/wallets/${w.id}`, { label: input.value.trim() || null }); await reload(); } catch (e) { input.disabled = false; toast(errText(e)); } };
        input.addEventListener("keydown", (k) => { if (k.key === "Enter") { k.preventDefault(); save(); } if (k.key === "Escape") { k.stopPropagation(); reload(); } });
        input.addEventListener("blur", () => { if (!input.disabled) save(); });
        t.replaceWith(input); input.focus(); input.select(); } }, icon("note", 15)),
      el("button", { type: "button", class: "nt-tool", "aria-label": `Remove ${walletName(w, i)}`, title: "Remove", onclick: async () => {
        if (!(await requireRecentWallet())) return;
        // Your only wallet is how you sign in: add the new one first, then remove this one.
        if (w.network !== "evm" && solWallets().length < 2) {
          if (await confirmBox({ title: "Add a Solana wallet first", body: "This is your only Solana wallet, and plans, payments and leverage need one. Add your new wallet, then come back and remove this one. Your calls, notes and settings stay.", ok: "Add a wallet" })) openAddWallet();
          return;
        }
        if (!(await confirmBox({ title: `Remove ${walletName(w, i)}?`, body: "Its coins leave your portfolio and you can no longer sign in or swap with it. You can link it again later. Your wallet app still lists Maces as connected: to remove it there too, open your wallet app's settings, then Connected apps (in Phantom: Settings, Connected apps).", ok: "Remove" }))) return;
        try { await api("DELETE", `/api/wallets/${w.id}`); await reload(); } catch (e) { toast(errText(e)); } } }, icon("trash", 15))));
  });
  box.append(el("button", { type: "button", class: "btn small wl-add", onclick: async () => { if (await requireRecentWallet()) openAddWallet(); } }, icon("plus", 15), "Add a wallet"));
  // Receiving payments: only you choose which wallets friends can pay. They never see an address.
  const rc = el("div", { class: "wl rc" }, el("div", { class: "wl-h" }, el("b", { text: "Receiving payments" }),
    el("span", { class: "muted small", text: solWallets().length > 1 ? "Friends pay into a wallet you choose. Set a default to skip choosing each time." : "Friends in your chats can send to this wallet. They never see the address." })));
  const put = async (w, body) => { try { if (!(await requireRecentWallet())) { await reload(); return; } await api("PUT", "/api/pay/receiving", { walletId: w.id, ...body }); await reload(); } catch (e) { toast(errText(e)); await reload(); } };
  solWallets().forEach((w, i) => {
    const sw = el("input", { type: "checkbox", role: "switch", "aria-label": `${walletName(w, i)} can receive payments`, checked: w.canReceive !== false, disabled: !!S.me?.judge,
      onchange: () => put(w, { canReceive: sw.checked }) });
    rc.append(el("div", { class: "wl-row" }, el("span", { class: "wl-ic" }, icon("wallet", 16)),
      el("div", { class: "wl-t" }, el("b", { text: walletName(w, i) }), el("span", { class: "muted small", text: w.canReceive === false ? "Can't receive" : w.isDefault ? "Default for payments" : "Can receive" })),
      solWallets().length > 1 && w.canReceive !== false ? el("button", { type: "button", class: "btn small" + (w.isDefault ? " on" : ""), "aria-pressed": String(!!w.isDefault), disabled: !!S.me?.judge,
        text: w.isDefault ? "Default" : "Make default", onclick: () => put(w, { isDefault: !w.isDefault }) }) : "",
      el("label", { class: "wl-sw", title: "Can receive payments" }, sw)));
  });
  rc.append(el("p", { class: "muted small", text: "Wallet compromised? Add a new wallet, then remove the old one with its bin icon above. Nothing is paid into it after that, and its trades leave your portfolio." }));
  box.append(rc);
  return box;
}
async function requireRecentWallet() {
  try {
    if ((await api("GET", "/api/me/devices")).verified) return true;
    openAddWallet(true);
  } catch (e) { toast(errText(e)); }
  return false;
}
// ---- Ethereum-style wallets: one address covers Ethereum, Base, BNB Chain and HyperEVM ----
const EVM_CHAINS = ["ethereum", "base", "bsc", "hyperevm"];
const EVM_INFO = {
  ethereum: { id: 1, coin: "ETH", wrapped: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", rpc: "https://ethereum-rpc.publicnode.com", scan: "https://etherscan.io" },
  base: { id: 8453, coin: "ETH", wrapped: "0x4200000000000000000000000000000000000006", rpc: "https://mainnet.base.org", scan: "https://basescan.org" },
  bsc: { id: 56, coin: "BNB", wrapped: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", rpc: "https://bsc-dataseed.bnbchain.org", scan: "https://bscscan.com" },
  hyperevm: { id: 999, coin: "HYPE", wrapped: "0x5555555555555555555555555555555555555555", rpc: "https://rpc.hyperliquid.xyz/evm", scan: "https://hyperevmscan.io" },
};
// Only for signing prediction trades: Maces shows no coins there.
const POLYGON = { id: 137, name: "Polygon", coin: "POL", rpc: "https://polygon.drpc.org", scan: "https://polygonscan.com" };
const EVM_NATIVE = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const solWallets = () => (S.me?.wallets || []).filter((w) => w.network !== "evm");
const evmWallets = () => (S.me?.wallets || []).filter((w) => w.network === "evm");
const walletChains = (w) => w.network === "evm" ? EVM_CHAINS : ["solana"];
const chainLogos = (ns) => el("span", { class: "lg" }, ...ns.map(chainLogo));
// The wallets offered by name, in this order. Any other wallet in the browser is listed after them.
const encU = encodeURIComponent;
const WALLET_APPS = [
  { id: "app.phantom", name: "Phantom", img: "/assets/img/wallet-phantom.svg", get: "https://phantom.com/download", open: (u) => `https://phantom.com/ul/browse/${encU(u)}?ref=${encU(location.origin)}` },
  { id: "io.zerion.wallet", name: "Zerion", img: "/assets/img/wallet-zerion.png", get: "https://zerion.io/download", wc: (uri) => `zerion://wc?uri=${encU(uri)}` },
  { id: "com.coinbase.wallet", name: "Base app", img: "/assets/img/wallet-base.svg", get: "https://www.coinbase.com/wallet/downloads", open: (u) => `https://go.cb-w.com/dapp?cb_url=${encU(u)}` },
  { id: "io.metamask", name: "MetaMask", img: "/assets/img/wallet-metamask.svg", get: "https://metamask.io/download", open: (u) => `https://link.metamask.io/dapp/${u.replace(/^https?:\/\//, "")}` },
];
const handset = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
// Wallets in this browser announce themselves (EIP-6963), so none of them has to be the "main" one.
const EVMW = new Map();
window.addEventListener("eip6963:announceProvider", (ev) => {
  const { info, provider } = ev.detail || {};
  if (!info?.rdns || typeof provider?.request !== "function" || EVMW.has(info.rdns)) return;
  EVMW.set(info.rdns, { id: info.rdns, name: String(info.name || "Wallet").slice(0, 24), icon: /^data:image\//.test(info.icon || "") ? info.icon : null, provider });
  if (!S.me && !$("onboarding").hidden) renderObWallet();
});
const askEvmWallets = () => window.dispatchEvent(new Event("eip6963:requestProvider"));
askEvmWallets();
function evmFound() {
  askEvmWallets();
  const list = [...EVMW.values()];
  // Some wallets' own browsers only offer the older single slot.
  if (!list.length && typeof window.ethereum?.request === "function") list.push({ id: "browser", name: window.ethereum.isPhantom ? "Phantom" : window.ethereum.isMetaMask ? "MetaMask" : "Browser wallet", icon: null, provider: window.ethereum });
  const rank = (w) => { const i = WALLET_APPS.findIndex((a) => a.id === w.id || a.name === w.name); return i < 0 ? 99 : i; };
  return list.sort((a, b) => rank(a) - rank(b));
}
async function evmAsk(provider, method, params) {
  try { return await provider.request({ method, ...(params ? { params } : {}) }); }
  catch (e) {
    if (e?.code === 4001 || e?.code === 5000 || /reject|denied|cancel/i.test(e?.message || "")) throw Object.assign(new Error("You cancelled in your wallet."), { cancelled: true });
    throw Object.assign(new Error(String(e?.message || "Your wallet couldn't do that.").slice(0, 160)), { code: e?.code });
  }
}
// Connect a wallet and sign one message. Signed in, this adds it to your account; signed out, it signs in with one you already added.
async function linkEvm(w, { link, verifyOnly = false } = {}) {
  const accounts = await evmAsk(w.provider, "eth_requestAccounts"), address = String(accounts?.[0] || "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(address)) throw new Error("The wallet did not share an account");
  if (verifyOnly && !evmWallets().some((x) => x.address === address)) throw new Error("Choose a wallet already linked to this account.");
  const { nonce, message } = await api("POST", "/api/auth/evm/nonce", { address, ...(link ? { link } : {}) });
  const hex = "0x" + [...new TextEncoder().encode(message)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const signature = await evmAsk(w.provider, "personal_sign", [hex, address]);
  const r = await api("POST", "/api/auth/evm/verify", { address, nonce, signature, name: w.name });
  localStorage.setItem("maces.evm." + address, w.id);
  return { address, ...r };
}
// WalletConnect: for wallets on another device, and for phone wallets without a browser of their own.
let wcModule = null;
const loadWc = () => (wcModule ??= import("/assets/walletconnect.js?v=%WCV%").catch(() => { wcModule = null; throw new Error("Couldn't load WalletConnect. Check your connection and try again."); }));
const wcId = () => S.me?.walletConnect || null;
const wcWallet = (provider) => ({ id: "walletconnect", name: String(provider.name || "WalletConnect").slice(0, 24), provider });
async function connectWc(box, app, onWallet, onError) {
  box.replaceChildren(el("p", { class: "muted small", text: "Getting a code…" }));
  try {
    const wc = await loadWc();
    const provider = await wc.connect(wcId(), async (uri) => {
      if (!box.isConnected) return;
      const copy = el("button", { type: "button", class: "btn small", onclick: () => navigator.clipboard.writeText(uri).then(() => toast("Code copied. Paste it in your wallet's WalletConnect screen."), () => toast("Couldn't copy the code")) }, icon("copy", 14), "Copy code");
      if (handset) box.replaceChildren(el("p", { class: "small", text: app ? `Approve Maces in ${app.name}, then come back here.` : "Approve Maces in your wallet, then come back here." }),
        el("div", { class: "row" }, el("a", { class: "btn primary", href: app ? app.wc(uri) : uri }, app ? `Open ${app.name}` : "Open my wallet"), copy));
      else box.replaceChildren(el("img", { class: "aw-qr", src: await wc.qr(uri), alt: "WalletConnect code", width: 220, height: 220 }), el("p", { class: "small", text: "Scan this with your phone wallet, then approve Maces there." }), copy);
    });
    if (!box.isConnected) return;
    box.replaceChildren(el("p", { class: "small", text: "Connected. Now approve the message in your wallet." }));
    await onWallet(wcWallet(provider));
  } catch (e) { if (box.isConnected) { box.replaceChildren(); onError(e); } }
}

function openAddWallet(mode) {
  const verifyOnly = mode === true, md = $("modal"), before = new Set((S.me?.wallets || []).map((w) => w.id));
  md.textContent = "";
  const err = el("p", { class: "err small", role: "alert" }), wcBox = el("div", { class: "aw-wc", "aria-live": "polite" });
  const finish = async (r) => {
    // Signing in again as yourself refreshes this browser's session, so the live feed reconnects.
    if (!r.added && liveSrc) { liveSrc.close(); liveSrc = null; startLive(); }
    S.me = await api("GET", "/api/me"); closeModal();
    if (verifyOnly) toast("Wallet verified. Repeat your change within five minutes.");
    else if (r.added) { myCoinsP = null; toast(`Added ${short(r.address)}. Its coins join your portfolio in a minute.`); setTimeout(() => { myCoinsP = null; if (isMe()) loadMeFull(); }, 20_000); }
    else toast(`${short(r.address)} is already linked. Switch to another account in your wallet app to add a different one.`);
    openSettings("accounts");
  };
  const pick = (btn, link) => async () => {
    err.textContent = ""; btn.disabled = true;
    try { await finish(await link()); } catch (e) { err.textContent = errText(e); btn.disabled = false; }
  };
  const inside = (img, name, sub, chains) => [img ? el("img", { src: img, alt: "", width: 36, height: 36 }) : el("span", { class: "wl-ic" }, icon("wallet", 18)),
    el("span", { class: "grow" }, el("b", { text: name }), el("small", { class: "muted", text: sub })), chainLogos(chains)];
  const row = (img, name, sub, chains, link) => { const b = el("button", { type: "button", class: "aw-row" }, ...inside(img, name, sub, chains)); b.onclick = pick(b, link); return b; };
  const sol = [...WALLETS.values()], evm = S.me?.evm ? evmFound() : [];
  const legacy = !sol.length && (window.phantom?.solana || window.solana);
  if (legacy) sol.push({ name: "Solana wallet", legacy });
  const HERE = "Found in this browser", rows = [];
  const appOf2 = (w) => WALLET_APPS.find((a) => a.id === w.id || a.name === w.name);
  const solRow = (w) => row(w.icon || appOf2(w)?.img, w.name, HERE, ["solana"], () => linkWallet(w, verifyOnly));
  const evmRow = (w) => row(w.icon || appOf2(w)?.img, w.name, HERE, EVM_CHAINS, () => linkEvm(w, { verifyOnly }));
  const usedSol = new Set(), usedEvm = new Set(), waiting = [];
  for (const app of WALLET_APPS) {
    for (const w of sol) if (w.name === app.name) { rows.push(solRow(w)); usedSol.add(w); }
    const mine = evm.find((w) => appOf2(w) === app);
    if (mine) { rows.push(evmRow(mine)); usedEvm.add(mine); continue; }
    if (verifyOnly || !S.me?.evm) continue;
    if (handset && app.open) {
      // The one-time link opens Maces inside that app, where its wallet can sign.
      const a = el("a", { class: "aw-row", "aria-disabled": "true" }, ...inside(app.img, app.name, "Opens Maces in the app", EVM_CHAINS));
      a.addEventListener("click", (ev) => { if (!a.href) { ev.preventDefault(); err.textContent = "One moment, getting your link. Tap again."; } });
      waiting.push([a, app]); rows.push(a);
    } else if (handset && app.wc) {
      const b = el("button", { type: "button", class: "aw-row" }, ...inside(app.img, app.name, wcId() ? "Connects to the app" : "Copies a link for its browser", EVM_CHAINS));
      b.onclick = () => { err.textContent = ""; if (wcId()) return connectWc(wcBox, app, async (w) => finish(await linkEvm(w)), (e) => { err.textContent = errText(e); });
        if (!oneTime) return void (err.textContent = "One moment, getting your link. Tap again.");
        navigator.clipboard.writeText(oneTime).then(() => { wcBox.replaceChildren(el("p", { class: "small", text: `Link copied. In ${app.name}, open its browser, paste the link and approve. It works once, for 10 minutes.` })); }, () => { err.textContent = "Couldn't copy the link."; }); };
      rows.push(b);
    } else if (!handset) rows.push(el("a", { class: "aw-row off", href: app.get, target: "_blank", rel: "noopener noreferrer" }, ...inside(app.img, app.name, "Not in this browser. Get it", EVM_CHAINS)));
  }
  rows.push(...sol.filter((w) => !usedSol.has(w)).map(solRow), ...evm.filter((w) => !usedEvm.has(w)).map(evmRow));
  if (wcId()) {
    const b = el("button", { type: "button", class: "aw-row" }, ...inside("/assets/img/wallet-walletconnect.svg", "WalletConnect", "Any other phone wallet", EVM_CHAINS));
    b.onclick = () => { err.textContent = ""; void connectWc(wcBox, null, async (w) => finish(await linkEvm(w, { verifyOnly })), (e) => { err.textContent = errText(e); }); };
    rows.push(b);
  }
  let oneTime = null;
  if (waiting.length || (handset && !verifyOnly && S.me?.evm)) {
    api("POST", "/api/auth/evm/link", {}).then((r) => { oneTime = r.url; for (const [a, app] of waiting) { a.href = app.open(r.url); a.removeAttribute("aria-disabled"); } }).catch((e) => { err.textContent = errText(e); });
    // The wallet is added in the other app: notice it here when you come back.
    const look = async () => {
      if (md.hidden || !md.contains(err)) return document.removeEventListener("visibilitychange", look);
      if (document.visibilityState !== "visible") return;
      const me = await api("GET", "/api/me").catch(() => null), made = me?.wallets.find((w) => !before.has(w.id));
      if (made) { document.removeEventListener("visibilitychange", look); await finish({ added: true, address: made.address }); }
    };
    document.addEventListener("visibilitychange", look);
  }
  const ws = verifyOnly ? [] : S.me?.wallets || [];
  const mine = ws.map((w, i) => { const v = el("b", { class: "aw-v" }); api("GET", `/api/wallets/${w.id}/portfolio`).then((p) => { v.textContent = usd(p.totalValueUsd, { whole: num(p.totalValueUsd) >= 100 }); }).catch(() => {});
    return el("div", { class: "aw-mine" }, el("span", { class: "grow" }, el("b", { text: walletName(w, i) }), el("small", { class: "muted", text: short(w.address) })), chainLogos(walletChains(w)), v); });
  md.append(el("div", { class: "card aw" }, el("div", { class: "aw-h" }, el("h2", { text: verifyOnly ? "Verify your wallet" : "Add a wallet" }), el("button", { type: "button", class: "icon-btn", "aria-label": "Close", onclick: () => closeModal() }, icon("x", 18))),
    el("p", { class: "muted aw-lead", text: verifyOnly ? "Use a wallet already linked to this account and sign one message. Then repeat your change." : "Pick a wallet and sign one message. It proves the wallet is yours. It can't move money." }),
    rows.length ? el("div", { class: "aw-list" }, ...rows)
      : verifyOnly ? el("button", { class: "btn primary", text: "Sign out to verify at sign-in", onclick: async () => {
        try { await api("POST", "/api/auth/logout"); location.replace("/"); } catch (e) { err.textContent = errText(e); }
      } }) : el("p", { class: "muted small", text: "No wallet found in this browser. Open Maces inside your wallet app, or install a wallet extension, then try again." }),
    wcBox, err,
    mine.length ? el("h3", { class: "aw-sub", text: "Your wallets" }) : "", mine.length ? el("div", { class: "aw-card" }, ...mine) : ""));
  showDialog(md);
}
// ?add=<one-time link>: this browser is a wallet app's own. It adds that wallet to the account that made the link, nothing else.
async function addHere(token) {
  history.replaceState(null, "", location.pathname);
  $("workspace").hidden = true; $("onboarding").hidden = true;
  const card = el("div", { class: "card aw" }), page = el("main", { class: "aw-page" }, card);
  document.body.append(page);
  const show = (title, ...kids) => card.replaceChildren(el("div", { class: "aw-h" }, el("h2", { text: title })), ...kids);
  const err = el("p", { class: "err small", role: "alert" });
  let who;
  try { who = (await api("GET", "/api/auth/evm/link/" + encU(token))).account; } catch (e) { return show("Link expired", el("p", { class: "muted", text: errText(e) })); }
  const go = el("button", { type: "button", class: "btn primary aw-go", onclick: async () => {
    err.textContent = ""; go.disabled = true;
    const w = evmFound()[0];
    try {
      if (!w) throw new Error("This browser has no wallet. Open the link inside your wallet app's browser.");
      const r = await linkEvm(w, { link: token });
      show(r.added ? "Wallet added" : "Already linked", el("p", {}, icon("check", 16), ` ${short(r.address)} is in your Maces portfolio.`),
        el("p", { class: "muted small", text: "Go back to the browser you came from. To swap with this wallet on your phone, use Maces here." }),
        el("button", { type: "button", class: "btn aw-go", text: "Use Maces here", onclick: async () => { try { await linkEvm(w); page.remove(); await boot(); } catch (e) { toast(errText(e)); } } }));
    } catch (e) { err.textContent = errText(e); go.disabled = false; }
  } }, "Add this wallet");
  show("Add this wallet", el("p", { class: "muted aw-lead", text: "Sign one message to add it. It can't move money." }), el("div", { class: "aw-card" }, el("div", { class: "aw-mine" }, el("span", { class: "grow" }, el("small", { class: "muted", text: "Maces account" }), el("b", { text: who })))),
    el("p", { class: "muted small", text: "Not your account? Close this page and don't sign." }), err, go);
}
// The provider that holds this address, on the right chain, ready to send.
async function evmSender(address, n) {
  const found = evmFound(), used = localStorage.getItem("maces.evm." + address);
  if (wcId() && (used === "walletconnect" || !found.length)) { const p = await (await loadWc()).current(wcId()).catch(() => null); if (p) found.unshift(wcWallet(p)); }
  const holds = async (w, ask) => ((await evmAsk(w.provider, ask ? "eth_requestAccounts" : "eth_accounts").catch((e) => { if (ask) throw e; return []; })) || []).some((a) => String(a).toLowerCase() === address);
  // The wallet you added this address with goes first: two wallets can hold the same address.
  found.sort((a, b) => (b.id === used) - (a.id === used));
  let w = null;
  for (const x of found) if (await holds(x)) { w = x; break; }
  if (!w) { const x = found.find((f) => f.id === used) || (found.length === 1 ? found[0] : null); if (x && (await holds(x, true))) w = x; }
  if (!w) throw new Error(`Open your wallet and switch to ${short(address)}, then try again.`);
  const info = n === "polygon" ? POLYGON : EVM_INFO[n], chainId = "0x" + info.id.toString(16);
  const on = async () => Number(await evmAsk(w.provider, "eth_chainId")) === info.id;
  if (!(await on())) {
    try { await evmAsk(w.provider, "wallet_switchEthereumChain", [{ chainId }]); }
    catch (e) {
      if (e.cancelled || (e.code !== 4902 && e.code !== -32603)) throw e;
      await evmAsk(w.provider, "wallet_addEthereumChain", [{ chainId, chainName: networks[n] || info.name, nativeCurrency: { name: info.coin, symbol: info.coin, decimals: 18 }, rpcUrls: [info.rpc], blockExplorerUrls: [info.scan] }]);
    }
    if (!(await on())) throw new Error(`Switch your wallet to ${networks[n] || info.name}, then try again.`);
  }
  return { ask: (method, params) => evmAsk(w.provider, method, params), send: (tx) => evmAsk(w.provider, "eth_sendTransaction", [{ from: address, to: tx.to, data: tx.data, value: tx.value, chainId, ...(tx.gas ? { gas: tx.gas } : {}) }]) };
}
const evmSwapWallet = () => { const ws = evmWallets(), id = Number(localStorage.getItem("maces.evmWallet")); return ws.find((w) => w.id === id) || ws[0] || null; };
const evmCoinInfo = (n, address) => api("GET", `/api/evm/${n}/coins/${address}`).then((r) => r.coin);

// ---- Swap on Ethereum, Base, BNB Chain or HyperEVM, through KyberSwap. Same box as the Solana one. ----
function fundingWallet(ws,current,key,refresh,label="From"){
  if(!current)return "";
  const items=ws.map(w=>[String(w.id),walletName(w,S.me.wallets.indexOf(w))+" · "+short(w.address)]);
  const box=el("div",{class:"sw-wallet"},el("span",{class:"muted small",text:label}));
  const draw=id=>{
    const choose=items.length===1?el("span",{class:"wallet-single"},icon("wallet",15),items[0][1]):
      pickMenu({label,menu:"Choose a wallet",items,value:id,face:icon("wallet",15),change:next=>{
        localStorage.setItem(key,next);draw(next);refresh();box.lastChild.focus({preventScroll:true});
      }});
    box.replaceChildren(box.firstChild,choose);
  };
  draw(String(current.id));return box;
}
function evmSwapForm(tk, n) {
  const wrapped = EVM_INFO[n].wrapped, isMajor = (a) => a === EVM_NATIVE || majors.some((m) => m.address === a);
  let majors = [], coins = [], quote = null, quotedAt = 0, seq = 0, timer = null, busy = false, slippage = 100, touched = false;
  const native = { address: EVM_NATIVE, isNative: true, symbol: EVM_INFO[n].coin, decimals: 18 };
  // ETH's own page is its wrapped contract; what you buy there is ETH.
  let pay = native, get = tk && tk.address.toLowerCase() !== wrapped ? { address: tk.address.toLowerCase(), symbol: tk.symbol, name: tk.name, imageUrl: tk.imageUrl, priceUsd: tk.priceUsd, risk: tk.risk } : null;
  let want = tk && !get ? "native" : null;
  const amount = el("input", { class: "ps-amt", inputmode: "decimal", placeholder: "0", autocomplete: "off", "aria-label": "Amount you pay" });
  const outAmt = el("output", { class: "ps-amt ps-out", "aria-live": "polite" });
  const payUsd = el("span", { class: "ps-usd" }), getUsd = el("span", { class: "ps-usd" }), payBal = el("span", { class: "ps-bal" }), getBal = el("span", { class: "ps-bal" });
  const payTok = el("button", { type: "button", class: "ps-tok", onclick: () => openPick("pay") }), getTok = el("button", { type: "button", class: "ps-tok", onclick: () => openPick("get") });
  const half = el("button", { type: "button", class: "ps-mini", text: "Half", onclick: () => fill(2n) }), max = el("button", { type: "button", class: "ps-mini", text: "Max", onclick: () => fill(1n) });
  const flip = el("button", { type: "button", class: "ps-flip", "aria-label": "Flip: swap what you pay and what you receive", title: "Flip", onclick: () => {
    if (!get) return;
    const next = quote && get.decimals != null ? fromBase(quote.amountOut, get.decimals) : "";
    [pay, get] = [get, pay]; amount.value = next; riskOk.checked = false;
    flip.classList.remove("is-flipping"); void flip.offsetWidth; flip.classList.add("is-flipping"); requote();
  } }, icon("flip", 18));
  const details = el("div", { class: "ps-details ev-card" }), status = el("div", { class: "ps-status", role: "status", "aria-live": "polite" });
  const riskOk = el("input", { type: "checkbox", role: "switch", "aria-label": "I understand the risk", onchange: () => sync() }), riskBox = el("div", { class: "ps-risk" });
  const go = el("button", { class: "btn primary sw-go ps-go", disabled: true, onclick: () => (evmSwapWallet() ? openReview() : addOne()) }, "Review swap");
  const addOne = async () => { if (await requireRecentWallet()) openAddWallet(); };
  const ws = evmWallets();
  const from=fundingWallet(ws,evmSwapWallet(),"maces.evmWallet",()=>{coins=[];draw();loadCoins();requote()});
  const main = el("div", { class: "ps-main" },
    el("div", { class: "ps-box" }, el("div", { class: "ps-lbl" }, el("span", { text: "You pay" }), el("span", { class: "ps-lbl-r" }, payBal, half, max)), el("div", { class: "ps-line" }, amount, payTok), payUsd), flip,
    el("div", { class: "ps-box" }, el("div", { class: "ps-lbl" }, el("span", { text: "You receive" }), el("span", { class: "ps-lbl-r" }, getBal)), el("div", { class: "ps-line" }, outAmt, getTok), getUsd),
    status, details, riskBox, go, el("p", { class: "mk-sub", text: `Both coins are on ${networks[n]}. Your wallet signs; Maces never holds your funds. Not financial advice.` }));
  const pick = el("div", { class: "ps-pick", hidden: true }), review = el("div", { class: "ev-review", hidden: true });
  const heading = el("h3", { text: "Swap" }), top = el("div", { class: "sw-top" }, heading, from);
  const form = el("section", { class: "mk-form sw ps ev", hidden: true }, top, main, pick, review);
  amount.addEventListener("input", () => { amount.classList.toggle("ps-long", amount.value.length > 9); requote(); });

  // What this wallet holds on this chain, from its own last reading.
  function loadCoins() {
    const w = evmSwapWallet();
    if (!w) return Promise.resolve();
    return api("GET", `/api/wallets/${w.id}/portfolio`).then((v) => {
      if (evmSwapWallet()?.id !== w.id) return;
      coins = [...(v.holdings || []), ...(v.spam || [])].filter((x) => x.network === n && num(x.amount) > 0).map((x) => ({ address: x.address, isNative: x.isNative, network: n, symbol: x.symbol, name: x.name, imageUrl: x.imageUrl, amount: x.amount, priceUsd: x.priceUsd, valueUsd: x.valueUsd, risk: x.risk }));
      draw();
    }).catch(() => { coins = []; draw(); });
  }
  loadCoins();
  api("GET", `/api/evm/${n}/coins`).then((r) => {
    majors = r.coins;
    const eth = majors.find((c) => c.address === EVM_NATIVE), usd1 = majors.find((c) => c.symbol === "USDC") || majors[1];
    if (eth) Object.assign(native, eth);
    if (want && !touched) { pay = usd1; get = native; } else if (!get && !touched) get = usd1;
    want = null; draw(); requote();
  }).catch((e) => { status.replaceChildren(el("span", { class: "err small", text: errText(e) })); });
  if (get) evmCoinInfo(n, get.address).then((c) => { const known = [pay, get].find((t) => t?.address === c.address); if (known) Object.assign(known, { decimals: c.decimals, priceUsd: known.priceUsd ?? c.priceUsd, imageUrl: known.imageUrl || c.imageUrl }); draw(); requote(); }).catch((e) => { status.replaceChildren(el("span", { class: "err small", text: errText(e) })); });

  const heldOf = (t) => t && coins.find((c) => c.address === t.address);
  function fill(part) {
    const h = heldOf(pay), whole = h && toBase(h.amount, pay.decimals); if (!whole) return;
    let v = BigInt(whole) / part;
    // Keep enough ETH or BNB to pay the network fee, more on Ethereum where fees are higher.
    if (pay.isNative && part === 1n) { const keep = n === "ethereum" ? 3000000000000000n : n === "bsc" ? 1000000000000000n : 200000000000000n; v = v > keep ? v - keep : 0n; }
    amount.value = v ? fromBase(String(v), pay.decimals) : ""; amount.classList.toggle("ps-long", amount.value.length > 9); requote();
  }
  function tokBtn(b, t) { b.replaceChildren(...(t ? [tokenIcon({ ...t, network: n }), el("b", { text: t.symbol || short(t.address) })] : [el("b", { text: "Pick a coin" })]), icon("chev", 16)); b.setAttribute("aria-label", `${b === payTok ? "Pay with" : "Receive"} ${t?.symbol || "a coin"}, change`); }
  function draw() {
    tokBtn(payTok, pay); tokBtn(getTok, get);
    const hp = heldOf(pay), hg = heldOf(get), v = num(amount.value);
    payBal.textContent = hp ? `${compact(hp.amount)} ${pay.symbol || ""}` : coins.length ? `0 ${pay.symbol || ""}` : "";
    getBal.textContent = hg ? `${compact(hg.amount)} ${get.symbol || ""}` : "";
    half.hidden = max.hidden = !hp || pay.decimals == null;
    payUsd.textContent = v && num(pay.priceUsd) ? usd(v * num(pay.priceUsd)) : "";
    const lvl = !get || isMajor(get.address) ? "ok" : get.risk?.level;
    riskBox.replaceChildren(lvl === "danger" ? el("label", { class: "sw-risk danger" }, riskOk, el("span", {}, el("b", { text: `Maces rates ${get.symbol || "this token"} Danger. ` }), riskWhy(lvl, riskList(get)) + ". I understand and still want to buy."))
      : lvl === "caution" ? el("p", { class: "sw-risk caution" }, icon("warn", 14), el("span", {}, el("b", { text: `${get.symbol || "This token"}, caution: ` }), riskWhy(lvl, riskList(get)))) : "");
    sync();
  }
  const gated = () => get && !isMajor(get.address) && get.risk?.level === "danger" && !riskOk.checked;
  function sync() {
    if (!evmSwapWallet()) { go.disabled = !!S.me?.judge; go.textContent = `Add a wallet for ${networks[n]}`; return; }
    go.disabled = busy || !quote || quote.enough === false || quote.enoughGas === false || gated();
    go.textContent = quote ? "Review swap" : amount.value.trim() ? "Swap" : "Type an amount";
  }
  function requote() {
    const my = ++seq; clearTimeout(timer); quote = null; details.replaceChildren(); details.hidden = true; outAmt.textContent = ""; getUsd.textContent = ""; status.textContent = ""; draw();
    if (!get || pay.decimals == null || get.decimals == null) return;
    const amt = toBase(amount.value, pay.decimals);
    if (!amt) { if (amount.value.trim()) status.textContent = "Type an amount, like 0.5"; return; }
    outAmt.textContent = "…";
    timer = setTimeout(async () => {
      try {
        const w = evmSwapWallet(), r = await api("GET", `/api/evm/quote?network=${n}&tokenIn=${pay.address}&tokenOut=${get.address}&amount=${amt}&slippage=${slippage}` + (w ? `&walletId=${w.id}` : ""));
        if (my !== seq) return;
        quote = r.quote; quotedAt = Date.now(); drawQuote();
      } catch (e) { if (my === seq) { outAmt.textContent = ""; status.replaceChildren(el("span", { class: "err small", text: errText(e) })); } }
      sync();
    }, 450);
  }
  const feeText = () => quote.gasUsd == null ? "Shown in your wallet" : quote.gasUsd < 0.01 ? `under $0.01 in ${quote.gasCoin}` : `about ${usd(quote.gasUsd)} in ${quote.gasCoin}`;
  const least = () => `${fmtAmt(quote.minOut, get.decimals)} ${get.symbol || ""}`;
  function drawQuote() {
    const nIn = Number(fromBase(quote.amountIn, pay.decimals)), nOut = Number(fromBase(quote.amountOut, get.decimals));
    outAmt.textContent = fmtAmt(quote.amountOut, get.decimals); outAmt.classList.toggle("ps-long", outAmt.textContent.length > 9);
    const vOut = num(get.priceUsd) ? nOut * num(get.priceUsd) : quote.outUsd, vIn = num(pay.priceUsd) ? nIn * num(pay.priceUsd) : quote.inUsd;
    getUsd.textContent = vOut ? usd(vOut) : "";
    const row = (k, v, cls) => el("div", { class: "ps-d" + (cls ? " " + cls : "") }, el("span", { text: k }), v?.nodeType ? v : el("b", { text: v }));
    const rows = [row("Chain", el("b", {}, chainLogo(n), networks[n]))];
    if (vIn && vOut) { const gap = (vOut / vIn - 1) * 100; rows.push(row("Price vs market", Math.abs(gap) < 0.05 ? "At market" : `${Math.abs(gap).toFixed(gap > -10 ? 1 : 0)}% ${gap > 0 ? "better" : "worse"}`, gap < -5 ? "warn" : "")); }
    rows.push(row("Network fee", feeText()), row("Least you get", least()),
      row("Price can move", el("select", { class: "ev-slip", "aria-label": "How much the price can move before the swap stops", onchange: (ev) => { slippage = Number(ev.target.value); requote(); } },
        ...[[50, "0.5%"], [100, "1%"], [300, "3%"]].map(([v, t]) => { const o = el("option", { value: String(v), text: t }); o.selected = v === slippage; return o; }))),
      row("Route", "KyberSwap" + (quote.venues.length ? ` · ${quote.venues[0][0].toUpperCase() + quote.venues[0].slice(1)}${quote.venues.length > 1 ? ` +${quote.venues.length - 1}` : ""}` : "")));
    details.replaceChildren(...rows); details.hidden = false;
    const low = quote.enough === false ? `This wallet has ${fmtAmt(quote.balance, pay.decimals)} ${pay.symbol || ""} on ${networks[n]}.` : quote.enoughGas === false ? `Not enough ${quote.gasCoin} on ${networks[n]} for the network fee. Add a little ${quote.gasCoin} first.` : "";
    status.replaceChildren(low ? el("span", { class: "err small", text: low }) : "");
    draw();
  }
  function openPick(side) {
    const q = el("input", { type: "search", class: "field ps-q", placeholder: "Search name, ticker or address", autocomplete: "off", "aria-label": "Search coins" });
    const list = el("div", { class: "ps-list", role: "listbox", "aria-label": side === "pay" ? "Coin to pay with" : "Coin to receive" }), cur = side === "pay" ? pay : get;
    const note = (t, cls = "muted") => el("p", { class: cls + " small ps-empty", text: t });
    const choose = async (x) => {
      list.replaceChildren(note("Loading…"));
      let t;
      try {
        const [c, m] = await Promise.all([x.decimals != null ? x : evmCoinInfo(n, x.address), x.address === EVM_NATIVE || isMajor(x.address) ? null : api("GET", tokenUrl({ network: n, address: x.address })).then((r) => r.token).catch(() => null)]);
        t = { ...c, symbol: c.symbol || x.symbol, name: c.name || x.name, imageUrl: c.imageUrl || x.imageUrl, risk: m?.risk || (x.risk?.level ? x.risk : { level: isMajor(x.address) ? "ok" : "not_checked", checks: [] }) };
      } catch (e) { list.replaceChildren(note(errText(e), "err")); return; }
      touched = true; riskOk.checked = false;
      const other = side === "pay" ? get : pay;
      if (t.address === other?.address) [pay, get] = [get, pay]; else if (side === "pay") pay = t; else get = t;
      closePick(); amount.focus({ preventScroll: true }); requote();
    };
    const fillList = (found = null) => {
      const ql = q.value.trim().toLowerCase(), m = (x) => !ql || (x.symbol || "").toLowerCase().includes(ql) || (x.name || "").toLowerCase().includes(ql) || x.address === ql;
      const row = (x) => coinRow({ ...x, network: n, risk: x.risk?.level }, () => choose(x), x.address === cur?.address);
      const mine = coins.filter(m), pop = majors.filter((x) => m(x) && !coins.some((c) => c.address === x.address)), extra = (found || []).filter((x) => evmNet(x) === n && !mine.some((c) => c.address === x.address) && !pop.some((c) => c.address === x.address)), parts = [];
      if (mine.length) parts.push(el("h4", { class: "ps-h", text: "Your coins" }), ...mine.map(row));
      if (pop.length) parts.push(el("h4", { class: "ps-h", text: "Popular" }), ...pop.map(row));
      if (extra.length) parts.push(el("h4", { class: "ps-h", text: "Results" }), ...extra.map((x) => coinRow({ ...x, risk: num(x.liquidityUsd) < 10000 ? "danger" : num(x.liquidityUsd) < 50000 ? "caution" : null }, () => choose(x), x.address === cur?.address)));
      list.replaceChildren(...(parts.length ? parts : [note(found ? `Nothing found on ${networks[n]}. Try the contract address.` : ql.length < 2 ? `Type to search any coin on ${networks[n]}.` : "Searching…")]));
    };
    let t2 = null;
    q.addEventListener("input", () => { fillList(); clearTimeout(t2); const v = q.value.trim(); if (v.length < 2) return;
      t2 = setTimeout(async () => { try { const r = await api("GET", `/api/market/search?q=${encU(v)}&chains=${n}`); if (q.value.trim() === v) fillList(r.results); } catch (e) { list.replaceChildren(note(errText(e), "err")); } }, 350); });
    q.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); closePick(); } });
    pick.replaceChildren(el("div", { class: "ps-pick-h" }, el("button", { type: "button", class: "icon-btn ps-back", "aria-label": "Back to the swap", onclick: () => closePick() }, icon("back", 18)), el("b", { text: side === "pay" ? "You pay with" : "You receive" })), q, list);
    fillList(); main.hidden = true; pick.hidden = false; q.focus({ preventScroll: true });
  }
  function closePick() { pick.hidden = true; main.hidden = false; draw(); }

  // Review: what you pay, the least you get, the risk, and exactly what your wallet will ask.
  function closeReview(again) { review.hidden = true; top.hidden = main.hidden = false; if (again) requote(); }
  function openReview() {
    if (!quote?.id) return;
    if (Date.now() - quotedAt > 60_000) { status.textContent = "Refreshing the price…"; return requote(); }
    const q = quote, p = pay, g = get, w = evmSwapWallet(), sum = `${fmtAmt(q.amountIn, p.decimals)} ${p.symbol || ""}`;
    const phoneOnly = handset && !evmFound().length && localStorage.getItem("maces.evm." + w.address) !== "walletconnect";
    let at = q.steps === 2 ? "allow" : "swap", retried = 0;
    const err = el("p", { class: "err small", role: "alert" }), say = el("p", { class: "small muted", role: "status", "aria-live": "polite", text: "Cancel in your wallet at any step and nothing is swapped." });
    const lvl = isMajor(g.address) ? "ok" : g.risk?.level || "not_checked";
    const line = (k, v) => el("div", { class: "aw-mine" }, el("span", { class: "grow" }, el("small", { class: "muted", text: k }), el("b", { text: v })), chainLogos([n]));
    const steps = el("div", { class: "aw-card" }), title = el("h4", { class: "aw-sub" }), btn = el("button", { type: "button", class: "btn primary ps-go", onclick: () => next() });
    const step = (i, state, a, b) => el("div", { class: "aw-mine" }, el("span", { class: "ev-n " + state }, state === "done" ? icon("check", 14) : String(i)), el("span", { class: "grow" }, el("b", { text: a }), el("small", { class: "muted", text: b })));
    const drawSteps = () => {
      const two = q.steps === 2, order = ["allow", "swap", "sent"], state = (s) => order.indexOf(at === "clear" ? "allow" : at) > order.indexOf(s) ? "done" : (at === "clear" ? "allow" : at) === s ? "on" : "";
      title.textContent = at === "sent" ? "Sent" : two ? "Your wallet will ask you twice" : "Your wallet will ask you once";
      steps.replaceChildren(...(two ? [step(1, state("allow"), at === "clear" ? `Clear the old ${p.symbol} permission` : `Allow ${sum}`, at === "clear" ? `${p.symbol} on Ethereum needs this first, so there is one extra step` : "Only this amount, never unlimited")] : []),
        step(two ? 2 : 1, state("swap"), "Swap", "Then it shows in your portfolio"));
      btn.textContent = busy ? "Check your wallet…" : at === "clear" ? "Clear old permission" : at === "allow" ? `Allow ${sum}` : "Swap";
      btn.disabled = busy;
    };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    async function next() {
      err.textContent = ""; busy = true; drawSteps(); back.disabled = true;
      try {
        let s = await api("POST", "/api/evm/next", { quoteId: q.id });
        // An approval that just confirmed can take a moment to show everywhere.
        while (at === "swap" && s.step === "allow" && q.steps === 2 && retried++ < 5) { await wait(1500); s = await api("POST", "/api/evm/next", { quoteId: q.id }); }
        if (s.step === "clear" && at !== "clear") { at = "clear"; busy = false; back.disabled = false; return drawSteps(); }
        if (s.step !== at && s.step === "allow") { at = "allow"; retried = 0; throw new Error(`Your wallet allowed less than ${sum}. Allow the full amount to swap.`); }
        at = s.step; drawSteps();
        const signer = await evmSender(w.address, n), hash = await signer.send(s.tx);
        if (!/^0x[0-9a-f]{64}$/i.test(String(hash))) throw new Error("Your wallet didn't return a transaction. Check its activity before trying again.");
        const link = el("a", { href: `${EVM_INFO[n].scan}/tx/${hash}`, target: "_blank", rel: "noopener noreferrer", class: "mk-link" }, "See it on the explorer", icon("out", 12));
        if (s.step !== "swap") {
          btn.textContent = "Confirming…"; say.replaceChildren(`Waiting for ${networks[n]}. `, link);
          for (let i = 0; ; i++) {
            const t = await api("GET", `/api/evm/${n}/tx/${hash}`).catch(() => ({ done: false }));
            if (t.done) { if (!t.ok) throw new Error("That step failed on the network. Nothing was swapped."); break; }
            if (i > 100) throw new Error("Still waiting for the network. Check your wallet, then tap again.");
            await wait(i < 20 ? 2000 : 5000);
          }
          at = s.step === "clear" ? "allow" : "swap"; retried = 0; say.textContent = at === "swap" ? "Allowed. One more signature to swap." : "Cleared. Now allow the exact amount.";
          return;
        }
        at = "sent"; drawSteps(); btn.hidden = true; say.replaceChildren(`Sent. Waiting for ${networks[n]}. `, link);
        for (let i = 0; i < 5; i++) { try { await api("POST", "/api/evm/sent", { swapId: s.swapId, hash }); break; } catch (e) { if (e.status === 409 || i === 4) break; await wait(1500); } }
        let r = { status: "sent" };
        for (let i = 0; i < 150 && r.status === "sent"; i++) { await wait(i < 20 ? 2000 : 5000); r = await api("GET", `/api/evm/swaps/${s.swapId}`).then((x) => x.swap).catch(() => r); }
        myCoinsP = null; loadCoins(); if (isMe()) loadMeFull();
        title.textContent = { success: "Done", failed: "The swap failed", unread: "Finished" }[r.status] || "Still waiting";
        say.replaceChildren(...(r.status === "success" ? [successCheck(), ` You got ${fmtAmt(r.out, g.decimals)} ${g.symbol || ""}. `] : r.status === "failed" ? [`${networks[n]} turned it down, so your ${p.symbol || "coins"} stayed in your wallet. Only the network fee was spent. `]
          : r.status === "unread" ? ["Your wallet sent this in its own way, so Maces couldn't read the exact amounts. Your balance is up to date; this trade isn't in your history. "] : ["It's taking longer than usual. Maces keeps checking and adds it to your portfolio when it lands. "]), link);
        if (r.status === "failed") steps.lastChild.querySelector(".ev-n").className = "ev-n";
        amount.value = ""; back.hidden = true; review.append(el("button", { type: "button", class: "btn ps-go", text: "New swap", onclick: () => closeReview(true) }));
      } catch (e) {
        err.textContent = errText(e); say.textContent = "Nothing was swapped.";
        if (e.status === 409) { review.append(el("button", { type: "button", class: "btn ps-go", text: "Get a new price", onclick: () => closeReview(true) })); btn.hidden = true; }
      } finally { busy = false; back.disabled = false; if (at !== "sent") drawSteps(); }
    }
    const back = el("button", { type: "button", class: "icon-btn ps-back", "aria-label": "Back to the swap", onclick: () => closeReview(true) }, icon("back", 18));
    drawSteps();
    // A phone's normal browser can't reach a wallet app: open Maces inside it, on this coin.
    const target = `${location.origin}/?coin=${n}:${(isMajor(g.address) && !isMajor(p.address) ? p : g).isNative ? EVM_INFO[n].wrapped : (isMajor(g.address) && !isMajor(p.address) ? p : g).address}`;
    const inApp = phoneOnly ? [el("p", { class: "small", text: "Your wallet lives in its own app. Open Maces there, sign in with it, and finish the swap." }),
      el("div", { class: "aw-list" }, ...WALLET_APPS.filter((a) => a.open).sort((a, b) => (b.name === w.label) - (a.name === w.label)).map((a) => el("a", { class: "aw-row", href: a.open(target) }, el("img", { src: a.img, alt: "", width: 36, height: 36 }), el("span", { class: "grow" }, el("b", { text: `Open in ${a.name}` }))))) ,
      wcId() ? el("button", { type: "button", class: "link small", text: "Use WalletConnect here instead", onclick: (ev) => { const box = el("div", { class: "aw-wc" }); ev.currentTarget.replaceWith(box); void connectWc(box, null, async () => { localStorage.setItem("maces.evm." + w.address, "walletconnect"); openReview(); }, (e) => { err.textContent = errText(e); }); } }) : ""] : [btn, say];
    review.replaceChildren(el("div", { class: "ps-pick-h" }, back, el("b", { text: "Review swap" })),
      el("div", { class: "aw-card" }, line("You pay", sum), line("You receive at least", least())),
      el("div", { class: "aw-card" }, el("div", { class: "aw-mine" }, el("span", { class: "grow" }, el("b", { text: "Risk" }), el("small", { class: "muted", text: isMajor(g.address) ? "A major coin on this chain" : lvl === "ok" ? "No warnings from the checks" : riskWhy(lvl, riskList(g)) })), badge(lvl))),
      ...(phoneOnly ? [] : [title, steps]), err, ...inApp);
    top.hidden = main.hidden = true; review.hidden = false; review.scrollIntoView({ block: "nearest" });
  }
  draw();
  const setPay = async (x) => { try { const c = await evmCoinInfo(n, x.address); touched = true; want = null; if (get?.address === c.address) get = pay; pay = { ...c, imageUrl: c.imageUrl || x.imageUrl, risk: x.risk }; if (!get || get.address === pay.address) get = pay.isNative ? majors.find((m) => m.symbol === "USDC") || null : native; amount.value = ""; requote(); amount.focus({ preventScroll: true }); } catch (e) { toast(errText(e)); } };
  return { form, amount, setPay };
}
// A coin that isn't in the public lists: name its contract and Maces looks for it in your wallets.
function openAddCoin() {
  const md = $("modal"), err = el("p", { class: "err small", role: "alert" });
  const net = el("select", { class: "field", "aria-label": "Chain" }, ...EVM_CHAINS.map((n) => el("option", { value: n, text: networks[n] }))), at = el("input", { class: "field", placeholder: "Contract address, 0x…", autocomplete: "off", spellcheck: "false", "aria-label": "Contract address" });
  const go = el("button", { type: "button", class: "btn primary aw-go", onclick: async () => {
    err.textContent = ""; go.disabled = true;
    try { const r = await api("POST", "/api/evm/coins", { network: net.value, address: at.value.trim() }); closeModal(); myCoinsP = null; toast(r.coin.priceUsd ? `Added ${compact(r.amount)} ${r.coin.symbol || "coins"}` : `Found ${compact(r.amount)} ${r.coin.symbol || "coins"}. There's no price for it yet, so it isn't in your total.`); loadMeFull(); }
    catch (e) { err.textContent = errText(e); go.disabled = false; }
  } }, "Find it");
  md.replaceChildren(el("div", { class: "card aw" }, el("div", { class: "aw-h" }, el("h2", { text: "Missing a coin?" }), el("button", { type: "button", class: "icon-btn", "aria-label": "Close", onclick: () => closeModal() }, icon("x", 18))),
    el("p", { class: "muted aw-lead", text: "New coins may not be listed yet. Paste the contract and Maces checks your wallets for it." }), net, at, err, go));
  showDialog(md);
}
// The wallet that pays for swaps: the last one picked, else the first linked.
function swapWallet() {
  const ws = solWallets(); const id = Number(localStorage.getItem("maces.swapWallet"));
  return ws.find((w) => w.id === id) || ws[0] || null;
}
const walletName = (w, i) => w.label || (i === 0 ? "Main wallet" : `Wallet ${i + 1}`);
// After a swap or trade made while looking at a chat: offer to share it there as a call.
// Never asked from the General overview (no chat), and never after "pin, then buy" (already a call).
function askCallAfter(done, chat, tk, direction, note, what, plan = null) {
  if (!chat) return;
  const word = dirLabel(direction);
  const row = el("div", { class: "sw-ask", role: "group", "aria-label": "Share as a call" },
    el("span", { text: `Share this ${what}${plan ? " and its plan" : ""} as a ${word} call in ${chat.title}?` }),
    el("span", { class: "sw-ask-b" },
      el("button", { type: "button", class: "btn primary small", onclick: async (ev) => {
        ev.currentTarget.disabled = true;
        try { await api("POST", `/api/conversations/${chat.id}/calls`, { tokenAddress: tk.address, direction, note, expiresInHours: null, plan });
          row.replaceChildren(el("span", {}, icon("check", 14), ` Pinned as a ${word} call in ${chat.title}`)); loadCalls(); }
        catch (e) { ev.currentTarget.disabled = false; toast("Couldn't pin it: " + errText(e)); }
      } }, `Pin ${word} call`),
      el("button", { type: "button", class: "btn small", onclick: () => row.remove() }, "Not now")));
  done.append(row);
}
// ---- Swap, laid out like a wallet's: You pay over You receive, a flip button, one coin picker ----
// Your own coins come first in the picker, with balances, so a tap picks what to sell.
const SWAP_TOKS = new Map();
const fmtNum = (n) => { if (n >= 1) return n.toLocaleString(undefined, { maximumFractionDigits: 4 }); const t = n.toPrecision(4); return /e/.test(t) ? n.toFixed(12).replace(/0+$/, "") : String(Number(t)); };
const isBase = (a) => a === SOL_MINT || a === USDC_MINT;
function swapTok(address) {
  if (!SWAP_TOKS.has(address)) SWAP_TOKS.set(address, api("GET", `/api/market/tokens/${address}`).then((r) => r.token).catch((e) => { SWAP_TOKS.delete(address); throw e; }));
  return SWAP_TOKS.get(address);
}
// What the user holds, biggest first. Spam airdrops are left out. Cached for a minute.
let myCoinsAt = 0, myCoinsP = null;
const myCoins = () => allCoins().then((cs) => cs.filter((x) => !evmNet(x)));
function allCoins() {
  if (!myCoinsP || Date.now() - myCoinsAt > 60_000) {
    myCoinsAt = Date.now();
    myCoinsP = api("GET", "/api/me/portfolio").then((r) => (r?.portfolio?.holdings || []).filter((x) => !x.likelySpam && num(x.amount) > 0)
      .map((x) => ({ network: x.network, address: x.isNative && !evmNet(x) ? SOL_MINT : x.address, isNative: x.isNative, symbol: x.symbol, name: x.name, imageUrl: x.imageUrl, amount: x.amount, priceUsd: x.priceUsd, valueUsd: x.valueUsd, risk: x.risk?.level || x.risk }))
      .sort((p, q) => (num(q.valueUsd) || 0) - (num(p.valueUsd) || 0))).catch(() => { myCoinsP = null; return []; });
  }
  return myCoinsP;
}
// Coins that Phoenix also trades with leverage get a small tag.
const levTag = (x) => { const m = evmNet(x) ? null : phxFor(x); return m ? el("span", { class: "lev-tag", title: `Can be traded with leverage on Phoenix${m.maxLeverage ? `, up to ${m.maxLeverage}x` : ""}` }, "Leverage") : ""; };
const POP_NAMES = { SOL: "Solana", cbBTC: "Coinbase Wrapped BTC", ETH: "Ether (Wormhole)", USDC: "USD Coin", USDT: "Tether USD", JUP: "Jupiter", BONK: "Bonk", WIF: "dogwifhat" };
const riskList = (t) => t?.risk?.reasons || (t?.risk?.checks || []).filter((c) => c.level !== "ok").map((c) => c.reason);
// One coin as a list row: logo, ticker and name, then what you hold (or the price).
function coinRow(x, onPick, on) {
  const held = x.amount != null;
  return el("button", { type: "button", class: "ps-coin" + (on ? " on" : ""), role: "option", "aria-selected": String(!!on), onclick: () => onPick(x) },
    tokenIcon(x),
    el("span", { class: "ps-coin-t" }, el("b", {}, x.symbol || short(x.address), x.verified ? verifiedMark(x.verifiedBy) : "", levTag(x)), el("small", { text: x.name || short(x.address) })),
    el("span", { class: "ps-coin-v" }, held ? el("b", { text: compact(x.amount) }) : el("b", { text: x.priceUsd != null ? price(x.priceUsd) : "" }),
      held ? el("small", { text: x.valueUsd != null ? usd(x.valueUsd) : "" }) : x.risk === "danger" || x.risk === "caution" ? badge(x.risk) : el("small", { text: "" })));
}
// ---- Trade plans: take profit, stop loss and extra buys, in percent ----
// The same plan fits any amount. Jupiter runs each step as a trigger order; your wallet signs.
const PLAN_START = { buys: [{ at: 0, part: 100 }], sells: [{ up: 100, part: 100 }], stops: [{ down: 40, part: 100 }] };
const clonePlan = (p) => JSON.parse(JSON.stringify(p));
const partSum = (a) => a.reduce((s, x) => s + x.part, 0);
// Same rules as the server (src/plans/plan.ts), so mistakes show while typing.
function planCheck(p) {
  const extra = p.buys.slice(1);
  if (extra.some((b) => !b.at || b.at < -90 || b.at > 1000 || !(b.part >= 1))) return "Each extra buy needs a move (up to -90%) and a share above 0";
  if (p.buys[0].part < 1) return "Keep some to buy now";
  if (new Set(extra.map((b) => b.at)).size !== extra.length) return "Two buys can't share the same move";
  if ([...p.sells, ...p.stops].some((s) => !(s.part >= 1) || !((s.up ?? s.down) >= 1))) return "Each step needs a move and a share above 0";
  if (partSum(p.sells) > 100) return "Take profit can't sell more than 100%";
  if (partSum(p.stops) > 100) return "Stop loss can't sell more than 100%";
  if (p.stops.some((s) => s.down > 99)) return "Stop loss must be under 100%";
  for (let i = 1; i < p.sells.length; i++) if (p.sells[i].up <= p.sells[i - 1].up) return "Each take profit must be higher than the one before";
  for (let i = 1; i < p.stops.length; i++) if (p.stops[i].down <= p.stops[i - 1].down) return "Each stop loss must be deeper than the one before";
  if (!p.sells.length && !p.stops.length) return "Add a take profit or a stop loss";
  const deepest = Math.min(0, ...extra.map((b) => b.at));
  if (p.stops.length && deepest < 0 && -p.stops[0].down >= deepest) return "Stop loss must sit below your lowest buy";
  return null;
}
// The dollar size of every order a plan would place for a budget (same cuts as src/plans/plan.ts):
// each extra buy is its share of the money; the coins bought now are cut where take profits and stops
// end, and each piece with a take profit or a stop is one order. Jupiter needs $10 or more per order.
const PLAN_MIN_USD = 10;
function planOrderSizes(p, budgetUsd) {
  const out = p.buys.slice(1).map((b) => (budgetUsd * b.part) / 100);
  const now = (budgetUsd * p.buys[0].part) / 100;
  const ends = (a) => a.reduce((acc, x) => [...acc, (acc.at(-1) ?? 0) + x.part], []);
  const cuts = [...new Set([0, ...ends(p.sells), ...ends(p.stops)])].sort((a, b) => a - b);
  const sEnd = partSum(p.sells), lEnd = partSum(p.stops);
  for (let i = 1; i < cuts.length; i++) {
    const lo = cuts[i - 1], hi = cuts[i];
    if (hi <= lo || (lo >= sEnd && lo >= lEnd)) continue;
    out.push((now * (hi - lo)) / 100);
  }
  return out;
}
function planBudgetIssue(p, budgetUsd) {
  if (!p || !(budgetUsd > 0)) return null;
  const sizes = planOrderSizes(p, budgetUsd), small = Math.min(...sizes);
  if (!sizes.length || small >= PLAN_MIN_USD) return null;
  const need = Math.ceil((budgetUsd * PLAN_MIN_USD) / small);
  return { count: sizes.length, small, need };
}
const sgn = (n) => (n > 0 ? "+" : "") + n + "%";
function planWords(p) {
  const steps = (a, w) => a.map((x, i) => (i === a.length - 1 && partSum(a) === 100 && a.length > 1 ? `rest at ${w(x)}` : `${x.part}% at ${w(x)}`)).join(", ");
  const buys = p.buys.length === 1 ? "Buy now" : p.buys.map((b) => (b.at ? `${b.part}% at ${sgn(b.at)}` : `${b.part}% now`)).join(", ");
  const sells = steps(p.sells, (x) => `+${x.up}%`);
  const stops = p.stops.length === 1 && p.stops[0].part === 100 ? `-${p.stops[0].down}%` : steps(p.stops, (x) => `-${x.down}%`);
  return [buys, sells && `Sell ${sells}`, stops && `Stop ${stops}`].filter(Boolean).join(" · ");
}
// A plan as short steps, for a call's detail card. lev: a Long or Short call (profit on the money in).
function planSteps(p, lev = false) {
  const row = (ic, cls, a, b) => el("li", { class: "pl-step " + cls }, icon(ic, 13), el("b", { text: a }), el("span", { text: b }));
  const rest = (a, i) => i === a.length - 1 && partSum(a) === 100 && a.length > 1;
  return el("ol", { class: "pl-steps" },
    ...(lev ? [] : p.buys.map((b) => row(b.at > 0 ? "tri-up" : b.at < 0 ? "tri-down" : "plus", "buy", b.at ? sgn(b.at) : "Now", `buy ${p.buys.length > 1 ? b.part + "% of the money" : "it"}`))),
    ...p.sells.map((s, i, a) => row("tri-up", "tp", `+${s.up}%`, `${lev ? "close" : "sell"} ${rest(a, i) ? "the rest" : s.part + "%"}`)),
    ...p.stops.map((s, i, a) => row("tri-down", "sl", `-${s.down}%`, `${lev ? "close" : "sell"} ${rest(a, i) || s.part === 100 ? "the rest" : s.part + "%"}`)));
}
// The editor. Every row reads as a sentence: "▼ Down 15% → buy 25%". Buy now takes what the extra
// buys leave. lev: exits for a leveraged trade, in profit or loss on the money in it, no buys.
function planEditor(start, onChange, lev = false) {
  const p = clonePlan(start || PLAN_START);
  if (lev) p.buys = [{ at: 0, part: 100 }];
  const box = el("div", { class: "pl-ed" });
  const msg = el("p", { class: "pl-msg", "aria-live": "polite" });
  const numIn = (v, label, set) => {
    const i = el("input", { class: "field pl-n", inputmode: "decimal", value: String(v), "aria-label": label, maxlength: "5" });
    i.addEventListener("input", () => { set(Number(i.value.replace(",", ".")) || 0); changed(); });
    return i;
  };
  const del = (label, fn) => el("button", { type: "button", class: "pl-x", "aria-label": label, onclick: () => { fn(); draw(); } }, icon("x", 14));
  const add = (text, fn) => el("button", { type: "button", class: "link small pl-add", onclick: () => { fn(); draw(); } }, icon("plus", 13), text);
  // A new step takes what's left; with nothing left, it splits the last step.
  const push = (list, make) => { const left = 100 - partSum(list); if (left > 0) return list.push(make(left)); const last = list[list.length - 1]; const half = Math.floor(last.part / 2); last.part -= half; list.push(make(half)); };
  const row = (up, word, v, setV, verb, part, setPart, label, remove) => el("div", { class: "pl-row " + (up ? "up" : "down") },
    icon(up ? "tri-up" : "tri-down", 10), el("span", { class: "pl-w", text: word }), numIn(v, `${label}: ${word.toLowerCase()} in percent`, setV), el("span", { text: "%" }),
    el("span", { class: "pl-arrow", "aria-hidden": "true", text: "→" }), el("span", { text: verb }), numIn(part, `${label}: share`, setPart), el("span", { text: "%" }), del(`Remove ${label.toLowerCase()}`, remove));
  const sec = (title, sub, tip, ...rows) => el("div", { class: "pl-sec" }, el("div", { class: "pl-h" }, el("b", { text: title }), el("span", { class: "muted", text: sub }), infoDot(title, tip)), ...rows);
  function changed() {
    p.buys[0].part = 100 - partSum(p.buys.slice(1));
    const now = box.querySelector(".pl-nowv"); if (now) now.textContent = p.buys[0].part + "%";
    const err = planCheck(p);
    msg.textContent = err || (lev ? "" : planWords(p)); msg.classList.toggle("err", !!err);
    onChange?.(err ? null : clonePlan(p));
  }
  function draw() {
    const extra = p.buys.slice(1);
    const W = lev ? { up: "Profit", down: "Loss", verb: "close" } : { up: "Up", down: "Down", verb: "sell" };
    box.replaceChildren(
      lev ? "" : sec("Buy", "of your money", "Buy now, and keep a share for later: lower if it dips, or more if it rises. Moves are from the price when the plan starts.",
        el("div", { class: "pl-row pl-nowrow" }, icon("plus", 10), el("span", { class: "pl-w", text: "Now" }), el("b", { class: "pl-nowv" })),
        ...extra.map((b, i) => row(b.at > 0, b.at > 0 ? "Up" : "Down", Math.abs(b.at), (v) => { b.at = b.at > 0 ? v : -v; }, "buy", b.part, (v) => { b.part = Math.round(v); }, `Extra buy ${i + 1}`, () => p.buys.splice(i + 1, 1))),
        extra.length < 4 ? el("div", { class: "pl-adds" },
          add("Buy lower", () => p.buys.push({ at: Math.min(-5, ...extra.map((b) => b.at)) - 10, part: 25 })),
          add("Buy higher", () => p.buys.push({ at: Math.max(5, ...extra.map((b) => b.at)) + 15, part: 25 }))) : ""),
      sec(lev ? "Close" : "Sell", lev ? "of the trade" : "of your coins", lev ? "Take profit and stop loss in profit or loss on the money you put in, in steps. A stop must fire before liquidation."
        : "Take profit when the price is up, stop loss when it's down, both from your average entry. Each can be split into steps. When both are split, each part of your coins gets one take profit and one stop: if the first take profit sells, the stop that went with that part is gone too, and the rest keeps its own.",
        ...p.sells.map((s, i) => row(true, W.up, s.up, (v) => { s.up = v; }, W.verb, s.part, (v) => { s.part = Math.round(v); }, `Take profit ${i + 1}`, () => p.sells.splice(i, 1))),
        ...p.stops.map((s, i) => row(false, W.down, s.down, (v) => { s.down = v; }, W.verb, s.part, (v) => { s.part = Math.round(v); }, `Stop loss ${i + 1}`, () => p.stops.splice(i, 1))),
        el("div", { class: "pl-adds" },
          p.sells.length < 4 ? add("Take profit", () => push(p.sells, (part) => ({ up: (p.sells[p.sells.length - 1]?.up || 25) * 2, part }))) : "",
          p.stops.length < 3 ? add("Stop loss", () => push(p.stops, (part) => ({ down: p.stops.length ? Math.min(95, p.stops[p.stops.length - 1].down + 20) : Math.max(40, 10 - Math.min(0, ...extra.map((b) => b.at))), part }))) : "")),
      msg);
    changed();
  }
  draw();
  return { el: box, get: () => (planCheck(p) ? null : clonePlan(p)) };
}
// Sign a plain message with a chosen wallet (Jupiter's sign-in).
async function signMessageWith(text, want) {
  for (const w of WALLETS.values()) {
    if (!w.features?.["solana:signMessage"]) continue;
    let accounts = w.accounts?.length ? w.accounts : null;
    if (!accounts?.some((a) => a.address === want)) accounts = (await w.features["standard:connect"].connect()).accounts;
    const account = accounts.find((a) => a.address === want);
    if (!account) continue;
    const [out] = await w.features["solana:signMessage"].signMessage({ account, message: new TextEncoder().encode(text) });
    return bytesToB64(out.signature);
  }
  throw new Error(`Switch your wallet app to ${short(want || "")}, then try again.`);
}
// Sign several transactions in one wallet prompt.
async function signAllWith(txs, want) {
  for (const w of WALLETS.values()) {
    if (!w.features?.["solana:signTransaction"]) continue;
    let accounts = w.accounts?.length ? w.accounts : null;
    if (!accounts?.some((a) => a.address === want)) accounts = (await w.features["standard:connect"].connect()).accounts;
    const account = accounts.find((a) => a.address === want);
    if (!account) continue;
    const outs = await w.features["solana:signTransaction"].signTransaction(...txs.map((t) => ({ account, transaction: b64ToBytes(t), chain: "solana:mainnet" })));
    return outs.map((o) => bytesToB64(o.signedTransaction));
  }
  throw new Error(`Switch your wallet app to ${short(want || "")}, then try again.`);
}
// Jupiter sign-in, once per wallet while the server runs: a free message, no transaction.
async function planSignIn(walletId) {
  const a = await api("POST", "/api/plans/auth", walletId ? { walletId } : {});
  if (!a.signedIn) await api("POST", "/api/plans/auth/verify", { wallet: a.wallet, signature: await signMessageWith(a.challenge, a.wallet) });
  return a.wallet;
}
// After the buy: place the plan's orders. `say` shows each step.
async function startPlan(body, say) {
  try {
    say("Plan: sign in to Jupiter orders (free, no transaction)…");
    const wallet = await planSignIn(body.walletId);
    say("Plan: building your orders…");
    const p = await api("POST", "/api/plans/prepare", body);
    say(`Plan: approve ${p.transactions.length} order${p.transactions.length > 1 ? "s" : ""} in your wallet…`);
    const signed = await signAllWith(p.transactions, wallet);
    const r = await api("POST", "/api/plans/submit", { key: p.key, signed });
    S.plans = null;
    say(r.error ? `Plan started with ${r.placed} of ${r.of} orders. Jupiter refused one: ${r.error}` : `Plan running: ${r.placed} order${r.placed > 1 ? "s" : ""} placed with Jupiter.`, !r.error);
  } catch (e) { say("Plan not started: " + walletErr(e) + " Your coins are in your wallet.", false, true); }
}
// Your plans, newest first. Cached until something changes.
S.plans = null;
const myPlans = () => (S.plans ??= api("GET", "/api/plans").catch(() => { S.plans = null; return { enabled: false, plans: [] }; }));
const ORDER_WORD = { open: "Waiting", pending: "Waiting", executing: "Filling", filled: "Done", cancelled: "Cancelled", expired: "Expired", failed: "Failed", pending_withdraw: "Returning" };
// "Your plan" on a token: what's waiting, the one-tap update after a dip, and stop.
function planCard(pl, redraw) {
  const out = el("p", { class: "small pl-out", "aria-live": "polite" });
  const act = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { out.replaceChildren(errP(walletErr(e))); } btn.disabled = false; };
  const stopAt = pl.orders.find((o) => o.kind === "exit" && o.sl != null)?.sl;
  const orderLine = (o) => el("li", {}, el("span", { text: o.kind === "dip" ? `Dip buy at ${price(o.price)}` : o.tp != null ? `Take profit at ${price(o.tp)}` : `Stop loss on the rest` }),
    el("b", { class: "pl-st", text: o.state ? ORDER_WORD[o.state] || o.state : "—" }));
  const signInBtn = el("button", { type: "button", class: "btn small", onclick: (ev) => act(ev.currentTarget, async () => { await planSignIn(); S.plans = null; redraw(); }) }, "Show order status");
  const updBtn = el("button", { type: "button", class: "btn primary small", onclick: (ev) => act(ev.currentTarget, async () => {
    const u = await api("POST", `/api/plans/${pl.id}/update`);
    if (u.transactions?.length) { out.textContent = "Approve the new orders in your wallet…"; await api("POST", "/api/plans/submit", { key: u.key, signed: await signAllWith(u.transactions, pl.wallet) }); }
    S.plans = null; toast("Targets moved to your new average entry"); redraw();
  }) }, "Update targets");
  const stopBtn = el("button", { type: "button", class: "btn small", onclick: (ev) => act(ev.currentTarget, async () => {
    if (!(await confirmBox({ title: "Stop this plan?", body: "Every waiting order is cancelled and its coins or money go back to your wallet. Your wallet asks you to approve.", ok: "Stop plan" }))) return;
    const c = await api("POST", `/api/plans/${pl.id}/cancel`);
    if (c.transactions.length) { const r = await api("POST", `/api/plans/${pl.id}/cancel/confirm`, { signed: await signAllWith(c.transactions, pl.wallet) }); if (!r.closed) throw new Error(`${r.failed} order${r.failed > 1 ? "s" : ""} didn't cancel. Try again.`); }
    S.plans = null; toast("Plan stopped"); redraw();
  }) }, "Stop plan");
  return el("section", { class: "pl-card" },
    el("div", { class: "pl-h" }, el("b", { text: "Your plan" }), infoDot("Your plan", "Jupiter holds the coins and money for each waiting order in your wallet's Jupiter vault, so they don't show in your portfolio until an order fills or you stop the plan. Fills can be partial and aren't guaranteed in fast moves. Orders renew monthly.")),
    el("p", { class: "small", text: pl.text }),
    el("p", { class: "muted small", text: `Average entry ${price(pl.averageUsd)}${stopAt != null ? ` · stop loss at ${price(stopAt)}` : ""}` }),
    pl.needsUpdate ? el("p", { class: "pl-note small", text: "A dip buy filled. Update to move your targets to the new average and protect the new coins." }) : "",
    el("ul", { class: "pl-orders" }, ...pl.orders.filter((o) => !["cancelled", "expired"].includes(o.state)).map(orderLine)),
    el("div", { class: "pl-acts" }, pl.needsUpdate ? updBtn : "", pl.signedIn ? "" : signInBtn, stopBtn), out);
}
// A buy being spread over time: how far along it is, and Stop (the rest comes back to the wallet).
function dcaCard(o, tk, redraw) {
  const out = el("p", { class: "small pl-out", "aria-live": "polite" });
  const total = o.numberOfRounds || 0, doneN = o.roundsFilled || 0;
  const pay = o.inputMint === USDC_MINT ? { s: "USDC", d: 6 } : { s: "SOL", d: 9 };
  const every = { 3600: "hour", 14400: "4 hours", 86400: "day", 604800: "week" }[o.intervalSeconds] || `${Math.round((o.intervalSeconds || 0) / 3600)} hours`;
  const stop = el("button", { type: "button", class: "btn small", onclick: async () => {
    if (!(await confirmBox({ title: "Stop spreading this buy?", body: "Parts already bought stay in your wallet. The money for the rest comes back to your wallet. Your wallet asks you to approve.", ok: "Stop" }))) return;
    stop.disabled = true;
    try { const c = await api("POST", `/api/dca/${o.id}/cancel`, { wallet: o.wallet }); await api("POST", `/api/dca/${o.id}/cancel/confirm`, { signed: await signWithWallet(c.transaction, o.wallet) }); toast("Stopped. The rest is on its way back"); redraw(); }
    catch (e) { out.replaceChildren(errP(walletErr(e))); stop.disabled = false; }
  } }, "Stop");
  return el("section", { class: "pl-card" },
    el("div", { class: "pl-h" }, icon("clock", 14), el("b", { text: `Spreading a ${tk.symbol || ""} buy` })),
    el("p", { class: "small", text: `${doneN} of ${total} parts bought · ${o.amountPerRound ? fmtAmt(o.amountPerRound, pay.d) + " " + pay.s + " each" : ""}, one every ${every}` }),
    o.nextFillAt && doneN < total ? el("p", { class: "muted small", text: `Next part ${new Date(o.nextFillAt).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}` }) : "",
    el("div", { class: "pl-acts" }, stop), out);
}
// A call with a plan: the steps, then follow it, change it, or just buy.
function planChoice(c) {
  const lev = c.direction === "long" || c.direction === "short";
  const go = (opts) => () => { closeBig(); openTokenSheet(c.token.address, lev ? "trade" : "buy", { ...opts, side: lev ? c.direction : undefined }); };
  return el("section", { class: "pl-call" },
    el("div", { class: "pl-h" }, icon("target", 14), el("b", { text: `${c.caller.isYou ? "Your" : (c.caller.name || "The caller") + "'s"} plan` }),
      infoDot("Trade plan", "Steps in percent, so they work with any amount. How it works: you buy, your wallet approves once, and each step waits on Jupiter as an order that fires by itself, even with Maces closed. Every order must be worth $10 or more (Jupiter's rule): one take profit plus one stop is a single order, so $10 is enough; more steps need more money, and Maces tells you how much. When take profit and stop loss are both split, each part of the coins gets one of each, so a part that already sold at a take profit no longer has its stop. Dips are measured from the price when you start; take profit and stop loss from your average entry. Jupiter runs each step as an order your wallet approves. Not financial advice.")),
    planSteps(c.plan, lev),
    el("div", { class: "pl-acts" },
      el("button", { type: "button", class: "btn primary small", onclick: go({ plan: c.plan }) }, "Follow plan"),
      el("button", { type: "button", class: "btn small", onclick: go({ plan: c.plan, edit: true }) }, "Edit plan"),
      el("button", { type: "button", class: "btn small", onclick: go({}) }, lev ? "Just trade" : "Just buy")));
}
// Official trading pages only. Raydium accepts pair mints, Orca opens its trade page.
const EXPLORE_VENUES = [
  { name: "Raydium", dexes: ["raydium", "raydium-clmm", "raydium-cpmm"], route: /raydium/i,
    url: (input, output) => "https://raydium.io/swap/?" + new URLSearchParams({
      inputMint: input === SOL_MINT ? "sol" : input, outputMint: output === SOL_MINT ? "sol" : output,
    }) },
  { name: "Orca", dexes: ["orca", "orca-whirlpool"], route: /orca|whirlpool/i, url: () => "https://www.orca.so/trade" },
];
function exploreVenueOptions(pools, input, output, route = []) {
  const mint = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  if (!mint.test(input) || !mint.test(output) || input === output) return [];
  const normalize = (address) => address === "11111111111111111111111111111111" ? SOL_MINT : address;
  const matching = pools.filter(({ base, quote }) => {
    const pair = [normalize(base), normalize(quote)];
    return pair.includes(input) && pair.includes(output);
  });
  const options = EXPLORE_VENUES.flatMap((venue) => {
    const rows = matching.filter(({ dex }) => venue.dexes.includes(dex));
    if (!rows.length) return [];
    const reserves = rows.map((p) => num(p.reserveUsd)).filter((n) => n != null && Number.isFinite(n) && n >= 0);
    return [{ name: venue.name, url: venue.url(input, output), liquidity: reserves.length ? Math.max(...reserves) : null,
      included: route.some((leg) => venue.route.test(leg)) }];
  });
  return options.sort((a, b) => (b.liquidity ?? -1) - (a.liquidity ?? -1));
}

function swapForm(tk, chat, opts = {}) {
  let asked = true, quote = null, quotedAt = 0, timer = null, seq = 0, picking = null;
  let comparing = false, selectedRoute = false, pools = null, poolState = "idle";
  // A trade plan rides along with a buy: off unless you add one, or follow a call's plan.
  let plan = opts.plan ? clonePlan(opts.plan) : null, planned = null;
  const baseOf = (a) => ({ address: a, symbol: a === SOL_MINT ? "SOL" : "USDC", decimals: a === SOL_MINT ? 9 : 6, priceUsd: a === USDC_MINT ? "1" : S.sol?.priceUsd, risk: { level: "ok" } });
  const other = (a) => baseOf(a === SOL_MINT ? USDC_MINT : SOL_MINT);
  // Buying the token by default: pay SOL (or USDC when the token is SOL).
  let pay = tk ? other(tk.address) : baseOf(SOL_MINT), get = tk || baseOf(USDC_MINT);
  for (const b of [pay, get]) if (isBase(b.address) && !b.imageUrl) swapTok(b.address).then((t) => { Object.assign(b, { imageUrl: t.imageUrl, priceUsd: t.priceUsd ?? b.priceUsd }); draw(); }).catch(() => {});
  let coins = [];
  myCoins().then((c) => { coins = c; draw(); });

  const amount = el("input", { class: "ps-amt", inputmode: "decimal", placeholder: "0", autocomplete: "off", "aria-label": "Amount you pay" });
  const outAmt = el("output", { class: "ps-amt ps-out", "aria-live": "polite" });
  const payUsd = el("span", { class: "ps-usd" }), getUsd = el("span", { class: "ps-usd" });
  const payBal = el("span", { class: "ps-bal" }), getBal = el("span", { class: "ps-bal" });
  const payTok = el("button", { type: "button", class: "ps-tok", onclick: () => openPick("pay") });
  const getTok = el("button", { type: "button", class: "ps-tok", onclick: () => openPick("get") });
  const flip = el("button", { type: "button", class: "ps-flip", "aria-label": "Flip: swap what you pay and what you receive", title: "Flip", onclick: () => {
    [pay, get] = [get, pay];
    // What you were going to receive becomes what you pay, like a wallet's flip.
    amount.value = quote?.outAmount && pay.decimals != null ? String(Number(fromBase(quote.outAmount, pay.decimals))) : "";
    flip.classList.remove("is-flipping"); void flip.offsetWidth; flip.classList.add("is-flipping");
    draw(); requote();
  } }, icon("flip", 18));
  const half = el("button", { type: "button", class: "ps-mini", text: "Half", onclick: () => fill(0.5) });
  const max = el("button", { type: "button", class: "ps-mini", text: "Max", onclick: () => fill(1) });
  const details = el("div", { class: "ps-details" });
  const status = el("div", { class: "ps-status", role: "status", "aria-live": "polite" });
  const riskOk = el("input", { type: "checkbox", role: "switch", "aria-label": "I understand the risk" });
  const riskBox = el("div", { class: "ps-risk" });
  const go = el("button", { class: "btn primary sw-go ps-go", disabled: true, onclick: () => doSwap() }, "Swap");
  const done = el("div", { class: "sw-done", hidden: true });
  const planSum = el("span", { class: "pl-sum" });
  const planBtn = el("button", { type: "button", class: "link small", onclick: () => { planEd.el.hidden = !planEd.el.hidden; if (!plan) plan = planEd.get(); drawPlan(); requote(); } });
  const planOff = el("button", { type: "button", class: "pl-x", "aria-label": "Remove the plan", onclick: () => { plan = null; planEd.el.hidden = true; drawPlan(); requote(); } }, icon("x", 14));
  let planEd = null;
  planEd = planEditor(plan, (p) => { if (planEd && (!planEd.el.hidden || plan)) { plan = p; drawPlan(); requote(); } });
  planEd.el.hidden = !opts.edit;
  const planWarn = el("p", { class: "pl-msg err", hidden: true, "aria-live": "polite" });
  const planBox = el("div", { class: "pl-box" }, el("div", { class: "pl-line" }, el("span", { class: "pl-lbl" }, icon("target", 14), "Plan"), planSum, planOff, planBtn), planWarn, planEd.el);
  // Spread the buy over time (DCA): Jupiter buys equal parts on a schedule; the coins land in your wallet.
  let dcaOn = false;
  const EVERY = [["3600", "hour"], ["14400", "4 hours"], ["86400", "day"], ["604800", "week"]];
  const dcaRounds = el("input", { class: "field pl-n", inputmode: "numeric", value: "5", maxlength: "3", "aria-label": "How many parts" });
  const dcaEvery = el("select", { class: "field small pl-every", "aria-label": "How often" }, ...EVERY.map(([v, t]) => el("option", { value: v, text: t })));
  dcaEvery.value = "86400";
  const dcaNote = el("p", { class: "pl-msg" });
  const dcaEd = el("div", { class: "pl-ed", hidden: true }, el("div", { class: "pl-row" }, el("span", { text: "Buy in" }), dcaRounds, el("span", { text: "parts, one every" }), dcaEvery), dcaNote);
  const dcaSum = el("span", { class: "pl-sum" });
  const dcaBtn = el("button", { type: "button", class: "link small", onclick: () => { dcaOn = !dcaOn; drawPlan(); sync(); } });
  const dcaBox = el("div", { class: "pl-box" }, el("div", { class: "pl-line" }, el("span", { class: "pl-lbl" }, icon("clock", 14), "Spread it"), dcaSum,
    infoDot("Spread it (DCA)", "Instead of buying all at once, Jupiter buys an equal part on a schedule, for example one part a day for 5 days. Each part must be worth at least $10. The money waits in your wallet's Jupiter vault and each part's coins land in your wallet. Stop any time to get the rest back."), dcaBtn), dcaEd);
  for (const x of [dcaRounds, dcaEvery]) x.addEventListener(x === dcaEvery ? "change" : "input", () => { drawPlan(); sync(); });
  const dcaParts = () => Math.round(Number(dcaRounds.value));
  // A buy: paying SOL or USDC for anything else, including SOL bought with USDC.
  const buying = () => isBase(pay.address) && get.address !== USDC_MINT && get.address !== pay.address;
  const dipsIn = () => plan && plan.buys.length > 1;
  function drawPlan() {
    dcaBox.hidden = !buying();
    const n = dcaParts(), every = EVERY.find(([v]) => v === dcaEvery.value)?.[1] || "";
    dcaEd.hidden = !dcaOn; dcaBtn.textContent = dcaOn ? "Off" : "Set";
    dcaSum.textContent = dcaOn ? `${n} parts, one every ${every}` : "Off"; dcaSum.classList.toggle("muted", !dcaOn);
    const v = num(amount.value), pu = num(pay.priceUsd);
    dcaNote.classList.toggle("err", dcaOn && (!(n >= 2) || (v && pu && (v * pu) / n < 10)));
    dcaNote.textContent = !(n >= 2) ? "At least 2 parts" : v ? `${fmtNum(v / n)} ${pay.symbol} a part${pu ? ` (about ${usd((v * pu) / n)})` : ""}. Each part must be $10 or more.` : "Type the total amount above.";
    planBox.hidden = !buying() || dcaOn;
    const open = !planEd.el.hidden;
    planSum.textContent = plan ? planWords(plan) : open ? "Fix the plan below" : "None";
    planSum.classList.toggle("muted", !plan);
    planBtn.textContent = open ? "Done" : plan ? "Edit" : "Add";
    planOff.hidden = !plan && !open;
    const iss = buying() && plan && !dcaOn ? planBudgetIssue(plan, num(amount.value) * num(pay.priceUsd)) : null;
    planWarn.hidden = !iss;
    if (iss) planWarn.textContent = `This plan makes ${iss.count} orders; the smallest would be ${usd(iss.small)}. Jupiter needs $10 or more per order: put in about ${usd(iss.need)}, or use fewer steps.`;
  }
  const ws = solWallets();
  const payFrom = ws.length>1 ? fundingWallet(ws,swapWallet(),"maces.swapWallet",()=>requote(),"From") : "";

  const heading = el("h3", { text: "Swap" });
  const receiveLabel = el("span", { text: "You receive" });
  const quoteHeading = el("h4", { class: "ps-h", hidden: true, text: "Best quote via Jupiter" });
  const external = el("section", { class: "ex-venues", hidden: true, "aria-label": "External venues" });
  const continueBtn = el("button", { type: "button", class: "btn primary", hidden: true, onclick: () => {
    setComparing(false);
    (go.disabled ? amount : go).focus({ preventScroll: true });
  } }, "Continue with Jupiter");
  const main = el("div", { class: "ps-main" }, quoteHeading,
    el("div", { class: "ps-box" }, el("div", { class: "ps-lbl" }, el("span", { text: "You pay" }), el("span", { class: "ps-lbl-r" }, payBal, half, max)),
      el("div", { class: "ps-line" }, amount, payTok), payUsd),
    flip,
    el("div", { class: "ps-box" }, el("div", { class: "ps-lbl" }, receiveLabel, el("span", { class: "ps-lbl-r" }, getBal)),
      el("div", { class: "ps-line" }, outAmt, getTok), getUsd),
    planBox, dcaBox, status, details, riskBox, go, done, continueBtn, external,
    el("p", { class: "mk-sub", text: "Routed by Jupiter across Solana DEXes. Your wallet signs; Maces never holds your funds. Not financial advice." }));
  const pick = el("div", { class: "ps-pick", hidden: true });
  const form = el("section", { class: "mk-form sw ps", hidden: true }, el("div", { class: "sw-top" }, heading, payFrom), main, pick);
  amount.addEventListener("input", () => { amount.classList.toggle("ps-long", amount.value.length > 9); requote(); });
  riskOk.addEventListener("change", () => sync());

  const heldOf = (t) => coins.find((c) => c.address === t.address);
  function fill(part) {
    const h = heldOf(pay); if (!h) return;
    let v = num(h.amount) * part;
    if (pay.address === SOL_MINT && part === 1) v = Math.max(0, v - 0.01); // keep a little SOL for fees
    amount.value = String(Number(v.toFixed(Math.min(pay.decimals ?? 6, 9)))); requote();
  }
  function tokBtn(b, t) { b.replaceChildren(tokenIcon(t), el("b", { text: t.symbol || short(t.address) }), icon("chev", 16)); b.setAttribute("aria-label", `${b === payTok ? "Pay with" : "Receive"} ${t.symbol || "token"}, change`); }
  function draw() {
    tokBtn(payTok, pay); tokBtn(getTok, get);
    const hp = heldOf(pay), hg = heldOf(get);
    payBal.textContent = hp ? `${compact(hp.amount)} ${pay.symbol || ""}` : coins.length ? `0 ${pay.symbol || ""}` : "";
    getBal.textContent = hg ? `${compact(hg.amount)} ${get.symbol || ""}` : "";
    half.hidden = max.hidden = !hp;
    drawPlan();
    if (comparing) { planBox.hidden = true; dcaBox.hidden = true; }
    const v = Number(amount.value.replace(/,/g, ""));
    payUsd.textContent = v && num(pay.priceUsd) ? usd(v * num(pay.priceUsd)) : "";
    // Danger on what you receive: the reasons, and a deliberate tick. Caution: a plain warning.
    const lvl = isBase(get.address) ? "ok" : get.risk?.level;
    riskBox.replaceChildren(lvl === "danger" ? el("label", { class: "sw-risk danger" }, riskOk, el("span", {}, el("b", { text: `Maces rates ${get.symbol || "this token"} Danger. ` }), riskWhy(lvl, riskList(get)) + ". I understand and still want to buy."))
      : lvl === "caution" ? el("p", { class: "sw-risk caution" }, icon("warn", 14), el("span", {}, el("b", { text: `${get.symbol || "This token"}, caution: ` }), riskWhy(lvl, riskList(get)))) : "");
    sync();
  }
  function sync() {
    const gated = !isBase(get.address) && get.risk?.level === "danger" && !riskOk.checked;
    if (comparing) {
      go.disabled = true;
      continueBtn.disabled = !(num(quote?.outAmount) > 0);
      return;
    }
    if (dcaOn && buying()) {
      go.disabled = gated || go.dataset.busy === "1" || !toBase(amount.value, pay.decimals) || !(dcaParts() >= 2);
      go.textContent = go.dataset.busy === "1" ? "Check your wallet…" : `Start: ${dcaParts() >= 2 ? dcaParts() : "?"} parts`;
      return;
    }
    go.disabled = !quote?.transaction || gated || go.dataset.busy === "1";
    go.textContent = go.dataset.busy === "1" ? "Check your wallet…" : quote?.transaction ? `Swap ${pay.symbol || ""} for ${get.symbol || ""}` : amount.value.trim() ? "Swap" : "Type an amount";
  }
  function requote() {
    const my = ++seq;
    clearTimeout(timer); quote = null; selectedRoute = false;
    quoteHeading.textContent = "Best quote via Jupiter"; details.textContent = ""; outAmt.textContent = ""; getUsd.textContent = ""; done.hidden = true; status.textContent = ""; status.dataset.routeError = ""; draw(); drawVenues();
    if (pay.decimals == null || get.decimals == null) { status.textContent = `Swaps need ${pay.decimals == null ? pay.symbol : get.symbol}'s decimals, and there are none for it yet.`; return; }
    const total = toBase(amount.value, pay.decimals);
    if (!total) {
      planned = null;
      if (amount.value.trim()) status.textContent = "Type an amount, like 0.5";
      else if (comparing) status.textContent = "Enter an amount to get a Jupiter quote.";
      return;
    }
    // With dip steps, only the "now" share is swapped; the rest waits in Jupiter orders.
    const amt = !comparing && buying() && dipsIn() ? String((BigInt(total) * BigInt(plan.buys[0].part)) / 100n) : total;
    planned = { total, now: amt };
    if (amt !== total) status.replaceChildren(el("span", { class: "muted small", text: `Buys ${fmtAmt(amt, pay.decimals)} ${pay.symbol} now. ${fmtAmt(String(BigInt(total) - BigInt(amt)), pay.decimals)} ${pay.symbol} waits for the dips.` }));
    const hp = heldOf(pay);
    if (coins.length && num(amount.value) > (num(hp?.amount) || 0)) status.replaceChildren(el("span", { class: "err small", text: `You have ${compact(hp?.amount || 0)} ${pay.symbol || ""}.` }));
    outAmt.textContent = "…";
    timer = setTimeout(async () => {
      try {
        const r = await api("GET", `/api/swap/quote?inputMint=${pay.address}&outputMint=${get.address}&amount=${amt}` + (swapWallet() ? `&walletId=${swapWallet().id}` : ""));
        if (my !== seq) return;
        if (comparing && !(num(r.quote?.outAmount) > 0)) throw new Error(r.quote?.errorMessage || "No Jupiter quote for this amount.");
        quote = r.quote;
        quotedAt = Date.now();
        drawQuote();
      } catch (e) { if (my === seq) { outAmt.textContent = ""; status.replaceChildren(el("span", { class: "err small", text: errText(e) })); } }
      sync();
    }, 450);
  }
  function drawQuote(keepExtras) {
    quoteHeading.textContent = selectedRoute ? "Selected quote via Jupiter" : "Best quote via Jupiter";
    const nIn = Number(fromBase(quote.inAmount, pay.decimals)), nOut = Number(fromBase(quote.outAmount, get.decimals));
    outAmt.textContent = fmtAmt(quote.outAmount, get.decimals);
    outAmt.classList.toggle("ps-long", outAmt.textContent.length > 9);
    getUsd.textContent = num(get.priceUsd) ? usd(nOut * num(get.priceUsd)) : "";
    const row = (k, v, cls) => el("div", { class: "ps-d" + (cls ? " " + cls : "") }, el("span", { text: k }), el("b", { text: v }));
    const rows = [];
    if (!comparing && nIn > 0 && nOut > 0) rows.push(row("Rate", `1 ${pay.symbol} ≈ ${fmtNum(nOut / nIn)} ${get.symbol}`));
    // What you get against the market price of both coins.
    if (!comparing && num(pay.priceUsd) && num(get.priceUsd) && nIn > 0 && nOut > 0) {
      const gap = ((nOut * num(get.priceUsd)) / (nIn * num(pay.priceUsd)) - 1) * 100;
      rows.push(row("Price vs market", Math.abs(gap) < 0.05 ? "At market" : `${Math.abs(gap).toFixed(gap > -10 ? 2 : 0)}% ${gap > 0 ? "better" : "worse"}`, gap < -5 ? "warn" : ""));
    }
    const impact = num(quote.priceImpactPct);
    if (comparing && impact != null && Number.isFinite(impact)) rows.push(row("Price impact", fmtNum(impact * 100) + "%"));
    if (quote.slippageBps != null) rows.push(row("Slippage", `${(quote.slippageBps / 100).toFixed(2)}%`));
    if (quote.feeBps != null) rows.push(row("Jupiter fee", `${(quote.feeBps / 100).toFixed(2)}%`));
    rows.push(row("Route", routeText(quote)));
    details.replaceChildren(...rows, keepExtras || (quote.transaction || !quote.taker ? extras() : ""));
    if (!quote.transaction) status.textContent = quote.errorMessage || (quote.taker ? "Jupiter could not build this swap." : "Connect a wallet to swap.");
    else if (status.dataset.routeError) status.textContent = "";
    status.dataset.routeError = quote.transaction ? "" : "1";
    drawVenues();
    sync();
  }
  function drawVenues() {
    if (!comparing) return;
    const lead = el("h4", { class: "ps-h", text: "External venues" });
    const note = (text) => el("p", { class: "muted small", text });
    if (pay.address !== opts.exploreMint && get.address !== opts.exploreMint) {
      external.replaceChildren(lead, note("Include the Explore token in your pair to see venue links."));
      return;
    }
    const options = exploreVenueOptions(pools || [], pay.address, get.address, quote?.route);
    const empty = { loading: "Loading pool data…", error: "Pool data is unavailable." }[poolState] || "No supported venue pools found for this pair.";
    external.replaceChildren(lead, options.length ? note("Pool liquidity is market context. Get a live quote for your amount on the venue.") : note(empty),
      ...options.map((venue, i) => el("div", { class: "ex-venue" },
        el("div", {}, el("b", { text: "Check live quote on " + venue.name }),
          venue.liquidity == null ? "" : note(money(venue.liquidity) + " reported pool liquidity"),
          venue.included ? note("This venue is already in your selected Jupiter route.") :
            i === 0 && options[1]?.liquidity != null && venue.liquidity > options[1].liquidity ? note("Deepest reported pool among these venues for this pair.") : ""),
        el("a", { href: venue.url, target: "_blank", rel: "noopener noreferrer", class: "btn small" }, "Open on " + venue.name, icon("out", 13)))));
  }
  function setComparing(on) {
    if (!opts.exploreMint || comparing === on) return false;
    comparing = on;
    form.classList.toggle("ex-trade-compare", on);
    heading.textContent = on ? "Compare trade options" : "Swap";
    receiveLabel.textContent = on ? "Estimated receive" : "You receive";
    quoteHeading.hidden = external.hidden = continueBtn.hidden = !on;
    go.hidden = riskBox.hidden = on;
    if (on && (poolState === "idle" || poolState === "error")) {
      poolState = "loading";
      api("GET", "/api/market/explore/" + encodeURIComponent(opts.exploreMint) + "/trade-pools").then((r) => {
        pools = r.pools || []; poolState = "ready"; drawVenues();
      }).catch(() => { poolState = "error"; drawVenues(); });
    }
    draw();
    if (!quote || dipsIn() || (on && !(num(quote.outAmount) > 0))) requote();
    else drawQuote(details.querySelector(".ps-extra"));
    return true;
  }
  // Two checks on demand under the quote: other routes you can pick, and what bigger orders cost.
  function extras() {
    const box = el("div", { class: "ps-more" });
    const amt = quote.inAmount; const forSeq = seq;
    const routesBtn = el("button", { type: "button", class: "link small", onclick: async () => {
      routesBtn.disabled = true; box.replaceChildren(el("p", { class: "muted small", text: "Asking Jupiter for other routes…" }));
      try {
        const r = await api("GET", `/api/swap/routes?inputMint=${pay.address}&outputMint=${get.address}&amount=${amt}` + (swapWallet() ? `&walletId=${swapWallet().id}` : ""));
        if (forSeq !== seq) return;
        const opts = r.options || [];
        routesBtn.disabled = false;
        if (opts.length < 2) return box.replaceChildren(el("p", { class: "muted small", text: "Jupiter found only one route for this swap right now." }));
        const best = Math.max(...opts.map((o) => Number(o.outAmount)));
        const list = el("div", { class: "ps-routes", role: "radiogroup", "aria-label": "Pick a route" }, ...opts.map((o, i) => {
          const diff = best ? (Number(o.outAmount) / best - 1) * 100 : 0;
          const on = o.requestId === quote?.requestId;
          return el("button", { type: "button", role: "radio", class: "ps-route" + (on ? " on" : ""), "aria-checked": String(on), onclick: () => {
            if (forSeq !== seq) return;
            quote = o; selectedRoute = i !== 0; quotedAt = Date.now();
            list.querySelectorAll(".ps-route").forEach((b) => { const me = b === list.children[i]; b.classList.toggle("on", me); b.setAttribute("aria-checked", String(me)); });
            drawQuote(details.querySelector(".ps-extra")); } },
            el("span", { class: "grow" }, el("b", { text: routerName(o.router) + (i === 0 ? " · best" : "") }), el("span", { class: "muted small", text: routeText(o) })),
            el("span", { class: "ps-route-r" }, el("b", { text: `${fmtAmt(o.outAmount, get.decimals)} ${get.symbol || ""}` }), el("span", { class: "small" + (diff < -0.5 ? " neg" : " muted"), text: i === 0 ? "most" : `${diff.toFixed(2)}%` })));
        }));
        routesBtn.disabled = false;
        box.replaceChildren(el("h4", { class: "ps-h", text: "Pick a route" }), list, el("p", { class: "muted small", text: "Each is a real quote from Jupiter. Your wallet signs whichever you pick." }));
      } catch (e) { box.replaceChildren(el("p", { class: "err small", text: errText(e) })); routesBtn.disabled = false; }
    } }, "Compare routes");
    const sizeBtn = el("button", { type: "button", class: "link small", onclick: async () => {
      const p = num(pay.priceUsd), g = num(get.priceUsd);
      if (!p || !g) return box.replaceChildren(el("p", { class: "muted small", text: "Needs a price for both coins." }));
      sizeBtn.disabled = true; box.replaceChildren(el("p", { class: "muted small", text: "Quoting bigger orders…" }));
      const sizes = [100, 1000, 10000];
      const res = await Promise.all(sizes.map(async (u) => {
        const a = toBase(String(+(u / p).toFixed(Math.min(pay.decimals, 9))), pay.decimals);
        try { const r = await api("GET", `/api/swap/quote?inputMint=${pay.address}&outputMint=${get.address}&amount=${a}`); const out = Number(fromBase(r.quote.outAmount, get.decimals)); return { u, out, gap: ((out * g) / u - 1) * 100 }; }
        catch { return { u, out: null, gap: null }; }
      }));
      sizeBtn.disabled = false;
      if (forSeq !== seq) return;
      box.replaceChildren(el("h4", { class: "ps-h", text: "Cost by size" }),
        el("div", { class: "ps-ladder" }, ...res.map((x) => el("div", { class: "ps-d" + (x.gap != null && x.gap < -5 ? " warn" : "") },
          el("span", { text: `$${x.u.toLocaleString()}` }), el("span", { class: "muted small", text: x.out != null ? `${fmtNum(x.out)} ${get.symbol || ""}` : "no route" }),
          el("b", { text: x.gap == null ? "—" : Math.abs(x.gap) < 0.05 ? "At market" : `${Math.abs(x.gap).toFixed(2)}% ${x.gap > 0 ? "better" : "worse"}` })))),
        el("p", { class: "muted small", text: "What Jupiter would give at each size, against the market price. The gap grows as pools get thin." }));
    } }, "Cost by size");
    return el("div", { class: "ps-extra" }, el("div", { class: "ps-extra-btns" }, routesBtn, sizeBtn), box);
  }
  // The coin picker: your coins with balances, popular coins, and search for anything on Solana.
  function openPick(side) {
    picking = side;
    const q = el("input", { type: "search", class: "field ps-q", placeholder: "Search name, ticker or address", autocomplete: "off", "aria-label": "Search coins" });
    const list = el("div", { class: "ps-list", role: "listbox", "aria-label": side === "pay" ? "Coin to pay with" : "Coin to receive" });
    const cur = side === "pay" ? pay : get;
    const choose = async (x) => {
      list.replaceChildren(el("p", { class: "muted small ps-empty", text: "Loading…" }));
      let t;
      try { t = x.decimals != null ? x : { ...(await swapTok(x.address)) }; } catch (e) { list.replaceChildren(el("p", { class: "err small ps-empty", text: errText(e) })); return; }
      const otherSide = side === "pay" ? get : pay;
      if (t.address === otherSide.address) [pay, get] = [get, pay]; // picking the other coin flips
      else if (side === "pay") pay = t; else get = t;
      closePick(); amount.focus({ preventScroll: true }); requote();
    };
    const fillList = (found = null) => {
      const ql = q.value.trim().toLowerCase();
      const m = (x) => !ql || (x.symbol || "").toLowerCase().includes(ql) || (x.name || "").toLowerCase().includes(ql) || x.address === q.value.trim();
      const mine = coins.filter(m);
      const pop = MAJOR_PICKS.map(([s, a]) => ({ address: a, symbol: s, name: POP_NAMES[s] })).filter((x) => !coins.some((c) => c.address === x.address) && m(x));
      const parts = [];
      if (mine.length) parts.push(el("h4", { class: "ps-h", text: "Your coins" }), ...mine.map((x) => coinRow(x, choose, x.address === cur.address)));
      if (pop.length && !found) parts.push(el("h4", { class: "ps-h", text: "Popular" }), ...pop.map((x) => coinRow(x, choose, x.address === cur.address)));
      const extra = (found || []).filter((x) => !mine.some((c) => c.address === x.address));
      if (extra.length) parts.push(el("h4", { class: "ps-h", text: "Results · verified first" }), ...extra.map((x) => coinRow({ ...x, risk: num(x.liquidityUsd) < 10000 ? "danger" : num(x.liquidityUsd) < 50000 ? "caution" : null }, choose, x.address === cur.address)));
      if (!parts.length) parts.push(el("p", { class: "muted small ps-empty", text: ql.length < 2 ? "Type to search any Solana coin." : "Searching…" }));
      list.replaceChildren(...parts);
    };
    let t2 = null;
    q.addEventListener("input", () => {
      fillList(); clearTimeout(t2); const v = q.value.trim(); if (v.length < 2) return;
      t2 = setTimeout(async () => { try { const r = await api("GET", "/api/market/search?q=" + encodeURIComponent(v)); if (q.value.trim() === v) { fillList(r.results); if (!r.results.length && !list.querySelector(".ps-coin")) list.replaceChildren(el("p", { class: "muted small ps-empty", text: "Nothing found on Solana. Try the contract address." })); } } catch (e) { list.replaceChildren(el("p", { class: "err small ps-empty", text: errText(e) })); } }, 350);
    });
    q.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); closePick(); } });
    pick.replaceChildren(el("div", { class: "ps-pick-h" }, el("button", { type: "button", class: "icon-btn ps-back", "aria-label": "Back to the swap", onclick: () => closePick() }, icon("back", 18)),
      el("b", { text: side === "pay" ? "You pay with" : "You receive" })), q, list);
    fillList();
    main.hidden = true; pick.hidden = false; q.focus({ preventScroll: true });
  }
  function closePick() { const was = picking; picking = null; pick.hidden = true; main.hidden = false; draw(); (was === "get" ? getTok : payTok).focus({ preventScroll: true }); }
  async function doDca() {
    const total = toBase(amount.value, pay.decimals), n = dcaParts(), every = EVERY.find(([v]) => v === dcaEvery.value)?.[1];
    go.dataset.busy = "1"; sync(); done.hidden = true;
    try {
      await planSignIn(swapWallet()?.id);
      const p = await api("POST", "/api/dca/prepare", { walletId: swapWallet()?.id, token: get.address, payMint: pay.address, amount: total, rounds: n, intervalSeconds: Number(dcaEvery.value) });
      const signed = await signWithWallet(p.transaction, p.wallet);
      const r = await api("POST", "/api/dca/submit", { key: p.key, signed });
      done.hidden = false;
      done.replaceChildren(el("p", {}, icon("check", 14), el("b", { text: ` Started: ${n} parts of ${get.symbol || "it"}, one every ${every}.` }), " Each part's coins land in your wallet. ", r.signature ? txLink(r.signature) : ""));
      toast(`Spreading your ${get.symbol || ""} buy over ${n} parts`);
      amount.value = ""; dcaOn = false; drawPlan();
    } catch (e) { done.hidden = false; done.replaceChildren(el("p", { class: "err", text: walletErr(e) })); }
    go.dataset.busy = ""; sync();
  }
  async function doSwap() {
    if (comparing) return;
    if (dcaOn && buying()) return doDca();
    if (!quote?.transaction) return;
    if (Date.now() - quotedAt > 50_000) { requote(); return toast("Price refreshed. Check it and tap again."); }
    const iss = buying() && plan ? planBudgetIssue(plan, num(amount.value) * num(pay.priceUsd)) : null;
    if (iss) {
      const ok = await confirmBox({ title: "Your plan needs more money",
        body: `Each order in a plan must be worth $10 or more (Jupiter's rule). This plan makes ${iss.count} orders and the smallest would be ${usd(iss.small)}. Put in about ${usd(iss.need)}, use fewer take profit or stop steps, or buy without the plan.`,
        ok: "Buy without plan", cancel: "Change it" });
      if (!ok) { if (planEd.el.hidden) { planEd.el.hidden = false; drawPlan(); } return; }
      plan = null; drawPlan();
    }
    go.dataset.busy = "1"; sync();
    const q = quote, p = pay, g = get, pl = buying() ? plan : null, pa = planned;
    try {
      const signed = await signWithWallet(q.transaction);
      go.textContent = "Sending…";
      const { result } = await api("POST", "/api/swap/execute", { requestId: q.requestId, signedTransaction: signed });
      go.dataset.busy = "";
      if (result.status !== "Success") { done.hidden = false; done.replaceChildren(el("p", { class: "err", text: `Swap failed: ${result.error || "unknown reason"}. Nothing left your wallet unless the explorer shows it.` })); requote(); return; }
      const got = fmtAmt(result.outputAmount || q.outAmount, g.decimals);
      done.hidden = false;
      done.replaceChildren(el("p", {}, successCheck(), el("b", { text: ` Swapped. Got ${got} ${g.symbol}.` }), " ",
        result.signature ? el("a", { href: `https://solscan.io/tx/${result.signature}`, target: "_blank", rel: "noopener noreferrer", class: "mk-link" }, "View transaction", icon("out", 12)) : ""));
      toast(`Swap done: ${got} ${g.symbol}`);
      if (pl && result.status === "Success") {
        const line = el("p", { class: "pl-prog small" }); done.append(line);
        startPlan({ walletId: swapWallet()?.id, token: g.address, payMint: p.address, plan: pl, coins: result.outputAmount || q.outAmount, dipBudget: String(BigInt(pa?.total || "0") - BigInt(pa?.now || "0")) },
          (t, ok, bad) => { line.replaceChildren(ok ? icon("check", 14) : "", el("span", { class: bad ? "err" : "", text: t })); });
      }
      // Offer it as a call: a buy of what you got, or a sell of what you gave up for SOL or USDC.
      if (asked && (!isBase(g.address) || pl)) askCallAfter(done, chat, g, "buy", "Bought via Maces", "swap", pl);
      else if (asked && !isBase(p.address)) askCallAfter(done, chat, p, "sell", "Sold via Maces", "swap");
      amount.value = ""; quote = null; myCoinsP = null; myCoins().then((c) => { coins = c; draw(); }); sync();
    } catch (e) {
      go.dataset.busy = ""; sync();
      const msg = errText(e);
      done.hidden = false; done.replaceChildren(el("p", { class: "err", text: /reject|denied|cancel/i.test(msg) ? "You cancelled in your wallet. Nothing was sent." : msg }));
      if (/expired/i.test(msg)) requote();
    }
  }
  draw();
  // Buy or sell the drawer's token from outside, e.g. right after pinning a Buy or Sell call.
  const setMode = (m) => { if (!tk) return; const tkIsPay = pay.address === tk.address; if ((m === "sell") !== tkIsPay) flip.click(); };
  // Start from one of your coins, e.g. tapped in the list under the swap.
  const setPay = async (x) => { try { const t = x.decimals != null ? x : await swapTok(x.address); if (t.address === get.address) [pay, get] = [get, pay]; else pay = t; amount.value = ""; requote(); amount.focus({ preventScroll: true }); } catch (e) { toast(errText(e)); } };
  // A plan chosen elsewhere, e.g. the one you just pinned with a Buy call.
  const setPlan = (x) => { plan = clonePlan(x); drawPlan(); requote(); };
  return { form, amount, setMode, setPay, setPlan, setComparing, skipAsk: () => { asked = false; } };
}
// ---- Leveraged trading on Jupiter Perps: long or short SOL, ETH and BTC ----
// Jupiter builds each transaction for the user's own wallet; the wallet signs it here; Maces checks
// it is the same transaction and passes it on. Maces never holds keys or funds.
const PERP_BY_MINT = { [SOL_MINT]: "SOL", "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH", "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC" };
const PERP_DEC = { SOL: 9, ETH: 8, BTC: 8, USDC: 6 };
// Jupiter Perps sends dollars as whole numbers of millionths.
const u6 = (s) => (s == null || s === "" || !Number.isFinite(Number(s)) ? null : Number(s) / 1e6);
const levText = (n) => `${Number(n).toFixed(Number(n) % 1 ? 1 : 0)}x`;
const sideWord = (s) => (s === "long" ? "Long" : "Short");
// Direction reads from the arrow and the word; Short is navy, never red (red means risk).
const sideArrow = (s, n = 9) => icon(s === "long" ? "tri-up" : "tri-down", n);
const walletErr = (e) => { const m = errText(e); return /reject|denied|cancel/i.test(m) ? "You cancelled in your wallet. Nothing was sent." : m; };
const txLink = (sig) => el("a", { href: `https://solscan.io/tx/${sig}`, target: "_blank", rel: "noopener noreferrer", class: "mk-link" }, "View transaction", icon("out", 12));
const errP = (t) => el("span", { class: "err", text: t });
// Sign what Jupiter built, then send it. Shows the outcome in `out`.
async function perpSign(r, btn, out, okText) {
  const label = btn.textContent; btn.disabled = true; btn.textContent = "Check your wallet…";
  try {
    const signed = await signWithWallet(r.tx, r.wallet);
    btn.textContent = "Sending…";
    const ex = await api("POST", "/api/perps/execute", { id: r.id, signedTransaction: signed });
    out.replaceChildren(icon("check", 14), el("b", { text: ` ${okText}.` }), " Jupiter updates it in a few seconds. ", ex.txid ? txLink(ex.txid) : "");
    toast(okText); setTimeout(loadPerps, 4000); setTimeout(loadPerps, 15000);
    btn.textContent = label; btn.disabled = false;
    return true;
  } catch (e) { out.replaceChildren(errP(walletErr(e))); btn.textContent = label; btn.disabled = false; return false; }
}
// Build, then sign: for actions where the wallet's own prompt is the confirmation.
async function perpAct(method, path, body, btn, out, okText) {
  btn.disabled = true; out.textContent = "Asking Jupiter…";
  let r;
  try { r = await api(method, path, body); } catch (e) { out.replaceChildren(errP(errText(e))); btn.disabled = false; return false; }
  if (!r.id) { out.replaceChildren(errP("Jupiter did not send a transaction to sign. Try again.")); btn.disabled = false; return false; }
  out.textContent = "";
  return perpSign(r, btn, out, okText);
}

// ---- Leveraged trading on Phoenix: about 115 markets (crypto, stocks, gold, oil, currencies) ----
// Maces builds each transaction for your own wallet and checks it on Solana first; your wallet
// signs; Maces sends it only if nothing that moves money was changed. Every trade gets its own
// isolated account on Phoenix, so one trade going wrong can't touch the others.
let phxP = null, phxAt = 0;
S.phxM = null;
const phxMarkets = () => {
  if (!phxP || Date.now() - phxAt > 60_000) {
    phxAt = Date.now();
    phxP = api("GET", "/api/phoenix/markets").then((r) => { S.phxM = (r.markets || []).filter((m) => m.status === "active"); return S.phxM; }).catch(() => { phxP = null; return S.phxM || []; });
  }
  return phxP;
};
const PHX_FX = /^(USD|EUR|GBP|JPY|CHF|AUD|CAD|NZD){2}$/;
const phxGroup = (m) => (PHX_FX.test(m.symbol) ? "Currencies" : m.assetClass === "equities" ? "Stocks" : m.assetClass === "commodities" ? "Commodities" : "Crypto");
const PHX_GROUPS = ["Crypto", "Stocks", "Commodities", "Currencies"];
const PHX_TOP = ["SOL", "BTC", "ETH", "NVDA", "TSLA", "GOLD"];
const phxIcon = (m) => tokenIcon({ symbol: m.symbol, address: m.symbol, imageUrl: m.logo || null });
// A coin is tagged when Phoenix has a crypto market for it: by its mint for SOL, ETH and BTC, else
// only for a verified coin with the exact same ticker (a copycat token never gets the tag).
const PHX_BY_MINT = { [SOL_MINT]: "SOL", "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH", "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC", cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij: "BTC" };
function phxFor(tk) {
  if (!tk) return null;
  const ms = S.phxM || [];
  const bySym = PHX_BY_MINT[tk.address];
  if (bySym) return ms.find((m) => m.symbol === bySym) || { symbol: bySym };
  const sym = String(tk.symbol || "").toUpperCase();
  return tk.verified && sym ? ms.find((m) => m.assetClass === "crypto" && !PHX_FX.test(m.symbol) && m.symbol.toUpperCase() === sym) || null : null;
}
// The leverage slider runs on a curve, so 2x to 10x get room and the top end doesn't take over.
const LEV_MIN = 1.1;
const levAt = (pos, max) => { const v = LEV_MIN * Math.pow(max / LEV_MIN, pos / 1000); return Math.min(max, v < 10 ? Math.round(v * 10) / 10 : Math.round(v)); };
const posOf = (v, max) => Math.round((1000 * Math.log(Math.max(v, LEV_MIN) / LEV_MIN)) / Math.log(max / LEV_MIN));
// Sign what Maces built, then send it. Shows the outcome in `out`.
async function phxSign(r, btn, out, okText) {
  const label = btn.textContent; btn.disabled = true; btn.textContent = "Check your wallet…";
  try {
    const signed = await signWithWallet(r.tx, r.wallet);
    btn.textContent = "Sending…";
    const ex = await api("POST", "/api/phoenix/execute", { id: r.id, signedTransaction: signed });
    out.replaceChildren(icon("check", 14), el("b", { text: ` ${okText}.` }), ex.status === "pending" ? " Solana is still confirming it. " : " ", ex.signature ? txLink(ex.signature) : "");
    toast(okText); setTimeout(loadPerps, 3000); setTimeout(loadPerps, 12000);
    btn.textContent = label; btn.disabled = false;
    return true;
  } catch (e) { out.replaceChildren(errP(walletErr(e))); btn.textContent = label; btn.disabled = false; return false; }
}
async function phxAct(path, body, btn, out, okText) {
  btn.disabled = true; out.textContent = "Checking it on Solana…";
  let r;
  try { r = await api("POST", path, body); } catch (e) { out.replaceChildren(errP(errText(e))); btn.disabled = false; return false; }
  if (!r.id) { out.textContent = ""; btn.disabled = false; return true; }
  out.textContent = "";
  return phxSign(r, btn, out, okText);
}

// Every market, searchable, grouped. Calls onPick(market).
function phxPicker(onPick, cur) {
  const q = el("input", { type: "search", class: "field px-q", placeholder: "Search 115 markets: SOL, Tesla, gold…", autocomplete: "off", "aria-label": "Search markets" });
  const list = el("div", { class: "ps-list px-list", role: "listbox", "aria-label": "Markets" });
  const row = (m) => el("button", { type: "button", class: "ps-coin px-row" + (m.symbol === cur ? " on" : ""), role: "option", "aria-selected": String(m.symbol === cur), onclick: () => onPick(m) },
    phxIcon(m),
    el("span", { class: "ps-coin-t" }, el("b", {}, m.symbol, el("span", { class: "lev-tag", text: `up to ${m.maxLeverage}x` })), el("small", { text: m.name || m.symbol })),
    el("span", { class: "ps-coin-v" }, el("b", { text: m.price != null ? price(m.price) : "" }), el("small", {}, m.change24hPct != null ? pctEl(m.change24hPct) : "")));
  const fill = () => {
    const ms = S.phxM || [];
    if (!ms.length) { list.replaceChildren(el("p", { class: "muted small ps-empty", text: "Loading markets…" })); return; }
    const v = q.value.trim().toLowerCase();
    const hit = v ? ms.filter((m) => m.symbol.toLowerCase().includes(v) || (m.name || "").toLowerCase().includes(v)) : ms;
    if (!hit.length) { list.replaceChildren(el("p", { class: "muted small ps-empty", text: "No market by that name on Phoenix." })); return; }
    const parts = [];
    for (const g of PHX_GROUPS) {
      const rank = (x) => { const i = PHX_TOP.indexOf(x.symbol); return i < 0 ? 99 : i; };
      const in_ = hit.filter((m) => phxGroup(m) === g).sort((a, b) => rank(a) - rank(b) || a.symbol.localeCompare(b.symbol));
      if (in_.length) parts.push(el("h4", { class: "ps-h", text: `${g} · ${in_.length}` }), ...in_.map(row));
    }
    list.replaceChildren(...parts);
  };
  q.addEventListener("input", fill);
  phxMarkets().then(fill);
  fill();
  return { box: el("div", { class: "px-pick" }, q, list), focus: () => q.focus({ preventScroll: true }) };
}

// The trade panel: market, long or short, dollars in, leverage, then one signature.
// `sym` preselects a market; `note` explains when the coin you came from isn't on Phoenix.
function phxForm(sym, chat, tk, note, opts = {}) {
  let m = (S.phxM || []).find((x) => x.symbol === sym) || (sym ? { symbol: sym, maxLeverage: 10 } : null);
  let side = opts.side === "short" ? "short" : "long", lev = 2, q = null, qAt = 0, seq = 0, timer = null, busy = false, needsSetup = false, picking = !m;
  const maxLev = () => m?.maxLeverage || 10;
  const mktBtn = el("button", { type: "button", class: "px-mkt", "aria-haspopup": "listbox", onclick: () => setPicking(true) });
  const pickBox = el("div", { class: "px-pickbox", hidden: true });
  const main = el("div", { class: "px-main" });
  const seg = el("div", { class: "seg pf-side", role: "radiogroup", "aria-label": "Long or short" });
  for (const s of ["long", "short"]) seg.append(el("button", { type: "button", role: "radio", "data-s": s, class: "pf-" + s + (s === side ? " on" : ""), "aria-checked": String(s === side), onclick: (ev) => {
    side = s; seg.querySelectorAll("button").forEach((b) => { const on = b === ev.currentTarget; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); }); requote();
  } }));
  const sideHint = el("p", { class: "small muted pf-hint" });
  const amount = el("input", { class: "field sw-amt", inputmode: "decimal", placeholder: "0", autocomplete: "off", "aria-label": "Dollars of USDC to put in" });
  // Not enough USDC? One tap opens a SOL to USDC swap. Holdings are read once; null means unknown (no hint).
  let usdcHave = null;
  api("GET", "/api/me/portfolio").then((r) => { const h = (r?.portfolio?.holdings || []).filter((x) => x.address === USDC_MINT); usdcHave = h.reduce((t, x) => t + num(x.amount), 0); checkUsdc(); }).catch(() => {});
  const usdcShort = el("div", { class: "pf-short", hidden: true });
  function checkUsdc() {
    const want = num(amount.value.trim());
    if (usdcHave == null || !(want > 0) || want <= usdcHave) { usdcShort.hidden = true; return; }
    usdcShort.hidden = false;
    usdcShort.replaceChildren(el("span", { class: "small", text: `You have ${usdcHave > 0 ? usd(usdcHave) : "no"} USDC.` }),
      el("button", { type: "button", class: "btn small", onclick: () => openTokenSheet(USDC_MINT, "buy") }, icon("swap", 14), "Swap SOL to USDC"));
  }
  amount.addEventListener("input", checkUsdc);
  const levOut = el("output", { class: "pf-lev-v" });
  const slider = el("input", { type: "range", class: "pf-slider", min: "0", max: "1000", step: "1", "aria-label": "Leverage" });
  const chips = el("div", { class: "pf-chips", role: "group", "aria-label": "Quick leverage" });
  const warn = el("p", { class: "pf-warn", role: "note" });
  const riskOk = el("input", { type: "checkbox", role: "switch", "aria-label": "I understand I can lose everything I put in" });
  const riskRow = el("label", { class: "sw-risk danger pf-ok" }, riskOk, el("span", { text: "I understand a small move can close this at a loss and I lose what I put in." }));
  const out = el("div", { class: "pf-quote", role: "status", "aria-live": "polite" });
  const go = el("button", { class: "btn primary sw-go pf-go", disabled: true, onclick: () => (needsSetup ? doSetup() : doOpen()) });
  const done = el("div", { class: "sw-done", hidden: true });
  const ws = solWallets();
  const payFrom = ws.length>1 ? fundingWallet(ws,swapWallet(),"maces.swapWallet",()=>requote(),"Trade from") : "";
  // Exits ride along with the trade: set right after it opens, in one more signature.
  let plan = opts.plan ? clonePlan(opts.plan) : null;
  const planSum = el("span", { class: "pl-sum" });
  let planEd = null;
  const planBtn = el("button", { type: "button", class: "link small", onclick: () => { planEd.el.hidden = !planEd.el.hidden; if (!plan) plan = planEd.get(); drawPlan(); } });
  const planOff = el("button", { type: "button", class: "pl-x", "aria-label": "Remove the plan", onclick: () => { plan = null; planEd.el.hidden = true; drawPlan(); } }, icon("x", 14));
  planEd = planEditor(plan || { buys: [{ at: 0, part: 100 }], sells: [{ up: 50, part: 50 }, { up: 100, part: 50 }], stops: [{ down: 40, part: 100 }] }, (x) => { if (planEd && (!planEd.el.hidden || plan)) { plan = x; drawPlan(); } }, true);
  planEd.el.hidden = !opts.edit;
  const drawPlan = () => {
    const open = !planEd.el.hidden;
    planSum.textContent = plan ? [...plan.sells.map((x) => `+${x.up}%`), ...plan.stops.map((x) => `-${x.down}%`)].join(" · ") + " of the money in" : open ? "Fix the plan below" : "None";
    planSum.classList.toggle("muted", !plan); planBtn.textContent = open ? "Done" : plan ? "Edit" : "Add"; planOff.hidden = !plan && !open;
  };
  const planBox = el("div", { class: "pl-box" }, el("div", { class: "pl-line" }, el("span", { class: "pl-lbl" }, icon("target", 14), "Plan"), planSum, planOff, planBtn), planEd.el);
  drawPlan();
  main.append(seg, sideHint,
    el("div", { class: "row sw-row" }, el("span", { class: "sw-lead", text: "Put in $" }), amount, el("span", { class: "px-unit", text: "USDC" })),
    el("p", { class: "small muted pf-min", text: "This is your collateral, paid in USDC from your wallet. Leverage multiplies it into the trade size, and it's what you can lose." }), usdcShort,
    el("div", { class: "pf-lev" }, el("div", { class: "pf-lev-top" }, el("span", { class: "sw-lead", text: "Leverage" }), levOut), slider, chips),
    planBox, warn, riskRow, out, el("div", { class: "row sw-foot" }, go), done);
  const form = el("section", { class: "mk-form sw pf px", hidden: true },
    el("div", { class: "sw-top" }, el("h3", { text: "Trade with leverage" }), payFrom),
    note ? el("p", { class: "small px-note", text: note }) : "", mktBtn, pickBox, main,
    el("p", { class: "mk-sub", text: "Phoenix, on Solana. Your wallet signs; Maces never holds your funds. Leverage can lose everything you put in. Not financial advice." }));
  slider.addEventListener("input", () => { lev = levAt(Number(slider.value), maxLev()); requote(); });
  amount.addEventListener("input", () => requote());
  riskOk.addEventListener("change", () => sync());

  function setPicking(on) {
    picking = on;
    if (on) {
      const p = phxPicker((x) => { m = x; lev = Math.min(lev, x.maxLeverage); setPicking(false); requote(); mktBtn.focus({ preventScroll: true }); }, m?.symbol);
      pickBox.replaceChildren(m ? el("div", { class: "ps-pick-h" }, el("button", { type: "button", class: "icon-btn ps-back", "aria-label": "Back to the trade", onclick: () => { setPicking(false); mktBtn.focus({ preventScroll: true }); } }, icon("back", 18)), el("b", { text: "Pick a market" })) : "", p.box);
      p.box.querySelector("input").addEventListener("keydown", (e) => { if (e.key === "Escape" && m) { e.stopPropagation(); setPicking(false); } });
      setTimeout(p.focus, 0);
    }
    pickBox.hidden = !on; main.hidden = on || !m; mktBtn.hidden = on || !m;
  }
  function drawMarket() {
    if (!m) return;
    const full = (S.phxM || []).find((x) => x.symbol === m.symbol);
    if (full) m = full;
    mktBtn.replaceChildren(phxIcon(m),
      el("span", { class: "px-mkt-t" }, el("b", {}, m.symbol, el("span", { class: "lev-tag", text: `up to ${maxLev()}x` })), el("small", { text: m.name ? `${m.name} · ${phxGroup(m)}` : "" })),
      el("span", { class: "px-mkt-v" }, el("b", { text: m.price != null ? price(m.price) : "" }), el("small", {}, m.change24hPct != null ? pctEl(m.change24hPct) : "")),
      el("span", { class: "px-chg" }, "Change", icon("chev", 14)));
    mktBtn.setAttribute("aria-label", `Market: ${m.name || m.symbol}. Change market`);
    seg.querySelectorAll("button").forEach((b) => b.replaceChildren(sideArrow(b.dataset.s, 10), `${sideWord(b.dataset.s)} ${m.symbol}`));
    const picks = [...new Set([2, 3, 5, 10, 25, 50, 100].filter((v) => v < maxLev()).concat(maxLev()))].slice(-6);
    chips.replaceChildren(...picks.map((v) => el("button", { type: "button", class: "mk-chip", "data-v": String(v), text: v === maxLev() ? `Max ${v}x` : v + "x", onclick: () => { lev = v; requote(); } })));
  }
  function sync() {
    if (!m) return;
    lev = Math.min(lev, maxLev());
    const L = levText(lev);
    levOut.textContent = L;
    slider.value = String(posOf(lev, maxLev()));
    // The bar fills green, then yellow, then red as the leverage rises.
    slider.style.setProperty("--p", (Number(slider.value) / 10) + "%");
    slider.setAttribute("aria-valuetext", L);
    levOut.dataset.risk = lev > 20 ? "danger" : lev > 5 ? "caution" : "ok";
    chips.querySelectorAll("button").forEach((b) => b.classList.toggle("on", Number(b.dataset.v) === lev));
    sideHint.textContent = side === "long" ? `Long wins when ${m.symbol} goes up.` : `Short wins when ${m.symbol} goes down.`;
    const move = 100 / lev;
    warn.hidden = lev <= 5;
    warn.className = "pf-warn" + (lev > 20 ? " danger" : "");
    warn.replaceChildren(icon("warn", 14), el("span", { text: `At ${L}, a move of about ${move < 1 ? move.toFixed(2) : move.toFixed(1)}% against you, before fees, closes the trade and you lose what you put in.` }));
    riskRow.hidden = lev <= 20;
    go.disabled = busy || (needsSetup ? false : !q?.id || (lev > 20 && !riskOk.checked));
    if (busy) go.textContent = "Check your wallet…";
    else if (needsSetup) go.textContent = "Set up Phoenix account";
    else go.replaceChildren(sideArrow(side, 10), `Open ${L} ${sideWord(side)}`);
  }
  function requote() {
    const my = ++seq;
    clearTimeout(timer); q = null; done.hidden = true; drawMarket(); sync();
    if (!m) return;
    const v = num(amount.value.trim());
    if (!amount.value.trim()) { out.textContent = ""; return; }
    if (v == null || !Number.isFinite(v) || v <= 0) { out.replaceChildren(errP("Type dollars, like 10")); return; }
    if (v < 1) { out.replaceChildren(errP("Put in at least $1.")); return; }
    out.textContent = "Checking the trade on Solana…";
    timer = setTimeout(async () => {
      try {
        const r = await api("POST", "/api/phoenix/open", { symbol: m.symbol, side, collateralUsd: Math.round(v * 100) / 100, leverage: Math.round(lev * 10) / 10, walletId: swapWallet()?.id });
        if (my !== seq) return;
        needsSetup = false; q = r; qAt = Date.now();
        const k = r.preview || {};
        const qrow = (label, value) => el("div", { class: "pf-q" }, el("span", { text: label }), el("b", { text: value }));
        out.replaceChildren(el("div", { class: "pf-qgrid" },
          qrow("Trade size", `${usd(k.sizeUsd)} · ${compact(k.size)} ${m.symbol}`),
          qrow("Price now", price(k.price)),
          qrow("Fee to open", usd(k.feeUsd)),
          qrow("From your wallet", usd(k.depositUsd))),
          el("p", { class: "sw-meta", text: (k.depositUsd < v - 0.01 ? "The rest comes from your Phoenix balance. " : "") + "Funding is paid or earned by the hour while it's open · via Phoenix" }));
      } catch (e) {
        if (my !== seq) return;
        if (e.data?.needsSetup || /set up your phoenix/i.test(errText(e))) {
          needsSetup = true;
          out.replaceChildren(el("div", { class: "px-setup" }, icon("wallet", 16), el("span", {}, el("b", { text: "First time on Phoenix. " }), "One signature sets up your trading account. It costs a tiny bit of SOL for Solana's fee, then you can trade.")));
        } else out.replaceChildren(errP(errText(e)));
      }
      sync();
    }, 600);
  }
  async function doSetup() {
    busy = true; sync();
    const ok = await phxAct("/api/phoenix/register", { walletId: swapWallet()?.id }, go, out, "Phoenix account ready");
    busy = false;
    if (ok) { needsSetup = false; setTimeout(requote, 1500); } else sync();
  }
  async function doOpen() {
    if (!q?.id) return;
    if (Date.now() - qAt > 50_000) { requote(); return toast("Price refreshed. Check it and tap again."); }
    busy = true; sync();
    const r = q, s = side, L = levText(lev), mk = m;
    try {
      const signed = await signWithWallet(r.tx, r.wallet);
      go.textContent = "Sending…";
      const ex = await api("POST", "/api/phoenix/execute", { id: r.id, signedTransaction: signed });
      busy = false; done.hidden = false;
      done.replaceChildren(el("p", {}, icon("check", 14), el("b", { text: ` ${L} ${sideWord(s)} ${mk.symbol} ${ex.status === "pending" ? "sent" : "open"}.` }), " It shows under Leveraged trades in a few seconds. ", ex.signature ? txLink(ex.signature) : ""));
      toast(`${L} ${sideWord(s)} ${mk.symbol} opened`);
      amount.value = ""; q = null; out.textContent = ""; sync();
      setTimeout(loadPerps, 3000); setTimeout(loadPerps, 12000);
      if (plan) setExitsAfterOpen(mk.symbol, s, plan, done);
      if (tk && phxFor(tk)?.symbol === mk.symbol) askCallAfter(done, chat, tk, s, `Opened ${L} ${sideWord(s)} via Maces`, "trade", plan);
    } catch (e) {
      busy = false; sync();
      done.hidden = false; done.replaceChildren(el("p", { class: "err", text: walletErr(e) }));
      if (/expired/i.test(errText(e))) requote();
    }
  }
  phxMarkets().then(() => { if (m) requote(); });
  setPicking(picking);
  if (m) { drawMarket(); sync(); }
  return { form, amount, pick: () => setPicking(true) };
}

// ================= Overview scope: one chat, or General =================
// General shows the same cards as a chat's overview, filled with your own data from every chat.
// The switcher (next to the Chat / Overview tabs on a phone, at the top of the right column on a
// computer) picks General or any chat; picking a chat opens that chat.
function ovAll() { return document.body.dataset.ov === "all" && (!phone.matches || document.body.dataset.mview === "overview"); }
S.gen = { calls: null, record: null, activity: null, notes: null }; S.scopeShown = "chat"; S.ovSec = "all";
const OV_SECS = [["all", "All"], ["portfolio", "Portfolio"], ["calls", "Calls"], ["trades", "Trades"], ["alerts", "Alerts"], ["notes", "Notes"]];
function setOvSec(k) { S.ovSec = k; $("data-panel").dataset.sec = k; renderOvChips(); }
function renderOvChips() {
  $("ov-chips").replaceChildren(...OV_SECS.map(([k, l]) => el("button", { type: "button", class: "nt-chip ov-chip" + (S.ovSec === k ? " on" : ""), "aria-pressed": String(S.ovSec === k), onclick: () => setOvSec(k) }, l)));
}
function scopeLabels() {
  const all = ovAll(), me = all && isMe(); const meta = S.convos?.find((c) => c.id === S.convoId);
  // The saved chat alone can also be the default conversation behind Your portfolio.
  if (!phone.matches) localStorage.setItem("maces.desktopOverview", all ? "portfolio" : "chat");
  const name = me ? "Your portfolio" : all ? "All" : meta?.title || "Pick a chat";
  $("data-panel").querySelector(".m-ov-title").textContent = "Overview";
  $("data-panel").setAttribute("aria-label", all ? "Your overview, from every chat" : "Group data");
  $("ov-scope").replaceChildren(me ? icon("wallet", 16) : all ? "" : meta ? avatar(meta.title, "xs", meta.kind === "group", meta.pic) : "", el("span", { class: "ov-scope-t", text: name }), icon("chev", 14));
  $("ov-scope").setAttribute("aria-label", `Showing ${name}. Switch chat, or see all chats together`);
  $("m-scope").replaceChildren(icon("eye", 18), icon("chev", 12));
  renderOvChips();
}
function applyScope() {
  scopeLabels();
  const all = ovAll(), was = S.scopeShown;
  S.scopeShown = all ? (isMe() ? "me" : "all") : "chat";
  if (was && was !== S.scopeShown) requestAnimationFrame(() => riseIn($("data-panel")));
  if (all && isMe()) return loadMeFull();
  if (all) return loadGeneral();
  if (was === "all") { renderMarketRow(); renderStrip(); renderBoard(); loadPriceAlerts(); loadNote(); }
}
// "Your portfolio": your wallets in full. It is the starting view until you pick a chat.
const isMe = () => document.body.dataset.me === "1";
function setMe(on) { if (on) document.body.dataset.me = "1"; else delete document.body.dataset.me; }
function setScope(all, me = false) {
  setMe(all && me);
  if (phone.matches) return setMView("overview", all ? "all" : "chat");
  document.body.dataset.ov = all ? "all" : "chat"; applyScope();
}
// Pick a chat from the switcher or a General card: open it, staying on its overview.
function pickChat(id) {
  setMe(false); document.body.dataset.ov = "chat";
  if (id !== S.convoId) openConvo(id);
  if (phone.matches) setMView("overview", "chat"); else applyScope();
}
async function loadGeneral() {
  if(mc.on)loadNetworkCalls(null);
  loadMyPortfolio(); loadPerps(); loadPriceAlerts();
  renderMyCalls(); renderMyTrades(); renderRecord(); renderNotesAll();
  const get = (url, pick, keep) => api("GET", url).then(pick).catch(() => keep || []);
  const [calls, record, activity, notes] = await Promise.all([
    get("/api/me/calls", (r) => r.calls, S.gen.calls), get("/api/me/record", (r) => r, S.gen.record || { total: null, byChat: [], days: 30 }),
    get("/api/me/activity", (r) => r.activity, S.gen.activity), get("/api/notes", (r) => r.notes, S.gen.notes)]);
  Object.assign(S.gen, { calls, record, activity, notes });
  if (!ovAll()) return;
  renderMyCalls(); renderMyTrades(); renderRecord(); renderNotesAll();
}
function scopeMenu(anchor) {
  document.querySelector(".ci-menu")?.remove(); document.querySelector(".ci-scrim")?.remove();
  const sheet = false; // opens right under the button that asked for it, on every screen
  const scrim = sheet ? el("div", { class: "ci-scrim" }) : null;
  const close = () => { menu.remove(); scrim?.remove(); document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc); document.removeEventListener("touchstart", away, { capture: true }); document.removeEventListener("scroll", onScroll, true); };
  // Any scroll outside the menu closes it (scrolling the chat list inside it does not).
  const onScroll = (ev) => { if (!(ev.target instanceof Node && menu.contains(ev.target))) close(); };
  const away = (ev) => { if (!menu.contains(ev.target)) { if (sheet) ev.preventDefault(); close(); } };
  const esc = (ev) => { if (ev.key === "Escape") { close(); anchor.focus?.(); } };
  const cur = ovAll() ? (isMe() ? "me" : "all") : S.convoId;
  const item = (key, label, sub, av, pick) => el("button", { type: "button", "aria-pressed": String(cur === key), class: "ci-mi sc-mi" + (cur === key ? " on" : ""), onclick: () => { close(); pick(); } },
    av, el("span", { class: "sc-t" }, el("b", { text: label }), el("small", { text: sub })), cur === key ? icon("check", 16) : el("i", { class: "ci-mi-sp" }));
  const menu = el("div", { class: "ci-menu sc-menu" + (sheet ? " sheet" : ""), role: "dialog", "aria-label": "Show the overview for" },
    el("div", { class: "ci-hint" }, el("b", { text: "Show the overview for" })),
    item("me", "Your portfolio", "Your wallets in full", el("span", { class: "sc-ic" }, icon("wallet", 16)), () => setScope(true, true)),
    item("all", "All", "Every chat together", "", () => setScope(true)),
    el("input", { class: "field sc-search", type: "search", placeholder: "Search chats", "aria-label": "Search chats by name" }),
    el("div", { class: "sc-list" }));
  const search = menu.querySelector("input"), list = menu.querySelector(".sc-list");
  const chats = (S.convos || []).map((c) => {
    const name = c.platform === "telegram" ? "Telegram" : c.platform === "whatsapp" ? "WhatsApp" : "";
    const face = el("span", { class: "sc-face" }, avatar(c.title, "sm", c.kind === "group", c.pic),
      name && el("span", { class: "sc-platform", role: "img", "aria-label": name, title: name }, icon(name === "Telegram" ? "tg" : "whatsapp", 14)));
    return { title: (c.title || "").toLowerCase(), row: item(c.id, c.title, c.kind === "group" ? c.memberCount + " members" : "Direct chat", face, () => pickChat(c.id)) };
  });
  function filterChats() {
    const q = search.value.trim().toLowerCase();
    const rows = chats.filter(c => c.title.includes(q)).map(c => c.row);
    list.replaceChildren(...(rows.length ? rows : [el("p", { class: "ci-hint", role: "status", text: "No matching chats" })]));
    list.scrollTop = 0;
  }
  search.addEventListener("input", filterChats);
  search.addEventListener("keydown", ev => {
    if (ev.key === "ArrowDown") { ev.preventDefault(); list.querySelector("button")?.focus(); }
    if (ev.key === "Enter" && list.querySelectorAll("button").length === 1) list.querySelector("button").click();
  });
  filterChats();
  if (scrim) document.body.append(scrim);
  document.body.append(menu);
  if (!sheet) {
    const r = anchor.getBoundingClientRect(), mw = menu.offsetWidth, mh = menu.offsetHeight;
    // Right edge lines up with the button's right edge, so it drops straight down from it.
    menu.style.left = "auto";
    // Phones: hang from the right side of the screen, like the All picker; desktop: from the button's right edge.
    menu.style.right = (phone.matches ? 16 : Math.max(8, document.documentElement.clientWidth - r.right)) + "px";
    menu.style.top = (r.bottom + mh + 8 > innerHeight ? Math.max(8, r.top - mh - 6) : r.bottom + 4) + "px";
    menu.style.transformOrigin = "top right";
    // Long chat lists scroll inside the menu; the menu itself never runs off the screen.
    menu.style.maxHeight = Math.max(200, innerHeight - parseFloat(menu.style.top) - 16) + "px";
  }
  menu.querySelector(".sc-mi.on, button")?.focus();
  setTimeout(() => { document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc); document.addEventListener("touchstart", away, { capture: true, passive: true }); document.addEventListener("scroll", onScroll, true); }, 0);
}
// Market card in General: your live calls in every chat, each saying which chat.
function renderMyCalls() {
  const box = $("market-row"); box.textContent = "";
  const calls = S.gen.calls;
  $("market-acts").replaceChildren(el("button", { class: "btn small", onclick: () => openMarket(null, null, "alert") }, icon("plus", 14), "Add coins"));
  if (!calls) { box.append(el("p", { class: "muted small mk-none", text: "Loading your calls…" })); return; }
  drawCalls(box, calls, true, { label: "Your live calls", title: "Your live calls", max: 8, empty: "You have no live calls. Pin a long or short from Market inside any chat." });
}
// Trades card in General: your newest trade with its risk check, then the next few.
function renderMyTrades() {
  const box = $("risk-strip"); box.textContent = "";
  const a = S.gen.activity;
  if (!a) { box.append(el("div", { class: "strip empty" }, el("div", { class: "muted", text: "Loading your trades…" }))); return; }
  if (!a.length) { box.append(el("div", { class: "strip empty" }, el("div", { class: "muted", text: "No trades from your wallets in the last two weeks. New buys and sells show up here with a risk check." }))); return; }
  box.append(withTradesBig(stripCard(a[0]), a));
  if (a.length > 1) box.append(el("ul", { class: "card tr-list", "aria-label": "Your earlier trades" }, ...a.slice(1, 6).map((t) => el("li", {},
    el("button", { type: "button", class: "tr-row", onclick: () => openMarket(null, t.token.address, null, { network: t.token.network }) },
      el("i", { class: "ldot lvl-" + t.risk.level, "aria-hidden": "true" }), tokenIcon(t.token, 28),
      el("span", { class: "tr-what", text: `You ${t.side} ${compact(t.amount)} ${t.token.symbol}` }),
      el("span", { class: "tr-val", text: usd(t.valueUsd, { whole: num(t.valueUsd) >= 100 }) }),
      el("span", { class: "muted small tr-at", text: ago(t.at) }))))));
}
// Calls card in General: your own record over 30 days, in total and per chat.
function renderRecord() {
  const box = $("calls"); box.textContent = ""; box.className = "card call-card board-card";
  const r = S.gen.record;
  box.append(el("div", { class: "card-top" }, el("span", { class: "card-k rk-wrap" }, `Your record · ${r?.days || 30} days`, infoDot("How calls are scored", "Tap a chat to open it. Short and Sell calls win when the price falls."))));
  if (!r) { box.append(el("p", { class: "muted small", text: "Loading…" })); return; }
  if (!r.total) { box.append(el("h4", { text: "No calls yet" }), el("p", { class: "muted", text: "Pin a long or short in any chat. Your results from every chat add up here." })); return; }
  const t = r.total, avg = Number(t.avgPct);
  box.append(el("div", { class: "rec-sum" },
    el("span", { class: "board-avg " + (avg > 0 ? "win" : avg < 0 ? "loss" : "") }, `${avg > 0 ? "+" : ""}${t.avgPct}%`, el("small", { text: "avg per call" })),
    el("span", { class: "rec-k" }, el("b", { text: `${t.calls} call${t.calls === 1 ? "" : "s"} · ${t.winRatePct}% wins` }),
      t.best ? el("span", { class: "muted small", text: `Best: ${t.best.symbol || "?"} ${Number(t.best.pct) > 0 ? "+" : ""}${t.best.pct}%` }) : "")));
  const list = el("ol", { class: "board", "aria-label": "Your record per chat" });
  r.byChat.slice(0, 6).forEach((c, i) => {
    const a = Number(c.avgPct); const meta = S.convos?.find((x) => x.id === c.conversationId);
    list.append(el("li", {}, el("button", { type: "button", class: "board-row rec-row", onclick: () => pickChat(c.conversationId) },
      el("span", { class: "board-n", text: String(i + 1) }),
      avatar(c.title, "sm", meta?.kind === "group", meta?.pic),
      el("span", { class: "board-who" }, el("b", { text: c.title }),
        el("span", { class: "muted small", text: `${c.calls} call${c.calls === 1 ? "" : "s"} · ${c.winRatePct}% wins` })),
      el("span", { class: "board-avg " + (a > 0 ? "win" : a < 0 ? "loss" : "") }, `${a > 0 ? "+" : ""}${c.avgPct}%`, el("small", { text: "avg" })))));
  });
  box.append(list, copyLink());
  void loadCopy();
}
// Notes card in General: your newest notes from every chat.
function renderNotesAll() {
  const box = $("note"); box.hidden = false;
  const ns = S.gen.notes;
  const list = el("div", { class: "nt-list" });
  box.replaceChildren(el("div", { class: "note-head" }, el("h3", { id: "note-h" }, icon("note", 16), "Notes"),
    el("span", { class: "note-priv" }, icon("lock", 12), "Only you can see these"),
    el("button", { type: "button", class: "link small nt-all", onclick: openAllNotes }, "All notes", icon("out", 13))), list);
  if (!ns) list.append(el("p", { class: "nt-empty", text: "Loading…" }));
  else if (!ns.length) list.append(el("p", { class: "nt-empty", text: "Notes you write in any chat show here, newest first." }));
  else list.append(...ns.slice(0, 5).map((n) => noteItem(n, true)));
}

// Your own portfolio across your wallets, for the General overview. Only you see it.
async function loadMyPortfolio() {
  const box = $("my-pf");
  if (!box.childElementCount) box.replaceChildren(el("p", { class: "muted small", text: "Loading your portfolio…" }));
  let p;
  try { p = (await api("GET", "/api/me/portfolio")).portfolio; } catch (e) { box.replaceChildren(el("p", { class: "err small", text: errText(e) })); return; }
  const head = el("div", { class: "pf-h" }, el("h3", { text: "Your portfolio" }), el("span", { class: "muted small", text: "Only you see this" }));
  if (!p) {
    box.replaceChildren(head, el("p", { class: "muted small", text: "Link a wallet to see what you hold, across all your wallets." }),
      el("button", { type: "button", class: "link small", onclick: () => openSettings("accounts") }, icon("plus", 13), "Link a wallet"));
    return;
  }
  const total = num(p.totalValueUsd) || 0;
  const top = [...p.holdings].filter((x) => num(x.valueUsd) > 0).sort((a, b) => num(b.valueUsd) - num(a.valueUsd)).slice(0, 5);
  box.replaceChildren(head,
    el("div", { class: "pf-total" }, el("span", { class: "pf-big", text: usd(total) }),
      p.unrealizedPnlPct != null ? el("span", { class: "pf-chg" }, pctEl(p.unrealizedPnlPct), el("small", { class: "muted", text: " since entry" })) : ""),
    top.length ? el("ul", { class: "pf-list" }, ...top.map((x) => el("li", {},
      el("button", { type: "button", class: "pf-row", onclick: () => openMarket(null, addrOf(x), null, { network: x.network }) },
        tokenIcon(x),
        el("span", { class: "pf-sym" }, el("b", {}, x.symbol), el("small", { class: "muted", text: total ? `${Math.round((num(x.valueUsd) / total) * 100)}% of portfolio` : "" })),
        el("span", { class: "pf-val" }, el("b", { text: money(x.valueUsd) }), x.change24hPct != null ? el("small", {}, pctEl(x.change24hPct), " 24h") : ""))))) :
      el("p", { class: "muted small", text: "Nothing with a price in your wallets yet." }));
}

// ---- Your portfolio, in full ----
// Everything about your own wallets in one place: total, P&L over any dates, allocation, every coin
// (filter and sort), each wallet, how you compare with friends, call history and trade history.
const ME_COLORS = ["#2f6fb2", "#0f8f86", "#7b5cc4", "#3d8fd9", "#5a6b7d", "#9aa9b6"];
S.mePnl = { range: "30d", from: "", to: "" };
S.meCoins = { show: "all", sort: "value" };
S.meCalls = { who: "all", range: "30d", from: "", to: "" };
S.meActs = { side: "all", range: "30d", from: "", to: "" };
const addrOf = (x) => evmNet(x) ? (x.isNative ? EVM_INFO[x.network].wrapped : x.address) : (x.isNative || x.address === "11111111111111111111111111111111" ? SOL_MINT : x.address);
async function loadMeFull() {
  const box = $("me-full");
  if (!box.childElementCount) box.replaceChildren(el("p", { class: "muted small me-load", text: "Loading your portfolio…" }));
  const ws = (S.me?.wallets || []).filter((w) => w.enabled !== false);
  const [pf, perW] = await Promise.all([
    api("GET", "/api/me/portfolio").then((r) => r.portfolio).catch((e) => ({ error: e })),
    ws.length > 1 ? Promise.all(ws.map((w) => api("GET", `/api/wallets/${w.id}/portfolio`).then((v) => ({ w, v })).catch(() => ({ w, v: null })))) : Promise.resolve([]),
  ]);
  if (!isMe() || !ovAll()) return;
  if (pf?.error) { box.replaceChildren(el("p", { class: "err small", text: errText(pf.error) })); return; }
  box.replaceChildren(...meSections(pf, perW));
}
// Friends who share with you, from your chats (one row per person, their biggest view).
async function meFriends() {
  const chats = (S.convos || []).slice(0, 12);
  const out = new Map();
  await Promise.all(chats.map((c) => api("GET", `/api/conversations/${c.id}`).then((v) => {
    for (const m of v.members || []) {
      if (m.isYou || !m.summary || !m.userId) continue;
      const had = out.get(m.userId);
      if (!had || num(m.summary.totalValueUsd) > num(had.summary.totalValueUsd)) out.set(m.userId, { ...m, chatId: c.id, chat: c.title });
    }
  }).catch(() => {})));
  return [...out.values()];
}
const meCard = (title, tip, ...kids) => el("section", { class: "card me-card" }, el("div", { class: "me-h" }, el("h3", { text: title }), tip ? infoDot(title, tip) : ""), ...kids);
const chip = (label, on, onclick) => el("button", { type: "button", class: "me-chip" + (on ? " on" : ""), "aria-pressed": String(on), text: label, onclick });
// Donut: share of value per coin, one hue per coin in a fixed order, a 2px surface gap between slices.
function meDonut(segs, total) {
  const R = 54, r = 34, C = 64, svg = svgEl("svg", { viewBox: "0 0 128 128", width: 128, height: 128, class: "me-pie", "aria-hidden": "true" });
  let a0 = -Math.PI / 2;
  const tip = el("div", { class: "me-pie-tip", hidden: true });
  const center = el("div", { class: "me-pie-c" }, el("b", { text: usd(total, { whole: true }) }), el("small", { class: "muted", text: "total" }));
  for (const g of segs) {
    const sweep = Math.max(0.0001, (g.pct / 100) * Math.PI * 2), a1 = a0 + sweep, big = sweep > Math.PI ? 1 : 0;
    const p = (rad, a) => `${(C + rad * Math.cos(a)).toFixed(2)} ${(C + rad * Math.sin(a)).toFixed(2)}`;
    const d = segs.length === 1 ? `M${C} ${C - R} A${R} ${R} 0 1 1 ${C - 0.01} ${C - R} L${C - 0.01} ${C - r} A${r} ${r} 0 1 0 ${C} ${C - r} Z`
      : `M${p(R, a0)} A${R} ${R} 0 ${big} 1 ${p(R, a1)} L${p(r, a1)} A${r} ${r} 0 ${big} 0 ${p(r, a0)} Z`;
    const path = svgEl("path", { d, fill: g.color, class: "me-slice" });
    path.addEventListener("pointerenter", () => { center.replaceChildren(el("b", { text: `${g.pct < 1 ? g.pct.toFixed(1) : Math.round(g.pct)}%` }), el("small", { class: "muted", text: g.label })); });
    path.addEventListener("pointerleave", () => { center.replaceChildren(el("b", { text: usd(total, { whole: true }) }), el("small", { class: "muted", text: "total" })); });
    svg.append(path);
    a0 = a1;
  }
  return el("div", { class: "me-pie-wrap" }, svg, center, tip);
}
// Jump row like Settings: a chip per section; the one in view is marked as you scroll.
// Scroll the section to the top, just under the jump row, in whatever is scrolling (panel or page).
function meScrollTo(sec, jump) {
  let sc = sec.parentElement;
  while (sc && sc !== document.body && !(sc.scrollHeight > sc.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
  const page = !sc || sc === document.body;
  const box = page ? 0 : sc.getBoundingClientRect().top;
  const k = typeof zoomK === "function" ? zoomK() : 1;
  const gap = (jump.getBoundingClientRect().bottom - Math.max(box, 0)) / k + 8;
  const top = (page ? scrollY : sc.scrollTop) + (sec.getBoundingClientRect().top - box) / k - gap;
  const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  (page ? window : sc).scrollTo({ top: Math.max(0, top), behavior });
}
let lock = 0;
function meJump(parts) {
  const jump = el("nav", { class: "set-jump me-jump", "aria-label": "Jump to a section" });
  const mark = (i) => jump.querySelectorAll(".set-chip").forEach((b, k) => { b.classList.toggle("on", k === i); if (k === i) { b.setAttribute("aria-current", "true"); jump.scrollTo({ left: Math.max(0, b.offsetLeft + b.offsetWidth / 2 - jump.clientWidth / 2) }); } else b.removeAttribute("aria-current"); });
  parts.forEach(([label, sec], i) => {
    sec.classList.add("me-sec");
    jump.append(el("button", { type: "button", class: "set-chip", text: label, onclick: () => { lock = Date.now() + 900; mark(i); meScrollTo(sec, jump); } }));
  });
  if (typeof IntersectionObserver !== "undefined") {
    const seen = new Map();
    const io = new IntersectionObserver((es) => {
      for (const e of es) seen.set(e.target, e.isIntersecting ? e.boundingClientRect.top : null);
      const i = parts.findIndex(([, x]) => seen.get(x) != null);
      if (Date.now() > lock && i >= 0 && !jump.children[i]?.classList.contains("on")) mark(i);
    }, { rootMargin: "-90px 0px -55% 0px" });
    requestAnimationFrame(() => parts.forEach(([, x]) => io.observe(x)));
  }
  requestAnimationFrame(() => mark(0));
  return jump;
}
const streakHighs = new Map();
// One chain of your portfolio, or all of them. The numbers are added up again from that chain's coins.
let meChain = "";
function onChain(p, n) {
  if (!n) return p;
  const holdings = p.holdings.filter((x) => (x.network || "solana") === n), sum = (k) => holdings.reduce((t, x) => t + (num(x[k]) || 0), 0);
  const gain = holdings.some((x) => x.unrealizedPnlUsd != null) ? sum("unrealizedPnlUsd") : null, cost = holdings.reduce((t, x) => t + (x.unrealizedPnlUsd != null ? num(x.valueUsd) - num(x.unrealizedPnlUsd) : 0), 0);
  return { ...p, holdings, totalValueUsd: String(sum("valueUsd")), unrealizedPnlUsd: gain, unrealizedPnlPct: gain != null && cost > 0 ? String((gain / cost) * 100) : null, realizedPnlUsd: null, oneChain: n };
}
function meSections(all, perW) {
  const p = all && onChain(all, meChain);
  if (!p) return [meCard("Your portfolio", "", el("p", { class: "muted", text: "Link a wallet to see everything you hold, across all your wallets." }),
    el("button", { type: "button", class: "btn small primary", onclick: () => openSettings("accounts") }, icon("plus", 14), "Link a wallet"))];
  const coins = p.holdings.filter((x) => num(x.valueUsd) > 0).sort((a, b) => num(b.valueUsd) - num(a.valueUsd));
  // Wallets and friends compare your whole portfolio, whichever chain is shown.
  const total = num(p.totalValueUsd) || 0, everything = num(all.totalValueUsd) || 0;
  const share = (x) => (total ? (num(x.valueUsd) / total) * 100 : 0);
  // 24h: what each coin was worth a day ago, from its own 24h change.
  let before = 0, known = 0;
  for (const x of coins) { const c = num(x.change24hPct), v = num(x.valueUsd); if (c != null && c > -100) { before += v / (1 + c / 100); known += v; } }
  const d24 = known ? known - before : null, d24p = before ? (d24 / before) * 100 : null;
  const risky = coins.filter((x) => x.risk?.level === "danger" || x.risk?.level === "caution").reduce((t, x) => t + share(x), 0);
  const withChg = coins.filter((x) => num(x.change24hPct) != null);
  const best = withChg.reduce((a, x) => (!a || num(x.change24hPct) > num(a.change24hPct) ? x : a), null);
  const worst = withChg.reduce((a, x) => (!a || num(x.change24hPct) < num(a.change24hPct) ? x : a), null);
  const signed = (v) => `${v < 0 ? "−" : "+"}${usd(Math.abs(v))}`;

  // 1. The total
  const onWs = (S.me?.wallets || []).filter((w) => w.enabled !== false).length;
  const hero = el("section", { class: "card me-hero" },
    el("div", { class: "me-h" }, el("h3", { text: "Your portfolio" }), el("span", { class: "note-priv" }, icon("lock", 12), "Only you see this")),
    el("div", { class: "me-total" }, el("span", { class: "me-big", text: usd(total) }),
      el("span", { class: "me-chgs" },
        d24 != null ? el("span", { class: "me-chg" }, el("b", { class: d24 < 0 ? "neg" : "", text: signed(d24) }), " ", pctEl(String(d24p)), el("small", { class: "muted", text: " today" })) : "",
        p.unrealizedPnlPct != null ? el("span", { class: "me-chg" }, el("b", { class: num(p.unrealizedPnlUsd) < 0 ? "neg" : "", text: signed(num(p.unrealizedPnlUsd)) }), " ", pctEl(p.unrealizedPnlPct), el("small", { class: "muted", text: " since entry" })) : "",
        p.realizedPnlUsd != null && num(p.realizedPnlUsd) ? el("span", { class: "me-chg" }, el("b", { class: num(p.realizedPnlUsd) < 0 ? "neg" : "", text: signed(num(p.realizedPnlUsd)) }), el("small", { class: "muted", text: " taken as profit" })) : "")),
    manyChains() && S.me?.evm ? el("div", { class: "mc-bar" }, el("span", { class: "muted small", text: `${meChain ? `1 of ${mc.enabled.length}` : mc.enabled.length} chains · ${onWs} wallet${onWs === 1 ? "" : "s"}` }), chainMenu(meChain, (n) => { meChain = n; $("me-full").replaceChildren(...meSections(all, perW)); })) : "",
    p.missing?.length ? el("p", { class: "small muted", text: `Couldn't read ${p.missing.map((n) => networks[n]).join(" or ")} just now, so its coins are from the last time it answered.` }) : "",
    p.oneChain ? "" : el("p", { class: "small me-risk lvl-" + p.level, text: `${LEVEL[p.level] || p.level} · ${p.summary}` }));

  // 2. P&L over a quick range or picked dates
  const pnlBox = el("div", { class: "me-pnl" });
  const pnl = meCard("Profit and loss", "Your wallets' value over time, on every chain, rebuilt from your swaps and past prices. Transfers in or out are not counted, so a deposit doesn't look like a gain. Pick a range or your own dates (up to a year back).", pnlBox);
  const drawPnl = async () => {
    const st = S.mePnl;
    const bar = rangeBar(st, (n) => { S.mePnl = n; drawPnl(); });
    pnlBox.replaceChildren(bar, el("div", { class: "pnl-chart pnl-wait", "aria-hidden": "true" }));
    let h;
    try { h = await api("GET", `/api/me/pnl?${rangeQs(st)}`); } catch (e) { if (st !== S.mePnl) return; pnlBox.replaceChildren(bar, el("p", { class: "muted small", text: errText(e) })); return; }
    if (st !== S.mePnl) return;
    const up = num(h.changeUsd) >= 0;
    pnlBox.replaceChildren(
      el("div", { class: "me-pnl-top" }, el("span", { class: "muted small", text: rangePhrase(st) }),
        el("b", { class: "me-pnl-big " + (h.changePct == null ? "" : up ? "win" : "loss"), text: h.changePct == null ? "—" : `${signedUsd(h.changeUsd)} · ${num(h.changePct) > 0 ? "+" : ""}${num(h.changePct).toFixed(1)}%` }),
        h.multiple != null ? el("span", { class: "muted small", text: `${mult(h.multiple)} · ${usd(h.startValueUsd, { whole: true })} to ${usd(h.endValueUsd, { whole: true })}` }) : ""),
      bar, pnlChart(h.points),
      el("div", { class: "pnl-tiles me-pnl-tiles" },
        statTile("Green-day streak", `${h.streak.current} day${h.streak.current === 1 ? "" : "s"}`, `Best ${h.streak.best} · ${h.streak.green} of last ${h.streak.days} days green`, h.streak.current > 0 ? "win" : ""),
        statTile("Win rate", h.winRate ? `${h.winRate.pct}%` : "—", h.winRate ? `${h.winRate.wins} of ${h.winRate.closed} sold coins in profit` : "nothing sold yet"),
        statTile("Best coin", h.best ? `${h.best.symbol} ${mult(h.best.multiple)}` : "—", h.best ? "price now over your average buy" : "no buys recorded", multCls(h.best?.multiple)),
        statTile("Biggest win", h.biggestWin ? h.biggestWin.symbol : "—", h.biggestWin ? signedUsd(h.biggestWin.pnlUsd) : "", h.biggestWin ? "win" : "")));
    // A range change or a background repaint is not a new milestone.
    if (pnlBox.isConnected) {
      const key = rangeQs(st);
      const previous = streakHighs.get(key);
      if (previous != null && h.streak.current > previous) popCount(pnlBox.querySelector(".pt-v"));
      streakHighs.set(key, Math.max(previous ?? 0, h.streak.current));
    }
  };
  drawPnl();

  // 3. Where your money is: a donut of the five biggest coins and the rest
  const top = coins.slice(0, 5), restPct = Math.max(0, 100 - top.reduce((t, x) => t + share(x), 0));
  const segs = [...top.map((x, i) => ({ label: x.symbol, pct: share(x), color: ME_COLORS[i], value: num(x.valueUsd) })), ...(restPct >= 0.5 && coins.length > 5 ? [{ label: "Other", pct: restPct, color: ME_COLORS[5], value: total * restPct / 100 }] : [])];
  const alloc = coins.length ? el("section", { class: "card me-card me-alloc-card" }, el("div", { class: "me-h" }, el("h3", { text: "Where your money is" }), infoDot("Where your money is", "Share of your total value in each coin. Hover or tap a slice for its share. Spam and dust are left out.")),
    el("div", { class: "me-alloc" }, meDonut(segs, total),
      el("ul", { class: "me-legend", "aria-label": "Share of value per coin" }, ...segs.map((g) => el("li", {}, el("i", { style: `background:${g.color}` }), el("b", { text: g.label }),
        el("span", { class: "me-lg-v", text: usd(g.value, { whole: g.value >= 100 }) }), el("span", { class: "muted me-lg-p", text: `${g.pct < 1 ? g.pct.toFixed(1) : Math.round(g.pct)}%` })))))) : "";

  // 4. What stands out
  const tile = (k, v, sub, cls = "") => el("div", { class: "me-tile " + cls }, el("small", { class: "muted", text: k }), el("b", { text: v }), sub ? el("span", { class: "small muted", text: sub }) : "");
  const tiles = coins.length ? el("div", { class: "me-tiles" },
    tile("Biggest position", coins[0] ? `${Math.round(share(coins[0]))}%` : "—", coins[0]?.symbol || "", share(coins[0] || {}) >= 50 ? "t-warn" : ""),
    tile("In risky coins", `${Math.round(risky)}%`, "Caution or Danger", risky >= 30 ? "t-danger" : risky > 0 ? "t-warn" : ""),
    tile("Best today", best ? `${num(best.change24hPct) > 0 ? "+" : ""}${num(best.change24hPct).toFixed(1)}%` : "—", best?.symbol || ""),
    tile("Worst today", worst ? `${num(worst.change24hPct) > 0 ? "+" : ""}${num(worst.change24hPct).toFixed(1)}%` : "—", worst?.symbol || "")) : "";

  // 5. Every coin: filter by how it's doing, sort by value, change, P&L, volume or liquidity
  let mkt = null, mktAsked = false;
  const SORTS = [["value", "Value"], ["d24", "Today's change"], ["pnl", "Gain since entry"], ["vol", "24h volume"], ["liq", "Liquidity"], ["name", "Name"]];
  const SHOWS = [["all", "All"], ["up", "Up today"], ["down", "Down today"], ["profit", "In profit"], ["loss", "At a loss"], ["risky", "Risky"], ["small", "Under $1"]];
  const filters = el("div", { class: "me-chips", role: "group", "aria-label": "Show coins" });
  const results = el("div");
  // The original control supplies the closed appearance and width. Only the button can open choices.
  const sort = el("select", { class: "me-sort", inert: true, "aria-hidden": "true", tabindex: "-1" },
    ...SORTS.map(([value, label]) => el("option", { value, text: label })));
  const options = el("div", { class: "me-sort-options", id: "me-sort-options", role: "group", "aria-label": "Sort coins by", hidden: true });
  const setSortOpen = (open) => {
    options.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
  };
  const trigger = el("button", { type: "button", class: "me-sort-trigger", "aria-controls": options.id,
    "aria-expanded": "false", onclick: () => setSortOpen(options.hidden) });
  const choices = SORTS.map(([value, label]) => el("button", { type: "button", onclick: () => {
    S.meCoins = { ...S.meCoins, sort: value };
    setSortOpen(false);
    drawCoins();
    trigger.focus({ preventScroll: true });
  } }, el("span", { text: label }), icon("check", 14)));
  options.append(...choices);
  const sortControl = el("div", { class: "me-sortl" }, el("span", { class: "muted small", text: "Sort" }),
    el("span", { class: "me-sort-control" }, sort, trigger));
  const coinsBox = el("div", { onkeydown: (ev) => {
    if (ev.key !== "Escape" || options.hidden) return;
    ev.stopPropagation();
    setSortOpen(false);
    trigger.focus({ preventScroll: true });
  } }, el("div", { class: "me-tools" }, filters, sortControl), options, results);
  const drawCoins = () => {
    const st = S.meCoins;
    if ((st.sort === "vol" || st.sort === "liq") && !mktAsked) {
      mktAsked = true;
      api("GET", "/api/market/watch?a=" + coins.filter((x) => !evmNet(x)).slice(0, 30).map(addrOf).join(",")).then((r) => { mkt = new Map(r.rows.map((x) => [x.address, x])); drawCoins(); }).catch(() => { mkt = new Map(); drawCoins(); });
    }
    const pass = (x) => {
      const c = num(x.change24hPct), g = num(x.unrealizedPnlPct), v = num(x.valueUsd);
      if (st.show !== "small" && v < 1) return false;
      return st.show === "all" || st.show === "small" ? (st.show !== "small" || v < 1)
        : st.show === "up" ? c > 0 : st.show === "down" ? c < 0 : st.show === "profit" ? g > 0 : st.show === "loss" ? g < 0
        : x.risk?.level === "danger" || x.risk?.level === "caution";
    };
    const mv = (x, k) => evmNet(x) ? (k === "liquidityUsd" ? num(x.totalReserveUsd) : null) : num(mkt?.get(addrOf(x))?.[k]);
    const key = { value: (x) => num(x.valueUsd), d24: (x) => num(x.change24hPct), pnl: (x) => num(x.unrealizedPnlPct), vol: (x) => mv(x, "volumeUsd"), liq: (x) => mv(x, "liquidityUsd") }[st.sort];
    const list = coins.filter(pass).sort((a, b) => st.sort === "name" ? a.symbol.localeCompare(b.symbol) : (key(b) ?? -Infinity) - (key(a) ?? -Infinity));
    const third = (x) => st.sort === "vol" || st.sort === "liq"
      ? el("span", { class: "me-num me-24" }, el("span", { text: mkt ? (mv(x, st.sort === "vol" ? "volumeUsd" : "liquidityUsd") != null ? "$" + compact(mv(x, st.sort === "vol" ? "volumeUsd" : "liquidityUsd")) : "—") : "…" }), el("small", { class: "muted", text: st.sort === "vol" ? "24h vol" : "liquidity" }))
      : el("span", { class: "me-num me-24" }, x.change24hPct != null ? pctEl(x.change24hPct) : el("span", { class: "muted", text: "—" }), el("small", { class: "muted", text: "24h" }));
    const rows = el("div", { class: "me-rows", role: "list" }, ...list.map((x) => el("button", { type: "button", role: "listitem", class: "me-holding-row", onclick: () => openMarket(null, addrOf(x), null, { network: x.network }) },
      tokenIcon(x),
      el("span", { class: "me-sym" }, el("b", {}, x.symbol), el("small", { class: "muted", text: `${compact(x.amount)} · ${x.priceUsd != null ? price(x.priceUsd) : "no price"}` })),
      el("span", { class: "me-num" }, el("b", { text: money(x.valueUsd) }), el("small", { class: "muted", text: `${share(x) < 1 ? share(x).toFixed(1) : Math.round(share(x))}%` })),
      third(x),
      el("span", { class: "me-num me-pnl" }, x.unrealizedPnlPct != null ? pctEl(x.unrealizedPnlPct) : el("span", { class: "muted", text: "—" }), el("small", { class: "muted", text: x.unrealizedPnlPct != null ? "since entry" : "no entry" })),
      el("i", { class: "ldot lvl-" + (x.risk?.level || "not_checked"), title: LEVEL[x.risk?.level] || "Not checked", "aria-label": `Risk: ${LEVEL[x.risk?.level] || "Not checked"}` }))));
    sort.value = st.sort;
    trigger.setAttribute("aria-label", "Sort coins by, " + sort.selectedOptions[0]?.textContent);
    choices.forEach((button, i) => button.setAttribute("aria-pressed", String(SORTS[i][0] === st.sort)));
    filters.replaceChildren(...SHOWS.map(([k, l]) => chip(l, st.show === k, () => { S.meCoins = { ...st, show: k }; drawCoins(); })));
    results.replaceChildren(list.length ? rows : el("p", { class: "muted small me-none", text: "No coins match this filter." }));
  };
  drawCoins();
  const holdings = coins.length ? meCard(`Your coins · ${coins.length}`, "Tap a coin to open it. Since entry uses your average buy price; coins received by transfer have no entry. Volume and liquidity are from " + dataSrc() + ". Spam tokens are hidden. On Ethereum, Base and BNB Chain, entry is known for swaps made in Maces.", coinsBox, S.me?.evm && evmWallets().length ? el("button", { type: "button", class: "link small", onclick: openAddCoin }, icon("plus", 13), "Missing a coin?") : "")
    : meCard("Your coins", "", el("p", { class: "muted", text: "Nothing with a price in your wallets yet." }));

  // 6. Each wallet
  const wallets = perW.length > 1 ? meCard("Your wallets", "Each switched-on wallet and what it holds. Only you see addresses.",
    el("ul", { class: "me-wallets" }, ...perW.map(({ w, v }) => {
      const val = num(v?.totalValueUsd) || 0, topC = v?.holdings?.filter((x) => num(x.valueUsd) > 0).sort((a, b) => num(b.valueUsd) - num(a.valueUsd))[0];
      return el("li", {}, el("span", { class: "wl-ic" }, icon("wallet", 16)),
        el("span", { class: "me-sym" }, el("b", { text: walletName(w, (S.me?.wallets || []).indexOf(w)) }), el("small", { class: "muted" }, S.me?.evm ? chainLogos(walletChains(w)) : "", `${S.me?.evm ? " " : ""}${short(w.address)}${topC ? ` · mostly ${topC.symbol}` : ""}`)),
        el("span", { class: "me-num" }, el("b", { text: v ? usd(val) : "—" }), el("small", { class: "muted", text: v ? (everything ? `${Math.round((val / everything) * 100)}%` : "") : "not synced yet" })));
    }))) : "";

  // 7. You and your friends (loads on its own: it reads several chats)
  const boardBox = el("div", {}, el("p", { class: "muted small", text: "Loading friends…" }));
  const compare = meCard("You and your friends", "Friends who share their portfolio with you in a chat, ranked by gain since entry. Tap a friend to open that chat.", boardBox);
  meFriends().then((friends) => {
    const board = [{ you: true, name: "You", pic: S.me?.pic, value: everything, pnl: all.unrealizedPnlPct, level: all.level }, ...friends.map((f) => ({ name: f.name || "Friend", pic: f.pic, value: num(f.summary.totalValueUsd), pnl: f.summary.unrealizedPnlPct, level: f.summary.level, chatId: f.chatId, chat: f.chat }))]
      .sort((a, b) => (num(b.pnl) ?? -1e9) - (num(a.pnl) ?? -1e9));
    boardBox.replaceChildren(friends.length ? el("ol", { class: "me-board" }, ...board.map((b, i) => el("li", { class: b.you ? "you" : "" },
      el(b.you ? "div" : "button", { type: b.you ? undefined : "button", class: "me-brow", onclick: b.you ? undefined : () => pickChat(b.chatId) },
        el("span", { class: "board-n", text: String(i + 1) }), avatar(b.name, "sm", false, b.pic),
        el("span", { class: "me-sym" }, el("b", { text: b.name }), el("small", { class: "muted", text: b.you ? "Your wallets" : `in ${b.chat}` })),
        el("span", { class: "me-num" }, el("b", { text: usd(b.value, { whole: true }) }), el("small", { class: "muted lvl-" + b.level, text: LEVEL[b.level] || "" })),
        el("span", { class: "me-num" }, b.pnl != null ? pctEl(b.pnl) : el("span", { class: "muted", text: "—" }), el("small", { class: "muted", text: "since entry" })))))) :
      el("p", { class: "muted small", text: "No friends share with you yet. When someone shares their portfolio in a chat, you'll see how you compare here." }));
  });

  // 8. Call history: yours, ones you took, friends', by date
  const CALL_RANGES = [["7d", "7D"], ["30d", "30D"], ["90d", "90D"], ["all", "All"]];
  const sinceOf = (st) => st.range === "custom" ? `from=${st.from}&to=${st.to}` : st.range === "all" ? "" : `from=${dayStr(Date.now() - { "7d": 7, "30d": 30, "90d": 90 }[st.range] * 86400_000)}`;
  const callsBox = el("div");
  const calls = meCard("Call history", "Coin calls in every chat you follow, live and ended. Mine: calls you made. Taken: calls you bought after. Friends: everyone else's. Ended calls are scored at the price when they ended.", callsBox);
  const drawCalls = async () => {
    const st = S.meCalls;
    const head = el("div", { class: "me-tools" },
      el("div", { class: "me-chips", role: "group", "aria-label": "Whose calls" }, ...[["all", "All"], ["mine", "Mine"], ["taken", "Taken"], ["friends", "Friends"]].map(([k, l]) => chip(l, st.who === k, () => { S.meCalls = { ...st, who: k }; drawCalls(); }))),
      rangeBar(st, (n) => { S.meCalls = { ...st, ...n }; drawCalls(); }, CALL_RANGES));
    callsBox.replaceChildren(head, el("p", { class: "muted small", text: "Loading calls…" }));
    let list;
    try { list = (await api("GET", `/api/me/call-history?who=${st.who}&${sinceOf(st)}`)).calls; } catch (e) { if (st === S.meCalls) callsBox.replaceChildren(head, el("p", { class: "err small", text: errText(e) })); return; }
    if (st !== S.meCalls) return;
    const scored = list.filter((c) => c.changeSinceCallPct != null), wins = scored.filter((c) => (c.direction === "short" ? -1 : 1) * num(c.changeSinceCallPct) > 0).length;
    const avg = scored.length ? scored.reduce((t, c) => t + (c.direction === "short" ? -1 : 1) * num(c.changeSinceCallPct), 0) / scored.length : null;
    let shown = 12;
    const ul = el("ul", { class: "me-calls" });
    const more = el("button", { type: "button", class: "link small", text: "Show more", onclick: () => { shown += 20; fill(); } });
    const fill = () => {
      ul.replaceChildren(...list.slice(0, shown).map((c) => {
        const sign = c.direction === "short" ? -1 : 1, ch = c.changeSinceCallPct == null ? null : sign * num(c.changeSinceCallPct);
        const took = c.followers?.some((f) => f.isYou);
        return el("li", {}, el("button", { type: "button", class: "me-call", onclick: () => openMarket(null, c.token.address, null, { network: c.network }) },
          el("i", { class: "ldot lvl-" + c.riskAtCall.level, "aria-hidden": "true" }), tokenIcon({ ...c.token, network: c.network }, 32),
          el("span", { class: "me-sym" }, el("b", {}, `${c.token.symbol || "Token"}${c.direction === "short" ? " · short" : ""}`),
            el("small", { class: "muted", text: `${c.caller.isYou ? "You" : c.caller.name || "Someone"} in ${c.chat.title} · ${ago(c.calledAt)}${took ? " · you took it" : ""}` })),
          el("span", { class: "me-num" }, ch == null ? el("span", { class: "muted", text: "—" }) : pctEl(String(ch)), el("small", { class: "muted", text: c.endedAt ? "ended" : "live" }))));
      }));
      more.hidden = list.length <= shown;
    };
    fill();
    callsBox.replaceChildren(head,
      list.length ? el("p", { class: "small me-sum" }, el("b", { text: `${list.length} call${list.length === 1 ? "" : "s"}` }),
        scored.length ? ` · ${wins} of ${scored.length} up · average ` : "", scored.length ? pctEl(String(avg)) : "") : "",
      list.length ? ul : el("p", { class: "muted small me-none", text: "No calls in this range." }), more);
  };
  drawCalls();

  // 9. Trade history: your buys and sells, by date
  const actsBox = el("div");
  const trades = meCard("Trade history", "Buys and sells from your wallets, with each coin's risk. Pick a range or your own dates.", actsBox);
  const drawActs = async () => {
    const st = S.meActs;
    const head = el("div", { class: "me-tools" },
      el("div", { class: "me-chips", role: "group", "aria-label": "Buys or sells" }, ...[["all", "All"], ["bought", "Buys"], ["sold", "Sells"]].map(([k, l]) => chip(l, st.side === k, () => { S.meActs = { ...st, side: k }; drawActs(); }))),
      rangeBar(st, (n) => { S.meActs = { ...st, ...n }; drawActs(); }, CALL_RANGES));
    actsBox.replaceChildren(head, el("p", { class: "muted small", text: "Loading trades…" }));
    const qs = st.range === "custom" ? `from=${st.from}&to=${st.to}` : `from=${dayStr(Date.now() - ({ "7d": 7, "30d": 30, "90d": 90 }[st.range] ?? 365) * 86400_000)}`;
    let list;
    try { list = (await api("GET", `/api/me/activity?${qs}`)).activity; } catch (e) { if (st === S.meActs) actsBox.replaceChildren(head, el("p", { class: "err small", text: errText(e) })); return; }
    if (st !== S.meActs) return;
    list = list.filter((t) => st.side === "all" || t.side === st.side);
    const bought = list.filter((t) => t.side === "bought").reduce((s2, t) => s2 + (num(t.valueUsd) || 0), 0), sold = list.filter((t) => t.side === "sold").reduce((s2, t) => s2 + (num(t.valueUsd) || 0), 0);
    let shown = 12;
    const ul = el("ul", { class: "card tr-list me-trades" });
    const more = el("button", { type: "button", class: "link small", text: "Show more", onclick: () => { shown += 20; fill(); } });
    const fill = () => {
      ul.replaceChildren(...list.slice(0, shown).map((t) => el("li", {},
        el("button", { type: "button", class: "tr-row", onclick: () => openMarket(null, t.token.address, null, { network: t.token.network }) },
          el("i", { class: "ldot lvl-" + t.risk.level, "aria-hidden": "true" }), tokenIcon(t.token, 28),
          el("span", { class: "tr-what", text: `You ${t.side} ${compact(t.amount)} ${t.token.symbol}` }),
          el("span", { class: "tr-val", text: usd(t.valueUsd, { whole: num(t.valueUsd) >= 100 }) }),
          el("span", { class: "muted small tr-at", text: ago(t.at) })))));
      more.hidden = list.length <= shown;
    };
    fill();
    actsBox.replaceChildren(head,
      list.length ? el("p", { class: "small me-sum" }, el("b", { text: `${list.length} trade${list.length === 1 ? "" : "s"}` }), ` · bought ${usd(bought, { whole: true })} · sold ${usd(sold, { whole: true })}`) : "",
      list.length ? ul : el("p", { class: "muted small me-none", text: "No trades in this range." }), more);
  };
  drawActs();

  const duo = alloc || tiles ? el("div", { class: "me-duo" }, alloc, tiles) : "";
  const parts = [["Total", hero], ["P&L", pnl], ["Money", duo], ["Coins", holdings], ["NFTs", nftPortfolio()], ["Wallets", wallets], ["Friends", compare], ["Calls", calls], ["Trades", trades]].filter(([, x]) => x);
  return [meJump(parts), ...parts.map(([, x]) => x)];
}

// Open trades across all of your wallets, in the right column (Overview on phone): Phoenix trades,
// and any Jupiter Perps trades opened before Maces moved to Phoenix.
async function loadPerps() {
  const box = $("perps"); if (!box) return;
  phxMarkets();
  const [j, x] = await Promise.allSettled([api("GET", "/api/perps/positions"), api("GET", "/api/phoenix/state")]);
  if (j.status === "fulfilled") S.perps = j.value.positions;
  if (x.status === "fulfilled") S.phx = x.value;
  const off = (r) => r.status === "rejected" && (r.reason?.status === 503 || r.reason?.status === 401);
  if (off(j) && off(x)) { box.hidden = true; return; }
  if (!S.perps && !S.phx) { box.hidden = true; return; }
  renderPerps();
}
function perpRow(x, onclick) {
  const pnl = num(x.pnlAfterFeesPct ?? x.pnlPct);
  const kids = [el("span", { class: "pp-side " + x.side }, sideArrow(x.side), `${sideWord(x.side)} ${levText(x.leverage)}`), el("b", { class: "pp-asset", text: x.asset }),
    el("span", { class: "pp-size muted small", text: x.sizeUsd != null ? usd(u6(x.sizeUsd), { whole: true }) : x.venue || "" }),
    el("span", { class: "pp-pnl" }, pctEl(pnl), x.pnlAfterFeesUsd != null ? el("small", { class: "muted", text: signedUsd(u6(x.pnlAfterFeesUsd)) }) : "")];
  return el("li", {}, onclick ? el("button", { type: "button", class: "pp-row", onclick }, ...kids) : el("div", { class: "pp-row" }, ...kids));
}
function phxRow(p) {
  const kids = [el("span", { class: "pp-side " + p.side }, sideArrow(p.side), p.leverage ? `${sideWord(p.side)} ${levText(p.leverage)}` : sideWord(p.side)), el("b", { class: "pp-asset", text: p.symbol }),
    el("span", { class: "pp-size muted small", text: p.valueUsd != null ? usd(p.valueUsd, { whole: true }) : "" }),
    el("span", { class: "pp-pnl" }, pctEl(p.pnlPct), p.pnlUsd != null ? el("small", { class: "muted", text: signedUsd(p.pnlUsd) }) : "")];
  return el("li", {}, el("button", { type: "button", class: "pp-row", onclick: () => openPhxPosition(p) }, ...kids));
}
function renderPerps() {
  const box = $("perps"); const js = S.perps || [], xs = S.phx?.positions || [];
  const n = js.length + xs.length, spare = num(S.phx?.withdrawableUsd) || 0;
  box.hidden = false;
  box.replaceChildren(el("div", { class: "pp-h" }, el("h3", { text: "Leveraged trades" }), el("span", { class: "muted small", text: n ? `${n} open · Phoenix` : "Phoenix" })));
  if (!n) box.querySelector(".pp-h h3").append(infoDot("About leveraged trades", "Go long or short on crypto, stocks, gold and more with leverage, signed by your own wallet."));
  else box.querySelector(".pp-h h3").append(infoDot("About leveraged trades", "Tap a trade to see it or close it."));
  const hlLink = perpsOn() ? el("button", { type: "button", class: "p5-link", onclick: openHlPositions }, chainLogo(PERP), el("span", { class: "grow" }, el("b", { text: "Hyperliquid positions" }), el("small", { text: "View only" })), icon("chev", 16)) : "";
  if (n) box.append(el("ul", { class: "pp-list" }, ...xs.map(phxRow), ...js.map((p) => perpRow(p, () => openPosition(p)))));
  // Money left on Phoenix after a close: one tap sends it back to the wallet.
  if (spare >= 0.01) {
    const out = el("p", { class: "small pp-out", role: "status", "aria-live": "polite" });
    const mv = el("button", { type: "button", class: "btn small", text: `Move ${usd(spare)} to wallet`, onclick: () => phxAct("/api/phoenix/withdraw", { walletId: S.phx?.walletId }, mv, out, `${usd(spare)} on its way to your wallet`) });
    box.append(el("div", { class: "pp-spare" }, el("span", { class: "small" }, el("span", { class: "muted", text: "Phoenix balance " }), el("b", { text: usd(spare) })), mv), out);
  }
  if (!n) box.append(el("button", { type: "button", class: "link small", onclick: () => openMarket(null, null, "trade") }, icon("plus", 13), "Open a trade"));
  if (hlLink) box.append(hlLink);
}

// After opening with a plan: find the new trade (the newest one on that market and side), then
// set its exits. One more wallet prompt. If it can't be found yet, say where to set them by hand.
async function setExitsAfterOpen(symbol, side, plan, done) {
  const line = el("p", { class: "pl-prog small", text: "Plan: waiting for Phoenix to show the trade…" }); done.append(line);
  const btn = el("button", { class: "btn primary small", text: "Set exits" });
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 2500));
    let st; try { st = await api("GET", `/api/phoenix/state${swapWallet() ? `?walletId=${swapWallet().id}` : ""}`); } catch { continue; }
    const pos = (st.positions || []).filter((x) => x.symbol === symbol && x.side === side && x.subaccountIndex > 0).sort((a, b) => b.subaccountIndex - a.subaccountIndex)[0];
    if (!pos) continue;
    // A tap, not automatic: wallets only open for something the person pressed.
    line.replaceChildren(el("span", { text: "Trade open. Last step: " }), btn);
    const out = el("span"); line.append(out);
    btn.onclick = () => phxAct("/api/phoenix/exits", { walletId: swapWallet()?.id, subaccountIndex: pos.subaccountIndex, sells: plan.sells, stops: plan.stops }, btn, out, "Exits set").then((ok) => { if (ok) btn.hidden = true; });
    return;
  }
  line.textContent = "Plan: the trade isn't showing yet. Open it under Leveraged trades and use Take profit and stop loss.";
}
// Laddered exits on a Phoenix trade: take profit in steps, then a stop loss. Phoenix runs them on-chain.
function phxExits(p) {
  const lev = Math.max(1, num(p.leverage) || 1), long = p.side === "long";
  const at = (pc) => p.entryPrice * (1 + ((long ? 1 : -1) * pc) / 100 / lev);
  const prices = el("p", { class: "muted small pl-px" });
  const out = el("p", { class: "small pp-out", role: "status", "aria-live": "polite" });
  let plan = null;
  const show = (x) => { plan = x; prices.textContent = x ? [...x.sells.map((s) => `+${s.up}% at ${price(at(s.up))}`), ...x.stops.map((s) => `-${s.down}% at ${price(at(-s.down))}`)].join(" · ") : ""; go.disabled = !x; };
  const go = el("button", { class: "btn primary small", text: "Set exits", onclick: () => plan && phxAct("/api/phoenix/exits", { walletId: S.phx?.walletId, subaccountIndex: p.subaccountIndex, sells: plan.sells, stops: plan.stops }, go, out, "Exits set") });
  const ed = planEditor({ buys: [{ at: 0, part: 100 }], sells: [{ up: 50, part: 50 }, { up: 100, part: 50 }], stops: [{ down: 40, part: 100 }] }, show, true);
  ed.el.hidden = true;
  const tog = el("button", { type: "button", class: "link small", onclick: () => { ed.el.hidden = !ed.el.hidden; acts.hidden = ed.el.hidden; tog.textContent = ed.el.hidden ? "Add" : "Hide"; } }, "Add");
  const acts = el("div", { hidden: true }, prices, el("div", { class: "pl-acts" }, go));
  show(ed.get());
  return el("section", { class: "mk-card pp-sec" },
    el("div", { class: "pl-line" }, el("h3", { text: "Take profit and stop loss" }), infoDot("Exits", "Percent is profit or loss on the money in this trade, so at " + levText(lev) + " a 10% price move is " + Math.round(10 * lev) + "%. Phoenix holds the orders on-chain and fires them itself. Fills aren't guaranteed in fast moves."), el("span", { class: "grow" }), tog),
    ed.el, acts, out);
}
// One Phoenix trade: the numbers, and close.
function openPhxPosition(p) {
  const body = openDrawer(); $("drawer").classList.add("perp-pos");
  const m = (S.phxM || []).find((x) => x.symbol === p.symbol);
  body.append(el("div", { class: "head" }, el("div", {},
    el("h2", {}, el("span", { class: "pp-side big " + p.side }, sideArrow(p.side, 11), p.leverage ? `${sideWord(p.side)} ${levText(p.leverage)}` : sideWord(p.side)), ` ${p.symbol}`),
    el("div", { class: "muted small", text: [p.name || m?.name, short(S.phx?.wallet || "")].filter(Boolean).join(" · ") }))));
  const stat = (label, value, cls) => el("div", {}, el("div", { class: "mk-lbl", text: label }), el("div", { class: "mk-val" + (cls ? " " + cls : ""), text: value }));
  const pnl = num(p.pnlPct), g = num(p.pnlUsd);
  body.append(el("section", { class: "mk-card pp-hero" },
    el("div", { class: "pp-big " + ((pnl ?? g) == null ? "" : (pnl ?? g) < 0 ? "loss" : "win") }, el("b", { text: pnl != null ? pct(pnl) : signedUsd(g) }), el("span", { text: pnl != null ? `${signedUsd(g)} so far` : "so far" })),
    el("div", { class: "pp-stats" },
      stat("Size", `${compact(p.size)} ${p.symbol}`), stat("Worth", usd(p.valueUsd)),
      stat("Entry price", price(p.entryPrice)), stat("Price now", price(p.markPrice)),
      stat("Liquidation price", price(p.liquidationPrice), "lvl-danger"), stat("Collateral", p.subaccountIndex > 0 ? usd(p.collateralUsd) : "Shared"))));
  const out = el("p", { class: "small pp-out", role: "status", "aria-live": "polite" });
  if (p.subaccountIndex > 0 && p.entryPrice) body.append(phxExits(p));
  if (p.subaccountIndex > 0) {
    const btn = el("button", { class: "btn primary pp-close", text: "Close trade", onclick: async () => {
      if (await phxAct("/api/phoenix/close", { subaccountIndex: p.subaccountIndex, walletId: S.phx?.walletId }, btn, out, "Trade closed")) {
        out.append(el("p", { class: "small muted", text: "What's left sits in your Phoenix balance. Use \"Move to wallet\" under Leveraged trades to send it back." }));
        btn.hidden = true;
      }
    } });
    body.append(el("section", { class: "mk-card pp-sec" }, el("h3", { text: "Close" }),
      el("p", { class: "small muted", text: "Closes the whole trade at the market price. Your wallet shows the exact transaction first." }), el("div", { class: "row pp-act" }, btn), out));
  } else {
    body.append(el("section", { class: "mk-card pp-sec" }, el("h3", { text: "Close" }),
      el("p", { class: "small", text: "This trade was opened on Phoenix directly, sharing collateral with your other Phoenix trades. Close it on phoenix.trade." })));
  }
  body.append(el("p", { class: "mk-sub", text: "Numbers from Phoenix. Your wallet signs every change; Maces never holds your funds. Not financial advice." }));
}

// One open trade: numbers, close, take profit and stop loss, collateral.
function openPosition(p) {
  const body = openDrawer(); $("drawer").classList.add("perp-pos");
  const L = levText(p.leverage), pnl = num(p.pnlAfterFeesPct);
  const t = Number(p.createdTime); const opened = t ? (t < 1e12 ? t * 1000 : t) : null;
  body.append(el("div", { class: "head" }, el("div", {},
    el("h2", {}, el("span", { class: "pp-side big " + p.side }, sideArrow(p.side, 11), `${sideWord(p.side)} ${L}`), ` ${p.asset}`),
    el("div", { class: "muted small", text: [opened ? `Opened ${ago(opened)}` : "", short(p.walletAddress)].filter(Boolean).join(" · ") }))));
  const stat = (label, value, cls) => el("div", {}, el("div", { class: "mk-lbl", text: label }), el("div", { class: "mk-val" + (cls ? " " + cls : ""), text: value }));
  body.append(el("section", { class: "mk-card pp-hero" },
    el("div", { class: "pp-big " + (pnl != null && pnl < 0 ? "loss" : "win") }, el("b", { text: pct(pnl) }), el("span", { text: `${signedUsd(u6(p.pnlAfterFeesUsd))} after fees` })),
    el("div", { class: "pp-stats" },
      stat("Size", usd(u6(p.sizeUsd))), stat("Collateral", usd(u6(p.collateralUsd))),
      stat("Entry price", price(u6(p.entryPriceUsd))), stat("Price now", price(u6(p.markPriceUsd))),
      stat("Liquidation price", price(u6(p.liquidationPriceUsd)), "lvl-danger"), stat("Fees so far", usd(u6(p.totalFeesUsd))))));

  // Close, all or part. First a price, then the wallet.
  let frac = 1, built = null;
  const recv = el("select", { class: "field sw-base", "aria-label": "Get paid in" }, el("option", { value: "USDC", text: "USDC" }), el("option", { value: p.asset, text: p.asset }));
  const fracs = el("div", { class: "pf-chips", role: "radiogroup", "aria-label": "How much to close" }, ...[0.25, 0.5, 0.75, 1].map((f) =>
    el("button", { type: "button", role: "radio", class: "mk-chip" + (f === frac ? " on" : ""), "aria-checked": String(f === frac), text: f === 1 ? "All" : `${f * 100}%`, onclick: (ev) => {
      frac = f; fracs.querySelectorAll("button").forEach((b) => { const on = b === ev.currentTarget; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); }); reset();
    } })));
  const closeOut = el("p", { class: "small pp-out", role: "status", "aria-live": "polite" });
  const closeBtn = el("button", { class: "btn primary pp-close", text: "Get closing price", onclick: async () => {
    if (built && Date.now() - built.at < 50_000) { if (await perpSign(built, closeBtn, closeOut, frac === 1 ? "Trade closed" : `Closed ${frac * 100}%`)) { built = null; closeBtn.textContent = "Get closing price"; } return; }
    closeBtn.disabled = true; closeOut.textContent = "Getting a price…";
    try {
      const r = await api("POST", "/api/perps/close", { positionPubkey: p.positionPubkey, receiveToken: recv.value, ...(S.prefs?.perpSlippageBps ? { slippageBps: S.prefs.perpSlippageBps } : {}), ...(frac < 1 ? { sizeUsd: Math.round((u6(p.sizeUsd) || 0) * frac * 100) / 100 } : {}) });
      if (!r.id) throw new Error("Jupiter did not send a transaction to sign. Try again.");
      built = { ...r, at: Date.now() };
      const k = r.quote || {}, g = u6(k.pnlAfterFeesUsd);
      closeOut.replaceChildren("You get about ", el("b", { text: usd(u6(k.transferAmountUsd)) }), ` in ${recv.value}. P&L after fees `, el("b", { class: g != null && g < 0 ? "loss" : "win", text: signedUsd(g) }), ".");
      closeBtn.textContent = frac === 1 ? "Sign to close" : `Sign to close ${frac * 100}%`;
    } catch (e) { closeOut.replaceChildren(errP(errText(e))); }
    closeBtn.disabled = false;
  } });
  const reset = () => { built = null; closeBtn.textContent = "Get closing price"; closeOut.textContent = ""; };
  recv.addEventListener("change", reset);
  body.append(el("section", { class: "mk-card pp-sec" }, el("h3", { text: "Close" }), fracs,
    el("div", { class: "row pp-act" }, el("span", { class: "sw-lead", text: "Get paid in" }), recv, closeBtn), closeOut));

  // Take profit and stop loss: set, move, cancel.
  const tpslOut = el("p", { class: "small pp-out", role: "status", "aria-live": "polite" });
  const tpslSec = el("section", { class: "mk-card pp-sec" }, el("h3", { text: "Take profit and stop loss" }));
  for (const kind of ["tp", "sl"]) {
    const name = kind === "tp" ? "Take profit" : "Stop loss";
    const has = (p.tpslRequests || []).find((x) => x.requestType === kind);
    const input = el("input", { class: "field", inputmode: "decimal", placeholder: has ? "New price" : "Price in $", "aria-label": `${name} price in dollars` });
    const setBtn = el("button", { class: "btn small", text: has ? "Move" : "Set", onclick: async () => {
      const v = num(input.value.trim()), mark = u6(p.markPriceUsd);
      if (!v || !Number.isFinite(v) || v <= 0) return tpslOut.replaceChildren(errP("Type a price, like 150"));
      const up = (kind === "tp") === (p.side === "long");
      if (mark && (up ? v <= mark : v >= mark)) return tpslOut.replaceChildren(errP(`${name} must be ${up ? "above" : "below"} the price now, ${price(mark)}.`));
      await perpAct(has ? "PATCH" : "POST", "/api/perps/tpsl", has ? { requestPubkey: has.positionRequestPubkey, price: v } : { positionPubkey: p.positionPubkey, kind, price: v }, setBtn, tpslOut, `${name} ${has ? "moved" : "set"} at ${price(v)}`);
    } });
    const cancel = has ? el("button", { class: "btn small ghost", text: "Cancel", onclick: () => perpAct("DELETE", "/api/perps/tpsl", { requestPubkey: has.positionRequestPubkey }, cancel, tpslOut, `${name} cancelled`) }) : el("span");
    tpslSec.append(el("div", { class: "pp-tr" }, el("span", { class: "pp-tl" }, el("b", { text: name }), el("small", { class: "muted", text: has ? `at ${price(u6(has.triggerPriceUsd))}` : "not set" })), input, setBtn, cancel));
  }
  tpslSec.append(tpslOut);
  body.append(tpslSec);

  // Collateral: adding lowers leverage, taking out raises it. Size stays the same.
  let mode = "add";
  const cAmt = el("input", { class: "field", inputmode: "decimal", placeholder: "Amount", "aria-label": "Amount" });
  const cTok = el("select", { class: "field sw-base", "aria-label": "Token" }, el("option", { value: "USDC", text: "USDC" }), el("option", { value: p.asset, text: p.asset }));
  const cHint = el("p", { class: "small muted" });
  const cOut = el("p", { class: "small pp-out", role: "status", "aria-live": "polite" });
  const cLead = el("span", { class: "sw-lead" });
  const cBtn = el("button", { class: "btn primary", onclick: async () => {
    const raw = cAmt.value.trim(), v = num(raw);
    if (!v || !Number.isFinite(v) || v <= 0) return cOut.replaceChildren(errP("Type an amount above zero"));
    const b = mode === "add" ? { positionPubkey: p.positionPubkey, mode, token: cTok.value, amount: toBase(raw, PERP_DEC[cTok.value]) } : { positionPubkey: p.positionPubkey, mode, token: cTok.value, usd: v };
    await perpAct("POST", "/api/perps/collateral", b, cBtn, cOut, mode === "add" ? "Collateral added" : "Collateral taken out");
  } });
  const cSeg = el("div", { class: "seg", role: "radiogroup", "aria-label": "Add or take out" }, ...[["add", "Add"], ["remove", "Take out"]].map(([m, label]) =>
    el("button", { type: "button", role: "radio", class: m === mode ? "on" : null, "aria-checked": String(m === mode), text: label, onclick: (ev) => {
      mode = m; cSeg.querySelectorAll("button").forEach((b) => { const on = b === ev.currentTarget; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); }); csync();
    } })));
  const csync = () => {
    cLead.textContent = mode === "add" ? "Add" : "Take out $";
    cTok.setAttribute("aria-label", mode === "add" ? "Pay with" : "Get paid in");
    cBtn.textContent = mode === "add" ? "Add collateral" : "Take out";
    const size = u6(p.sizeUsd), coll = u6(p.collateralUsd), v = num(cAmt.value.trim());
    const delta = v && Number.isFinite(v) ? (mode === "remove" || cTok.value === "USDC" ? v : null) : null;
    const after = delta != null && size && coll ? size / (coll + (mode === "add" ? delta : -delta)) : null;
    cHint.textContent = `Now ${L} on ${usd(coll)} collateral.` + (after && after > 0 ? ` After: about ${levText(after)}, liquidation moves ${mode === "add" ? "further away" : "closer"}.` : mode === "add" ? " Adding lowers leverage and moves liquidation further away." : " Taking out raises leverage and moves liquidation closer.");
  };
  cAmt.addEventListener("input", csync); cTok.addEventListener("change", csync);
  csync();
  // Optional: folded away until you open it. Most trades never need it.
  body.append(el("details", { class: "mk-card pp-sec pp-opt" },
    el("summary", {}, el("span", { class: "pp-opt-t" }, el("b", { text: "Change collateral" }), el("span", { class: "muted small", text: "Optional · add to make the trade safer, or take some out" })), icon("chev", 16)),
    el("div", { class: "pp-opt-b" }, cSeg, el("div", { class: "row pp-act" }, cLead, cAmt, cTok, cBtn), cHint, cOut)));
  body.append(el("p", { class: "mk-sub", text: "Numbers from Jupiter Perps. Your wallet signs every change; Maces never holds your funds. Not financial advice." }));
}
async function drawChart(box, tk, frame) {
  const request = box.chartRequest = Symbol();
  box.textContent = "";
  if (!tk.chartPool) { box.append(el("p", { class: "muted small", style: "padding:14px 0", text: "No chart: there is no pool data for this token yet." })); return; }
  let candles;
  try { candles = (await api("GET", tokenUrl(tk, "/candles", `pool=${tk.chartPool}&frame=${frame}`))).candles; } catch (e) { if (request !== box.chartRequest) return; box.append(el("p", { class: "err", text: errText(e) })); return; }
  if (request !== box.chartRequest) return;
  if (!candles.length) { box.append(el("p", { class: "muted small", style: "padding:14px 0", text: "No trades in this period." })); return; }
  candles = [...candles].sort((p, q) => p.t - q.t);
  const W = 500, H = 180, P = 8;
  const t0 = candles[0].t, span = candles.length > 1 ? candles[1].t - candles[0].t : 60, t1 = candles[candles.length - 1].t + span;

  const pins = S.calls.filter((c) => c.token.address === tk.address && c.priceAtCallUsd != null)
    .map((c) => ({ c, t: new Date(c.calledAt).getTime() / 1000, p: Number(c.priceAtCallUsd) }));
  const inRange = pins.filter((x) => x.t >= t0 && x.t <= t1);
  // Alert triggers for this coin: its % band from the base price, and any old price levels.
  const coinsHere = [...(S.coins?.pins || []), ...(S.coins?.own || [])].filter((x) => x.tokenAddress === coinKey(tk) && !x.firedAt && !x.muted);
  const lines = [...new Map(coinsHere.flatMap((x) => [1, -1].map((sgn) => { const p = Number(x.baseUsd) * (1 + sgn * Number(x.movePct) / 100); return [p.toPrecision(6), { p, label: `Alert ${sgn > 0 ? "+" : "−"}${Number(x.movePct)}%` }]; }))).values(),
    ...(S.coins?.levels || []).filter((l) => l.tokenAddress === tk.address).map((l) => ({ p: Number(l.targetUsd), label: `Alert ${l.direction === "below" ? "<" : ">"} ${price(l.targetUsd)}` }))];

  let hi = Math.max(...candles.map((c) => c.h)), lo = Math.min(...candles.map((c) => c.l));
  for (const x of inRange) { hi = Math.max(hi, x.p); lo = Math.min(lo, x.p); }
  // Never stretch tiny moves to fill the chart: the range is at least 0.1% of the price,
  // so a stablecoin moving a hundredth of a cent stays calm instead of looking like a crash.
  // The range is centred on a round number so the scale reads 1.0004 / 1.0000 / 0.9996.
  const minSpan = ((hi + lo) / 2) * 0.001;
  if (hi - lo < minSpan) {
    const unit = Math.pow(10, Math.floor(Math.log10(minSpan / 2)));
    const mid = Math.round((hi + lo) / 2 / unit) * unit;
    const half = Math.max(minSpan / 2, hi - mid, mid - lo) * 1.1;
    hi = mid + half; lo = mid - half;
  }
  else { const pad = (hi - lo) * 0.08; hi += pad; lo = Math.max(0, lo - pad); }
  const y = (v) => P + (hi - v) / (hi - lo) * (H - 2 * P);
  const xt = (t) => (t - t0) / (t1 - t0) * W;
  const step = W / candles.length;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", role: "img", "aria-label": `${tk.symbol || "Token"} price chart` });
  const axis = el("div", { class: "mk-y" });
  // Three grid lines on round prices (steps of 1, 2 or 5), e.g. 1.0005 / 1.0000 / 0.9995.
  const raw = (hi - lo) / 3, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const gstep = [1, 2, 5, 10].map((k) => k * mag).find((v) => v >= raw * 0.8) || 10 * mag;
  const gmid = Math.round((hi + lo) / 2 / gstep) * gstep;
  const digits = Math.min(10, Math.max(0, -Math.floor(Math.log10(gstep))));
  for (const v of [gmid + gstep, gmid, gmid - gstep]) {
    if (v > hi || v < lo || v < 0) continue;
    svg.append(svgEl("line", { x1: 0, x2: W, y1: y(v), y2: y(v), class: "mk-gridline", "stroke-width": 1, "stroke-dasharray": "3 4", "vector-effect": "non-scaling-stroke" }));
    axis.append(el("span", { style: `top:${(y(v) / H * 100).toFixed(2)}%`, text: v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) }));
  }
  // Closing prices as a line with a soft fill under it: green when the range ends up, red when down.
  const up = candles[candles.length - 1].c >= candles[0].o;
  const col = up ? "#13824a" : "#c4302b";
  const pts = candles.map((c, i) => [i * step + step / 2, y(c.c)]);
  const line = pts.map(([px, py], i) => (i ? "L" : "M") + px.toFixed(1) + " " + py.toFixed(1)).join(" ");
  const gid = "mkfill" + Math.random().toString(36).slice(2, 8);
  const grad = svgEl("linearGradient", { id: gid, x1: 0, x2: 0, y1: 0, y2: 1 });
  grad.append(svgEl("stop", { offset: "0%", "stop-color": col, "stop-opacity": 0.22 }), svgEl("stop", { offset: "100%", "stop-color": col, "stop-opacity": 0 }));
  const defs = svgEl("defs", {}); defs.append(grad); svg.append(defs);
  svg.append(svgEl("path", { d: `${line} L${pts[pts.length - 1][0].toFixed(1)} ${H} L${pts[0][0].toFixed(1)} ${H} Z`, fill: `url(#${gid})` }));
  svg.append(svgEl("path", { d: line, fill: "none", stroke: col, "stroke-width": 2, "stroke-linejoin": "round", "vector-effect": "non-scaling-stroke" }));
  const overlay = el("div", { class: "chart-pins" });
  for (const { p, label } of lines) {
    if (p > hi || p < lo) continue;
    svg.append(svgEl("line", { x1: 0, x2: W, y1: y(p), y2: y(p), stroke: "#087f76", "stroke-width": 1, "stroke-dasharray": "4 3", class: "mk-alertline", "vector-effect": "non-scaling-stroke" }));
    overlay.append(el("span", { class: "chart-level", style: `top:${(y(p) / H * 100).toFixed(2)}%`, text: label }));
  }
  const detail = el("div", { class: "call-readout", hidden: true, "aria-live": "polite" });
  let active;
  function selectPin(button, group) {
    const closing = active === button;
    active?.setAttribute("aria-expanded", "false");
    active = closing ? null : button;
    detail.hidden = closing;
    detail.replaceChildren();
    if (closing) return;
    button.setAttribute("aria-expanded", "true");
    for (const { c, p } of group) {
      const who = c.caller.isYou ? "You" : c.caller.name || "Member";
      detail.append(el("div", { class: "call-fact" }, avatar(who, "sm", false, c.caller.pic),
        el("div", {}, el("b", { text: who + " · " + dirLabel(c.direction) + " · " + price(p) + " entry" }),
          el("div", { class: "mk-sub", text: new Date(c.calledAt).toLocaleString() }),
          c.note && el("div", { text: c.note }))));
    }
  }
  // Nearby entries keep their individual lines and share a tap target.
  const groups = [], width = Math.max(120, box.clientWidth - 56);
  for (const entry of inRange.sort((a, b) => a.t - b.t)) {
    const { t } = entry;
    svg.append(svgEl("line", { x1: xt(t), x2: xt(t), y1: 0, y2: H, stroke: "#173b56", "stroke-width": 1, "stroke-dasharray": "2 3", class: "mk-callline", "vector-effect": "non-scaling-stroke" }));
    const x = xt(t) / W * width, h = y(entry.p);
    const flipped = x > width - 110 && x > width / 2;
    const left = flipped ? x - 108 : x - 5;
    const near = groups.find(g => Math.abs(g.x - x) < 34 && Math.abs(g.h - h) < 32);
    if (near) { near.entries.push(entry); continue; }
    // Leave the dot at the entry price. Move only the label if there is room.
    const clash = offset => groups.find(g => Math.abs(g.h + g.offset - h - offset) < 32 && Math.abs(g.left - left) < 114);
    const offset = [0, 34, -34].find(d => (!d || (h + d > 15 && h + d < H - 15)) && !clash(d));
    if (offset == null) clash(0).entries.push(entry);
    else groups.push({ left, x, h, flipped, offset, entries: [entry] });
  }
  for (const { entries, flipped, offset } of groups) {
    const { c, t, p } = entries[0];
    const who = c.caller.isYou ? "You" : c.caller.name || "Member";
    const label = who + " · " + dirLabel(c.direction) + " at " + price(p) + " · " + new Date(c.calledAt).toLocaleString();
    const pin = el("button", { type: "button", class: "chart-pin " + (bearish(c.direction) ? "short" : "long") + (flipped ? " flip" : ""),
      style: "left:" + xt(t) / W * 100 + "%;top:" + y(p) / H * 100 + "%", "aria-expanded": "false",
      "aria-label": entries.length > 1 ? entries.length + " calls including " + label : label,
      onclick: () => selectPin(pin, entries) }, el("i"), el("b", { style: "transform:translateY(" + offset + "px)" },
        avatar(who, "xs", false, c.caller.pic), icon(bearish(c.direction) ? "tri-down" : "tri-up", 9),
        el("span", { class: "pin-name", text: who }), entries.length > 1 ? "+" + (entries.length - 1) : ""));
    overlay.append(pin);
  }
  const fmt = (t) => { const d = new Date(t * 1000); return ["1w", "1m", "1y"].includes(frame) ? d.toLocaleDateString([], { month: "short", day: "numeric", year: frame === "1y" ? "2-digit" : undefined }) : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); };
  // Hover (or drag on a phone) to read the price at any point.
  const hover = el("div", { class: "mk-hover", hidden: true }, el("i"));
  const tip = el("div", { class: "mk-tip", hidden: true });
  const plot = el("div", { class: "mk-plot", style: `--mk-line:${col}` }, svg, overlay, hover, tip);
  const fmtFull = (t) => new Date(t * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const move = (ev) => {
    if (ev.target.closest(".chart-pin")) { hover.hidden = tip.hidden = true; return; }
    const r = plot.getBoundingClientRect(); const cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
    const i = Math.max(0, Math.min(candles.length - 1, Math.floor(cx / r.width * candles.length)));
    const c = candles[i]; const lx = (i * step + step / 2) / W * 100, ly = y(c.c) / H * 100;
    hover.hidden = tip.hidden = false;
    hover.style.left = lx + "%"; hover.firstChild.style.top = ly + "%";
    tip.style.left = Math.min(85, Math.max(15, lx)) + "%"; tip.style.top = ly + "%";
    tip.replaceChildren(el("small", { text: fmtFull(c.t) }), el("b", { text: price(c.c) }));
  };
  plot.addEventListener("pointermove", move); plot.addEventListener("touchmove", move, { passive: true });
  plot.addEventListener("pointerleave", () => { hover.hidden = tip.hidden = true; });
  // The price column is as wide as its longest label, so tiny prices (0.00000192) stay inside the card.
  const longest = Math.max(4, ...[...axis.children].map((x) => x.textContent.length));
  box.style.setProperty("--yw", Math.ceil(longest * 6.6 + 12) + "px");
  box.append(plot, axis,
    el("div", { class: "mk-x" }, el("span", { text: fmt(t0) }), el("span", { text: fmt((t0 + t1) / 2) }), el("span", { text: fmt(t1) })));
  box.append(detail);
  const older = pins.length - inRange.length;
  if (pins.length) box.append(el("div", { class: "mk-sub", style: "margin-top:6px", text: `${pins.length} call${pins.length > 1 ? "s" : ""} pinned in this chat` + (older ? ` · ${older} outside this time range, try a longer one` : "") }));
}

// ---- Sharing prompt ----
function askToShare(c) {
  // The chat list knows each chat's display name; a direct chat's stored title can be empty.
  const meta = S.convos.find((x) => x.id === c.id);
  c = { ...c, title: meta?.title || c.title || (c.kind === "group" ? "this group" : "this chat") };
  const m = $("modal"); m.textContent = ""; showDialog(m);
  // The box closes at once; if saving fails, the message shows on the screen behind it.
  const decide = (status) => async () => {
    closeModal();
    try { await api("POST", "/api/sharing/decision", { conversationId: c.id, status }); }
    catch (e) { toast((status === "approved" ? "Couldn't turn sharing on: " : "Couldn't save that: ") + errText(e)); return; }
    const meta = S.convos.find((x) => x.id === c.id); if (meta) meta.needsSharingDecision = false;
    api("GET", "/api/conversations").then((r) => { S.convos = r.conversations; renderChatList(); }).catch(() => {});
    if (S.convoId === c.id) loadConvo();
  };
  m.append(el("div", { class: "card" },
    el("h2", { text: c.title.startsWith("this ") ? `Share your portfolio in ${c.title}?` : `Share your portfolio with ${c.title}?` }),
    el("p", { class: "muted", text: c.kind === "group" ? `${c.memberCount} members` : "Direct chat" }),
    el("p", { text: "Members who are on Maces will see your tokens, their values, your PnL and each token's risk, and your new buys and sells as they happen." }),
    el("p", { text: "They never see your wallet address. You can hide tokens, pause, or stop sharing any time." }),
    el("div", { class: "row", style: "margin-top:20px" }, el("button", { class: "btn primary", text: "Allow", onclick: decide("approved") }), el("button", { class: "btn", text: "Not now", onclick: decide("not_now") }))));
}

// ---- Risk help: what each check means, in plain words ----
const RISK_HELP = {
  transfer_fee: { name: "Transfer fees", short: "Fees may reduce the amount received.", long: "Shows the higher of the two configured Solana fee schedules. The active rate and fee cap determine the actual deduction." },
  honeypot: { name: "Honeypot", short: "Whether you can sell after you buy.", long: "Some tokens let you buy but block selling. Maces checks its security sources for a honeypot flag. Market also checks the Solana mint for transfer restrictions. You can also check recent sales. Other wallets selling does not guarantee you can sell." },
  freeze_authority: { name: "Freeze authority", short: "Whether the creator can lock your tokens.", long: "If the creator still has freeze authority, they can lock your tokens so you can't move or sell them. Regulated stablecoins keep it on purpose." },
  mint_authority: { name: "Mint authority", short: "Whether the creator can print more tokens.", long: "If the creator can still mint, they can create new tokens at will, which can push the price of yours down." },
  top10_holders: { name: "Top 10 holders", short: "How much the 10 biggest wallets own.", long: "Caution above 50%, Danger above 80%. A few big wallets can move or dump the price on everyone else." },
  pool_liquidity: { name: "Liquidity", short: "How much money is in the trading pool.", long: "Caution under $50k, Danger under $10k. Thin pools mean big price moves when anyone buys or sells, and you may not get out at the price you see." },
  exit_risk: { name: "Exit risk", short: "How big a position is compared with the pool.", long: "Caution above 1% of the pool, Danger above 5%. Selling a large slice of a pool moves the price against you." },
  concentration: { name: "Concentration", short: "How much of a portfolio sits in one token.", long: "Caution above 40%, Danger above 70%. SOL and USDC don't count." },
  price_age: { name: "Price age", short: "How fresh the price is.", long: "Caution when the price is more than 5 minutes old, Danger when there is no price at all." },
  lookalike: { name: "Lookalike name", short: "Whether it copies a well-known token's name.", long: "Scam tokens copy names like USDC or JUP. Always check the contract address, not the name." },
  hidden_characters: { name: "Hidden characters", short: "Invisible characters in the name.", long: "Invisible characters can make a fake name look identical to a real one." },
};
function openRiskHelp() {
  const body = openDrawer();
  body.append(el("h2", { text: "How risk checks work" }),
    el("p", { text: "Every token gets the same checks, using data from " + dataSrc() + ". The token's level is its worst check." }),
    el("div", { class: "rh-levels" },
      el("div", {}, badge("ok", "OK"), el("span", { text: "Every check passed." })),
      el("div", {}, badge("caution", "Caution"), el("span", { text: "Something to look at before buying." })),
      el("div", {}, badge("danger", "Danger"), el("span", { text: "A known way to lose money." })),
      el("div", {}, badge("not_checked", "Not checked"), el("span", { text: "No data yet. Unknown is never treated as safe." }))));
  for (const h of Object.values(RISK_HELP)) body.append(el("div", { class: "rh-item" }, el("h3", { text: h.name }), el("p", { text: h.long })));
  body.append(el("p", { class: "drawer-foot", text: "These are Maces' own rules, not financial advice. " + credit + "." }));
}

// ---- Coming next: planned features, kept out of the main screens ----
const ROADMAP = [
  ["Discord", "The same calls, checks and trades for Discord servers."],
  ["Bitcoin and Ordinals", "BTC and Ordinals calls, priced and tracked like Solana tokens."],
  ["Money and cards", "Send money to people in your chats, and buy with your card."],
  ["Tax export", "Your swaps and trades as a file for your accountant."],
];
function openRoadmap() {
  const body = openDrawer();
  body.append(el("h2", { text: "Coming next" }), el("p", { class: "muted", text: "Planned, not live yet. The order may change." }),
    el("ul", { class: "rm-list" }, ...ROADMAP.map(([t, d]) => el("li", {}, el("b", { text: t }), el("span", { class: "muted small", text: d })))),
    el("p", { class: "drawer-foot", text: credit }));
}

// ---- Settings ----

// ---- Settings: one page, grouped sections, a jump row; reopens where you left off ----
const SETTINGS_SECTIONS = [["profile", "Profile"], ["privacy", "Sharing"], ["chats", "Chats"], ["notifications", "Notifications"], ["alerts", "Alerts"], ["trading", "Trading"], ["predictions", "Predictions"], ["chains", "Chains"], ["appearance", "Look"], ["widgets", "Widgets"], ["accounts", "Accounts"], ["about", "About"]];
// A small "Saved" tick beside the setting you changed, instead of a pop-up for every switch.
function savedTick(row) {
  if (!row) return;
  row.querySelector(".set-ok")?.remove();
  const t = el("span", { class: "set-ok", role: "status" }, icon("check", 13), "Saved");
  (row.querySelector(":scope > div:first-child") || row).append(t);
  setTimeout(() => t.remove(), 1800);
}
// A number box with its unit, its allowed range, and the error shown right under it.
function numField({ value, min, max, unit, label, step = "1", onSave }) {
  const input = el("input", { class: "field set-num", type: "number", inputmode: "decimal", min: String(min), max: String(max), step, value: String(value), "aria-label": label });
  const err = el("div", { class: "set-err", role: "alert" });
  const wrap = el("span", { class: "set-numw" }, el("span", { class: "set-numrow" }, input, el("span", { class: "set-unit", text: unit })), err);
  input.addEventListener("change", async () => {
    const v = Number(input.value);
    if (!input.value.trim() || !Number.isFinite(v) || v < min || v > max) { err.textContent = `Pick ${min} to ${max}`; input.setAttribute("aria-invalid", "true"); return; }
    err.textContent = ""; input.removeAttribute("aria-invalid");
    try { await onSave(v); savedTick(wrap.closest(".setting")); } catch (e) { err.textContent = errText(e); }
  });
  return wrap;
}
// Delete my account: type DELETE to confirm. Unlinks WhatsApp and removes everything Maces keeps for you.
function deleteAccount() {
  const m = $("modal"); m.textContent = "";
  const input = el("input", { class: "field", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", "aria-label": "Type DELETE to confirm" });
  const err = el("p", { class: "set-err", role: "alert" });
  const go = el("button", { class: "btn danger", text: "Delete my account", disabled: true, onclick: async () => {
    go.disabled = true; err.textContent = "";
    try { await api("DELETE", "/api/me", { confirm: "DELETE" }); localStorage.clear(); location.href = "/"; }
    catch (e) { err.textContent = errText(e); go.disabled = false; }
  } });
  input.addEventListener("input", () => { go.disabled = input.value.trim().toUpperCase() !== "DELETE"; });
  m.append(el("div", { class: "card del-card" }, el("h2", { text: "Delete your account?" }),
    el("p", { class: "muted", text: "This unlinks WhatsApp and Telegram and removes your wallets, calls, notes, alerts and settings from Maces. It can't be undone. Your chats and your wallets themselves are not touched." }),
    el("label", { class: "del-l" }, el("span", { text: "Type DELETE to confirm" }), input), err,
    el("div", { class: "row", style: "margin-top:16px" }, go, el("button", { class: "btn", text: "Cancel", onclick: () => closeModal() }))));
  showDialog(m); setTimeout(() => input.focus(), 50);
}
// Pair once per device. Serialize edits so a fast reopen sees the most recent choice.
let widgetWrites = Promise.resolve();
function widgetRequest(method, path, body) {
  const request = widgetWrites.then(() => api(method, "/api/widgets" + path, body));
  widgetWrites = request.catch(() => {});
  return request;
}
function widgetTheme() { return localStorage.getItem("maces.theme") || "blue"; }
function widgetPrefs({ balance, chat, watch, frame, chats=[], shortcuts=[], alerts=false }) {
  return { balance, chat, chats:[...chats], shortcuts:[...shortcuts], alerts, watch: [...watch], frame, theme: widgetTheme() };
}
async function pinWidgetToken(address) {
  try {
    const prefs = await widgetRequest("GET", "");
    if (prefs.watch.includes(address)) return toast("Already pinned to Widgets");
    if (prefs.watch.length === 3) {
      toast("Remove a pinned token to make room");
      return openSettings("widgets");
    }
    prefs.watch.push(address);
    await widgetRequest("PUT", "", widgetPrefs(prefs));
    toast("Pinned to Widgets");
  } catch { toast("Could not pin this token"); }
}
function widgetGallery() {
  const styles = [["Charts",3,"4 × 2"],["Spotlight",2,"4 × 2"],["Portfolio",1,"2 × 2"],["Watchlist",4,"4 × 2"],["Chat calls",5,"4 × 3"],["Price alerts",6,"4 × 2"],["Chats",7,"4 × 3"],["Overview",0,"4 × 3"]];
  let index = 0, start;
  const label = el("b", {"aria-live":"polite"});
  const size = el("span", {class:"muted small"});
  const demo = el("div", {class:"wg-sample"});
  const dots = el("div", {class:"wg-dots"});
  function draw(n) {
    index = (n + styles.length) % styles.length;
    const [name, id, cells] = styles[index];
    label.textContent = name;
    size.textContent = cells;
    demo.replaceChildren(...Object.keys(THEMES).map(t => el("img", { "data-variant": t,
      src: "/assets/img/widget-" + id + "-" + t + ".svg", alt: name + " widget, sample data", draggable: "false" })));
    dots.replaceChildren(...styles.map((_,i) => el("span", {class:i===index?"active":""})));
  }
  const step = (by, name) => el("button", {type:"button",class:"wg-step", "aria-label":name, onclick:()=>draw(index+by)}, icon("chev",18));
  const stage = el("div", {class:"wg-stage"},demo,
    el("div", {class:"wg-caption"},step(-1,"Previous style"),el("div",{},label,size,dots),step(1,"Next style")));
  demo.addEventListener("touchstart", e => { start=e.touches[0]; }, {passive:true});
  demo.addEventListener("touchend", e => {
    const last=e.changedTouches[0];
    if (!start) return;
    const dx=last.clientX-start.clientX, dy=last.clientY-start.clientY;
    if(Math.abs(dx)>40 && Math.abs(dx)>Math.abs(dy)) draw(index+(dx<0?1:-1));
    start=null;
  });
  draw(0);
  return stage;
}
function widgetSettings(row) {
  const box = el("div", {class:"wg-options"});
  const progress = el("span", {class:"muted small",role:"status"});
  const connection = el("div", {});
  const download = el("a", {class:"btn small", href:"/api/widgets/android",download:"Maces-Widgets-1.4.apk"}, "Download APK");
  box.append(widgetGallery(),row("Android app",["v1.4 · Test build","Install Maces Widgets, connect this device, then choose a style in the app or Android’s widget picker. Anyone near your screen may see your widget."],download),connection);
  const controls = el("div",{},"Loading preferences…");
  box.append(controls);
  async function load() {
    let state;
    try { state = await widgetRequest("GET",""); }
    catch {
      controls.replaceChildren(el("button",{type:"button",class:"btn small",onclick:load},"Retry loading widgets"));
      return;
    }
    if (!box.isConnected) return;
    if (state.theme && state.theme !== widgetTheme()) widgetRequest("PATCH","/theme",{theme:widgetTheme()}).catch(()=>toast("Widget theme could not sync"));
    let version=0, dirty=false;
    function save() {
      const seq=++version;
      dirty=true;
      progress.textContent="Saving…";
      widgetRequest("PUT","",widgetPrefs(state)).then(()=>{
        if(seq!==version)return;
        dirty=false;
        progress.textContent="Saved";
        setTimeout(()=>{if(seq===version)progress.textContent="";},2000);
      }).catch(()=>{
        if(seq===version) progress.replaceChildren(el("button",{type:"button",class:"btn small",onclick:save},"Not saved · Retry"));
      });
    }
    const codeArea=el("div",{class:"wg-code",role:"status"});
    let timer;
    async function pollPair() {
      if(!connection.isConnected)return;
      try {
        const data=await widgetRequest("GET","");
        if(!data.pending){
          state.connected=data.connected; state.pending=false;
          codeArea.replaceChildren(); drawConnection(); return;
        }
      } catch {}
      if(connection.isConnected)timer=setTimeout(pollPair,5000);
    }
    function drawConnection() {
      const name=state.connected?"Connected":state.pending?"Waiting for app":"Not connected";
      const action=el("button",{type:"button",class:"btn small"},state.connected?"Disconnect":state.pending?"New code":"Pair phone");
      connection.replaceChildren(row("This device",[name,"Your theme follows Maces. Changes appear on the next widget refresh. Disconnect stops future updates. Remove the widget to clear the old display."],action),codeArea);
      action.onclick=async()=>{
        const removing=state.connected;
        if(removing && !await confirmBox({title:"Disconnect widgets?",body:"This phone will stop receiving updates. Your widget preferences stay saved.",ok:"Disconnect"}))return;
        action.disabled=true;
        clearTimeout(timer);
        try {
          if(removing){
            await widgetRequest("DELETE","");
            state.connected=state.pending=false;codeArea.replaceChildren();
          } else {
            await widgetWrites;
            if(dirty){toast("Save your widget changes first");return;}
            const {code}=await widgetRequest("POST","",widgetPrefs(state));
            if(!connection.isConnected)return;
            const field=el("input",{class:"field",readonly:true,value:code,"aria-label":"Pairing code"});
            field.onclick=()=>field.select();
            const copy=el("button",{type:"button",class:"btn small",onclick:async()=>{
              try{await navigator.clipboard.writeText(code);toast("Code copied");}catch{field.select();}
            }},"Copy");
            codeArea.replaceChildren(el("div",{},field,copy),el("p",{class:"small muted"},"Paste into Maces Widgets within 5 minutes. Keep this code private."));
            state.pending=true;
          }
          drawConnection();
        }catch{toast("Could not update this connection");if(state.pending)timer=setTimeout(pollPair,5000);}
        finally{action.disabled=false;}
      };
      if(state.pending) timer=setTimeout(pollPair,5000);
    }
    drawConnection();
    const balance=el("input",{type:"checkbox",role:"switch","aria-label":"Show my balance",checked:state.balance,
      onchange:e=>{state.balance=e.target.checked;save();}});
    const alerts=el("input",{type:"checkbox",role:"switch","aria-label":"Show price alerts",checked:!!state.alerts,
      onchange:e=>{state.alerts=e.target.checked;save();}});
    function chatPicker(key,label,max,info) {
      const list=state[key]??=[];
      const host=el("div",{class:"wg-chats"});
      function render(){
        const pick=el("select",{class:"wg-choice","aria-label":"Add to "+label,
          onchange:e=>{if(e.target.value)change(Number(e.target.value),true);}},
          el("option",{value:""},S.convos.length?"Add chat":"Follow a chat first"),
          ...S.convos.filter(c=>!list.includes(c.id)).map(c=>el("option",{value:c.id},
            (c.title||"Chat")+" · "+(c.kind==="group"?"Group":"Direct")+(c.platform==="telegram"?" · Telegram":""))));
        pick.disabled=list.length>=max || pick.options.length===1;
        host.replaceChildren(row(label,[list.length+" of "+max,info],pick));
        function change(id,add){
          if(add) list.push(id); else list.splice(list.indexOf(id),1);
          if(key==="chats")state.chat=null;
          render();save();
        }
        if(key==="chats"&&state.chat)host.append(el("button",{type:"button",class:"link small",onclick:()=>change(state.chat,false)},"Remove previous anonymous group"));
        for(const id of list){
          const c=S.convos.find(x=>x.id===id),name=c?.title||"Chat";
          host.append(el("div",{class:"wg-pin"},avatar(name,"",c?.kind==="group",c?.pic),
            el("b",{text:name}),el("button",{type:"button",class:"wg-step","aria-label":"Remove "+name+" from "+label,onclick:()=>change(id,false)},icon("x",16))));
        }
      }
      render();return host;
    }
    const period=el("div",{class:"cf-tabs set-app-tabs wg-frame",role:"group","aria-label":"Chart period"});
    function drawFrame(){
      for(const b of period.children){
        const active=b.dataset.frame===state.frame;
        b.classList.toggle("on",active);b.setAttribute("aria-pressed",String(active));
      }
    }
    for(const frame of ["1h","4h","1d","1w","1m"])period.append(el("button",{type:"button",class:"cf-tab","data-frame":frame,
      onclick:()=>{state.frame=frame;drawFrame();save();}},frame.toUpperCase()));
    drawFrame();
    const pinned=el("div",{}), names=new Map(), count=el("span",{class:"muted small"});
    const input=el("input",{type:"search",class:"field","aria-label":"Find a token",placeholder:"Search token or address"});
    const results=el("div",{class:"wg-results"});
    const picker=el("div",{},input,results);
    const addressLabel=a=>names.get(a)?.symbol||short(a.split(":").pop());
    function item(a){
      const x=names.get(a);
      return el("div",{class:"wg-coin"},x?.imageUrl?tokenIcon(x):icon("coin",19),el("b",{},addressLabel(a)),
        el("span",{class:"small muted"},x?.possibleCopy?"Check · "+short(a.split(":").pop()):x?.symbol?short(a.split(":").pop()):""));
    }
    function drawPins(){
      pinned.replaceChildren();count.textContent=state.watch.length+" / 3";
      picker.hidden=state.watch.length>=3;
      state.watch.forEach((a,i)=>{
        const name=addressLabel(a);
        const button=(action,glyph,fn)=>el("button",{type:"button",class:"nt-tool","aria-label":action+" "+name,onclick:fn},icon(glyph,16));
        pinned.append(el("div",{class:"wg-pin"},item(a),i?button("Move up","up",()=>{
          [state.watch[i-1],state.watch[i]]=[a,state.watch[i-1]];drawPins();save();
        }):"",button("Remove","x",()=>{state.watch.splice(i,1);drawPins();suggest();save();})));
      });
    }
    const stars=watchList();
    function suggest(list=stars,search=false){
      results.replaceChildren();
      for(const a of list.filter(a=>!state.watch.includes(a)).slice(0,search?6:3)){
        results.append(el("button",{type:"button",class:"wg-option",onclick:()=>{
          if(state.watch.length>=3||state.watch.includes(a))return;
          state.watch.push(a);input.value="";drawPins();suggest();save();
        }},item(a),icon("plus",16)));
      }
      if(search&&!results.children.length)results.textContent="No other matches";
    }
    let delay;
    input.oninput=()=>{
      clearTimeout(delay);const q=input.value.trim();
      if(q.length<2)return suggest();
      results.textContent="Searching…";
      delay=setTimeout(async()=>{
        try {
          const r=await api("GET","/api/market/search?q="+encodeURIComponent(q)+(mc.on?"&chains="+mc.enabled.join(","):""));
          if(input.value.trim()!==q)return;
          for(const x of r.results)names.set(coinKey(x),x);
          suggest(r.results.map(coinKey),true);
        }catch{if(input.value.trim()===q)results.textContent="Search unavailable. Try again.";}
      },350);
    };
    drawPins();suggest();
    const list=[...new Set([...state.watch,...stars.slice(0,6)])];
    if(list.length)fetchExploreRows("/api/market/watch?a="+list.join(",")).then(rows=>{
      for(const x of rows)names.set(coinKey(x),x);
      drawPins();if(!input.value)suggest();
    }).catch(()=>{});
    controls.replaceChildren(row("Show my balance","Display your balance and estimated 24h change on Portfolio and Overview.",balance),
      chatPicker("chats","Chat calls",3,"Rotate through active calls in up to three chats. Tap a picture for performance or a name to open the chat."),
      chatPicker("shortcuts","Chats",5,"Show chat pictures, rotating calls and available performance. Message text stays private."),
      row("Price alerts","Cycle through your existing targets and movement alerts. Pinned charts do not affect this list.",alerts),
      el("div",{class:"wg-line"},el("b",{},"Pinned charts"),count,progress),pinned,picker,
      row("Chart period","Charts and Spotlight use this period. Watchlist always shows 24 hours.",period,"set-col"));
  }
  load();
  return box;
}

async function openSettings(goTo = null) {
  const body = openDrawer();
  $("drawer").classList.add("settings");
  body.textContent = "";
  body.append(el("header", { class: "set-head" },
    el("button", { type: "button", class: "m-back set-x", "aria-label": "Back", onclick: closeDrawer }, icon("back", 22)),
    el("h2", { text: "Settings" })));
  // The sticky bar spans the sheet; the chips scroll inside a rounded track that stays within its edges.
  const jump = el("nav", { class: "set-jump-in", "aria-label": "Settings sections" });
  const jumpBar = el("div", { class: "set-jump" }, jump);
  body.append(jumpBar);
  const sec = (id, title, ...kids) => el("section", { class: "set-sec", id: "set-" + id, "aria-labelledby": "set-h-" + id }, el("h3", { id: "set-h-" + id, text: title }), ...kids);
  const [sh, al, wa, packs, prefs, pf] = await Promise.all([api("GET", "/api/sharing").catch(() => null), api("GET", "/api/alerts").catch(() => null),
    api("GET", "/api/whatsapp/status").catch(() => null), api("GET", "/api/avatars").catch(() => null), api("GET", "/api/me/prefs").catch(() => null), api("GET", "/api/me/portfolio").catch(() => null), loadTg()]);
  if ($("drawer").hidden || !$("drawer").classList.contains("settings")) return; // closed while loading
  if (prefs) S.prefs = prefs;
  const judge = !!S.me?.judge;
  // Lean rows: the name, and its explanation behind an "i". A [state, explanation] pair keeps the state visible.
  const lbl = (label, info) => el("div", { class: "set-lbl" }, el("b", { text: label }), info ? infoDot("About " + label, info) : "");
  const row = (label, desc, control, cls = "") => { const [state, info] = Array.isArray(desc) ? desc : [null, desc];
    return el("div", { class: "setting" + (cls ? " " + cls : "") }, el("div", {}, lbl(label, info), state ? el("div", { class: "d", text: state }) : ""), control); };
  const patch = (b, rowEl) => api("PATCH", "/api/sharing/settings", b).then(() => { loadSharing(); savedTick(rowEl); }).catch((e) => toast(errText(e)));

  // ---- Profile: your picture and name. The picker opens on demand, so settings start near the top. ----
  const name = S.me?.displayName || "You";
  const preview = el("span", { class: "set-av" }, avatar(name, "xl", false, S.me?.pic));
  const picker = el("div", { class: "av-picker", hidden: true });
  let savingPicture = false;
  const choose = async (id) => {
    if (savingPicture) return;
    savingPicture = true;
    picker.setAttribute("aria-busy", "true");
    try {
      let pic = id ? `/assets/av/${id}.webp` : S.me.waPic;
      if (!id) {
        if (!pic) pic = (await api("GET", "/api/me")).waPic;
        if (!pic) { toast("Link WhatsApp to use your WhatsApp picture."); return; }
        const photo = new Image();
        photo.src = pic;
        try { await photo.decode(); }
        catch { toast("Couldn't load your WhatsApp picture. Check your connection and try again."); return; }
      }
      await api("PUT", "/api/me/avatar", { avatar: id });
      S.me.avatar = id;
      S.me.pic = pic;
      if (!id) S.me.waPic = pic;
      preview.replaceChildren(avatar(name, "xl", false, pic)); renderMe(); fillPicker();
      toast(id ? "Picture updated" : "Using your WhatsApp picture");
    } catch (e) { toast(errText(e)); }
    finally { savingPicture = false; picker.removeAttribute("aria-busy"); }
  };
  let pack = (S.me?.avatar?.startsWith("nft-") && nftsOn() && "nfts") || (S.me?.avatar && packs?.packs.find((p) => S.me.avatar.startsWith(p.id + "-"))?.id) || packs?.packs[0]?.id;
  const fillPicker = () => {
    picker.textContent = "";
    picker.append(el("div", { class: "row av-original" },
      el("button", { type: "button", class: "btn small", onclick: () => choose(null) }, "Use my WhatsApp picture")));
    if (!packs) { picker.append(el("p", { class: "muted small", text: "Couldn't load the avatars. Try again later." })); return; }
    const tabs = el("div", { class: "av-packs", role: "tablist", "aria-label": "Avatar packs" }, nftsOn() && !S.me?.judge ? el("button", { type: "button", role: "tab", class: "av-pack" + (pack === "nfts" ? " on" : ""), "aria-selected": String(pack === "nfts"), onclick: () => { pack = "nfts"; fillPicker(); } }, "My NFTs") : "", ...packs.packs.map((p) =>
      el("button", { type: "button", role: "tab", class: "av-pack" + (p.id === pack ? " on" : ""), "aria-selected": String(p.id === pack), onclick: () => { pack = p.id; fillPicker(); } }, p.name)));
    if (pack === "nfts") {
      const box = el("div", {}, el("p", { class: "muted small", text: "Loading…" })); picker.append(tabs, box);
      nfMine().then((d) => { if (!box.isConnected && !box.parentElement) return; const all = d.groups.flatMap((g) => g.pieces).filter((p) => p.image && !p.hidden);
        let n = 24; const grid = el("div", { class: "av-grid" }), more = el("button", { type: "button", class: "link small", onclick: () => { n = 999; fill(); } }, `Show ${all.length - 24} more`);
        const fill = () => { grid.replaceChildren(...all.slice(0, n).map((p) => el("button", { type: "button", class: "av-opt", "aria-label": p.name, title: p.name, onclick: () => openNftPicture(p, closeBig, () => { preview.replaceChildren(avatar(name, "xl", false, S.me.pic)); }) }, nfImg(p.image)))); more.hidden = all.length <= n; }; fill();
        box.replaceChildren(all.length ? grid : el("p", { class: "muted small", text: d.missing.length ? "Couldn’t read your wallets just now. Try again in a moment." : "No NFTs with a picture in your wallets." }), more, el("div", { class: "av-foot" }, el("span", { class: "muted small", text: "Everyone in your chats sees the picture you pick here." })));
      }, (e) => box.replaceChildren(el("p", { class: "err small", text: errText(e) })));
      return;
    }
    const cur = packs.packs.find((p) => p.id === pack);
    const grid = el("div", { class: "av-grid", role: "radiogroup", "aria-label": `${cur?.name || ""} avatars` }, ...(cur?.avatars || []).map((id, i) =>
      el("button", { type: "button", role: "radio", class: "av-opt" + (S.me?.avatar === id ? " on" : ""), "aria-checked": String(S.me?.avatar === id), "aria-label": `${cur.name} ${i + 1}`, onclick: () => choose(id) },
        el("img", { src: `/assets/av/${id}.webp`, alt: "", loading: "lazy", decoding: "async" }))));
    picker.append(tabs, grid,
      el("div", { class: "av-foot" },
        el("span", { class: "muted small", text: "Everyone in your chats sees the picture you pick here." })));
  };
  fillPicker();
  const pickBtn = el("button", { type: "button", class: "btn small", "aria-expanded": "false", onclick: () => {
    picker.hidden = !picker.hidden; pickBtn.setAttribute("aria-expanded", String(!picker.hidden)); pickBtn.textContent = picker.hidden ? "Change picture" : "Done";
  } }, "Change picture");
  const ringOptions=el("div",{class:"cf-tabs set-app-tabs wg-frame",role:"group","aria-label":"Profile ring"});
  function selectRing(mode){
    for(const b of ringOptions.children){
      b.classList.toggle("on",b.dataset.mode===mode);
      b.setAttribute("aria-pressed",String(b.dataset.mode===mode));
    }
  }
  for(const label of ["Smart","Calls","Portfolio"]){
    const mode=label.toLowerCase();
    ringOptions.append(el("button",{type:"button",class:"cf-tab","data-mode":mode,onclick:async()=>{
      for(const b of ringOptions.children)b.disabled=true;
      try{
        await api("PATCH","/api/me/prefs",{ringMode:mode});
        S.prefs.ringMode=mode;selectRing(mode);savedTick(ringOptions.closest(".setting"));
        refreshRingViews();
      }catch(e){toast(errText(e));}
      finally{for(const b of ringOptions.children)b.disabled=false;}
    }},label));
  }
  selectRing(prefs?.ringMode||"smart");
  body.append(sec("profile", "Profile",
    el("div", { class: "set-me" }, preview, el("div", { class: "set-me-t" }, el("div", { class: "set-lbl" }, el("b", { class: "set-name", text: name }), infoDot("About your name", "Your WhatsApp name. Others see you under the name they saved you as.")), judge ? "" : pickBtn)),
    picker));

  // ---- Sharing: the rules, then every chat with its own switch, then coins you keep to yourself ----
  const privacy = sec("privacy", "Sharing");
  let drawChats = () => {};
  if (sh) {
    const st = sh.settings;
    const sw = (checked, label, onchange) => el("input", { type: "checkbox", role: "switch", "aria-label": label, checked, disabled: judge, onchange });
    const toggle = (key, label, desc, warn) => { const r = row(label, desc, sw(st[key], label, async (ev) => {
      const box = ev.target; if (warn && box.checked && !(await confirmBox({ title: label + "?", body: warn, ok: "Turn on" }))) { box.checked = false; return; }
      st[key] = box.checked; await patch({ [key]: box.checked }, r); drawChats(); limit.hidden = !st.shareWithAll; })); return r; };
    // Only with "share with every chat": big groups (strangers, mostly) still ask first. A few plain sizes, or never ask.
    const SIZES = [[20, "20"], [50, "50"], [200, "200"], [1024, "Never"]];
    const sizes = el("div", { class: "cf-tabs set-app-tabs", role: "radiogroup", "aria-label": "Ask first in groups bigger than" });
    const drawSizes = () => sizes.replaceChildren(...SIZES.map(([n, label]) => el("button", { type: "button", role: "radio", class: "cf-tab" + (st.largeGroupLimit === n ? " on" : ""), "aria-checked": String(st.largeGroupLimit === n), disabled: judge,
      onclick: async () => { const was = st.largeGroupLimit; st.largeGroupLimit = n; drawSizes();
        try { await api("PATCH", "/api/sharing/settings", { largeGroupLimit: n }); savedTick(limit); loadSharing(); drawChats(); } catch (e) { st.largeGroupLimit = was; drawSizes(); toast(errText(e)); } } }, label)));
    drawSizes();
    const limit = el("div", { class: "setting set-limit" }, el("div", {}, lbl("Ask first in groups bigger than", "Counted in members. Big groups are mostly strangers, so Maces asks you before sharing there, even with \u201cShare with every chat I follow\u201d on.")), sizes);
    limit.hidden = !st.shareWithAll;
    privacy.append(
      toggle("paused", "Pause sharing", "Nobody sees your portfolio while paused, in any chat."),
      toggle("shareWithAll", "Share with every chat I follow", "No need to say yes in each chat.", "Every chat you follow will see your portfolio, including chats you follow later."),
      limit);
  } else privacy.append(el("p", { class: "muted small", text: "Couldn't load your sharing settings." }));
  const kOf = (x) => x.key || x.address;
  // Coins you keep to yourself: pick from what you hold; hidden coins never show to others.
  const hidden = new Set((sh?.hiddenTokens || []).filter((h) => h.conversationId == null).map((h) => h.tokenAddress));
  const held = (pf?.portfolio?.holdings || []).filter((x) => num(x.valueUsd) > 0).sort((a, b) => num(b.valueUsd) - num(a.valueUsd));
  const coins = el("div", { class: "set-chats", role: "list", "aria-label": "Portfolio coins others can see" });
  const sumText = () => held.length ? `${held.filter((x) => !hidden.has(kOf(x))).length} of ${held.length} coins show in chats you share with` : "Coins in your wallets show here";
  for (const x of held) {
    const r = el("div", { class: "setting set-chat", role: "listitem" }, tokenIcon(x),
      el("div", {}, el("b", {}, x.symbol || short(x.address)), el("div", { class: "d", text: hidden.has(kOf(x)) ? "Hidden from everyone" : "Shown in chats you share with" })));
    const box = el("input", { type: "checkbox", role: "switch", "aria-label": `Show ${x.symbol || "this coin"} to others`, checked: !hidden.has(kOf(x)), disabled: judge, onchange: async () => {
      box.disabled = true;
      try { await api(box.checked ? "DELETE" : "POST", "/api/sharing/hidden", { tokenAddress: kOf(x) }); if (box.checked) hidden.delete(kOf(x)); else hidden.add(kOf(x));
        r.querySelector(".d").textContent = box.checked ? "Shown in chats you share with" : "Hidden from everyone"; sum.textContent = sumText(); savedTick(r); }
      catch (e) { box.checked = !box.checked; toast(errText(e)); } box.disabled = false; } });
    r.append(box); coins.append(r);
  }
  for (const h of sh?.hiddenTokens || []) if (!held.some((x) => kOf(x) === h.tokenAddress)) coins.append(el("div", { class: "setting set-chat", role: "listitem" },
    el("div", {}, el("b", { class: "ca", text: short(h.tokenAddress.split(":").pop()) }), el("div", { class: "d", text: h.conversationId ? "Hidden in one chat" : "Hidden from everyone · not in your wallets now" })),
    el("button", { class: "btn small", text: "Show again", onclick: async () => { await api("DELETE", "/api/sharing/hidden", { tokenAddress: h.tokenAddress, conversationId: h.conversationId }); openSettings("privacy"); } })));
  if (!coins.childElementCount) coins.append(el("p", { class: "muted small", text: "Coins in your wallets show here. Switch one off to keep it to yourself." }));
  // Your portfolio's coins open in their own window, so a long list never pushes the rest of Settings down.
  const sum = el("span", { text: sumText() });
  const pickCoins = () => {
    const m = $("modal"); m.textContent = "";
    m.append(el("div", { class: "card cf-card pf-coins" }, el("h2", { text: "Portfolio" }),
      el("p", { class: "small muted", text: "Switch a coin off to keep it to yourself. It disappears from your portfolio in every chat, and your totals leave it out." }),
      coins, el("div", { class: "row cf-acts" }, el("span", { class: "grow" }), el("button", { class: "btn primary", text: "Done", onclick: closeModal }))));
    showDialog(m);
  };
  privacy.append(el("div", { class: "setting" }, el("div", {}, el("b", { text: "Portfolio" }), el("div", { class: "d" }, sum)),
    el("button", { class: "btn small", text: "Choose coins", onclick: pickCoins })));
  body.append(privacy);

  // ---- Chats: every chat you follow. Its switch shares your portfolio there; open it for that chat's options. ----
  const chats = sec("chats", "Chats");
  const chatPanel = el("div", { id:"set-chat-panel", hidden:true });
  const chatCount = el("span",{class:"set-count"});
  function expandChats(expand){
    chatPanel.hidden=!expand;
    chatButton.setAttribute("aria-expanded",String(expand));
  }
  const chatButton=el("button",{type:"button",class:"set-disclosure","aria-expanded":"false",
    "aria-controls":chatPanel.id,onclick:()=>expandChats(chatPanel.hidden)},
    "Chats",chatCount,icon("chev",18));
  chats.querySelector("h3").replaceChildren(chatButton);
  chats.append(chatPanel);
  {
    const st = sh?.settings || { paused: false, shareWithAll: false, largeGroupLimit: 50 };
    const decision = new Map((sh?.shares || []).map((x) => [x.conversationId, x.status]));
    const excluded = new Set(sh?.excludedConversationIds || []);
    const isOn = (c) => { const d = decision.get(c.id); if (d === "approved") return true; if (d === "stopped" || d === "not_now") return false;
      return st.shareWithAll && !excluded.has(c.id) && (c.memberCount || 2) <= st.largeGroupLimit; };
    const open = new Set();
    const list = el("div", { class: "set-chats", role: "list", "aria-label": "Your chats" });
    // WhatsApp and Telegram chats are listed apart, on their own tab.
    let setApp_ = S.app;
    const tabs = tgOn() ? el("div", { class: "cf-tabs set-app-tabs", role: "tablist", "aria-label": "Chat app" }) : "";
    const drawTabs = () => tabs && tabs.replaceChildren(...[["whatsapp", "WhatsApp"], ["telegram", "Telegram"]].map(([k, label]) =>
      el("button", { type: "button", role: "tab", "aria-selected": String(setApp_ === k), class: "cf-tab" + (setApp_ === k ? " on" : ""), onclick: () => { setApp_ = k; drawTabs(); drawChats(); } }, icon(k === "telegram" ? "tg" : "wa", 15), el("span", { text: label }))));
    drawChats = () => {
      chatCount.textContent=String(S.convos.length);
      const mine = tgOn() ? (S.convos || []).filter((c) => appOf(c) === setApp_) : (S.convos || []);
      list.replaceChildren(...mine.map((c) => {
        const on = isOn(c), expanded = open.has(c.id);
        const box = el("input", { type: "checkbox", role: "switch", "aria-label": `Share my portfolio with ${c.title}`, checked: on, disabled: judge || !sh, onchange: async () => {
          box.disabled = true;
          try { await api("POST", "/api/sharing/decision", { conversationId: c.id, status: box.checked ? "approved" : "stopped" }); decision.set(c.id, box.checked ? "approved" : "stopped"); loadSharing(); if (c.id === S.convoId) loadConvo(); drawChats(); savedTick(list.querySelector(`[data-chat="${c.id}"]`)); }
          catch (e) { box.checked = !box.checked; toast(errText(e)); box.disabled = false; }
        } });
        const more = el("button", { type: "button", class: "set-more", "aria-expanded": String(expanded), "aria-label": `${expanded ? "Hide" : "Show"} options for ${c.title}`, onclick: () => { if (open.has(c.id)) open.delete(c.id); else open.add(c.id); drawChats(); } }, icon("chev", 16));
        const head = el("div", { class: "setting set-chat", "data-chat": String(c.id) }, avatar(c.title, "sm", c.kind === "group", c.pic),
          el("div", {}, el("b", { text: c.title + (c.id === S.convoId ? " · open now" : "") }), el("div", { class: "d", text: st.paused ? "Paused for every chat" : on ? "Sees your portfolio" : decision.has(c.id) || !st.shareWithAll ? "Not sharing" : "Asks first: big group" })), box, more);
        const panel = expanded ? el("div", { class: "set-chat-x" },
          el("button", { type: "button", class: "btn small", onclick: () => { closeDrawer(); openConvo(c.id); if (phone.matches) setMView("chat"); } }, "Open chat"),
          judge ? "" : unpinAllBtn(c.id, "Unpin calls"),
          judge ? "" : el("button", { type: "button", class: "btn small danger-ghost", onclick: async () => {
            if (!(await confirmBox({ title: `Unfollow ${c.title}?`, body: "It leaves your chat list and stops seeing your portfolio. You can follow it again any time.", ok: "Unfollow" }))) return;
            try { await api("DELETE", `/api/conversations/${c.id}/follow`); S.convos = S.convos.filter((x) => x.id !== c.id); if (c.id === S.convoId) { S.convoId = null; boot(); } else renderChatList(); drawChats(); toast(`Unfollowed ${c.title}`); }
            catch (e) { toast(errText(e)); } } }, "Unfollow")) : "";
        return el("div", { class: "set-chat-item" + (expanded ? " open" : ""), role: "listitem" }, head, panel);
      }));
      if (!mine.length) list.append(el("p", { class: "muted small", text: tgOn() ? `You don't follow any ${setApp_ === "telegram" ? "Telegram" : "WhatsApp"} chats yet.` : "You don't follow any chats yet." }));
    };
    drawTabs(); drawChats();
    chats.querySelector("h3").append(infoDot("About Chats", "Switch a chat on to share your portfolio there. Tap the arrow for that chat's other options."));
    chatPanel.append(tabs, list,
      judge ? "" : row("Follow more chats", tgOn() ? "Pick more WhatsApp or Telegram chats to show in Maces." : "Pick more WhatsApp chats to show in Maces.", el("button", { class: "btn small", text: "Pick chats", onclick: () => { if (tgOn()) setApp(setApp_); openAddChats(); } })),
      judge ? "" : row("Unpin all my calls", "Removes every call you made, in every chat, from Maces. Nothing is sent to WhatsApp.", unpinAllBtn(null, "Unpin all")));
  }
  body.append(chats);

  // ---- Notifications ----
  if (!judge) body.append(notifySection(sec, row));

  // ---- Alerts ----
  const alerts = sec("alerts", "Alerts");
  if (al) {
    const on = el("input", { type: "checkbox", role: "switch", "aria-label": "Alerts to yourself", checked: al.settings.enabled, disabled: judge });
    const r1 = row("Alerts to yourself", "Messages your own chat about big price moves, worsening risk and sampled developer or top 10 sales across your holdings. Checks rotate and may miss sales. Delivery via WhatsApp 'Message yourself', or Telegram Saved Messages if you only use Telegram.", on);
    on.addEventListener("change", () => api("PATCH", "/api/alerts/settings", { enabled: on.checked, movePct: al.settings.movePct }).then(() => savedTick(r1)).catch((e) => { on.checked = !on.checked; toast(errText(e)); }));
    alerts.append(r1, row("What counts as a big move", "For the coins you hold, within a day.",
      numField({ value: al.settings.movePct, min: 5, max: 90, unit: "%", label: "Big move in percent", onSave: async (v) => { await api("PATCH", "/api/alerts/settings", { enabled: on.checked, movePct: v }); al.settings.movePct = v; } })));
  } else alerts.append(el("p", { class: "muted small", text: "Couldn't load your alert settings." }));
  if (prefs) alerts.append(row("New price alerts", "How far a coin moves, up or down, before a new alert fires. Pinned calls and coins you add start here; change any one from its card.",
    numField({ value: prefs.alertMovePct, min: 1, max: 500, unit: "%", label: "Default price alert in percent", onSave: async (v) => { await api("PATCH", "/api/me/prefs", { alertMovePct: v }); S.prefs.alertMovePct = v; } })));
  body.append(alerts);

  // ---- Trading ----
  const trading = sec("trading", "Trading");
  if (prefs) {
    const steps = [50, 100, 200, 300];
    const seg = el("div", { class: "set-seg", role: "radiogroup", "aria-label": "Slippage for leveraged trades" });
    const r = row("Slippage on leveraged trades", "How far the price may move while your trade goes through. Lower is safer; higher fails less in fast markets.", seg, "set-col");
    const draw = () => seg.replaceChildren(...steps.map((bps) => el("button", { type: "button", role: "radio", class: "set-seg-o" + (S.prefs.perpSlippageBps === bps ? " on" : ""), "aria-checked": String(S.prefs.perpSlippageBps === bps), disabled: judge,
      onclick: async () => { try { await api("PATCH", "/api/me/prefs", { perpSlippageBps: bps }); S.prefs.perpSlippageBps = bps; draw(); savedTick(r); } catch (e) { toast(errText(e)); } } }, `${bps / 100}%`)));
    draw();
    const afterPin = el("input", { type: "checkbox", role: "switch", "aria-label": "Offer to buy or sell after pinning", checked: askTradeAfterPin(),
      onchange: () => { localStorage.setItem("maces.tradeAfterPin", afterPin.checked ? "1" : "0"); savedTick(afterPinRow); } });
    const afterPinRow = row("Offer to buy after pinning", "After you pin a Buy or Sell call, the swap opens so you can do the trade too. Switch off to just pin.", afterPin);
    trading.append(afterPinRow);
    trading.append(r, row("Slippage on swaps", "Set by Jupiter for each swap, from the coin and the market at that moment. The quote shows it before you sign.", el("span", { class: "set-tag", text: "Automatic" })));
  } else trading.append(el("p", { class: "muted small", text: "Couldn't load your trading settings." }));
  body.append(trading);

  // ---- Appearance ----
  const cur = document.documentElement.dataset.theme;
  const themeSeg = el("div", { class: "theme-pick", role: "radiogroup", "aria-label": "Theme" });
  for (const [k, label] of Object.entries(THEMES)) themeSeg.append(el("button", { type: "button", role: "radio", class: "theme-opt" + (k === cur ? " on" : ""), "aria-checked": String(k === cur), onclick: (ev) => {
    applyTheme(k, true, ev.currentTarget); themeSeg.querySelectorAll("button").forEach((b) => { b.classList.remove("on"); b.setAttribute("aria-checked", "false"); }); ev.currentTarget.classList.add("on"); ev.currentTarget.setAttribute("aria-checked", "true");
  } }, icon(THEME_ICON[k], 18), el("span", { text: label })));
  const curFs = Number(localStorage.getItem("maces.textSize")) || 1;
  const fsSeg = el("div", { class: "cf-tabs set-app-tabs", role: "radiogroup", "aria-label": "Text size" });
  const drawFs = (v) => fsSeg.replaceChildren(...TEXT_SIZES.map(([z, label]) => el("button", { type: "button", role: "radio", class: "cf-tab" + (z === v ? " on" : ""), "aria-checked": String(z === v),
    onclick: () => { applyTextSize(z); drawFs(z); } }, label)));
  drawFs(curFs);
  if (S.me?.predictions && !judge) body.append(sec("predictions", "Predictions", row("Prediction markets", S.me.predictionTrades ? "Odds from Polymarket, trading with real money, and the topics you want to see." : "Odds from Polymarket, cards under matching messages, and the topics you want to see.", el("button", { type: "button", class: "btn small", text: "Choose", onclick: openPredSettings }))));
  if(mc.on&&!judge)body.append(chainSettings(sec,row));
  body.append(sec("appearance", "Appearance", themeSeg, row("Text size", "Makes everything in Maces bigger or smaller on this device.", fsSeg, "set-col"),
    judge?"":row("Profile rings",["Smart shows shared portfolios first, then calls.","Tap a photo to see the source and breakdown. Long-press a direct chat to override this choice. Portfolio alone leaves the photo plain when unavailable. Manage your own access rules under Sharing."],ringOptions,"set-col")));

  if (!judge) body.append(sec("widgets", "Widgets", widgetSettings(row)));

  // ---- Accounts ----
  const syncBtn = el("button", { class: "btn small", text: "Sync now", disabled: judge, onclick: async (ev) => {
    ev.target.disabled = true; try { for (const w of (S.me?.wallets || []).filter((x) => x.enabled !== false)) await api("POST", `/api/wallets/${w.id}/sync`); toast("Wallets synced"); } catch (e) { toast(errText(e)); } ev.target.disabled = false; } });
  const pastBtn = el("button", { class: "btn small", text: "Look back", disabled: judge, onclick: async (ev) => {
    ev.target.disabled = true; try { let n = 0; for (const w of (S.me?.wallets || []).filter((x) => x.enabled !== false)) n += (await api("POST", `/api/wallets/${w.id}/backfill`)).added; toast(n + " past swaps added"); } catch (e) { toast(errText(e)); } ev.target.disabled = false; } });
  const deviceList = el("div", { "aria-live": "polite" });
  if (!judge) {
    const loadDevices = async () => {
      try {
        const { devices } = await api("GET", "/api/me/devices");
        deviceList.replaceChildren(...devices.map((d) => {
          const label = (d.judge ? "Judge · " : "") + d.label;
          const when = new Date(d.lastSeen).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
          const state = (d.current ? "This device" : "Last active " + when);
          return row(label, [state, "Signed in " + new Date(d.signedIn).toLocaleString()], el("button", {
            class: "btn small", text: "Sign out", "aria-label": "Sign out " + (d.current ? "this device" : label + " " + when),
            onclick: async () => {
              if (d.current) return signOut();
              if (!(await confirmBox({ title: "Sign out " + label + "?", body: "WhatsApp and Telegram will stay linked.", ok: "Sign out" }))) return;
              try { await api("DELETE", "/api/me/devices/" + d.id); toast("Device signed out"); }
              catch (e) { toast(errText(e)); }
              await loadDevices();
            }
          }));
        }));
      } catch { deviceList.replaceChildren(row("Couldn’t load devices", null, el("button", { class: "btn small", text: "Retry", onclick: loadDevices }))); }
    };
    void loadDevices();
  }
  body.append(sec("accounts", "Accounts",
    walletList(),
    row("Sync my wallets", "Fetch balances and trades now instead of waiting for the next check.", syncBtn),
    row("Read past swaps", "Look back through older transactions for swaps made before you joined.", pastBtn),
    row("WhatsApp", wa?.status === "connected" ? ["Linked", "Maces reads only the chats you follow."] : ["Not linked"],
      wa?.status === "connected"
        ? el("button", { class: "btn small", text: "Unlink", disabled: judge, onclick: async () => { if (!(await confirmBox({ title: "Unlink WhatsApp?", body: "Maces stops reading your chats until you link again. Your calls and settings stay.", ok: "Unlink" }))) return; try { await api("POST", "/api/whatsapp/disconnect"); } catch (e) { return toast(errText(e)); } S.wa = { status: "logged_out" }; renderWaWarn(); openSettings("accounts"); } })
        : el("button", { class: "btn small", text: "Link", onclick: openLinkWa })),
    tgOn() ? row("Telegram", S.tg.status === "connected" ? ["Linked", "Maces reads only the chats you follow."] : ["Not linked"],
      S.tg.status === "connected"
        ? el("button", { class: "btn small", text: "Unlink", disabled: judge, onclick: async () => { if (!(await confirmBox({ title: "Unlink Telegram?", body: "Maces signs out of your Telegram and stops reading those chats until you link again. Your calls and settings stay.", ok: "Unlink" }))) return; try { await api("POST", "/api/telegram/disconnect"); } catch (e) { return toast(errText(e)); } S.tg = { status: "logged_out" }; renderChatList(); renderWaWarn(); openSettings("accounts"); } })
        : el("button", { class: "btn small", text: "Link", disabled: judge, onclick: openLinkTg })) : "",
    el("h4", { text: "Active devices" }),
    judge ? row("This device", "Judge sessions last up to two hours.", el("button", { class: "btn small", text: "Sign out", onclick: signOut })) : deviceList,
    judge ? "" : row("All devices", "Ends every Maces session, including this one. Chat apps stay linked.", el("button", {
      class: "btn small", text: "Sign out all", onclick: async () => {
        if (!(await confirmBox({ title: "Sign out everywhere?", body: "This signs you out of Maces on every device, including this one. WhatsApp and Telegram will stay linked.", ok: "Sign out all" }))) return;
        try { await api("DELETE", "/api/me/devices/all"); location.replace("/"); } catch (e) { toast(errText(e)); }
      }
    })),
    judge ? "" : row("Link on another phone", "A new QR code or phone-number code, for example after a new phone.", el("button", { class: "btn small", text: "Show code", onclick: openLinkWa }))));

  // ---- About ----
  body.append(sec("about", "About",
    row("Coming next", "What we're building after the hackathon.", el("button", { class: "btn small", text: "See", onclick: openRoadmap })),
    row("How risk checks work", "What each warning means and where the data comes from.", el("button", { class: "btn small", text: "Read", onclick: openRiskHelp })),
    row("Data", null, el("span", { class: "set-val", text: "Jupiter, DEX Screener, DefiLlama, GoPlus, GeckoTerminal, CoinGecko" })),
    row("Swaps", null, el("span", { class: "set-val", text: "Jupiter" })),
    row("Leveraged trades", "Signed by your own wallet.", el("span", { class: "set-val", text: "Phoenix · Jupiter Perps" })),
    row("Privacy", "Only you see your wallet addresses. Your portfolio shows only in chats you choose, and hidden coins never show.", ""),
    el("p", { class: "set-nfa" }, el("b", { text: "Not financial advice." }))));

  // ---- Leaving: sign out, or delete everything ----
  body.append(el("section", { class: "set-sec set-leave", "aria-label": "Account deletion" },
    judge ? "" : row("Delete my account", "Removes your wallets, calls, notes, alerts and settings from Maces, and unlinks WhatsApp and Telegram.", el("button", { class: "btn small danger-ghost", text: "Delete", onclick: async () => { if (await requireRecentWallet()) deleteAccount(); } })),
    el("p", { class: "drawer-foot", text: credit })));

  // Jump row: chips scroll to a section; the one in view is marked and remembered.
  const scroller = $("drawer");
  const sections = SETTINGS_SECTIONS.filter(([id]) => $("set-" + id));
  for (const [id, label] of sections) jump.append(el("button", { type: "button", class: "set-chip", "data-s": id, onclick: () => {
    if(id==="chats")expandChats(true);
    const t = $("set-" + id); scroller.scrollTo({ top: t.offsetTop - jumpBar.offsetHeight - 8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); mark(id);
  } }, label));
  // One pill glides behind the chosen section; the row scrolls to keep it near the middle.
  const pill = el("span", { class: "set-pill", "aria-hidden": "true" });
  jump.prepend(pill);
  const place = (chip, animate) => {
    if (!chip) return;
    pill.classList.toggle("still", !animate);
    pill.style.width = chip.offsetWidth + "px";
    pill.style.transform = `translateX(${chip.offsetLeft}px)`;
    const mid = chip.offsetLeft + chip.offsetWidth / 2 - jump.clientWidth / 2;
    jump.scrollTo({ left: Math.max(0, mid), behavior: animate && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  };
  let placed = false;
  const mark = (id) => {
    localStorage.setItem("maces.settings", id);
    jump.querySelectorAll(".set-chip").forEach((b) => { const on = b.dataset.s === id; b.classList.toggle("on", on); if (on) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current"); });
    place(jump.querySelector(".set-chip.on"), placed); placed = true;
  };
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => place(jump.querySelector(".set-chip.on"), false)).observe(jump);
  // Fade whichever end has more chips past it.
  const ends = () => { const max = jump.scrollWidth - jump.clientWidth; jump.classList.toggle("fade-l", jump.scrollLeft > 2); jump.classList.toggle("fade-r", jump.scrollLeft < max - 2); };
  jump.addEventListener("scroll", ends, { passive: true }); requestAnimationFrame(ends);
  const onScroll = () => {
    if ($("drawer").hidden || !$("drawer").classList.contains("settings")) return scroller.removeEventListener("scroll", onScroll);
    const y = scroller.scrollTop + jumpBar.offsetHeight + 24;
    let curId = SETTINGS_SECTIONS[0][0];
    for (const [id] of sections) if ($("set-" + id).offsetTop <= y) curId = id;
    if (!jump.querySelector(`.set-chip.on[data-s="${curId}"]`)) mark(curId);
  };
  scroller.addEventListener("scroll", onScroll, { passive: true });
  const start = goTo || localStorage.getItem("maces.settings") || "profile";
  if(goTo==="chats")expandChats(true);
  const target = $("set-" + start);
  mark(target ? start : "profile");
  if (target && start !== "profile") scroller.scrollTop = target.offsetTop - jumpBar.offsetHeight - 8;
}

{
  const add = new URLSearchParams(location.search).get("add");
  if (add) void addHere(add); else boot();
}

// Keep "how old is this price" honest while the page sits open.
setInterval(() => { if (S.convo && !document.hidden) renderMarketRow(); }, 60_000);

// The message box grows with what you type or paste, up to about six lines, then scrolls.
(function growInput() {
  const t = $("msg-input");
  const grow = () => { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 140) + "px"; t.style.overflowY = t.scrollHeight > 140 ? "auto" : "hidden"; };
  t.addEventListener("input", grow);
  $("composer").addEventListener("submit", () => setTimeout(grow, 0));
  // Sends and quotes clear the box from code, which fires no input event: catch those too.
  const d = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
  Object.defineProperty(t, "value", { get() { return d.get.call(this); }, set(v) { d.set.call(this, v); requestAnimationFrame(grow); } });
})();

// ---- Install as an app: Chrome, Edge and Android offer it; on iPhone we show how ----
if ("serviceWorker" in navigator && location.protocol === "https:" || location.hostname === "localhost") navigator.serviceWorker?.register("/sw.js").catch(() => {});
let installEvt = null;
const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const installSnoozed = () => Date.now() - Number(localStorage.getItem("maces.installNo") || 0) < 14 * 86400e3;
function installCard() {
  if (installed() || installSnoozed() || document.querySelector(".inst") || !S.me) return;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);
  if (!installEvt && !ios) return;
  const close = (snooze) => { if (snooze) localStorage.setItem("maces.installNo", String(Date.now())); card.classList.add("out"); setTimeout(() => card.remove(), 220); };
  const card = el("aside", { class: "inst", role: "dialog", "aria-label": "Install Maces" },
    el("img", { class: "inst-ic", src: "/assets/img/icon-192.png", alt: "" }),
    el("span", { class: "inst-t" }, el("b", { text: "Install Maces" }),
      el("small", {}, ...(ios ? ["Tap ", icon("share", 13), " Share, then Add to Home Screen."] : ["Opens in its own window, like an app."]))),
    ios ? "" : el("button", { type: "button", class: "btn primary small", text: "Install", onclick: async () => {
      const ev = installEvt; installEvt = null; if (!ev) return close(false);
      ev.prompt(); const r = await ev.userChoice.catch(() => null); close(r?.outcome !== "accepted");
    } }),
    el("button", { type: "button", class: "icon-btn inst-x", "aria-label": "Not now", onclick: () => close(true) }, icon("x", 18)));
  document.body.append(card);
}
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; setTimeout(installCard, 4000); });
addEventListener("appinstalled", () => { installEvt = null; document.querySelector(".inst")?.remove(); toast("Maces is installed. Open it from your home screen or apps."); });
setTimeout(installCard, 6000);
