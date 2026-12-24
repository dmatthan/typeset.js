// Removes the service worker of the site's former reading app, which was at /read. A browser that
// has that worker checks this address for a newer version and installs this one. It deletes the
// app's caches, unregisters itself, and sends open pages of the app to the home page. The app's
// data in IndexedDB and localStorage stays.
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
