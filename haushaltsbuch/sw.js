/* Offline-Betrieb. VERSION und APP_FILES schreibt `npm run release` – nicht von Hand ändern. */
const VERSION = '18e29bf0f3b2';
const APP_FILES = ["./css/app.css","./icon-180.png","./icon-192.png","./icon-512.png","./index.html","./js/core/actions.js","./js/core/backup.js","./js/core/calc.js","./js/core/dates.js","./js/core/insights.js","./js/core/migrate.js","./js/core/model.js","./js/core/money.js","./js/core/quick.js","./js/main.js","./js/ocr.js","./js/store.js","./js/ui/analysis.js","./js/ui/bookings.js","./js/ui/charts.js","./js/ui/common.js","./js/ui/ctx.js","./js/ui/data.js","./js/ui/dom.js","./js/ui/entry.js","./js/ui/flow.js","./js/ui/form.js","./js/ui/icons.js","./js/ui/more.js","./js/ui/offline.js","./js/ui/onboarding.js","./js/ui/overview.js","./js/ui/plan.js","./js/ui/recurring.js","./js/ui/sheet.js","./manifest.webmanifest"];

const APP_CACHE = `haushaltsbuch-app-${VERSION}`;
const OCR_CACHE = 'haushaltsbuch-ocr-tesseract-5.1.1';
const scopeUrl = new URL(self.registration.scope);

self.addEventListener('install', (event) => {
  // cache: 'reload' umgeht den Browser-Cache, sonst könnten alte und neue Dateien gemischt werden.
  const requests = APP_FILES.map((file) => new Request(file, { cache: 'reload' }));
  event.waitUntil(caches.open(APP_CACHE).then((cache) => cache.addAll(requests)));
});

self.addEventListener('activate', (event) => {
  // Nur eigene Caches löschen: andere Projekte unter derselben github.io-Adresse teilen sich den Speicher.
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      const ours = name.startsWith('haushaltsbuch-') || name.startsWith('assistent-');
      if (ours && name !== APP_CACHE && name !== OCR_CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== scopeUrl.origin || !url.pathname.startsWith(scopeUrl.pathname)) return;
  if (request.mode === 'navigate') event.respondWith(cacheFirst(APP_CACHE, './index.html', request));
  else if (url.pathname.includes('/vendor/')) event.respondWith(cacheAndKeep(request));
  else event.respondWith(cacheFirst(APP_CACHE, request, request));
});

async function cacheFirst(cacheName, key, request) {
  const cache = await caches.open(cacheName);
  return (await cache.match(key, { ignoreSearch: true })) || fetch(request);
}

async function cacheAndKeep(request) {
  const cache = await caches.open(OCR_CACHE);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}
