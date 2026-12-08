// Maces service worker: makes the site installable and opens the app shell when offline.
// It never stores /api answers, so prices, chats and wallets always come fresh from the server.
const SHELL = "maces-shell-v1";
const FILES = ["/", "/assets/app.css", "/assets/app.js", "/assets/fonts/inter.woff2", "/assets/img/icon-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  // Network first, so a new deploy shows straight away; the saved copy is only for when offline.
  e.respondWith(fetch(req).then((res) => {
    if (res.ok && FILES.includes(url.pathname)) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then((hit) => hit || (req.mode === "navigate" ? caches.match("/") : Response.error()))));
});
