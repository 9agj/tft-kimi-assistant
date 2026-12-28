// Browser shell only. Business bytes are exclusively read by the snapshot verifier.
self.addEventListener('install', (event) =>
  event.waitUntil(caches.open(version).then((cache) => cache.addAll(shell))),
)
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  const scope = self.registration.scope
  const key = (url.origin + url.pathname).slice(scope.length) || 'index.html'
  if (event.request.method === 'GET' && url.href.startsWith(scope) && shell.includes(key)) {
    event.respondWith(
      caches.open(version).then(async (cache) => (await cache.match(key)) || fetch(event.request)),
    )
  }
})
