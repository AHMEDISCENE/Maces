// Maces service worker: makes the site installable and opens it fast.
// It never stores /api answers, so prices, chats and wallets always come fresh from the server.
// app.js and app.css carry a content stamp (?v=), so a saved copy is always the right one for its page;
// a new deploy changes the stamp, which installs a new worker and clears the old copies.
const SHELL = "maces-%JS%-%CSS%";
const FILES = ["/", "/assets/app.css?v=%CSS%", "/assets/app.js?v=%JS%", "/assets/fonts/inter.woff2", "/assets/img/icon-192.png"];
const WAIT_MS = 2500;
self.addEventListener("install", (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
const save = (req, res) => { if (res.ok && res.type === "basic") { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(req, copy)); } return res; };
self.addEventListener("fetch", (e) => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return;
  if (req.mode === "navigate") {
    // The page: fresh from the network, but if that takes over 2.5 seconds, open the saved copy and update it behind.
    const net = fetch(req).then((res) => save(req, res));
    e.waitUntil(net.catch(() => {}));
    e.respondWith(new Promise((done) => {
      let settled = false;
      const fallback = () => caches.match(req).then((hit) => hit || caches.match("/")).then((hit) => { if (hit && !settled) { settled = true; done(hit); } return hit; });
      const t = setTimeout(fallback, WAIT_MS);
      net.then((res) => { clearTimeout(t); if (!settled) { settled = true; done(res); } })
        .catch(() => { clearTimeout(t); fallback().then((hit) => { if (!hit && !settled) { settled = true; done(Response.error()); } }); });
    }));
    return;
  }
  // Scripts, styles, fonts, pictures: the saved copy first, the network only when it isn't saved yet.
  if (url.pathname.startsWith("/assets/")) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => save(req, res))));
  }
});
