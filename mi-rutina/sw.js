const cacheName = 'mi-rutina-v9';
const files = ['./', './index.html', './app.js', './dia-1.js', './imagenes.js', './style.css', './manifest.webmanifest', './nico-icon-192.png', './nico-icon-512.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('mi-rutina-') && key !== cacheName).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !files.some(file => new URL(file, self.location).href === event.request.url)) return;
  event.respondWith(caches.open(cacheName).then(cache => cache.match(event.request)).then(hit => hit || fetch(event.request)));
});
