// Service worker ligero de Valor local.
// - Shell estático (HTML/CSS/JS/íconos): red primero, caché como respaldo offline.
// - /api/* y APIs externas (DolarApi, BCV Today, Binance): nunca se cachean aquí,
//   para no servir cotizaciones viejas; el caché de 60 s vive en el CDN.
const CACHE_NAME = "valor-local-shell-v2";
const SHELL = ["./", "index.html", "styles.css", "app.js", "favicon.svg", "manifest.json"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Solo el shell propio; lo externo y la API pasan directo a la red.
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (request.mode === "navigate") return caches.match("index.html");
        return Response.error();
      }),
  );
});
