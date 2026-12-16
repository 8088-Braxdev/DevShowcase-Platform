// sw.js — DevShowcase offline cache.
// Page navigations are network-first so fresh HTML wins when online.
// Static same-origin assets are stale-while-revalidate.
// Supabase, /api/, and cross-origin requests are never cached.

const CACHE_VERSION = "ds-v2";
const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Offline — DevShowcase</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0e;color:#f2f2f5;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px}
h1{font-size:1.3rem;margin:0 0 10px}
p{margin:0 0 18px;color:#a6a6b2;line-height:1.5}
a{display:inline-block;padding:10px 18px;border-radius:100px;background:#e0362b;color:#fff;text-decoration:none;font-weight:600}
</style>
</head>
<body>
<div>
<h1>You are offline</h1>
<p>Check your connection and try again.</p>
<a href="/">Reload</a>
</div>
</body>
</html>`;

const PRECACHE = [
  "/",
  "/index.html",
  "/devshowcase-gallery.html",
  "/devshowcase-developers.html",
  "/devshowcase-dashboard.html",
  "/devshowcase-profile-template.html",
  "/devshowcase-help.html",
  "/devshowcase-legal.html",
  "/404.html",
  "/manifest.webmanifest",
  "/assets/css/fonts.css",
  "/assets/css/icons.css",
  "/assets/css/theme.css",
  "/assets/js/error-monitor.js",
  "/assets/js/pwa.js",
  "/vendor/supabase-2.120.1.min.js",
  "/assets/fonts/fa-brands-400.woff2",
  "/assets/fonts/fa-regular-400.woff2",
  "/assets/fonts/fa-solid-900.woff2",
  "/assets/fonts/jetbrains-mono-400-500.woff2",
  "/assets/fonts/satoshi-300.woff2",
  "/assets/fonts/satoshi-400.woff2",
  "/assets/fonts/satoshi-500.woff2",
  "/assets/fonts/satoshi-700.woff2",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/favicon.png",
  "/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => Promise.allSettled(PRECACHE.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isCacheable(response) {
  return !!response && response.ok && response.type === "basic";
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    const response = await fetch(request);
    if (isCacheable(response)) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached =
      (await cache.match(request, { ignoreSearch: true })) ||
      (await cache.match(new URL(request.url).pathname));
    if (cached) return cached;
    return new Response(OFFLINE_HTML, {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }
}

function staleWhileRevalidate(event, request) {
  const cachePromise = caches.open(CACHE_VERSION);
  const network = fetch(request)
    .then((response) => {
      if (isCacheable(response)) {
        cachePromise
          .then((cache) => cache.put(request, response.clone()))
          .catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  return cachePromise.then(async (cache) => {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) {
      event.waitUntil(network);
      return cached;
    }
    const fresh = await network;
    return fresh || Response.error();
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }

  event.respondWith(staleWhileRevalidate(event, request));
});
