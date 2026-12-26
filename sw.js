// Service worker ligero de Valor local.
// - Shell estático (HTML/CSS/JS/íconos): red primero, caché como respaldo
//   offline o si el servidor responde 5xx.
// - /api/* y APIs externas (DolarApi, BCV Today, Binance): nunca se cachean
//   aquí, para no servir cotizaciones viejas; el caché de 60 s vive en el CDN.
const CACHE_NAME = "valor-local-shell-v3";
const INDEX_KEY = "./index.html";
const SHELL = [INDEX_KEY, "./styles.css", "./app.js", "./favicon.svg", "./manifest.json", "./icon-192.png", "./icon-512.png"];
const scopePath = new URL(self.registration.scope).pathname;

// Clave de caché estable: sin query string y con "/" e "/index.html" juntos.
function cacheKeyFor(request) {
  const url = new URL(request.url);
  let path = url.pathname;
  if (request.mode === "navigate" || path === scopePath || path === `${scopePath}index.html`) {
    path = `${scopePath}index.html`;
  }
  return new URL(path, self.location.origin).href;
}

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
  if (url.origin !== self.location.origin || url.pathname.startsWith(`${scopePath}api/`)) return;

  const key = cacheKeyFor(request);
  const fromCache = () => caches.match(key);

  event.respondWith(
    fetch(request)
      .then(async (response) => {
        // Solo respuestas completas y correctas (nunca 206, 3xx opacos ni 5xx).
        if (response.status === 200 && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE_NAME)
            .then((cache) => cache.put(key, copy))
            .catch(() => {});
          return response;
        }
        if (response.status >= 500) return (await fromCache()) || response;
        return response;
      })
      .catch(async () => (await fromCache()) || Response.error()),
  );
});
