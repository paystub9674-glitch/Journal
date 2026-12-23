// 인터넷이 없어도 앱이 열리도록 화면 파일을 보관한다. 드롭박스 요청은 건드리지 않는다.
const CACHE = 'rememo-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(e.request);
      // 이름에 해시가 붙은 파일은 내용이 바뀌지 않는다
      if (hit && url.pathname.includes('/assets/')) return hit;
      try {
        const res = await fetch(e.request);
        if (res.ok) await cache.put(e.request, res.clone());
        return res;
      } catch (err) {
        const page = hit ?? (e.request.mode === 'navigate' ? await cache.match('./') : undefined);
        if (page) return page;
        throw err;
      }
    })()
  );
});
