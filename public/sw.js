// Pable's service worker. It keeps nothing stale: pages and data always come from the network (today's history
// changes every day). It only remembers the app's front door, so opening Pable with no connection shows a
// friendly note instead of the phone's error page. Android needs a service worker to treat Pable as an app.
const SHELL = 'pable-shell-v1';
const OFFLINE = '/offline.html';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll([OFFLINE, '/icons/icon-192.png'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;              // everything except page loads goes straight to the network
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});
