// Offline support: app files, libraries and map tiles you've viewed (or saved) work without signal.
const SHELL = 'cm-shell-v24', LIBS = 'cm-libs-v1', TILES = 'cm-tiles-v1';
const FILES = ['./', 'index.html', 'help.html', 'styles.css', 'app.js', 'store.js', 'config.js', 'manifest.webmanifest', 'icon.svg'];
const TILE_HOSTS = ['server.arcgisonline.com', 'tile.openstreetmap.org'];
const LIB_HOSTS = ['cdnjs.cloudflare.com', 'unpkg.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

async function cacheFirst(req, name) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') (await caches.open(name)).put(req, res.clone());
  return res;
}
async function networkFirst(req) {
  try {
    const res = await fetch(req.mode === 'navigate' ? req.url : req, { cache: 'no-cache' });  // always ask for the newest, or phones can mix old and new files
    if (res.ok) (await caches.open(SHELL)).put(req, res.clone());
    return res;
  } catch {
    return (await caches.match(req, { ignoreSearch: true })) || Response.error();
  }
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (TILE_HOSTS.some(h => u.hostname.endsWith(h))) e.respondWith(cacheFirst(req, TILES));
  else if (LIB_HOSTS.includes(u.hostname)) e.respondWith(cacheFirst(req, LIBS));
  else if (u.origin === location.origin) e.respondWith(networkFirst(req));
  // everything else (the database) goes straight to the network
});
