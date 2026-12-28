// 고른 폴더만 열기: 휴대폰에서 폴더 고르기, 저장하지 않기, 새어 나가는 것 없음, 8시간, 다시 찍기, 로그아웃: node test/e2e-room.mjs [스크린샷 폴더]
import jsQR from 'jsqr';
import { codeFor, devices, fakeAndroid, LIVE, newDrawing, seed, setting, start } from './e2e-lib.mjs';

// NO_RELAY=1이면 전달함을 만들지 않은 것처럼 코드로만 로그인한다. REAL_RELAY=1이면 진짜 Firebase 전달함을 거친다. 드롭박스는 그때도 가짜다
if (!process.env.REAL_RELAY) process.env.VITE_RELAY = process.env.NO_RELAY ? '' : 'journal-test';
process.env.VITE_SAFE_KEY = process.env.NO_RELAY ? 'safekey12345abc' : '';
/** 전달함이 든 판인지 */
const RELAY = !process.env.NO_RELAY;

const { mock, ok, step, device, connect, synced, finish, expected } = await start('room', 9245);
const BOX = '/앱/Journal Safe 7';
const TAB = '잠금과 암호화';
const HOUR = 3_600_000;
mock.state.box = BOX;
mock.put('/Journal/meta.json', JSON.stringify({
  folders: [{ id: 'f-work', name: '현장 점검', parentId: 'root-notes', updatedAt: 1 }, { id: 'f-deep', name: '지하층', parentId: 'f-work', updatedAt: 1 }, { id: 'f-home', name: '집안일', parentId: 'root-notes', updatedAt: 1 }, { id: 'f-bid', name: '입찰 서류', parentId: 'root-notes', updatedAt: 1 }],
  tags: [{ id: 't-a', name: '급함', updatedAt: 1 }, { id: 't-b', name: '비자금', updatedAt: 1 }], updatedAt: 1
}));
/** 시간이 끝난 바로 다음에 울릴 알림 */
const BELL = Date.now() + 8.05 * HOUR;
const filed = { archived: true, archivedAt: 1 };
seed(mock, [
  { title: '방화문 기록', body: '층마다 사진으로 남긴다', at: '2026-12-21T10:00:00+09:00', folderId: 'f-work', tags: ['t-a'], ...filed },
  { title: '집수정 펌프', body: '두 대 모두 돌려 본다', at: '2026-12-20T10:00:00+09:00', folderId: 'f-deep', ...filed },
  { title: '가족 여행 계획', body: '숙소를 알아본다', at: '2026-12-22T10:00:00+09:00', folderId: 'f-home', tags: ['t-b'], ...filed },
  { title: '견적 비교', body: '세 곳에서 받는다', at: '2026-12-19T10:00:00+09:00', folderId: 'f-bid', ...filed },
  { title: '소화기 교체', body: '창고부터 바꾼다', at: '2026-12-18T10:00:00+09:00', folderId: 'f-work', reminder: { start: BELL, at: BELL, repeat: 'none' }, ...filed },
  { title: 'Inbox의 메모', body: '병원 예약 확인', at: '2026-12-23T10:00:00+09:00' }
]);
/** 고른 폴더 밖의 것. 연 화면 어디에도 없어야 한다 */
const SECRET = /가족 여행|숙소를|집안일|견적|세 곳에서|입찰|Inbox의 메모|병원|비자금/;
/** 시계를 앞으로 돌린다 */
const clock = () => { const now = Date.now.bind(Date); window.__shift = 0; Date.now = () => now() + window.__shift; };
const ph = await device({ ...devices['Pixel 7'], init: `(${fakeAndroid})();(${clock})()` });
const M = ph.page;
const row = (p, t) => p.locator('article', { hasText: t }).first();
const keys = () => [...mock.files.keys()];
const stored = (p) => p.evaluate(async () => {
  const names = (await indexedDB.databases()).map((d) => d.name);
  const kept = (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => r.url)))).flat();
  return { names, local: Object.keys(localStorage), session: Object.keys(sessionStorage), text: JSON.stringify([{ ...localStorage }, { ...sessionStorage }]), kept, cookie: document.cookie, title: document.title, url: location.href };
});
/** 남이 통신을 풀어 본다고 치고, 그 화면이 주고받는 것을 모두 적는다 */
function tap(p) {
  const all = [];
  const add = (f) => all.push(f().catch(() => ''));
  const both = (b) => (b ? b.toString('latin1') + b.toString('utf8') : '');
  const away = (u) => /\/2\/|oauth2|\/v1\/projects/.test(u);
  p.on('request', (r) => away(r.url()) && add(async () => `${r.url()} ${JSON.stringify(await r.allHeaders())} ${both(r.postDataBuffer())}`));
  p.on('response', (r) => away(r.url()) && add(async () => both(await r.body())));
  return { read: async () => (await Promise.all(all)).join('\n') };
}
const reader = await (await device({ fresh: true, bypassCSP: true })).page;
async function read(p) {
  const png = (await p.locator('svg.qr').last().screenshot()).toString('base64');
  const { data, w, h } = await reader.evaluate(async (b) => {
    const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${b}`)).blob());
    const c = new OffscreenCanvas(i.width, i.height).getContext('2d');
    c.drawImage(i, 0, 0);
    return { data: [...c.getImageData(0, 0, i.width, i.height).data], w: i.width, h: i.height };
  }, png);
  return jsQR(Uint8ClampedArray.from(data), w, h)?.data ?? '';
}
/** 휴대폰으로 QR을 찍는다. @returns 허용 창 */
async function scan(p) {
  await p.locator('svg.qr').last().waitFor();
  const url = await read(p);
  await M.evaluate((pair) => { window.phone.next = { actions: [], openId: null, query: null, go: null, pair }; window.wakes.forEach((f) => f()); }, url.split('#in=')[1]);
  const d = M.getByRole('dialog', { name: '로그인 허용' });
  await d.waitFor();
  await d.getByText('확인하는 중…').waitFor({ state: 'detached' });
  return d;
}
/** 허용하고, 전달함이 없으면 코드를 옮겨 적는다 */
async function allow(a, p, code = !RELAY) {
  await M.evaluate(() => { window.open = (u) => ((window.__auth = u), null); });
  await a.getByRole('button', { name: '같습니다. 허용' }).click();
  if (code) {
    await a.getByRole('button', { name: '드롭박스에서 코드 보기' }).click({ timeout: 15000 });
    await p.getByLabel('휴대폰에 나온 코드').fill(codeFor(await M.evaluate(() => window.__auth)));
    const k = p.getByLabel('암호화 폴더 App key');
    if (await k.count()) await k.fill('safekey12345abc');
    await p.getByRole('button', { name: '로그인', exact: true }).click();
    return a.getByRole('button', { name: '끝냈습니다' }).click();
  }
  await a.getByText('로그인했습니다').waitFor({ timeout: 15000 });
}
const shut = async (a) => { const b = a.getByRole('button', { name: '닫기' }).last(); if (await b.count()) await b.click(); };
let W, w, wire;
const dialogs = [];
async function newPc() {
  w = await device({ viewport: { width: 1280, height: 860 }, fresh: true, init: clock });
  W = w.page;
  W.on('dialog', (d) => dialogs.push(d.type()));
  wire = tap(W);
  await W.getByRole('main', { name: '로그인' }).waitFor();
}
const type = async (p, t) => { await p.locator('.ProseMirror').click(); await p.keyboard.press('Control+End'); await p.keyboard.type(t); };
const openOn = async (p, t) => { await row(p, t).click(); await p.locator('.ProseMirror').waitFor(); };

await step('휴대폰에서 암호화', async () => {
  await connect(M);
  await synced(M);
  await M.evaluate(() => { window.open = (u) => ((window.__auth = u), null); });
  const d = await setting(M, TAB);
  await d.getByRole('button', { name: '암호화 준비하기' }).click();
  const k = d.getByLabel('암호화 폴더 App key');
  if (await k.count()) await k.fill('safekey12345abc');
  await d.getByRole('button', { name: '드롭박스에서 허용하기' }).click();
  await d.getByLabel('암호화 폴더 코드').fill('app-code');
  await d.getByRole('button', { name: '다음' }).click();
  await d.getByRole('list', { name: '복구 열쇠' }).waitFor();
  const parts = await d.locator('.spare b').allInnerTexts();
  await d.getByRole('button', { name: '적었습니다' }).click();
  for (const n of await d.locator('input[aria-label^="복구 열쇠"]').evaluateAll((l) => l.map((x) => Number(/(\d)번째/.exec(x.ariaLabel)[1])))) await d.getByLabel(`복구 열쇠 ${n}번째 묶음`).fill(parts[n - 1]);
  await d.getByRole('button', { name: '확인', exact: true }).click();
  await d.getByLabel('위 목록에 없는 기기에서는 Journal을 쓰지 않습니다').check({ timeout: 15000 });
  await d.getByRole('button', { name: '암호화 시작' }).click();
  await d.getByText('원래 파일은 남아 있지 않습니다').waitFor({ timeout: 30000 });
  await ph.shot('room-01-setting');
  await M.keyboard.press('Escape');
  await M.keyboard.press('Escape');
});

await step('폴더를 골라 허용하기', async () => {
  await newPc();
  await W.locator('svg.qr').waitFor();
  await w.shot('room-02-signin');
  const a = await scan(W);
  const go = a.getByRole('button', { name: /같습니다|열 폴더를 고르세요/ });
  ok('처음에는 고른 폴더만 여는 것이 골라져 있고, 폴더를 고르기 전에는 허용할 수 없다', await a.getByRole('button', { name: '고른 폴더만' }).getAttribute('aria-pressed') === 'true' && await go.isDisabled() && await go.innerText() === '열 폴더를 고르세요');
  await a.getByLabel('현장 점검').check();
  ok('안의 폴더도 함께 열린다고 보인다', await a.getByLabel('지하층').isChecked() && await a.getByLabel('지하층').isDisabled() && !await a.getByLabel('집안일').isChecked());
  ok('몇 개를 여는지, 열지 않은 것도 볼 수 있다는 것을 알린다', /메모 3개를 엽니다\. 이 안의 메모는 열지 않은 것도/.test(await a.innerText()), await a.innerText());
  await ph.shot('room-03-pick');
  await a.getByRole('button', { name: '모든 메모' }).click();
  ok('모든 메모는 나만 쓰는 PC에서만 고르라고 알린다', await a.getByText('나만 쓰는 PC에서만 고르세요').count() === 1 && await go.innerText() === '같습니다. 모두 허용');
  await a.getByRole('button', { name: '고른 폴더만' }).click();
  ok('돌아와도 고른 폴더가 그대로다', await a.getByLabel('현장 점검').isChecked());
  await allow(a, W);
  if (RELAY) {
    ok('언제까지 쓸 수 있는지 알린다', /고른 폴더의 메모만 보이고, .*까지 쓸 수 있습니다/.test(await a.innerText()), await a.innerText());
    await a.getByText('메모를 모두 보냈습니다').waitFor({ timeout: 15000 });
    await ph.shot('room-04-sent');
  }
  await shut(a);
  await row(W, '방화문 기록').waitFor({ timeout: 20000 });
  ok('브라우저 잠금 암호를 묻지 않는다. 저장하는 것이 없기 때문이다', await W.getByText('암호 정하고 열기').count() === 0);
  await W.locator('button.sync.idle').waitFor({ state: 'attached' });
  await W.locator('.room-line').waitFor({ state: 'detached' });
  await w.shot('room-05-open');
  ok('고른 폴더를 먼저 보인다', await W.locator('.bar-title h1').innerText() === '현장 점검', await W.locator('.bar-title').innerText());
});

await step('나머지는 제목도 이름도 보이지 않는다', async () => {
  const body = async () => W.locator('body').innerText();
  const side = await W.locator('.side').innerText();
  ok('메뉴에 고른 폴더만 있다', /현장 점검/.test(side) && /급함/.test(side) && !SECRET.test(side), side.replace(/\n/g, ' '));
  ok('메뉴에 클로드 연결, Drive, Wiki, 일기가 없다', !/클로드 연결|Drive|Wiki|Diary|Proposal/.test(side), side.replace(/\n/g, ' '));
  for (const x of ['Inbox', 'Recent', 'Archive', 'Deleted', 'Calendar', 'Reminders', 'Favourite']) {
    await W.locator('.side').getByRole('button', { name: new RegExp(`^${x}`) }).first().click();
    await W.waitForTimeout(150);
    const t = await body();
    ok(`${x}에도 없다`, !SECRET.test(t), SECRET.exec(t)?.[0]);
    if (x === 'Calendar') await w.shot('room-06-calendar');
  }
  await W.locator('.side').getByRole('button', { name: /^Recent/ }).click();
  const find = W.getByRole('textbox', { name: 'Search' });
  for (const q of ['가족', '병원', '견적']) {
    await find.fill(q);
    await W.waitForTimeout(250);
    ok(`'${q}'(을)를 찾아도 나오지 않는다`, await W.locator('article').count() === 0);
  }
  await find.fill('펌프');
  await row(W, '집수정 펌프').waitFor();
  await W.keyboard.press('Escape');
});

await step('이 브라우저에 아무것도 남지 않는다', async () => {
  const s = await stored(W);
  ok('저장소를 만들지 않는다', s.names.length === 0, s.names.join());
  ok('적어 둔 것이 없다', !s.local.length && !s.session.length && !s.cookie, `${s.local} ${s.session} ${s.cookie}`);
  ok('보관한 것은 프로그램 파일뿐이다', s.kept.every((u) => new URL(u).pathname.startsWith(new URL(W.url()).pathname) && !/\/2\/|token/.test(u)), s.kept.join());
  const [net, raw] = [await wire.read(), await M.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('journal'); q.onsuccess = () => r(q.result); });
    const x = await new Promise((r) => { const q = db.transaction('kv').objectStore('kv').get('safe'); q.onsuccess = () => r(q.result); });
    db.close();
    return x.raw;
  })];
  const leak = /방화문|층마다|펌프|현장 점검|지하층/.exec(net)?.[0] ?? SECRET.exec(net)?.[0] ?? (net.includes(raw) ? '원래 열쇠' : /refresh-\w+/.exec(net)?.[0]);
  ok('통신을 풀어 봐도 글, 폴더 이름, 열쇠, 오래가는 연결이 보이지 않는다', net.includes('JNS1') && raw.length > 40 && !leak, leak);
});

await step('할 수 없는 일의 단추는 나오지 않는다', async () => {
  await W.locator('.side .side-item[data-drop="folder:f-work"]').hover();
  ok('폴더와 태그의 메뉴가 없다', await W.locator('.side').getByRole('button', { name: /폴더 메뉴|태그 메뉴|새 태그/ }).count() === 0);
  await W.locator('.side').getByRole('button', { name: /^현장 점검/ }).last().click();
  ok('새 폴더 단추가 없다', await W.locator('.topbar').getByRole('button', { name: '새 폴더' }).count() === 0);
  await openOn(W, '방화문 기록');
  await W.locator('.editor-top').getByRole('button', { name: '메뉴', exact: true }).last().click();
  const menu = await W.locator('.note-menu').innerText();
  ok('잠그기, 일정 잇기, Claude에 관한 것이 없다', !/메모 잠금|일정 잇기|Claude/.test(menu) && /메모 사본 만들기/.test(menu), menu);
  await w.shot('room-07-menu');
  await W.locator('.note-menu').getByRole('button', { name: /^폴더/ }).click();
  await W.locator('.folder-menu').getByRole('button', { name: '현장 점검 펼치기' }).click();
  const f = await W.locator('.folder-menu').innerText();
  ok('고른 폴더 안에서만 옮길 수 있다', /현장 점검/.test(f) && /지하층/.test(f) && !/Inbox|Notes|To do|새 폴더/.test(f), f);
  await W.keyboard.press('Escape');
  await W.keyboard.press('Escape');
  await W.locator('.editor').waitFor({ state: 'detached' });
  const d = await setting(W, '동기화');
  const tabs = await d.getByRole('tab').allInnerTexts();
  ok('설정에는 화면, 동기화, 단축키만 있다', tabs.join() === '일반,동기화,단축키', tabs.join());
  ok('언제까지 쓸 수 있는지 보인다', /까지 쓸 수 있습니다/.test(await d.innerText()));
  await w.shot('room-08-setting');
  await W.keyboard.press('Escape');
});

await step('서로 고친 것이 오간다', async () => {
  const shutNote = async () => { await W.keyboard.press('Escape'); await W.locator('.editor').waitFor({ state: 'detached' }); };
  await openOn(W, '방화문 기록');
  await type(W, ' 여기서 고침');
  await shutNote();
  await W.getByRole('button', { name: '새 메모' }).first().click();
  await type(W, '여기서 새로 쓴 글');
  await shutNote();
  await synced(W);
  await synced(M);
  await M.getByRole('button', { name: '메뉴', exact: true }).first().click();
  await M.locator('.side').getByRole('button', { name: /^Recent/ }).click();
  await row(M, '여기서 새로 쓴 글').waitFor();
  ok('휴대폰이 동기화하면 원래 메모에 들어온다', /층마다 사진으로 남긴다 여기서 고침/.test(await row(M, '방화문 기록').innerText()), await row(M, '방화문 기록').innerText());
  await row(M, '집수정 펌프').click();
  await type(M, ' 휴대폰에서 고침');
  await M.keyboard.press('Escape');
  await synced(M);
  await synced(W);
  await W.locator('.side').getByRole('button', { name: /^Recent/ }).click();
  await row(W, '휴대폰에서 고침').waitFor();
  ok('휴대폰에서 고친 것도 온다', true);
  await openOn(W, '집수정 펌프');
});

const shift = (p, ms) => p.evaluate((x) => { window.__shift = x; document.dispatchEvent(new Event('visibilitychange')); }, ms);
/** 그때까지 휴대폰도 PC도 켜 둔 채로 시간이 흐른다 */
async function pass(...hours) {
  for (const h of hours) {
    await shift(M, h * HOUR);
    await synced(M);
    await shift(W, h * HOUR);
    await synced(W);
  }
}
await step('끝나기 전에 알린다', async () => {
  // 휴대폰이 중간에 새 연결을 넣어 두면 네 시간이 지나도 끊기지 않는다
  await pass(2.5, 5, 7.8);
  await W.locator('.room-line').waitFor({ timeout: 8000 });
  ok('남은 시간과 QR을 다시 찍는 단추가 나온다', /^1[0-2]분 뒤에 로그아웃됩니다/.test(await W.locator('.room-line').innerText()), await W.locator('.room-line').innerText());
  await synced(W);
  ok('짧은 연결이 끝나도 휴대폰이 넣어 둔 것으로 이어 쓴다', await W.locator('.room-line', { hasText: '연결이 끝났습니다' }).count() === 0);
  const calls = [];
  const count = (r) => /\/2\//.test(r.url()) && calls.push(r.url());
  W.on('request', count);
  await W.waitForTimeout(4000);
  W.off('request', count);
  ok('가만히 두면 쉬지 않고 동기화하지 않는다', calls.length < 12, `${calls.length} ${[...new Set(calls)].join()}`);
  await w.shot('room-09-soon');
  const [bar, edit] = [await W.locator('.room-line').boundingBox(), await W.locator('.app').boundingBox()];
  ok('메모를 덮지 않는다', edit.y + edit.height <= bar.y + 1, JSON.stringify([edit, bar]));
  ok('메모 창을 열어 두어도 그 줄이 보이고 눌린다', await W.locator('.editor').count() === 1 && await W.locator('.room-line button').evaluate((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; }));
});

await step('시간이 끝나면 가리고, 다시 찍으면 이어 쓴다', async () => {
  mock.state.cut = () => 'before';
  expected.push('ERR_EMPTY_RESPONSE', 'ERR_CONNECTION');
  await type(W, ' 올리지 못한 글');
  await W.waitForTimeout(600);
  await shift(W, 8.1 * HOUR);
  await W.getByText('시간이 끝나 메모를 가렸습니다').waitFor({ timeout: 30000 });
  const t = await W.locator('body').innerText();
  ok('메모가 화면에 남지 않는다', !/방화문|펌프|소화기|현장 점검|올리지 못한 글/.test(t) && /올리지 못한 것이 [12]개/.test(t), t);
  await W.waitForTimeout(3500);
  ok('그 뒤에 울린 메모의 제목도, 전에 뜬 말도 나오지 않는다', await W.locator('.toast').count() === 0, await W.locator('.toasts').innerText());
  mock.state.cut = null;
  await w.shot('room-10-over');
  if (!RELAY) return shift(M, 0);
  await shift(M, 8.1 * HOUR);
  await W.getByRole('button', { name: /새 QR 보이기|코드 없이 로그인/ }).first().click({ timeout: 3000 }).catch(() => {});
  const a = await scan(W);
  ok('지난번에 고른 폴더가 골라져 있다', await a.getByLabel('현장 점검').isChecked());
  await allow(a, W);
  await shut(a);
  await row(W, '올리지 못한 글').waitFor({ timeout: 20000 });
  ok('쓰던 글이 그대로 있다', true);
  await synced(W);
  await synced(M);
  await row(M, '올리지 못한 글').waitFor();
  ok('이어서 올라간다', true);
  await pass(10.5, 13, 15.5);
  // 필기장을 열어 둔 채 끝나도 방금 그은 획까지 올린 다음 로그아웃한다
  await newDrawing(W);
  const c = await w.ctx.newCDPSession(W);
  const pen = (type, x, y) => c.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.5 });
  for (const y of [300, 400, 500]) { await pen('mousePressed', 400, y); for (let i = 1; i < 15; i++) await pen('mouseMoved', 400 + i * 15, y + i * 2); await pen('mouseReleased', 620, y + 30); }
  await shift(W, 16.3 * HOUR);
  await W.getByRole('main', { name: '로그인' }).locator('svg.qr').waitFor({ timeout: 20000 });
  ok('올릴 것이 없으면 저절로 로그아웃된다', !/시간이 끝나/.test(await W.locator('body').innerText()));
  await synced(M);
  const ink = await M.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('journal'); q.onsuccess = () => r(q.result); });
    const all = (store) => new Promise((r) => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => r(q.result); });
    const ids = (await all('notes')).flatMap((x) => x.note.attachments.map((y) => y.ink)).filter(Boolean);
    const f = (await all('files')).find((x) => ids.includes(x.id));
    db.close();
    return f && Object.values(JSON.parse(await f.blob.text()).pages).flat().length;
  });
  ok('그때 열려 있던 필기장의 획이 모두 휴대폰에 온다', ink === 3, String(ink));
  await shift(M, 0);
});

/** 새로 연다 */
async function reopen(files) {
  const a = await scan(W);
  if (files === false) await a.getByLabel(/사진과 파일도 보내기/).uncheck();
  await allow(a, W);
  await shut(a);
  await row(W, '방화문 기록').waitFor({ timeout: 20000 });
}
await step('창을 새로 열면 로그아웃된다', async () => {
  if (!RELAY) await newPc();
  await reopen();
  dialogs.length = 0;
  await W.reload();
  await W.getByRole('main', { name: '로그인' }).waitFor();
  ok('새로고침하면 로그인 화면이다', await W.locator('article').count() === 0 && !dialogs.length, dialogs.join());
  await reopen();
  await openOn(W, '방화문 기록');
  mock.state.cut = () => 'before';
  await type(W, ' 닫으면 사라질 글');
  await W.waitForTimeout(1800);
  await W.reload();
  mock.state.cut = null;
  ok('올리지 못한 글이 있으면 닫기 전에 묻는다', dialogs.includes('beforeunload'), dialogs.join());
  await W.getByRole('main', { name: '로그인' }).waitFor();
});

await step('로그아웃과 휴대폰에서 끊기', async () => {
  await reopen(false);
  const d = await setting(W, '동기화');
  await d.getByRole('button', { name: '로그아웃', exact: true }).click();
  await W.getByRole('main', { name: '로그인' }).waitFor({ timeout: 15000 });
  ok('로그아웃하면 로그인 화면으로 돌아간다', (await stored(W)).names.length <= 1);
  await reopen(false);
  const s = await setting(M, TAB);
  await s.locator('.lent').scrollIntoViewIfNeeded();
  ok('휴대폰에 지금 열어 준 폴더가 보인다', /현장 점검을 열어 주었습니다/.test(await s.locator('.lent').innerText()), await s.locator('.lent').innerText());
  await ph.shot('room-11-lent');
  const cut = async () => {
    await s.getByRole('button', { name: '지금 로그아웃시키기' }).click();
    await s.locator('.lent').waitFor({ state: 'detached', timeout: 15000 });
    // 휴대폰이 이어 쓸 연결을 지운 다음에 PC가 알게 한다
    for (let i = 0; i < 100 && keys().some((k) => k.endsWith('/pass.json')); i++) await M.waitForTimeout(100);
    await w.ctx.setOffline(false);
    await W.locator('button.sync').dispatchEvent('click').catch(() => {});
  };
  // 인터넷이 끊긴 PC에서 쓰던 글이 남아 있을 때
  expected.push('ERR_INTERNET_DISCONNECTED');
  await openOn(W, '방화문 기록');
  await w.ctx.setOffline(true);
  await type(W, ' 끊기 직전에 쓴 글');
  await W.waitForTimeout(600);
  await cut();
  await W.getByText('휴대폰에서 로그아웃시켜 메모를 가렸습니다').waitFor({ timeout: 30000 });
  const t = await W.locator('body').innerText();
  ok('휴대폰에서 끊으면 메모가 화면에서 사라지고, 올리지 못한 글이 있다고 알린다', !/방화문|펌프|소화기|현장 점검|직전에/.test(t) && /올리지 못한 것이 1개/.test(t), t);
  await w.shot('room-12-lost');
  await M.keyboard.press('Escape');
  await M.keyboard.press('Escape');
  await reopen(false);
  await row(W, '끊기 직전에 쓴 글').waitFor();
  await synced(W);
  await synced(M);
  await M.locator('article', { hasText: '끊기 직전에 쓴 글' }).first().waitFor();
  ok('QR을 다시 찍으면 그 글이 원래 메모에 들어간다', await M.locator('article', { hasText: '방화문 기록' }).count() === 1);
  await setting(M, TAB);
  await cut();
  await W.getByRole('main', { name: '로그인' }).locator('svg.qr').waitFor({ timeout: 30000 });
  ok('올릴 것이 없으면 휴대폰에서 끊자마자 로그아웃된다', !/방화문|펌프|소화기|현장 점검|가렸습니다/.test(await W.locator('body').innerText()) && !/방화문|펌프|소화기|현장 점검/.test((await stored(W)).text));
  const at = () => keys().filter((k) => k.includes('/rooms/'));
  ok('끊는 순간 이어 쓸 연결부터 없앤다', !at().some((k) => k.endsWith('/pass.json')), at().join());
  await shift(M, 3 * 60_000);
  await synced(M);
  ok('끊긴 방은 드롭박스에서도 지운다', !at().length, at().join());
  await shift(M, 0);
  await M.keyboard.press('Escape');
  await M.keyboard.press('Escape');
});

if (RELAY && !process.env.REAL_RELAY) await step('전달함이 막힌 곳에서 코드로', async () => {
  await newPc();
  mock.state.relayDown = 'blocked';
  await W.reload();
  await W.getByLabel('휴대폰에 나온 코드').waitFor({ timeout: 15000 });
  const a = await scan(W);
  await allow(a, W, true);
  await row(W, '방화문 기록').waitFor({ timeout: 20000 });
  ok('코드로도 고른 폴더만 연다', !SECRET.test(await W.locator('body').innerText()) && (await stored(W)).names.length === 0);
  const net = await wire.read();
  ok('코드로 로그인할 때도 오래가는 연결이 지나가지 않는다', /brief-code/.test(net) && !/refresh_token|refresh-\w+/.test(net), /.{80}refresh.{40}/.exec(net)?.[0]);
  await w.shot('room-13-code');
  mock.state.relayDown = null;
});

await finish();
