// The reading app that was at /read kept itself for reading offline, with a service worker at
// this address. A browser that still has it asks here for a newer one and gets this, which
// ends it: what it kept of the app is deleted, itself unregistered, and a page of the app
// still open goes on to the site. The library a reader had there (IndexedDB, localStorage) is
// left alone.
const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));

sw.addEventListener('install', () => void sw.skipWaiting());
sw.addEventListener('activate', e => {
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (/^(app|files)-/.test(k)) await caches.delete(k);
      await sw.clients.claim();
      await sw.registration.unregister();
      for (const c of await sw.clients.matchAll({ type: 'window' }))
        if (new URL(c.url).pathname === '/read') await c.navigate('/').catch(() => null);
    })(),
  );
});
