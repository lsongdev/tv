const release = __TV_RELEASE__;
const shell = __TV_SHELL__;
const scope = new URL(self.registration.scope);
const prefix = 'tv-shell:' + scope.pathname + ':';
const name = prefix + release;
const local = path => new URL(path, scope).href;
const allowedExternal = url => url.origin === 'https://cdn.jsdelivr.net' && /^\/npm\/(preact@10\.29\.8|hls\.js@1\.6\.17)(\/|$)/.test(url.pathname)
  || url.origin === 'https://lsong.org' && url.pathname.startsWith('/scripts/dom/');
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name);
    // Never cache a different deployment under the expected release key.
    const response = await fetch(local('index.html'), { cache: 'reload' });
    if (!response.ok || !(await response.clone().text()).includes('name="tv-release" content="' + release + '"')) throw new Error('Release mismatch');
    await cache.addAll(shell.filter(path => path !== 'index.html').map(path => new Request(local(path), { cache: 'reload' })));
    await cache.put(local('index.html'), response);
    // Third-party modules are optional: install must not depend on them.
    await Promise.allSettled([
      'https://cdn.jsdelivr.net/npm/preact@10.29.8/+esm',
      'https://cdn.jsdelivr.net/npm/preact@10.29.8/hooks/+esm',
      'https://cdn.jsdelivr.net/npm/hls.js@1.6.17/dist/hls.min.js',
      'https://lsong.org/scripts/dom/dialog.js',
    ].map(url => cache.add(new Request(url, { mode: 'cors' }))));
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(prefix) && key !== name) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const inScope = url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
  if (request.mode === 'navigate' && inScope && (url.pathname === scope.pathname || url.pathname === new URL('index.html', scope).pathname)) {
    event.respondWith(fetch(request).catch(async () => (await caches.open(name)).match(local('index.html'))));
    return;
  }
  const staticAsset = inScope && (url.pathname.startsWith(new URL('releases/' + release + '/', scope).pathname) || shell.some(path => path !== 'index.html' && local(path) === url.href));
  if (!staticAsset && !allowedExternal(url)) return;
  if (request.destination === 'video' || request.destination === 'audio' || request.headers.has('Range')) return;
  event.respondWith((async () => {
    const cache = await caches.open(name);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.type !== 'opaque') await cache.put(request, response.clone()).catch(() => {});
    return response;
  })());
});
