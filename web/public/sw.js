// App shell only. Recipes, photos and every /api call always go to the network: the app stays online-only.
const CACHE = 'shell-v2';
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.add('/')).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/mcp')) return;
  if (e.request.mode === 'navigate') {
    // network first, so a new deploy shows at once; the cached shell only covers a flaky connection
    e.respondWith(fetch(e.request).catch(() => caches.match('/')));
    return;
  }
  const fromNet = () => fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  });
  // /assets/ names carry a hash, so a cached copy is never stale; other files (icons, manifest) only fall back to the cache offline
  e.respondWith(u.pathname.startsWith('/assets/')
    ? caches.match(e.request).then((hit) => hit || fromNet())
    : fromNet().catch(() => caches.match(e.request)));
});
