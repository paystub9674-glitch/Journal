// 인터넷이 없어도 앱이 열리도록 화면 파일을 보관한다. 드롭박스 요청은 건드리지 않는다.
// 아래 두 값은 빌드할 때 채운다(vite.config.ts). 파일이 바뀌면 이름도 바뀌어 새로 설치된다.
const CACHE = 'journal-__VERSION__';
const FILES = __FILES__;
self.addEventListener('install', (e) => {
  // 드롭박스로 보내는 것(POST)은 여기를 거치지 않고 바로 나가게 한다. 아래의 fetch에서 돌려보내기만 해도 그 대답을 기다리는 동안
  // 창이 먼저 닫히면, 창을 닫으면서 보낸 메모가 나가지 못하고 사라진다. 이 기능이 없는 브라우저는 전처럼 거친다.
  e.addRoutes?.({ condition: { requestMethod: 'POST' }, source: 'network' }).catch(() => {});
  e.waitUntil(
    (async () => {
      const c = await caches.open(CACHE);
      // 바뀌지 않은 파일은 앞 버전이 보관한 것을 옮겨 쓴다
      await Promise.all(
        FILES.map(async (f) => {
          const had = await caches.match(f);
          await (had ? c.put(f, had) : c.add(f));
        })
      );
      await c.add(new Request('./', { cache: 'reload' }));
      await self.skipWaiting();
    })()
  );
});
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k !== CACHE && /^(journal|rememo)-/.test(k)) await caches.delete(k);
      await self.clients.claim();
    })()
  )
);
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
        // 로그인하고 돌아온 주소에는 코드가 붙어 있으므로 보관하지 않는다
        if (res.ok && !url.search) await cache.put(e.request, res.clone());
        return res;
      } catch (err) {
        const page = hit ?? (e.request.mode === 'navigate' ? await cache.match('./') : undefined);
        if (page) return page;
        throw err;
      }
    })()
  );
});
