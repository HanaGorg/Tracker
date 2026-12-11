// sw.js — the "service worker".
// It's a small script the browser keeps running in the background for this app.
// Its only job here: keep a copy of the app's files on the device,
// so the app still opens when there's no internet.

// Change this name (v1 -> v2 ...) whenever you want to force a fresh copy.
const CACHE_NAME = "todo-cache-v13";

// The files that make up the app.
const FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./common.js",
  "./db.js",
  "./tasks.js",
  "./lists.js",
  "./films.js",
  "./series.js",
  "./anime.js",
  "./games.js",
  "./app.js",
  "./manifest.json",
  "./tmdb-logo.svg",
  "./icon-192.png",
  "./icon-512.png",
  "./apple-touch-icon.png"
];

// "install" happens once, the first time the browser sees this service worker.
// We download all the files into the cache (a storage box just for files).
// `cache: "reload"` = always download from GitHub, never reuse the browser's short-term
// memory of a file. Otherwise a new index.html could get mixed with an old app.js.
self.addEventListener("install", (event) => {
  const requests = FILES.map((file) => new Request(file, { cache: "reload" }));
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(requests)));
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
// Strategy "saved copy first, refresh quietly":
//  - If we have a saved copy, show it instantly (fast even on bad mobile signal).
//  - At the same time, download a fresh copy and save it for NEXT time.
//  So after you publish an edit, it shows up on the second launch, not the first.
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  // Only the app's own files. Requests to other sites (TMDB, AniList, posters…)
  // go straight to the internet, so their data is never served stale from here.
  if (new URL(event.request.url).origin !== self.location.origin) return;

  // `cache: "no-cache"` = ask GitHub whether the file changed (a tiny check), instead of
  // trusting the browser's short-term memory, so the saved copy is truly up to date.
  const fresh = caches.open(CACHE_NAME).then((cache) =>
    fetch(event.request.url, { cache: "no-cache" })
      .then((response) => {
        // Only save good responses, never error pages like "404 Not Found".
        if (response.ok) cache.put(event.request, response.clone());
        return response;
      })
  );

  // Keep the worker alive until the quiet refresh finishes.
  event.waitUntil(fresh.catch(() => {}));

  event.respondWith(
    caches.match(event.request).then((cached) =>
      // Saved copy if we have one; otherwise wait for the internet.
      cached || fresh.catch(() => Response.error())
    )
  );
});
