const CACHE = "coral-shell-v3";
const SHELL = ["/", "/coral-icon.png", "/coral-logo-horizontal.png", "/favicon.svg"];
// Dev servers serve un-hashed asset URLs, so caching there only ever returns stale CSS/JS.
const IS_DEV_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|.+\.local)$/.test(self.location.hostname);

self.addEventListener("install", (event) => {
  if (IS_DEV_HOST) { self.skipWaiting(); return; }
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  // Drop every older cache; on a dev host drop them all and unregister this worker.
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => IS_DEV_HOST || key !== CACHE).map((key) => caches.delete(key))))
      .then(() => (IS_DEV_HOST ? self.registration.unregister() : self.clients.claim()))
  );
});

self.addEventListener("fetch", (event) => {
  if (IS_DEV_HOST) return;
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Clone before handing the response to the page; the page consumes the original body.
          if (response.ok) { const copy = response.clone(); caches.open(CACHE).then((cache) => cache.put("/", copy)); }
          return response;
        })
        .catch(() => caches.match("/"))
    );
    return;
  }
  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok) { const copy = response.clone(); caches.open(CACHE).then((cache) => cache.put(request, copy)); }
      return response;
    }))
  );
});
