// Version du cache
const CACHE = 'ndg-ar-v1';
const CORE = [
  '/', '/index.html', '/styles.css', '/app.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(CORE);
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    self.clients.claim();
  })());
});

// Network-first pour l'API Wikipedia, cache-first pour le reste
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);

  if (url.hostname.includes('wikipedia.org')) {
    e.respondWith((async () => {
      try{
        const fresh = await fetch(e.request);
        const cache = await caches.open(CACHE);
        cache.put(e.request, fresh.clone());
        return fresh;
      }catch{
        const cached = await caches.match(e.request);
        return cached || new Response('{"extract":""}', { headers:{'Content-Type':'application/json'} });
      }
    })());
    return;
  }

  // cache-first générique
  e.respondWith((async () => {
    const cached = await caches.match(e.request);
    if (cached) return cached;
    try{
      const fresh = await fetch(e.request);
      const cache = await caches.open(CACHE);
      cache.put(e.request, fresh.clone());
      return fresh;
    }catch{
      // Fallback minimal
      if (e.request.mode === 'navigate') return caches.match('/index.html');
      return new Response('', { status: 200 });
    }
  })());
});