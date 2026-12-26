// Makes the app open without a signal. Your trips are not stored here.
const CACHE = 'triptally-1';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'reader.js', 'tesseract.min.js', 'overpass.woff2', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png'];
const HEAVY = ['worker.min.js', 'tesseract-core-simd-lstm.wasm.js', 'eng.traineddata.gz'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('triptally-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', e => {
  if (e.data === 'warm') e.waitUntil(caches.open(CACHE).then(async c => { for (const u of HEAVY) if (!(await c.match(u))) await c.add(u).catch(() => {}); }));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method === 'POST' && u.origin === location.origin && u.pathname.endsWith('/share')) {
    // Android's Share menu posts the pictures here; hand them to the app
    e.respondWith((async () => {
      try {
        const files = (await e.request.formData()).getAll('shots'), c = await caches.open('shared-triptally');
        await Promise.all(files.map((f, i) => c.put('shared-' + Date.now() + '-' + i, new Response(f, { headers: { 'content-type': f.type || 'image/png', 'x-name': encodeURIComponent(f.name || ''), 'x-time': String(f.lastModified || Date.now()) } }))));
      } catch (err) { /* the app opens either way */ }
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit && HEAVY.some(h => u.pathname.endsWith(h))) return hit;
    // show the saved copy now, fetch the newer one for next time
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net.catch(() => e.request.mode === 'navigate' ? c.match('./') : Response.error());
  }));
});
