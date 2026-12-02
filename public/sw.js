/* MacroKitchen service worker: offline app shell.
 * - Page navigations: network-first (3s timeout) → cached copy → cached /today shell
 * - /_next/static (content-hashed): cache-first
 * - Same-origin icons/images: stale-while-revalidate
 * - Supabase and other cross-origin calls, /api/*, non-GET: never touched (data sync is handled in-app)
 */
const VERSION = "v11";
const SHELL = `mk-shell-${VERSION}`;
const STATIC = `mk-static-${VERSION}`;
const RUNTIME = `mk-runtime-${VERSION}`;

const ROUTES = ["/today", "/plan", "/recipes", "/foods", "/pantry", "/grocery", "/chat", "/progress", "/settings", "/more", "/login", "/"];
const ASSETS = ["/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/apple-icon.png", "/icon.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) =>
      // Individually, so one failing route doesn't abort the whole install
      Promise.allSettled([...ROUTES, ...ASSETS].map((url) => cache.add(new Request(url, { cache: "reload" })))),
    ),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL, STATIC, RUNTIME]);
      for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

async function networkFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const response = await Promise.race([fetch(request), timeout(3000)]);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached = (await cache.match(request, { ignoreVary: true })) || (await caches.match(request, { ignoreVary: true }));
    if (cached) return cached;
    if (fallbackUrl) {
      const shell = await caches.match(fallbackUrl);
      if (shell) return shell;
    }
    return new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) (await caches.open(STATIC)).put(request, response.clone());
  return response;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(RUNTIME);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached || network;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, SHELL, "/today"));
    return;
  }
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (request.headers.get("RSC") === "1" || url.searchParams.has("_rsc")) {
    event.respondWith(networkFirst(request, RUNTIME));
    return;
  }
  if (/\.(png|jpg|jpeg|webp|svg|ico|webmanifest|woff2?|wasm)$/.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
