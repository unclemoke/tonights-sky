// Tonight's Sky offline: on install, keep a copy of the whole site (precache.json lists it; the sky-darkness tiles come from
// dark/manifest.json; about 11 MB) so it works with no signal. Online, pages and code come fresh from the network (the copy is refreshed as
// they go by), falling back to the copy when the network fails or takes over 4 s; the darkness tiles come from the
// copy first (they hardly ever change). Weather, Kp etc. come from other sites, not through here: online.js keeps
// their last answers itself. Nothing is sent anywhere.
const CACHE = "tonights-sky-1";
const SLOW_MS = 4000;

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const list = await (await fetch("precache.json", { cache: "no-cache" })).json();
    try {                                                 // + every sky-darkness tile that is a file ("f"; the rest are uniform)
      const man = await (await fetch("dark/manifest.json", { cache: "no-cache" })).json();
      for (const src of man.sources || []) {
        for (const [key, kind] of Object.entries(src.tiles || {})) if (kind === "f") list.push(`dark/${src.id}/${key}.png`);
      }
    } catch { /* no darkness map offline, then */ }
    for (let i = 0; i < list.length; i += 32) {        // a few at a time, and one missing file doesn't stop the rest
      await Promise.all(list.slice(i, i + 32).map((u) => fetch(u, { cache: "no-cache" })
        .then((r) => (r.ok ? c.put(u, r) : null)).catch(() => null)));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

const fromCache = async (req) => {
  const c = await caches.open(CACHE);
  return (await c.match(req, { ignoreSearch: true })) || (req.mode === "navigate" ? c.match("./") : undefined);
};

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || /\/api\/(where|ics)$/.test(url.pathname)) return;
  if (/\/download\//.test(url.pathname)) return;         // the Android app's download and version: straight from the site, never kept
  if (/\/dark\/[^/]+\/.+/.test(url.pathname)) {          // darkness tiles: copy first
    e.respondWith((async () => (await fromCache(req)) || fetch(req).then(async (r) => {
      if (r.ok) (await caches.open(CACHE)).put(req, r.clone());
      return r;
    }))());
    return;
  }
  e.respondWith((async () => {                            // everything else: network first, the copy if it fails or dawdles
    const net = fetch(req).then(async (r) => {
      if (r.ok) (await caches.open(CACHE)).put(url.pathname.endsWith("/") ? "./" : req, r.clone());
      return r;
    });
    const slow = new Promise((res) => setTimeout(res, SLOW_MS));
    const first = await Promise.race([net.catch(() => null), slow.then(() => null)]);
    if (first) return first;
    const cached = await fromCache(req);
    if (cached) return cached;
    return net;                                           // nothing kept: keep waiting for the network (or its error)
  })());
});
