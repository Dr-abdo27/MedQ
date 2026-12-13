// App shell cache. Network first, so a deployed fix reaches users immediately;
// the cached copy only answers when the network is gone.

const CACHE_NAME = "medq-shell-20261213q";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./auth.css",
  "./js/config.js",
  "./js/core.js",
  "./js/perf.js",
  "./js/cache.js",
  "./js/ui.js",
  "./js/auth-gate.js",
  "./js/auth-page.js",
  "./js/catalog.js",
  "./js/practice.js",
  "./js/exams.js",
  "./js/review.js",
  "./js/profile.js",
  "./js/admin.js",
  "./js/boot.js",
  "./js/answer-key-reader.js",
  "./js/qnav.js",
  "./js/reset-password.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-16.png",
  "./icons/favicon-32.png",
  "./icons/favicon.svg",
  "./reset-password.html",
  "./auth.html",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  // Never cache API, auth, storage or edge-function responses.
  if (
    url.pathname.includes("/rest/v1/") ||
    url.pathname.includes("/auth/v1/") ||
    url.pathname.includes("/storage/v1/") ||
    url.pathname.includes("/functions/v1/")
  )
    return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === "navigate") {
          const fallback = await caches.match("./index.html");
          if (fallback) return fallback;
        }
        return Response.error();
      }),
  );
});
