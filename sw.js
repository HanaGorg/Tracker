// sw.js — the "service worker".
// It's a small script the browser keeps running in the background for this app.
// Its only job here: keep a copy of the app's files on the device,
// so the app still opens when there's no internet.

// Change this name (v1 -> v2 ...) whenever you want to force a fresh copy.
const CACHE_NAME = "todo-cache-v1";

// The files that make up the app.
const FILES = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png"
];

// "install" happens once, the first time the browser sees this service worker.
// We download all the files into the cache (a storage box just for files).
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(FILES)));
  self.skipWaiting(); // start working right away, don't wait for old tabs to close
});

// "activate": delete caches with old names, so old versions don't pile up.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n)))
    )
  );
  self.clients.claim();
});

// "fetch" happens every time the app asks for a file.
// Strategy "network first": try the internet first (so you always get your latest edits),
// and if that fails (offline), use the saved copy.
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        // Got a fresh file: also update the saved copy for next time.
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request)) // offline: use the saved copy
  );
});
