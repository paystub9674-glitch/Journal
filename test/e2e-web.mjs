// 웹페이지 저장 시험: node test/e2e-web.mjs [스크린샷 폴더]
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { setting, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish, expected } = await start('web', 8811);

/* ---------- 저장할 사이트 ---------- */
const S = 'http://site.test:8813';
const T = 'http://track.test:8813';
let hits = [];
const png = readFileSync('public/icon-512.png');
const home = `<!doctype html><html><head><meta charset="utf-8"><title>창 제목</title>
<meta property="og:title" content="가벽 시공 안내 &amp; 단가"><meta property="og:description" content="석고보드 두 겹 기준"><meta property="og:site_name" content="시공 사전"><meta property="og:image" content="/pic.png">
<link rel="stylesheet" href="/a.css"><link rel="preload" href="${T}/preload" as="image"><link rel="dns-prefetch" href="${T}">
<script src="/a.js"></script></head>
<body onload="document.body.dataset.inline=1"><h1>가벽 시공</h1><p id="t">스터드 간격은 450밀리</p>
<img id="a" src="/pic.png" width="60" srcset="/pic.png 1x, ${T}/big.png 2x"><img src="${T}/pixel" width="1">
<div class="bg">배경</div><div style="background:url(${T}/inline)">x</div>
<a id="in" href="/next" ping="${T}/ping">다음 글</a><a id="js" href="javascript:document.body.dataset.link=1">코드</a>
<iframe src="/frame" width="200" height="60"></iframe><form action="${T}/form"><button>보내기</button></form>
<div style="height:3000px"></div><img id="lazy" loading="lazy" src="/lazy.png" width="50"></body></html>`;
const site = createServer((q, r) => {
  hits.push(`${q.headers.host.split(':')[0]}${q.url}`);
  const send = (type, body, status = 200, more = {}) => r.writeHead(status, { 'content-type': type, ...more }).end(body);
  if (q.url === '/') return send('text/html; charset=utf-8', home);
  if (q.url === '/a.css') return send('text/css', `#t{color:rgb(200,0,0)} .bg{background:url(pic.png?bg)} @font-face{font-family:X;src:url(${T}/font.woff2)} h1{font-family:X}`);
  if (q.url === '/a.js') return send('text/javascript', "addEventListener('DOMContentLoaded',()=>{const p=document.createElement('p');p.id='made';p.textContent='코드가 만든 글 '+(document.cookie||'쿠키 없음');document.body.append(p);document.body.dataset.ran=(+document.body.dataset.ran||0)+1})");
  if (q.url === '/frame') return send('text/html; charset=utf-8', '<p>안쪽 화면</p>');
  if (/\.png/.test(q.url)) return send('image/png', png);
  if (q.url === '/old') return send('text/html', Buffer.concat([Buffer.from('<html><head><meta http-equiv="content-type" content="text/html; charset=euc-kr"><title>'), Buffer.from([0xc7, 0xd1, 0xb1, 0xdb, 0x20, 0xc1, 0xa6, 0xb8, 0xf1]), Buffer.from('</title></head><body>x</body></html>')]));
  if (q.url === '/go') return send('text/plain', '', 302, { location: '/old' });
  // 사람이 여는 브라우저가 아니면 막는 사이트(Shopify의 430)와, 언제나 막는 사이트
  if (q.url === '/shop' && !q.headers.accept?.includes('text/html')) return send('text/html', '<title>Security Rejection</title>', 430);
  if (q.url === '/shop') return send('text/html; charset=utf-8', '<title>x</title><meta property="og:title" content="막힌 가게의 의자"><meta property="og:image" content="/pic.png"><p>의자 설명</p>');
  if (q.url === '/hard') return send('text/html', '<title>x</title><p>Your connection needs to be verified before you can proceed</p>', 430);
  if (q.url === '/flat') return send('text/html', '<p>Blocked by shop</p>', 430);
  if (q.url === '/gone') return send('text/html', '<title>404</title>', 404);
  send('text/html', '<title>다른 글</title>');
}).listen(8813);

const pc = await device({ ext: true, viewport: { width: 1280, height: 820 } });
const P = pc.page;
const write = async (title, body) => {
  await P.getByRole('button', { name: '새 메모' }).first().click();
  // 새 메모는 커서를 본문에 두므로 그 뒤에 적는다
  await P.locator('.ProseMirror-focused').waitFor();
  if (title) await P.getByLabel('제목', { exact: true }).fill(title);
  await P.locator('.ProseMirror').click();
  await P.keyboard.type(body);
  await P.waitForTimeout(600);
};
const files = () => [...mock.files.keys()].filter((k) => k.endsWith('.mhtml'));

await step('확장 프로그램 연결', async () => {
  await connect(P);
  await setting(P, '메모');
  ok('확장 프로그램이 연결된 것을 알려 준다', await P.getByText('PC 확장 프로그램이 연결되어 있습니다').count() === 1);
  await P.getByRole('dialog', { name: 'Setting' }).getByRole('button', { name: '닫기' }).click();
});

await step('다른 내용이 있는 메모', async () => {
  await write('참고 자료', `여기 볼 것 ${S}/ 그리고 ${S}/go`);
  await P.locator('.web-card', { hasText: '가벽 시공 안내 & 단가' }).waitFor({ timeout: 15000 });
  await P.locator('.web-card', { hasText: '한글 제목' }).waitFor({ timeout: 15000 });
  const c = P.locator('.web-card').first();
  ok('쓰는 동안 본문 아래에 사이트 제목과 그림이 붙는다', (await c.innerText()).includes('시공 사전') && (await c.locator('img').getAttribute('src')).startsWith('data:image/webp'));
  ok('EUC-KR 제목도 읽는다', true);
  ok('시키지 않으면 페이지를 저장하지 않는다', !(await c.innerText()).includes('저장됨') && !files().length);
  await pc.shot('70-web-card');
  await P.getByRole('button', { name: '웹페이지', exact: true }).click();
  await P.getByRole('group', { name: '가벽 시공 안내 & 단가' }).getByRole('button', { name: '페이지 전체 저장' }).click();
  await c.getByText('저장됨').waitFor({ timeout: 25000 }).catch(async (e) => { throw new Error(`${await c.innerText()} ${e.message}`); });
  ok('상단 메뉴에서 페이지를 통째로 저장한다', await P.locator('.web-card', { hasText: '저장됨' }).count() === 1);
  ok('저장한 뒤 새 탭이 남지 않는다', pc.ctx.pages().length <= 2, String(pc.ctx.pages().length));
});

await step('저장한 페이지 보기', async () => {
  hits = [];
  await P.locator('.web-card').first().getByRole('button', { name: /저장한 페이지 보기/ }).click();
  const f = P.frameLocator('.pageview iframe');
  await f.locator('#t').waitFor();
  await P.waitForTimeout(1200);
  ok('글과 모양이 그대로 나온다', (await f.locator('#t').innerText()).includes('450밀리') && (await f.locator('#t').evaluate((e) => getComputedStyle(e).color)) === 'rgb(200, 0, 0)');
  ok('코드가 만든 글도 저장된다', await f.locator('#made').count() === 1);
  ok('그림이 보인다', await f.locator('#a').evaluate((e) => e.complete && e.naturalWidth > 0));
  // 코드를 막아 둔 화면이라 그 안에서는 setTimeout도 돌지 않는다
  await f.locator('#lazy').evaluate((e) => e.scrollIntoView());
  await P.waitForTimeout(300);
  ok('아래쪽 그림도 저장된다', await f.locator('#lazy').evaluate((e) => e.naturalWidth > 0));
  await f.locator('#t').evaluate((e) => e.scrollIntoView());
  ok('안쪽 화면도 저장된다', await f.frameLocator('iframe').locator('p').innerText() === '안쪽 화면');
  ok('저장한 페이지의 코드는 다시 실행되지 않는다', await f.locator('body').getAttribute('data-ran') === '1' && await f.locator('script').count() === 0);
  await pc.shot('71-page-view');
  await P.evaluate(() => { window.open = (u) => ((window.__opened = u), null); });
  await f.locator('#js').click();
  ok('코드 링크는 움직이지 않는다', !(await f.locator('body').getAttribute('data-link')) && !(await P.evaluate(() => window.__opened)));
  await f.locator('#in').click();
  ok('링크는 새 창에서 원래 주소로 연다', (await P.evaluate(() => window.__opened)) === `${S}/next`);
  await f.locator('form button').click();
  await P.waitForTimeout(400);
  // 뒤의 것은 시험 도구가 화면을 기다릴 때 쓰는 타이머도 막혀서 나온다
  expected.push('Blocked form submission', 'Blocked script execution');
  ok('보는 동안 인터넷에 아무것도 요청하지 않는다', hits.length === 0, hits.join());
  const [dl] = await Promise.all([P.waitForEvent('download'), P.getByRole('button', { name: 'MHTML 파일로 받기' }).click()]);
  ok('MHTML 파일로 받는다', /\.mhtml$/.test(dl.suggestedFilename()) && readFileSync(await dl.path(), 'latin1').includes('multipart/related'), dl.suggestedFilename());
  await P.keyboard.press('Escape');
  await P.waitForTimeout(150);
  ok('Esc로 페이지만 닫힌다', await P.locator('.pageview').count() === 0 && await P.locator('.editor').count() === 1);
  await P.keyboard.press('Escape');
});

await step('주소만 적은 메모', async () => {
  await write('', `${S}/`);
  await P.keyboard.press('Escape');
  const card = P.locator('article', { hasText: '가벽 시공 안내', hasNotText: '참고 자료' });
  await card.getByText('저장됨').waitFor({ timeout: 30000 });
  ok('묻지 않고 통째로 저장하고 카드에도 보인다', await card.locator('.web-mini img').count() === 1);
  await pc.shot('72-web-list');
  await P.getByLabel('Search', { exact: true }).fill('450밀리');
  await P.waitForTimeout(200);
  ok('저장한 페이지의 글로 메모를 찾는다', await P.locator('article').count() === 2);
  await P.getByLabel('찾기 지우기').click();
  await synced(P);
  ok('드롭박스에 저장된다', files().length === 2, String(files().length));
});

await step('지우기와 실패', async () => {
  await P.locator('article', { hasText: '가벽 시공 안내', hasNotText: '참고 자료' }).click();
  const box = P.locator('.web-inline');
  const f = P.frameLocator('.web-inline iframe');
  await f.locator('#t').waitFor();
  ok('주소뿐인 메모는 저장한 페이지가 본문에 바로 펼쳐진다', (await f.locator('#t').innerText()).includes('450밀리') && await P.locator('.web-card').count() === 0);
  await P.waitForTimeout(300);
  const [full, seen] = await Promise.all([f.locator('html').evaluate((e) => e.scrollHeight), P.locator('.web-inline iframe').evaluate((e) => e.clientHeight)]);
  ok('페이지의 끝까지 한 번에 펼쳐져 메모와 함께 내려간다', seen > 3000 && seen >= full, `${seen} ${full}`);
  await pc.shot('73-web-inline');
  await P.evaluate(() => { window.open = (u) => ((window.__opened = u), null); });
  await f.locator('#in').click();
  ok('본문 안에서도 링크는 새 창에서 연다', (await P.evaluate(() => window.__opened)) === `${S}/next`);
  const [dl] = await Promise.all([P.waitForEvent('download'), box.getByRole('button', { name: 'MHTML 파일로 받기' }).click()]);
  ok('본문에서 MHTML 파일로 받는다', /\.mhtml$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  await box.getByRole('button', { name: '크게 보기' }).click();
  await P.locator('.pageview').waitFor();
  await P.keyboard.press('Escape');
  await box.locator('.web-fold').click();
  ok('접어 둘 수 있다', await box.locator('iframe').count() === 0);
  // 접을 때 없앤 주소를 다시 열면 가끔 빈 채로 멈춘다
  let shown = 0;
  for (let i = 0; i < 30; i++) {
    await box.locator('.web-fold').click();
    shown += await f.locator('#t').waitFor({ timeout: 4000 }).then(() => 1, () => 0);
    await box.locator('.web-fold').click();
  }
  ok('여러 번 접었다 펼쳐도 페이지가 늘 나온다', shown === 30, String(shown));
  await box.locator('.web-fold').click();
  await f.locator('#t').click();
  await P.keyboard.press('Escape');
  await P.waitForTimeout(300);
  ok('페이지를 누른 뒤에도 Esc로 메모가 닫힌다', await P.locator('.editor').count() === 0);
  await P.locator('article', { hasText: '가벽 시공 안내', hasNotText: '참고 자료' }).click();
  await P.getByRole('button', { name: '웹페이지', exact: true }).click();
  await P.getByRole('button', { name: '저장한 페이지 지우기' }).click();
  await P.keyboard.press('Escape');
  await P.waitForTimeout(6500);
  await synced(P);
  ok('지운 페이지를 저절로 다시 저장하지 않는다', files().length === 1 && await P.locator('article .web-mini', { hasText: '저장됨' }).count() === 1, String(files().length));
  await write('', `${S}/gone`);
  await P.locator('.web-card', { hasText: '없는 페이지입니다' }).waitFor({ timeout: 15000 });
  ok('없는 페이지는 까닭을 알려 준다', true);
  await P.keyboard.press('Escape');
});

const webIn = (title) => { const f = [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => JSON.parse(mock.text(k))).find((n) => n.title === title); return f?.web ?? {}; };
await step('막는 사이트', async () => {
  hits = [];
  await write('가게', `의자 http://wall.test:8813/shop 그리고 http://wall.test:8813/hard`);
  const c = P.locator('.web-card', { hasText: '막힌 가게의 의자' });
  await c.waitFor({ timeout: 30000 });
  ok('430으로 막으면 브라우저 화면으로 열어 제목과 그림을 가져온다', (await c.locator('img').getAttribute('src'))?.startsWith('data:image/') && hits.filter((h) => h.endsWith('/shop')).length === 2, hits.join());
  ok('통째로 저장하지는 않는다', !(await c.innerText()).includes('저장됨'));
  // 막은 사이트는 1분을 띄우고 연다. 다시 가져오기를 누르면 기다리지 않게 시계를 앞으로 돌린다.
  await P.evaluate(() => { const now = Date.now; Date.now = () => now() + 61_000; });
  const h = P.locator('.web-card', { hasText: '사이트가 막고 있습니다' });
  await h.waitFor({ timeout: 90000 });
  ok('그래도 막으면 언제 다시 하는지 알린다', (await h.innerText()).includes('몇 시간 뒤에 다시 해 봅니다'), await h.innerText());
  ok('바로 다시 해 보는 단추가 있다', await h.getByRole('button', { name: '다시 가져오기' }).count() === 1);
  await pc.shot('74-web-wall');
  await P.keyboard.press('Escape');
  // 주소뿐인 메모는 통째로 저장하는데, 제목도 없이 막는다는 말만 보낸 화면을 페이지로 저장하면 안 된다
  const was = files().length;
  await write('', 'http://shut.test:8813/flat');
  await P.locator('.web-card', { hasText: '사이트가 막고 있습니다(430)' }).waitFor({ timeout: 30000 });
  ok('막는다는 화면을 페이지로 저장하지 않는다', files().length === was, `${was} → ${files().length}`);
  await P.keyboard.press('Escape');
});

await step('썸네일 지우기', async () => {
  await write('단가', `자재 ${S}/old 와 ${S}/old 두 곳`);
  const c = P.locator('.web-card', { hasText: '한글 제목' });
  await c.waitFor({ timeout: 15000 });
  const tools = await c.locator('.web-tools button').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label')));
  ok('클리핑과 이미지 저장 밑에 지우기 단추가 있다', tools.join() === '페이지 저장,페이지 이미지 일괄 저장,썸네일 지우기', tools.join());
  await c.getByRole('button', { name: '썸네일 지우기' }).click();
  const box = P.getByRole('dialog', { name: '썸네일 지우기' });
  ok('본문의 주소도 지울지, 몇 곳인지 묻는다', (await box.innerText()).includes('2곳') && await box.getByRole('button', { name: '썸네일만 지우기' }).count() === 1);
  await pc.shot('75-web-drop');
  await box.getByRole('button', { name: '썸네일만 지우기' }).click();
  await P.waitForTimeout(6500);
  ok('썸네일만 지우면 주소는 남고 다시 생기지 않는다', await c.count() === 0 && (await P.locator('.ProseMirror').innerText()).split('/old').length === 3);
  await P.getByRole('button', { name: '웹페이지', exact: true }).click();
  await P.getByRole('button', { name: '썸네일 다시 보이기' }).click();
  await c.waitFor({ timeout: 15000 });
  await c.getByRole('button', { name: '썸네일 지우기' }).click();
  await box.getByRole('button', { name: '본문의 주소도 지우기' }).click();
  await P.waitForTimeout(500);
  ok('주소도 지우면 본문의 두 곳이 모두 빠진다', await c.count() === 0 && /^자재\s+와\s+두 곳$/.test((await P.locator('.ProseMirror').innerText()).trim()), await P.locator('.ProseMirror').innerText());
  await P.keyboard.press('Escape');
  await synced(P);
  ok('드롭박스에도 남지 않는다', Object.keys(webIn('단가')).length === 0, JSON.stringify(webIn('단가')).slice(0, 200));
});

await step('본문에서 주소 지우기', async () => {
  const before = files().length;
  await write('지울 것', `보기 ${S}/next`);
  const c = P.locator('.web-card', { hasText: '다른 글' });
  await c.waitFor({ timeout: 15000 });
  await c.getByRole('button', { name: '페이지 저장' }).click();
  await c.getByText('저장됨').waitFor({ timeout: 25000 });
  await synced(P);
  ok('저장한 페이지가 드롭박스에 있다', files().length === before + 1, `${before} ${files().length}`);
  await P.locator('.ProseMirror').click();
  await P.keyboard.press('Control+a');
  await P.keyboard.press('Control+x');
  await P.waitForTimeout(700);
  ok('본문에서 빼면 썸네일이 바로 사라진다', await P.locator('.web-card').count() === 0);
  await P.keyboard.press('Control+v');
  await P.waitForTimeout(700);
  ok('잘라 내어 다시 붙이면 저장한 페이지까지 그대로다', await c.getByText('저장됨').count() === 1);
  await P.keyboard.press('Control+a');
  await P.keyboard.type('주소를 지웠다');
  await P.waitForTimeout(700);
  await P.keyboard.press('Escape');
  await P.waitForTimeout(500);
  await synced(P);
  ok('닫으면 저장한 페이지도 묻지 않고 함께 지운다', files().length === before && Object.keys(webIn('지울 것')).length === 0, `${before} ${files().length} ${JSON.stringify(webIn('지울 것')).slice(0, 200)}`);
});

await step('다른 기기와 잠금', async () => {
  const b = await device({ viewport: { width: 1000, height: 760 } });
  const B = b.page;
  await connect(B);
  await B.locator('article', { hasText: '참고 자료' }).first().click();
  await B.locator('.web-card', { hasText: '저장됨' }).getByRole('button', { name: /저장한 페이지 보기/ }).click();
  await B.frameLocator('.pageview iframe').locator('#t').waitFor();
  ok('확장 프로그램이 없는 기기에서도 저장한 페이지를 본다', true);
  await B.getByRole('button', { name: '페이지 닫기' }).click();
  await B.keyboard.press('Escape');
  await setting(B, '메모');
  ok('없는 기기에는 설치 방법을 안내한다', await B.getByText('PC에서는 확장 프로그램을 한 번 설치해야 합니다').count() === 1 && (await B.request.get(new URL('journal-extension.zip', B.url()).href)).ok());
  await B.getByRole('dialog', { name: 'Setting' }).getByRole('button', { name: '닫기' }).click();

  await P.locator('article', { hasText: '참고 자료' }).first().click();
  await P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  await P.getByRole('button', { name: '메모 잠금' }).click();
  await P.getByLabel('비밀번호', { exact: true }).fill('secret1');
  await P.getByLabel('비밀번호 확인').fill('secret1');
  await P.getByRole('button', { name: '만들기' }).click();
  await P.locator('.editor .lock-note').waitFor({ timeout: 15000 });
  await P.waitForTimeout(500);
  await P.locator('.web-card', { hasText: '저장됨' }).getByRole('button', { name: /저장한 페이지 보기/ }).click();
  await P.frameLocator('.pageview iframe').locator('#t').waitFor();
  ok('잠근 뒤에도 비밀번호를 푼 동안 페이지를 본다', true);
  await P.keyboard.press('Escape');
  await P.keyboard.press('Escape');
  await synced(P);
  const raw = [...mock.files].filter(([k]) => k.startsWith('/journal/')).map(([k, f]) => [k, f.data.toString('latin1')]);
  const secret = JSON.parse(mock.text(raw.find(([k]) => k.startsWith('/journal/notes/') && mock.text(k).includes('참고 자료'))[0]));
  ok('잠그면 주소와 제목과 페이지를 읽을 수 없게 바꾼다', files().length === 1 && !mock.text(files()[0]).includes('multipart/related') && !JSON.stringify(secret).includes('site.test'), JSON.stringify(secret).slice(0, 300));
});
site.close();
await finish();
