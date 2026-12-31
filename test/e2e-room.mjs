// 1차 로그인: 휴대폰에서 폴더 허가하기, Inbox·캘린더·허가한 폴더만, 저장하지 않기, 새어 나가는 것 없음, 8시간, 다시 찍기, 로그아웃, 2차 로그인: node test/e2e-room.mjs [스크린샷 폴더]
import jsQR from 'jsqr';
import { allow as drop, codeFor, devices, fakeAndroid, LIVE, newDrawing, seed, setting, start } from './e2e-lib.mjs';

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
  backup: Date.now() - 40 * 86_400_000,
  folders: [{ id: 'f-work', name: '현장 점검', parentId: 'root-notes', updatedAt: 1 }, { id: 'f-deep', name: '지하층', parentId: 'f-work', updatedAt: 1 }, { id: 'f-home', name: '집안일', parentId: 'root-notes', updatedAt: 1 }, { id: 'f-bid', name: '입찰 서류', parentId: 'root-notes', updatedAt: 1 }],
  tags: [{ id: 't-a', name: '급함', updatedAt: 1 }, { id: 't-b', name: '비자금', updatedAt: 1 }], updatedAt: 1,
  feeds: [
    { id: 'pwork', name: 'work@example.com', url: '', color: '#4a7fd4', updatedAt: 1, phone: { owner: 'work@example.com', edit: true, account: 'work@example.com' } },
    { id: 'club', name: '모임', url: 'https://calendar.google.com/calendar/ical/club%40example.com/private-123/basic.ics', color: 'green', updatedAt: 1 }
  ]
}));
const stamp = (d) => d.toISOString().replace(/[-:]|\.\d+/g, '');
const noon = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' }) + 'T12:00:00+09:00');
const ics = (uid, t) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:x', 'BEGIN:VEVENT', `UID:${uid}`, 'ORGANIZER:mailto:work@example.com', `DTSTART:${stamp(noon)}`, `DTEND:${stamp(new Date(+noon + HOUR))}`, `SUMMARY:${t}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
mock.put('/Journal/calendar/pwork.ics', ics('w1', '주간 회의'));
mock.put('/Journal/calendar/club.ics', ics('c1', '독서 모임'));
/** 시간이 끝난 바로 다음에 울릴 알림 */
const BELL = Date.now() + 8.05 * HOUR;
const filed = { archived: true, archivedAt: 1 };
seed(mock, [
  { title: '방화문 기록', body: '층마다 사진으로 남긴다', at: '2026-12-21T10:00:00+09:00', folderId: 'f-work', tags: ['t-a'], ...filed },
  { title: '집수정 펌프', body: '두 대 모두 돌려 본다', at: '2026-12-20T10:00:00+09:00', folderId: 'f-deep', ...filed },
  { title: '가족 여행 계획', body: '숙소를 알아본다', at: '2026-12-22T10:00:00+09:00', folderId: 'f-home', tags: ['t-b'], ...filed },
  { title: '견적 비교', body: '세 곳에서 받는다', at: '2026-12-19T10:00:00+09:00', folderId: 'f-bid', ...filed },
  { title: '소화기 교체', body: '창고부터 바꾼다', at: '2026-12-18T10:00:00+09:00', folderId: 'f-work', reminder: { start: BELL, at: BELL, repeat: 'none' }, ...filed },
  { title: 'Inbox의 메모', body: '전화할 곳', at: '2026-12-23T10:00:00+09:00' },
  { title: '통장 비밀번호', locked: true, enc: { iv: 'aXY=', ct: 'Y3Q=' }, at: '2026-12-23T11:00:00+09:00' },
  { title: '집 대출 서류', body: '은행에 낸다', at: '2026-12-17T10:00:00+09:00', folderId: 'f-home', pinned: true },
  { title: '예전 연락처', body: '보관해 둔 번호', at: '2026-12-16T10:00:00+09:00', ...filed },
  { title: '', body: '버린 글', at: '2026-12-15T10:00:00+09:00', trashed: true, trashedAt: Date.now() }
]);
/** 허가하지 않은 것. 연 화면 어디에도 없어야 한다 */
const SECRET = /가족 여행|숙소를|집안일|견적|세 곳에서|입찰|비자금|통장|대출|은행에|예전 연락처|보관해 둔|버린 글|example\.com|private-123/;
/** 첫 화면과 1차 로그인한 화면에 없어야 하는, 어디에 쓰는 것인지 알 만한 말 */
const PURPOSE = /회사|외부 ?기기|남의|공용|나만 쓰는|1차 로그인|업무위키|Claude|클로드|암호화/;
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
    await p.getByLabel('코드', { exact: true }).fill(codeFor(await M.evaluate(() => window.__auth)));
    const k = p.getByLabel('암호화 폴더 App key');
    if (await k.count()) await k.fill('safekey12345abc');
    await p.getByRole('button', { name: '로그인', exact: true }).click();
    return a.getByRole('button', { name: '끝냈습니다' }).click();
  }
  await a.getByText('로그인했습니다').waitFor({ timeout: 15000 });
}
/** 1차 로그인한 화면에는 Sync 메뉴가 없다. 다시 보게 하고 드롭박스와 주고받는 것이 잠잠해질 때까지 기다린다 */
async function settle(p) {
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await p.waitForTimeout(400);
  for (let quiet = 0, i = 0; quiet < 4 && i < 80; i++) { quiet = going.get(p)?.size ? 0 : quiet + 1; await p.waitForTimeout(150); }
}
const going = new Map();
function follow(p) {
  const now = new Set();
  going.set(p, now);
  p.on('request', (r) => /\/2\//.test(r.url()) && now.add(r));
  for (const e of ['requestfinished', 'requestfailed']) p.on(e, (r) => now.delete(r));
}
const shut = async (a) => { const b = a.getByRole('button', { name: '닫기' }).last(); if (await b.count()) await b.click(); };
let W, w, wire;
const dialogs = [];
async function newPc() {
  w = await device({ viewport: { width: 1280, height: 860 }, fresh: true, init: clock });
  W = w.page;
  W.on('dialog', (d) => dialogs.push(d.type()));
  wire = tap(W);
  follow(W);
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
});

const pick = () => M.getByRole('group', { name: '1차 로그인에 보일 폴더' });
/** 저장한 다음에 표시가 바뀐다 */
const turn = async (name, on) => {
  const c = pick().getByLabel(name);
  if (await c.isChecked() !== on) await c.click();
  await pick().locator(on ? 'label:has(:checked)' : 'label:not(:has(:checked))', { hasText: name }).waitFor();
};
const shutSetting = async () => { await M.keyboard.press('Escape'); await M.keyboard.press('Escape'); };
/** 휴대폰의 Setting에서 허가를 바꾼다 */
async function permit(name, on) {
  await setting(M, TAB);
  await turn(name, on);
  await shutSetting();
}
await step('Setting에서 보일 폴더를 미리 고른다', async () => {
  const g = pick();
  await g.scrollIntoViewIfNeeded();
  ok('Inbox와 캘린더는 언제나 보이고 끌 수 없다', await g.getByLabel('Inbox, Calendar').isChecked() && await g.getByLabel('Inbox, Calendar').isDisabled());
  ok('처음에는 아무 폴더도 고르지 않았다', !await g.getByLabel('현장 점검').isChecked() && !await g.getByLabel('집안일').isChecked());
  await turn('현장 점검', true);
  ok('안의 폴더도 함께 보인다고 나온다', await g.getByLabel('지하층').isChecked() && await g.getByLabel('지하층').isDisabled() && !await g.getByLabel('집안일').isChecked());
  await ph.shot('room-01-setting');
  await shutSetting();
  await synced(M);
});

const side = () => W.locator('.side');
const go = (name) => side().getByRole('button', { name: new RegExp(`^${name}`) }).last().click();
await step('첫 화면과 QR 로그인', async () => {
  await newPc();
  await W.locator('svg.qr').waitFor();
  const first = await W.locator('body').innerText();
  // 전달함이 없으면 휴대폰에 나온 코드를 적는 칸이 더 있다
  ok('첫 화면에는 QR과 숫자와 다른 방법만 있다', (RELAY ? /^\d+다른방법$/ : /^\d+로그인다른방법$/).test(first.replace(/\s/g, '')), JSON.stringify(first));
  ok('이름과 쓰임을 알 만한 말이 없다', !PURPOSE.test(first) && !/Journal|메모/.test(first), first);
  await w.shot('room-02-signin');
  const a = await scan(W);
  const t = await a.innerText();
  ok('휴대폰은 폴더를 묻지 않고 숫자만 확인한다', await a.locator('input').count() === 0 && t.includes(await W.locator('.pair-number').innerText()), t);
  await ph.shot('room-03-ask');
  await allow(a, W);
  ok('지문이나 PIN으로 확인한다', (await M.evaluate(() => window.calls.confirm.length)) === 1);
  if (RELAY) {
    await a.getByText('메모를 모두 보냈습니다').waitFor({ timeout: 15000 });
    await ph.shot('room-04-sent');
  }
  await shut(a);
  await row(W, 'Inbox의 메모').waitFor({ timeout: 20000 });
  ok('브라우저 잠금 암호를 묻지 않는다. 저장하는 것이 없기 때문이다', await W.locator('input[type=password]').count() === 0);
  await W.locator('.room-line').waitFor({ state: 'detached' });
  await settle(W);
  await w.shot('room-05-open');
  ok('Inbox부터 보인다', /Inbox/.test(await W.locator('.topbar').innerText()), await W.locator('.topbar').innerText());
});

await step('Inbox와 캘린더, 허가한 폴더만 보인다', async () => {
  ok('백업한 지 한 달이 넘었다는 말은 모든 메모를 여는 기기에만 나온다', await M.locator('.burger.late').count() === 1 && await W.locator('.burger').count() === 1 && await W.locator('.late').count() === 0);
  const body = async () => W.locator('body').innerText();
  await side().locator('.side-head', { hasText: 'Notes' }).locator('.side-fold').click().catch(() => {});
  const menu = (await side().innerText()).replace(/\s+/g, ' ');
  ok('메뉴에는 셋과 2차 로그인, 로그아웃만 있다', /Inbox.*Calendar.*현장 점검.*2차 로그인.*로그아웃/.test(menu) && !/Reminders|Favourite|Recent|Proposal|Tag|Diary|Wiki|Drive|Archive|Deleted|Sync|Setting|클로드/.test(menu) && !SECRET.test(menu), menu);
  const inbox = (await W.locator('article').allInnerTexts()).join(' ');
  ok('허가하지 않은 폴더의 고정 메모와 잠겨진 메모는 Inbox에도 없다', /Inbox의 메모/.test(inbox) && !SECRET.test(await body()), SECRET.exec(await body())?.[0]);
  await go('현장 점검');
  await row(W, '방화문 기록').waitFor();
  ok('허가한 폴더의 메모가 보인다', !SECRET.test(await body()));
  await W.keyboard.press('Control+Shift+F');
  const find = W.getByRole('textbox', { name: 'Search' });
  for (const q of ['가족', '통장', '견적', '연락처']) {
    await find.fill(q);
    await W.waitForTimeout(250);
    ok(`'${q}'(을)를 찾아도 나오지 않는다`, await W.locator('article').count() === 0);
  }
  await find.fill('펌프');
  await row(W, '집수정 펌프').waitFor();
  await W.keyboard.press('Escape');
  for (const k of ['Alt+2', 'Alt+3', 'Alt+5', 'Alt+6', 'Alt+7', 'Control+,']) await W.keyboard.press(k);
  await W.waitForTimeout(300);
  ok('단축키로도 다른 곳이 열리지 않는다', await W.getByRole('dialog').count() === 0 && !SECRET.test(await body()) && !/Reminders|Recent|Proposal|일기|가계부/.test(await W.locator('.topbar').innerText()), await W.locator('.topbar').innerText());
});

const chip = (p, text) => p.locator('.cal-item', { hasText: text }).first();
await step('캘린더의 일정을 보고 고친다', async () => {
  await go('Calendar');
  await chip(W, '주간 회의').waitFor();
  ok('휴대폰 캘린더와 구글 일정이 보이고, 리마인더는 보이지 않는다', await chip(W, '독서 모임').count() === 1 && await W.locator('.cal-item', { hasText: '소화기' }).count() === 0);
  const t = await W.locator('body').innerText();
  ok('계정 이름이나 비공개 주소가 없고, 캘린더를 잇거나 고치는 단추도 없다', !SECRET.test(t) && !/캘린더 추가|캘린더 연결|^Edit$/m.test(t), SECRET.exec(t)?.[0]);
  await w.shot('room-06-calendar');
  await chip(W, '주간 회의').click();
  await W.getByRole('button', { name: '고치기' }).click();
  const f = W.getByRole('dialog', { name: '일정 고치기' });
  await f.getByLabel('일정 제목').fill('주간 회의 옮김');
  await f.getByRole('button', { name: '저장' }).click();
  await chip(W, '주간 회의 옮김').waitFor();
  await W.keyboard.press('Escape');
  await settle(W);
  await synced(M);
  await settle(W);
  ok('고친 일정이 원래 자리에 맡겨지고 이 화면에서도 그대로다', keys().filter((k) => k.startsWith(`${BOX.toLowerCase()}/calendar/edits/`)).length === 1 && await chip(W, '주간 회의 옮김').count() === 1, keys().filter((k) => k.includes('edits')).join());
  await go('Inbox');
});

await step('회사 네트워크가 잠깐 끊었다', async () => {
  expected.push('ERR_EMPTY_RESPONSE', 'ERR_CONNECTION');
  const line = W.locator('.room-line');
  await go('Inbox');
  await openOn(W, 'Inbox의 메모');
  // 쉬던 연결을 말없이 끊는 네트워크: 몇 번은 되지 않고 그 뒤로는 된다
  let n = 0;
  mock.state.cut = () => (n++ < 6 ? 'before' : null);
  await type(W, ' 끊긴 사이에 쓴 글');
  let seen = 0;
  for (let i = 0; i < 40; i++) { seen += await line.count(); await W.waitForTimeout(200); }
  ok('잠깐 끊긴 것은 알리지 않고 바로 다시 한다', !seen && n > 6 && [...mock.files.values()].length > 0, `${seen} ${n}`);
  mock.state.cut = () => 'before';
  await type(W, ' 더 쓴 글');
  await line.waitFor({ timeout: 40000 });
  const t = await line.innerText();
  ok('오래 되지 않으면 까닭과 올리지 못한 수를 알린다', /연결이 자꾸 끊깁니다/.test(t) && /올리지 못한 것이 \d+개/.test(t) && /창을 닫지 마세요/.test(t), t);
  await w.shot('room-05-stuck');
  mock.state.cut = null;
  await line.waitFor({ state: 'detached', timeout: 15000 });
  ok('풀리면 10초 안에 저절로 이어지고 알림이 사라진다', true);
  await W.keyboard.press('Escape');
});

await step('이 브라우저에 아무것도 남지 않는다', async () => {
  const s = await stored(W);
  ok('저장소를 만들지 않는다', s.names.length === 0, s.names.join());
  ok('적어 둔 것이 없다', !s.local.length && !s.session.length && !s.cookie, `${s.local} ${s.session} ${s.cookie}`);
  ok('보관한 것은 프로그램 파일뿐이다', s.kept.every((u) => new URL(u).pathname.startsWith(new URL(W.url()).pathname) && !/\/2\/|token/.test(u)), s.kept.join());
  ok('탭 이름과 주소에도 메모가 없다', s.title === 'Journal' && !/방화문|Inbox의/.test(decodeURIComponent(s.url)), `${s.title} ${s.url}`);
  const [net, raw] = [await wire.read(), await M.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('journal'); q.onsuccess = () => r(q.result); });
    const x = await new Promise((r) => { const q = db.transaction('kv').objectStore('kv').get('safe'); q.onsuccess = () => r(q.result); });
    db.close();
    return x.raw;
  })];
  const leak = /방화문|층마다|펌프|현장 점검|지하층|Inbox의|전화할|주간 회의|독서 모임/.exec(net)?.[0] ?? SECRET.exec(net)?.[0] ?? (net.includes(raw) ? '원래 열쇠' : /refresh-\w+/.exec(net)?.[0]);
  ok('통신을 풀어 봐도 글, 폴더 이름, 일정, 열쇠, 오래가는 연결이 보이지 않는다', net.includes('JNS1') && raw.length > 40 && !leak, leak);
});

await step('할 수 없는 일의 단추는 나오지 않는다', async () => {
  await side().locator('.side-item[data-drop="folder:f-work"]').hover();
  ok('폴더의 메뉴가 없다', await side().getByRole('button', { name: /폴더 메뉴|태그 메뉴|새 태그/ }).count() === 0);
  await go('현장 점검');
  ok('새 폴더 단추가 없다', await W.locator('.topbar').getByRole('button', { name: '새 폴더' }).count() === 0);
  await openOn(W, '방화문 기록');
  await W.locator('.editor-top').getByRole('button', { name: '메뉴', exact: true }).last().click();
  const menu = await W.locator('.note-menu').innerText();
  ok('잠그기, 일정 잇기, AI에 관한 것이 없다', !/메모 잠금|일정 잇기|Claude|AI/.test(menu) && /메모 사본 만들기/.test(menu), menu);
  await w.shot('room-07-menu');
  await W.locator('.note-menu').getByRole('button', { name: /^폴더/ }).click();
  await W.locator('.folder-menu').getByRole('button', { name: '현장 점검 펼치기' }).click();
  const f = await W.locator('.folder-menu').innerText();
  ok('Inbox와 허가한 폴더 안에서만 옮길 수 있다', /Inbox/.test(f) && /현장 점검/.test(f) && /지하층/.test(f) && !/집안일|입찰|새 폴더/.test(f), f);
  await W.keyboard.press('Escape');
  await W.keyboard.press('Escape');
  await W.locator('.editor').waitFor({ state: 'detached' });
});

const shutNote = async (p = W) => { await p.keyboard.press('Escape'); await p.locator('.editor').waitFor({ state: 'detached' }); };
/** 휴대폰의 왼쪽 메뉴 */
const goM = async (name) => {
  const l = M.locator('.side').getByRole('button', { name: new RegExp(`^${name}`) }).last();
  if (!await l.isVisible() || (await l.boundingBox()).x < 0) await M.getByRole('button', { name: '메뉴', exact: true }).first().click();
  await l.click();
};
await step('서로 고친 것이 오간다', async () => {
  await openOn(W, '방화문 기록');
  await type(W, ' 여기서 고침');
  await shutNote();
  await go('Inbox');
  await W.getByRole('button', { name: '새 메모' }).first().click();
  await type(W, '여기서 새로 쓴 글');
  await shutNote();
  await settle(W);
  await synced(M);
  await goM('Recent');
  await row(M, '여기서 새로 쓴 글').waitFor();
  ok('휴대폰이 동기화하면 원래 메모에 들어온다', /층마다 사진으로 남긴다 여기서 고침/.test(await row(M, '방화문 기록').innerText()), await row(M, '방화문 기록').innerText());
  await row(M, '집수정 펌프').click();
  await type(M, ' 휴대폰에서 고침');
  await M.keyboard.press('Escape');
  await synced(M);
  await settle(W);
  await go('현장 점검');
  await side().getByRole('button', { name: '현장 점검 펼치기' }).click().catch(() => {});
  await go('지하층');
  await row(W, '휴대폰에서 고침').waitFor();
  ok('휴대폰에서 고친 것도 온다', true);
});

await step('Inbox의 메모를 보관하고 지우고 폴더로 옮긴다', async () => {
  await goM('Inbox');
  for (const t of ['보관할 글', '지울 글', '옮길 글']) {
    await M.getByRole('button', { name: '새 메모' }).last().click();
    await type(M, t);
    await shutNote(M);
  }
  await synced(M);
  await go('Inbox');
  await settle(W);
  await row(W, '옮길 글').waitFor();
  await openOn(W, '보관할 글');
  await W.keyboard.press('Control+E');
  await row(W, '보관할 글').waitFor({ state: 'detached' });
  if (await W.locator('.editor').count()) await shutNote();
  await openOn(W, '지울 글');
  await W.locator('.editor-top').getByRole('button', { name: '메뉴', exact: true }).last().click();
  const del = W.locator('.note-menu').getByRole('button', { name: /삭제|지우기|Deleted/ });
  await del.first().click();
  await row(W, '지울 글').waitFor({ state: 'detached' });
  if (await W.locator('.editor').count()) await shutNote();
  await openOn(W, '옮길 글');
  await W.locator('.editor-top').getByRole('button', { name: '메뉴', exact: true }).last().click();
  await W.locator('.note-menu').getByRole('button', { name: /^폴더/ }).click();
  await W.locator('.folder-menu').getByRole('button', { name: /^현장 점검$/ }).click();
  await W.waitForTimeout(200);
  while (await W.locator('.editor').count()) { await W.keyboard.press('Escape'); await W.waitForTimeout(150); }
  await row(W, '옮길 글').waitFor({ state: 'detached' });
  await go('현장 점검');
  await row(W, '옮길 글').waitFor();
  await settle(W);
  await synced(M);
  await goM('Archive');
  await row(M, '보관할 글').waitFor();
  await goM('Deleted');
  await row(M, '지울 글').waitFor();
  ok('휴대폰에서 Archive와 Deleted, 폴더에 그대로 들어 있다', true);
  await goM('Inbox');
  ok('Inbox에서는 빠졌다', await M.locator('article', { hasText: /보관할 글|지울 글|옮길 글/ }).count() === 0);
});

await step('허가를 바꾸면 열려 있는 화면에 바로 나타난다', async () => {
  await permit('입찰 서류', true);
  await synced(M);
  await settle(W);
  await side().getByRole('button', { name: /^입찰 서류/ }).waitFor();
  await go('입찰 서류');
  await row(W, '견적 비교').waitFor();
  ok('새로 허가한 폴더가 메뉴와 메모로 나타난다', true);
  await permit('입찰 서류', false);
  await synced(M);
  await settle(W);
  await side().getByRole('button', { name: /^입찰 서류/ }).waitFor({ state: 'detached' });
  const t = await W.locator('body').innerText();
  ok('허가를 거두면 보고 있던 메모까지 사라진다', !SECRET.test(t) && !SECRET.test((await stored(W)).text), SECRET.exec(t)?.[0]);
});

const shift = (p, ms) => p.evaluate((x) => { window.__shift = x; document.dispatchEvent(new Event('visibilitychange')); }, ms);
/** 그때까지 휴대폰도 PC도 켜 둔 채로 시간이 흐른다 */
async function pass(...hours) {
  for (const h of hours) {
    await shift(M, h * HOUR);
    await synced(M);
    await shift(W, h * HOUR);
    await settle(W);
  }
}
await step('쓰는 동안에는 남은 시간을 보이지 않는다', async () => {
  await go('지하층');
  await openOn(W, '집수정 펌프');
  // 휴대폰이 중간에 새 연결을 넣어 두면 네 시간이 지나도 끊기지 않는다
  await pass(2.5, 5, 7.8);
  const t = await W.locator('body').innerText();
  ok('짧은 연결이 끝나도 휴대폰이 넣어 둔 것으로 이어 쓰고, 알리는 줄도 없다', await W.locator('.room-line').count() === 0 && !/뒤에 로그아웃|까지 쓸 수/.test(t), await W.locator('.room-line').allInnerTexts());
  const calls = [];
  const count = (r) => /\/2\//.test(r.url()) && calls.push(r.url());
  W.on('request', count);
  await W.waitForTimeout(4000);
  W.off('request', count);
  ok('가만히 두면 쉬지 않고 동기화하지 않는다', calls.length < 12, `${calls.length} ${[...new Set(calls)].join()}`);
});

await step('시간이 끝나면 가리고, 다시 찍으면 이어 쓴다', async () => {
  mock.state.cut = () => 'before';
  expected.push('ERR_EMPTY_RESPONSE', 'ERR_CONNECTION');
  await type(W, ' 올리지 못한 글');
  await W.waitForTimeout(600);
  await shift(W, 8.1 * HOUR);
  await W.getByText('올리지 못한 것이').waitFor({ timeout: 30000 });
  const t = await W.locator('body').innerText();
  ok('메모가 화면에 남지 않는다', !/방화문|펌프|소화기|현장 점검|올리지 못한 글|Inbox/.test(t) && /올리지 못한 것이 [12]개/.test(t) && !PURPOSE.test(t), t);
  await W.waitForTimeout(3500);
  ok('그 뒤에 울린 메모의 제목도, 전에 뜬 말도 나오지 않는다', await W.locator('.toast').count() === 0, (await W.locator('.toasts').allInnerTexts()).join());
  mock.state.cut = null;
  await w.shot('room-10-over');
  if (!RELAY) return shift(M, 0);
  await shift(M, 8.1 * HOUR);
  await W.getByRole('button', { name: /새 QR 보이기|코드 없이 로그인/ }).first().click({ timeout: 3000 }).catch(() => {});
  await allow(await scan(W), W);
  await shut(M);
  await go('지하층').catch(() => {});
  await side().getByRole('button', { name: /^Inbox/ }).waitFor({ timeout: 20000 });
  await settle(W);
  if (await W.locator('.editor').count()) await shutNote();
  await side().getByRole('button', { name: '현장 점검 펼치기' }).click({ timeout: 1000 }).catch(() => {});
  await go('지하층');
  await row(W, '올리지 못한 글').waitFor({ timeout: 20000 });
  ok('쓰던 글이 그대로 있다', true);
  await settle(W);
  await synced(M);
  await goM('Recent');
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
  ok('올릴 것이 없으면 저절로 첫 화면으로 돌아간다', !/올리지 못한/.test(await W.locator('body').innerText()));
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
async function reopen() {
  const a = await scan(W);
  await allow(a, W);
  await shut(a);
  await row(W, 'Inbox의 메모').waitFor({ timeout: 20000 });
}
/** 허가한 폴더의 메모를 연다 */
async function openDeep(t) {
  await go('현장 점검');
  await openOn(W, t);
}
await step('창을 새로 열면 로그아웃된다', async () => {
  if (!RELAY) await newPc();
  await reopen();
  dialogs.length = 0;
  await W.reload();
  await W.getByRole('main', { name: '로그인' }).waitFor();
  ok('새로고침하면 로그인 화면이다', await W.locator('article').count() === 0 && !dialogs.length, dialogs.join());
  await reopen();
  await openDeep('방화문 기록');
  mock.state.cut = () => 'before';
  await type(W, ' 닫으면 사라질 글');
  await W.waitForTimeout(1800);
  await W.reload();
  mock.state.cut = null;
  ok('올리지 못한 글이 있으면 닫기 전에 묻는다', dialogs.includes('beforeunload'), dialogs.join());
  await W.getByRole('main', { name: '로그인' }).waitFor();
});

await step('로그아웃과 휴대폰에서 끊기', async () => {
  await reopen();
  await go('로그아웃');
  await W.getByRole('main', { name: '로그인' }).waitFor({ timeout: 15000 });
  ok('메뉴 맨 아래에서 로그아웃하면 첫 화면으로 돌아간다', (await stored(W)).names.length <= 1);
  await reopen();
  const s = await setting(M, TAB);
  await s.locator('.lent').scrollIntoViewIfNeeded();
  ok('휴대폰에 언제까지 로그인되어 있는지 보인다', /까지 로그인되어 있습니다/.test(await s.locator('.lent').innerText()), await s.locator('.lent').innerText());
  await ph.shot('room-11-lent');
  const cut = async () => {
    await s.getByRole('button', { name: '지금 로그아웃시키기' }).click();
    await s.locator('.lent').waitFor({ state: 'detached', timeout: 15000 });
    // 휴대폰이 이어 쓸 연결을 지운 다음에 PC가 알게 한다
    for (let i = 0; i < 100 && keys().some((k) => k.endsWith('/pass.json')); i++) await M.waitForTimeout(100);
    await w.ctx.setOffline(false);
    await W.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))).catch(() => {});
  };
  // 인터넷이 끊긴 PC에서 쓰던 글이 남아 있을 때
  expected.push('ERR_INTERNET_DISCONNECTED');
  await openDeep('방화문 기록');
  await w.ctx.setOffline(true);
  await type(W, ' 끊기 직전에 쓴 글');
  await W.waitForTimeout(600);
  await cut();
  await W.getByText('올리지 못한 것이').waitFor({ timeout: 30000 });
  const t = await W.locator('body').innerText();
  ok('휴대폰에서 끊으면 메모가 화면에서 사라지고, 올리지 못한 글이 있다고 알린다', !/방화문|펌프|소화기|현장 점검|직전에/.test(t) && /올리지 못한 것이 1개/.test(t), t);
  await w.shot('room-12-lost');
  await shutSetting();
  await allow(await scan(W), W);
  await shut(M);
  await side().getByRole('button', { name: /^Inbox/ }).waitFor({ timeout: 20000 });
  await settle(W);
  if (await W.locator('.editor').count()) await shutNote();
  await go('현장 점검');
  await row(W, '끊기 직전에 쓴 글').waitFor();
  await settle(W);
  await synced(M);
  await goM('Recent');
  await M.locator('article', { hasText: '끊기 직전에 쓴 글' }).first().waitFor();
  ok('QR을 다시 찍으면 그 글이 원래 메모에 들어간다', await M.locator('article', { hasText: '방화문 기록' }).count() === 1);
  await setting(M, TAB);
  await cut();
  await W.getByRole('main', { name: '로그인' }).locator('svg.qr').waitFor({ timeout: 30000 });
  ok('올릴 것이 없으면 휴대폰에서 끊자마자 로그아웃된다', !/방화문|펌프|소화기|현장 점검|올리지/.test(await W.locator('body').innerText()) && !/방화문|펌프|소화기|현장 점검/.test((await stored(W)).text));
  const at = () => keys().filter((k) => k.includes('/rooms/'));
  ok('끊는 순간 이어 쓸 연결부터 없앤다', !at().some((k) => k.endsWith('/pass.json')), at().join());
  await shift(M, 3 * 60_000);
  await synced(M);
  ok('끊긴 방은 드롭박스에서도 지운다', !at().length, at().join());
  await shift(M, 0);
  await shutSetting();
});

if (RELAY && !process.env.REAL_RELAY) await step('전달함이 막힌 곳에서 코드로', async () => {
  await newPc();
  mock.state.relayDown = 'blocked';
  await W.reload();
  await W.getByLabel('코드', { exact: true }).waitFor({ timeout: 15000 });
  const t = await W.locator('body').innerText();
  ok('막혔을 때의 말에도 쓰임을 알 만한 것이 없다', !PURPOSE.test(t) && !/Journal|메모/.test(t), t);
  const a = await scan(W);
  await allow(a, W, true);
  await row(W, 'Inbox의 메모').waitFor({ timeout: 20000 });
  ok('코드로도 허가한 것만 연다', !SECRET.test(await W.locator('body').innerText()) && (await stored(W)).names.length === 0);
  const net = await wire.read();
  ok('코드로 로그인할 때도 오래가는 연결이 지나가지 않는다', /brief-code/.test(net) && !/refresh_token|refresh-\w+/.test(net), /.{80}refresh.{40}/.exec(net)?.[0]);
  await w.shot('room-13-code');
  mock.state.relayDown = null;
});

await step('1차 로그인한 화면에서 2차 로그인', async () => {
  if (!RELAY) { await newPc(); await reopen(); }
  // 진짜 전달함을 거칠 때는 바로 앞의 코드 단계가 없어 로그아웃된 채다
  if (process.env.REAL_RELAY) {
    await allow(await scan(W), W);
    await shut(M);
    await side().getByRole('button', { name: /^Inbox/ }).waitFor({ timeout: 20000 });
    await settle(W);
  }
  await openDeep('방화문 기록');
  await type(W, ' 2차 로그인 직전에 쓴 글');
  await shutNote();
  await drop(mock, w.ctx);
  const [b0] = [keys().length];
  await go('2차 로그인');
  const d = W.getByRole('dialog', { name: '2차 로그인' });
  await d.waitFor();
  await w.shot('room-14-second');
  if (await d.getByLabel('App key').count()) await d.getByLabel('App key').fill('testkey');
  await d.getByRole('button', { name: 'Dropbox로 로그인' }).click();
  await side().getByRole('button', { name: /^Recent/ }).waitFor({ timeout: 30000 });
  ok('다시 QR을 찍거나 복구 열쇠를 넣지 않고 모든 메뉴가 열린다', b0 > 0 && /Drive/.test(await side().innerText()) && !/2차 로그인/.test(await side().innerText()) && /로그아웃/.test(await side().innerText()), await side().innerText());
  await synced(W);
  await go('Recent');
  await row(W, '가족 여행 계획').waitFor();
  await row(W, '2차 로그인 직전에 쓴 글').waitFor();
  ok('허가하지 않았던 메모도 보이고, 쓰던 글도 그대로다', true);
  ok('이 기기에 저장한다', (await stored(W)).names.includes('journal'));
  await w.shot('room-15-after');
  await W.reload();
  await row(W, '집 대출 서류').waitFor({ timeout: 15000 });
  ok('창을 새로 열어도 로그인되어 있고, 잠금 암호를 묻지 않는다', await W.locator('input[type=password]').count() === 0);
});

await finish();
