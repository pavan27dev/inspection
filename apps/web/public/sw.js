/*
 * Keeps the app itself (pages, scripts, styles, fonts) available without a connection.
 * It never stores or answers API requests: inspection data offline is handled by the app,
 * which knows whose data it is and clears it at sign-out.
 */
const CACHE = 'home-inspection-shell-v1';
const SHELL = ['/', '/favicon.svg', '/manifest.webmanifest'];
// Some servers add "Vary: Origin" to static files. The files are the same for everyone, so it is ignored.
const MATCH = { ignoreVary: true };

/** Saves any of these addresses that are not saved yet. One that fails is skipped, not fatal. */
async function saveAll(urls) {
  const cache = await caches.open(CACHE);
  await Promise.all(
    urls.map(async (url) => {
      if (await cache.match(url, MATCH)) return;
      await cache.add(url).catch(() => undefined);
    }),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      await saveAll(SHELL);
      // The page that installs this worker loaded its scripts and styles before the worker
      // existed, so they are read out of the page and saved here.
      const page = await fetch('/').then((response) => response.text()).catch(() => '');
      await saveAll([...page.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]));
      await self.skipWaiting();
    })(),
  );
});

// The page also reports what it has loaded so far: fonts and the screens opened before this worker took over.
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'SAVE_URLS' || !Array.isArray(event.data.urls)) return;
  const own = event.data.urls.filter((url) => {
    const parsed = new URL(url, self.location.origin);
    return parsed.origin === self.location.origin && !parsed.pathname.startsWith('/api/');
  });
  event.waitUntil(saveAll(own));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Pages: the network first, so a new release is picked up at once; the saved page when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) void caches.open(CACHE).then((cache) => cache.put('/', response.clone()));
          return response;
        })
        .catch(() => caches.match('/', MATCH).then((saved) => saved ?? Response.error())),
    );
    return;
  }

  // Scripts, styles, fonts and icons carry a fingerprint in their name and never change: saved copy first.
  event.respondWith(
    caches.match(request, MATCH).then(
      (saved) =>
        saved ??
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});
