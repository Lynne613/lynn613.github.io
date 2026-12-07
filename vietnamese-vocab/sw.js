// Offline copy of this page. The list of files and their SHA-256 is precache.json; VERSION changes with it
// (web/build_manifest.py writes both), so a new version is noticed. A file with the wrong hash cancels the update.
// Only caches named p036-* are touched. A waiting version takes over only when the page asks (the learner taps "更新").
const VERSION = '4291eb237443';
const CACHE = `p036-${VERSION}`;

async function sha256(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const list = await (await fetch('precache.json', { cache: 'reload' })).json();
    if (list.version !== VERSION) throw new Error('precache.json does not match sw.js');
    const cache = await caches.open(CACHE);
    for (const { url, sha256: want } of list.files) {
      const res = await fetch(url, { cache: 'reload' });
      if (!res.ok) throw new Error(`${url}: ${res.status}`);
      const body = await res.clone().arrayBuffer();
      if (await sha256(body) !== want) throw new Error(`${url}: hash`);
      await cache.put(url, res);
    }
  })().catch(async e => { await caches.delete(CACHE); throw e; }));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('p036-') && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => { if (event.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(new URL('./', location).pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const path = req.mode === 'navigate' && (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')) ? './' : url.pathname;
    const hit = await cache.match(new URL(path, location).href, { ignoreSearch: true });
    if (hit) return hit;
    try { return await fetch(req); } catch {
      const offline = req.mode === 'navigate' ? await cache.match(new URL('./', location).href) : null;
      return offline ?? Response.error();
    }
  })());
});
