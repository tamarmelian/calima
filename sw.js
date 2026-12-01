// Calima: guarda la app para que abra aunque el pod esté apagado (la galería vive en el dispositivo).
const CACHE = 'calima-web-3.77.0';
const SHELL = ['./', './app.css', './app.js', './data.js', './core.js', './runpod.js', './comic.js', './video.js', './voces.js', './cerebro.js', './historias.js', './visual.js', './asistente.js', './vigia.js', './manifest.webmanifest',
  './mona-sans.woff2', './icon-192.png', './icon-512.png', './marca.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const scope = new URL(self.registration.scope).pathname;
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await Promise.race([fetch(e.request), new Promise((_, no) => setTimeout(() => no(new Error('lento')), 5000))]);
      if (!res.ok) throw new Error('fallo');
      cache.put(e.request, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
