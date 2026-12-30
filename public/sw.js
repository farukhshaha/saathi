/* Saathi Service Worker — Cache-first app shell with background update notification */
const CACHE_NAME = "saathi-shell-v12";
const PRECACHE_URLS = ["/", "/index.html", "/manifest.webmanifest", "/icons/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("saathi-") && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // Never cache live API responses, ephemeral auth tokens, or cross-origin streams
  if (url.pathname.startsWith("/api/") || url.origin !== self.location.origin) {
    return;
  }

  // Navigations: cache-first for instant launch on slow/offline networks
  if (req.mode === "navigate") {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match("/");
        const cachedTextPromise = cached ? cached.clone().text() : Promise.resolve(null);

        const refreshPromise = fetch(req)
          .then(async (fresh) => {
            if (fresh && fresh.ok) {
              const freshText = await fresh.clone().text();
              const prevText = await cachedTextPromise;
              await cache.put("/", fresh.clone());
              if (prevText && prevText !== freshText) {
                const clients = await self.clients.matchAll({ type: "window" });
                clients.forEach((c) => c.postMessage({ type: "SAATHI_UPDATE_READY" }));
              }
            }
            return fresh;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(refreshPromise);
          return cached;
        }
        const net = await refreshPromise;
        return net || new Response("Offline — Saathi shell not cached yet.", { status: 503 });
      })
    );
    return;
  }

  // Static built assets: cache-first + store on first fetch
  event.respondWith(
    caches.match(req).then(
      (cached) =>
        cached ||
        fetch(req)
          .then((res) => {
            if (res && res.ok && res.type === "basic") {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
            }
            return res;
          })
          .catch(() => cached || new Response("", { status: 504 }))
    )
  );
});
