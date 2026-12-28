// 메모 암호화와 로그인: 준비, 옮기기, QR과 복구 열쇠로 열기, 클로드 연결, 로그아웃 시험: node test/e2e-safe.mjs [스크린샷 폴더]
// LIVE로 전달함이 없는 판을 시험하면 새 PC에서 QR을 찍고 코드를 옮겨 적는다. App key가 든 판이라 적는 칸이 없다.
import { readFileSync } from 'node:fs';
import jsQR from 'jsqr';
import { allow, codeFor, devices, fakeAndroid, LIVE, newDrawing, seed, setting, start } from './e2e-lib.mjs';

// NO_RELAY=1이면 전달함을 만들지 않은 게시본처럼 코드로만 로그인한다
process.env.VITE_RELAY = process.env.NO_RELAY ? '' : 'journal-test';
process.env.VITE_SAFE_KEY = process.env.NO_RELAY ? 'safekey12345abc' : '';
/** 전달함이 든 판인지 */
const RELAY = !process.env.NO_RELAY && (!LIVE || !!process.env.LIVE_RELAY);

const { mock, ok, step, device, connect, synced, finish, expected } = await start('safe', 9081);
const BOX = '/앱/Journal Safe 7';
const TAB = '잠금과 암호화';
const PW = '긴 암호 12345';
mock.state.box = BOX;
mock.put('/Journal/meta.json', JSON.stringify({
  folders: [{ id: 'f-work', name: '현장 점검', parentId: 'root-notes', updatedAt: 1 }, { id: 'f-home', name: '집안일', parentId: 'root-notes', updatedAt: 1 }, { id: 'f-kid', name: '아이 학교', parentId: 'f-home', updatedAt: 1 }],
  tags: [], updatedAt: 1
}));
seed(mock, [
  { title: '배수 펌프 점검', body: '두 대 모두 자동으로 돌려 본다', at: '2026-12-20T10:00:00+09:00' },
  { title: '방화문 기록', body: '층마다 사진으로 남긴다', at: '2026-12-21T10:00:00+09:00', folderId: 'f-work', archived: true, archivedAt: 1 },
  { title: '가족 여행 계획', body: '숙소를 알아본다', at: '2026-12-22T10:00:00+09:00', folderId: 'f-kid', archived: true, archivedAt: 1 },
  { title: '비공개 메모', body: 'Claude에게 보이지 않을 글', at: '2026-12-23T10:00:00+09:00' }
]);
const pc = await device({ viewport: { width: 1280, height: 860 } });
const ph = await device({ ...devices['Pixel 7'], init: fakeAndroid });
/** 암호화하기 전부터 쓰던 태블릿 */
const tab = await device({ viewport: { width: 1180, height: 800 } });
const [P, M, T] = [pc.page, ph.page, tab.page];
const row = (p, t) => p.locator('article', { hasText: t }).first();
const keys = () => [...mock.files.keys()];
const text = (k) => mock.files.get(k).data.toString('latin1');
const inBox = (k) => k.startsWith(`${BOX.toLowerCase()}/`);
const claude = () => keys().filter((k) => k.startsWith('/journal/claude/')).map((k) => mock.files.get(k).data.toString('utf8')).join('\n');
/** 이 브라우저의 저장소에 있는 모든 것 */
const stored = (p) => p.evaluate(async () => {
  const out = [JSON.stringify(localStorage), JSON.stringify(sessionStorage)];
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((r) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); });
    for (const s of db.objectStoreNames) {
      const all = await new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
      out.push(JSON.stringify(all, (k, v) => (v instanceof ArrayBuffer ? new TextDecoder().decode(v) : ArrayBuffer.isView(v) ? new TextDecoder().decode(v) : v)));
    }
    db.close();
  }
  return out.join('\n');
});
let spare = '';
let W, w, wire;
/** 암호화 폴더의 App key. 게시된 판에는 진짜가 들어 있다 */
const SAFE = LIVE ? /^[a-z0-9]{15}$/ : /^safekey12345abc$/;
const fillKey = async (d) => { const i = d.getByLabel('암호화 폴더 App key'); if (await i.count()) await i.fill('safekey12345abc'); };
/** 회사가 통신을 풀어 본다고 치고, 그 화면이 드롭박스와 전달함과 주고받는 것을 모두 적는다 */
function tap(p) {
  const all = [];
  const add = (f) => all.push(f().catch(() => ''));
  const both = (b) => (b ? b.toString('latin1') + b.toString('utf8') : '');
  const away = (u) => /\/2\/|oauth2|\/v1\/projects/.test(u);
  p.on('request', (r) => away(r.url()) && add(async () => `${r.url()} ${JSON.stringify(await r.allHeaders())} ${both(r.postDataBuffer())}`));
  p.on('response', (r) => away(r.url()) && add(async () => both(await r.body())));
  return { read: async () => (await Promise.all(all)).join('\n') };
}
/** 휴대폰이 가진, 메모를 푸는 열쇠 */
const dataKey = async () => /"raw":"([^"]{40,})"/.exec(await stored(M))[1];
/** 화면에 뜬 QR을 카메라처럼 그림으로 읽는다 */
const reader = await (await device({ fresh: true, bypassCSP: true })).page;
async function read(p) {
  const png = (await p.locator('svg.qr').first().screenshot()).toString('base64');
  const { data, w, h } = await reader.evaluate(async (b) => {
    const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${b}`)).blob());
    const c = new OffscreenCanvas(i.width, i.height).getContext('2d');
    c.drawImage(i, 0, 0);
    return { data: [...c.getImageData(0, 0, i.width, i.height).data], w: i.width, h: i.height };
  }, png);
  return jsQR(Uint8ClampedArray.from(data), w, h)?.data ?? '';
}
const shownNumber = (p) => p.locator('.qr-pair .pair-number').first().innerText();
/** QR의 주소를 휴대폰의 Journal이 연 것처럼 한다. @returns 허용 창 */
async function scan(p, url) {
  if (!url) { await p.locator('svg.qr').first().waitFor(); url = await read(p); }
  await M.evaluate((pair) => { window.phone.next = { actions: [], openId: null, query: null, go: null, pair }; window.wakes.forEach((f) => f()); }, url.split('#in=')[1] ?? url);
  const d = M.getByRole('dialog', { name: '로그인 허용' });
  await d.waitFor();
  await d.getByText('확인하는 중…').waitFor({ state: 'detached' });
  return d;
}
/** 모든 메모를 여는 것으로 허용한다. 고른 폴더만 여는 것은 e2e-room이 본다 */
const yes = async (d) => {
  const all = d.getByRole('button', { name: '모든 메모' });
  if (await all.count()) await all.click();
  await d.getByRole('button', { name: '같습니다. 모두 허용' }).click();
};
/** 드롭박스 화면에 다녀오는 로그인 */
async function dropboxLogin(p, scope = p) {
  await allow(mock, p.context());
  const key = scope.getByLabel('App key', { exact: true });
  if (await key.count()) await key.fill('testkey');
  await scope.getByRole('button', { name: 'Dropbox로 로그인' }).first().click();
}
const write = async (p, t) => {
  await p.getByRole('button', { name: '새 메모' }).first().click();
  await p.locator('.ProseMirror').click();
  await p.keyboard.type(t);
  await p.keyboard.press('Escape');
  await p.locator('.editor').waitFor({ state: 'detached' });
};

await step('준비', async () => {
  await connect(P);
  await synced(P);
  await connect(M);
  await synced(M);
  await connect(T);
  await synced(T);
});

await step('Claude에게 보이지 않기', async () => {
  await row(P, '비공개 메모').click();
  await P.locator('.title-input').waitFor();
  await P.locator('.editor-top').getByRole('button', { name: '메뉴' }).click();
  await P.getByRole('button', { name: 'Claude에게 보이지 않기' }).waitFor();
  await pc.shot('safe-01-menu');
  await P.getByRole('button', { name: 'Claude에게 보이지 않기' }).click();
  await P.keyboard.press('Escape');
  await synced(P);
  await P.waitForTimeout(400);
  await synced(P);
  ok('그 메모만 Claude용 사본에서 빠진다', !claude().includes('보이지 않을 글') && claude().includes('배수 펌프 점검'), claude().slice(0, 300));
  await synced(M);
  const x = mock.json('/journal/notes/seed-3.json');
  ok('설정이 메모에 남아 다른 기기에도 전해진다', x.unseen === true);
});

await step('암호화 준비', async () => {
  // 8.0에서 마지막으로 쓴 태블릿이 있다
  mock.put('/Journal/log/old-tablet.json', JSON.stringify({ v: 1, device: 'old-tablet', name: '태블릿 SM-X910', list: [{ at: Date.parse('2026-12-24T09:00:00+09:00'), id: 'x', what: 'edit', title: '회의' }] }));
  await P.evaluate(() => { window.open = (u) => ((window.__auth = u), null); });
  const d = await setting(P, TAB);
  await d.getByRole('heading', { name: '메모 암호화' }).waitFor();
  await pc.shot('safe-02-about');
  await d.getByRole('button', { name: '암호화 준비하기' }).click();
  await fillKey(d);
  await pc.shot('safe-03-app');
  await d.getByRole('button', { name: '드롭박스에서 허용하기' }).click();
  await d.getByLabel('암호화 폴더 코드').waitFor();
  const u = new URL(await P.evaluate(() => window.__auth));
  ok('암호화 폴더용 앱으로 허용을 청한다', SAFE.test(u.searchParams.get('client_id')) && u.searchParams.get('code_challenge_method') === 'S256' && !u.searchParams.has('redirect_uri'));
  await d.getByLabel('암호화 폴더 코드').fill('wrong');
  await d.getByRole('button', { name: '다음' }).click();
  await d.getByText('연결하지 못했습니다').waitFor();
  await d.getByLabel('암호화 폴더 코드').fill('app-code');
  await d.getByRole('button', { name: '다음' }).click();
  await d.getByRole('list', { name: '복구 열쇠' }).waitFor();
  const parts = await d.locator('.spare b').allInnerTexts();
  spare = parts.join('');
  ok('복구 열쇠는 네 글자씩 일곱 묶음이다', parts.length === 7 && parts.every((x) => /^[0-9A-HJKMNP-TV-Z]{4}$/.test(x)), parts.join('-'));
  await pc.shot('safe-04-spare');
  await d.getByRole('button', { name: '적었습니다' }).click();
  const asked = await d.locator('input[aria-label^="복구 열쇠"]').evaluateAll((l) => l.map((x) => Number(/(\d)번째/.exec(x.ariaLabel)[1])));
  ok('종이에 적었는지 두 묶음을 다시 묻는다', asked.length === 2 && asked[0] !== asked[1], asked.join());
  for (const n of asked) await d.getByLabel(`복구 열쇠 ${n}번째 묶음`).fill('0000');
  await d.getByRole('button', { name: '확인', exact: true }).click();
  ok('틀리면 넘어가지 않는다', await d.getByText('번째 묶음이 다릅니다').count() === 1);
  for (const n of asked) await d.getByLabel(`복구 열쇠 ${n}번째 묶음`).fill(` ${parts[n - 1].toLowerCase()} `);
  await d.getByRole('button', { name: '확인', exact: true }).click();
  await d.getByRole('button', { name: '암호화 시작' }).waitFor({ timeout: 15000 });
  ok('아직 아무것도 옮기지 않았다', keys().filter((k) => k.startsWith('/journal/notes/')).length === 4 && !keys().some((k) => inBox(k) && k.includes('/notes/')));
});

await step('기기 확인', async () => {
  const d = await setting(P, TAB);
  const list = d.getByRole('list', { name: 'Journal을 쓴 기기' });
  await list.waitFor();
  const all = await list.innerText();
  ok('쓴 기기와 버전을 보여 준다', /휴대폰/.test(all) && all.includes(`Journal ${JSON.parse(readFileSync('package.json', 'utf8')).version}`) && /태블릿 SM-X910/.test(all) && /8\.0이나 그 전/.test(all), all);
  const go = d.getByRole('button', { name: '암호화 시작' });
  await d.getByLabel('위 목록에 없는 기기에서는 Journal을 쓰지 않습니다').check();
  ok('옛 버전을 쓰는 기기가 있으면 시작하지 못한다', await go.isDisabled() && await d.getByText('태블릿 SM-X910에서 Journal을 8.3으로 올리고').count() === 1);
  await pc.shot('safe-05-devices');
  await d.getByLabel('이제 쓰지 않는 기기입니다').check();
  ok('쓰지 않는 기기로 정하면 시작할 수 있다', await go.isEnabled());
});

await step('옮기기', async () => {
  const d = await setting(P, TAB);
  // 지우는 데 오래 걸려도 그 사이에 다 지웠다고 하지 않는다
  mock.state.delay = (url) => (/delete/.test(url) ? 1200 : 0);
  await d.getByRole('button', { name: '암호화 시작' }).click();
  await d.getByText('원래 파일을 드롭박스에서 지우는 중').waitFor({ timeout: 30000 });
  ok('지우는 동안에는 다 지웠다고 하지 않는다', await d.getByText('원래 파일은 남아 있지 않습니다').count() === 0);
  // 화면이 다 지웠다고 말한 때에 정말로 다 지워져 있어야 한다
  await d.getByText('원래 파일은 남아 있지 않습니다').waitFor({ timeout: 30000 });
  mock.state.delay = 0;
  await pc.shot('safe-06-on');
  const left = keys().filter((k) => /^\/journal\/(notes|files|history|pack|log)\/|^\/journal\/meta\.json/.test(k));
  ok('원래 파일을 바로 지운다', left.length === 0, left.join());
  const sealed = keys().filter((k) => inBox(k) && !k.endsWith('/vault.json'));
  ok('암호화한 폴더의 파일은 모두 감싼 것이다', sealed.length > 4 && sealed.every((k) => text(k).startsWith('JNS1')), sealed.filter((k) => !text(k).startsWith('JNS1')).join());
  const plain = keys().filter((k) => !k.startsWith('/journal/claude/')).filter((k) => /배수 펌프|가족 여행|층마다/.test(mock.files.get(k).data.toString('utf8')));
  ok('Claude용 사본이 아니면 어디에도 글이 그대로 남지 않는다', plain.length === 0, plain.join());
  ok('열쇠 파일에 복구 열쇠가 없다', !new RegExp(spare).test(mock.files.get(`${BOX.toLowerCase()}/vault.json`).data.toString('utf8')));
  await P.keyboard.press('Escape');
  ok('메모는 그대로 보인다', await row(P, '배수 펌프 점검').count() === 1);
});

await step('쓰던 휴대폰을 복구 열쇠로 열기', async () => {
  await write(M, '휴대폰에서 쓰던 글');
  await M.locator('button.sync').dispatchEvent('click');
  const d = M.getByRole('dialog', { name: '암호화한 메모 열기' });
  await d.waitFor({ timeout: 8000 });
  await ph.shot('safe-07-ask');
  const plain = keys().filter((k) => /휴대폰에서 쓰던 글/.test(mock.files.get(k).data.toString('utf8')));
  ok('열기 전에는 글을 올리지 않는다', plain.length === 0, plain.join());
  await d.getByLabel('복구 열쇠').fill('0000-0000-0000-0000-0000-0000-0000');
  await d.getByRole('button', { name: '열기' }).click();
  await d.getByText('복구 열쇠가 맞지 않습니다').waitFor({ timeout: 8000 });
  await d.getByRole('button', { name: '나중에' }).click();
  await d.waitFor({ state: 'detached' });
  ok('나중에 하면 왼쪽 메뉴에 알린다', await M.locator('button.sync.locked').count() === 1);
  const s = await setting(M, TAB);
  await s.getByLabel('복구 열쇠').fill(spare.toLowerCase());
  await ph.shot('safe-08-phone-setting');
  await s.getByRole('button', { name: '열기' }).click();
  await s.getByText('폴더에 저장합니다').waitFor({ timeout: 15000 });
  await s.getByText('다른 기기에서 로그인하기').scrollIntoViewIfNeeded();
  await s.getByRole('button', { name: 'QR을 Journal로 바로 열기' }).click();
  ok('휴대폰 설정에서 링크를 켜는 화면을 연다', await M.evaluate(() => window.calls.links) === 1);
  await ph.shot('safe-09-phone-on');
  await M.keyboard.press('Escape');
  await M.keyboard.press('Escape');
  await synced(M);
  await synced(P);
  await row(P, '휴대폰에서 쓰던 글').waitFor();
  ok('열기 전에 쓴 글도 암호화해 올라가 다른 기기에 나온다', true);
});

await step('쓰던 태블릿을 QR로 열기', async () => {
  await T.locator('button.sync').dispatchEvent('click');
  const d = T.getByRole('dialog', { name: '암호화한 메모 열기' });
  await d.waitFor({ timeout: 8000 });
  await d.locator('svg.qr').waitFor();
  const n = await shownNumber(T);
  await tab.shot('safe-10-tablet-qr');
  const url = await read(T);
  ok('QR에는 웹 주소와 한 번 쓰는 열쇠만 들어 있다', /^http.*\/#in=[\w-]{86}\.d$/.test(url), url);
  const a = await scan(T, url);
  ok('두 화면에 같은 숫자가 보인다', /^[1-9]\d$/.test(n) && await a.locator('.pair-number').innerText() === n, n);
  await ph.shot('safe-11-allow');
  // 지문을 취소하면 아무것도 건네지 않는다
  await M.evaluate(() => { window.phone.answer = 'cancel'; });
  await yes(a);
  await a.getByText('본인 확인을 취소했습니다').waitFor();
  ok('지문을 취소하면 건네지 않는다', !keys().some((k) => k.includes('/in/')) && await M.evaluate(() => window.calls.confirm.length) === 1);
  await M.evaluate(() => { window.phone.answer = 'ok'; });
  await yes(a);
  await a.getByText('로그인했습니다').waitFor({ timeout: 15000 });
  await ph.shot('safe-12-allowed');
  await a.getByRole('button', { name: '닫기' }).last().click();
  await d.waitFor({ state: 'detached' });
  await synced(T);
  await row(T, '휴대폰에서 쓰던 글').waitFor();
  ok('쓰던 기기는 클로드 연결이 그대로다', /Drive/.test(await T.locator('.side').innerText()));
  ok('건넨 것은 받은 뒤에 지운다', !keys().some((k) => k.includes('/in/')));
});

/** 새 PC에서 로그인한다 */
async function newPc() {
  w = await device({ viewport: { width: 1280, height: 860 }, fresh: true });
  W = w.page;
  wire = tap(W);
  await W.getByRole('main', { name: '로그인' }).waitFor();
}
/** 휴대폰에서 허용한 다음 브라우저 잠금을 묻는 화면 */
async function answerLock(pw) {
  await W.getByText('휴대폰에서 허용했습니다').waitFor({ timeout: 15000 });
  if (!pw) return W.getByRole('button', { name: '암호 없이 열기' }).click();
  await W.getByLabel('새 암호').fill(pw);
  await W.getByLabel('암호 한 번 더').fill(pw);
  await W.getByRole('button', { name: '암호 정하고 열기' }).click();
}
/** 휴대폰의 드롭박스 화면에 나온 코드를 새 PC에 적는다 */
async function typeCode(a) {
  await a.getByRole('button', { name: '드롭박스에서 코드 보기' }).click();
  await a.getByRole('button', { name: '끝냈습니다' }).click();
  await W.getByLabel('휴대폰에 나온 코드').fill(codeFor(await M.evaluate(() => window.__auth)));
  await W.getByRole('button', { name: '로그인', exact: true }).click();
}
async function bySpare(p) {
  await p.getByText('휴대폰이 없을 때').click();
  await p.getByText('남이 관리하는 PC에서는 쓰지 마세요').waitFor();
  await dropboxLogin(p);
  await p.getByLabel('복구 열쇠').waitFor({ timeout: 10000 });
}

await step('새 PC에서 QR로 로그인', async () => {
  await newPc();
  ok('회사 PC라는 말이 없다', !/회사 PC/.test(await W.locator('body').innerText()));
  await W.locator('svg.qr').waitFor();
  const n = await shownNumber(W);
  await w.shot('safe-13-signin');
  if (!RELAY) await M.evaluate(() => { window.open = (u) => ((window.__auth = u), null); });
  const a = await scan(W);
  ok('새 PC의 숫자와 같은지 묻는다', await a.locator('.pair-number').innerText() === n, n);
  await yes(a);
  if (!RELAY) await typeCode(a);
  else {
    await a.getByText('로그인했습니다').waitFor({ timeout: 15000 });
    await a.getByRole('button', { name: '닫기' }).last().click();
    ok('전달함에 남는 것이 없다', mock.relay.size === 0);
  }
  await W.getByText('휴대폰에서 허용했습니다').waitFor({ timeout: 15000 });
  await w.shot('safe-13b-lock');
  ok('암호를 정할지 묻기 전에는 아무것도 저장하지 않는다', !/refresh-|JNS1|"raw"|"self"/.test(await stored(W)));
  await answerLock();
  await row(W, '배수 펌프 점검').waitFor({ timeout: 15000 });
  await W.locator('button.sync.idle').waitFor({ state: 'attached' });
  await w.shot('safe-14-lite');
  const side = await W.locator('.side').innerText();
  ok('일기, 가계부, 업무위키, Drive, 제안이 메뉴에 없다', !/Diary|일기|가계부|Wiki|Drive|Proposal/.test(side), side.replace(/\n/g, ' '));
  ok('메뉴 맨 아래에 클로드 연결이 있다', /클로드 연결$/.test(side.trim()), side.replace(/\n/g, ' '));
  const seen = await stored(W);
  ok('이 브라우저에 글이 그대로 남지 않는다', !/배수 펌프|가족 여행|층마다|refresh-/.test(seen), /배수 펌프|가족 여행|층마다|refresh-\w+/.exec(seen)?.[0]);
  await W.reload();
  await row(W, '배수 펌프 점검').waitFor({ timeout: 10000 });
  ok('로그아웃할 때까지 다시 묻지 않는다', await W.locator('svg.qr').count() === 0);
  await write(W, '회사에서 쓴 글');
  await synced(W);
  await synced(P);
  await row(P, '회사에서 쓴 글').waitFor();
  ok('여기서 쓴 글이 다른 기기에도 온다', true);
  const [net, key] = [await wire.read(), await dataKey()];
  const leak = /배수 펌프|두 대 모두|방화문|층마다|가족 여행|숙소를|회사에서 쓴 글|현장 점검|집안일/.exec(net)?.[0] ?? (net.includes(key) ? '메모를 푸는 열쇠' : '');
  ok('회사가 통신을 풀어 봐도 메모의 글, 폴더 이름, 메모를 푸는 열쇠가 보이지 않는다', net.includes('JNS1') && !leak, leak || String(net.length));
});

await step('숨길 것 고르기', async () => {
  const d = await setting(W, TAB);
  const tabs = await d.getByRole('tab').allInnerTexts();
  ok('메모 전체를 다루는 설정과 Claude 설정이 없다', !/찾기와 복구|백업|Claude/.test(tabs.join()), tabs.join());
  ok('일기와 가계부는 처음부터 숨긴다', await d.getByLabel('일기와 가계부').isChecked());
  await d.getByLabel('집안일').check();
  await w.shot('safe-15-hide');
  await W.keyboard.press('Escape');
  const find = W.getByRole('textbox', { name: 'Search' });
  await find.fill('가족 여행');
  await W.waitForTimeout(400);
  ok('숨긴 폴더 안의 폴더까지 찾기에 나오지 않는다', await W.locator('article').count() === 0);
  await find.fill('방화문');
  await row(W, '방화문 기록').waitFor();
  await W.keyboard.press('Escape');
  const d2 = await setting(W, TAB);
  await d2.getByLabel('일기와 가계부').uncheck();
  await W.keyboard.press('Escape');
  await W.locator('.side', { hasText: 'Diary' }).waitFor();
  ok('숨김을 풀면 일기 메뉴가 나온다', true);
});

await step('암호화한 스케치', async () => {
  const cad = async (p) => {
    await p.getByRole('button', { name: '더 보기' }).last().click();
    await p.getByRole('button', { name: /AutoCAD/ }).click();
    const d = p.getByRole('dialog', { name: 'AutoCAD로 보내기' });
    await d.waitFor();
    return d;
  };
  const shut = async (p) => {
    await p.locator('.cad-send').getByRole('button', { name: '취소', exact: true }).click();
    await p.getByRole('button', { name: '필기 닫기' }).click();
    await p.locator('.sheet').waitFor({ state: 'detached' });
  };
  await newDrawing(W, '제도');
  const b = await W.locator('.board').boundingBox();
  await W.mouse.move(b.x + 300, b.y + 300);
  await W.mouse.down();
  await W.mouse.move(b.x + 600, b.y + 304, { steps: 12 });
  await W.mouse.up();
  await W.locator('.keypad').waitFor();
  await W.keyboard.type('3000');
  await W.keyboard.press('Enter');
  await W.keyboard.press('Escape');
  let d = await cad(W);
  ok('QR로 로그인한 PC에서는 도면을 그 PC에만 저장한다', await d.getByRole('button', { name: '이 기기에 저장' }).count() === 1 && !/드롭박스/.test(await d.innerText()), await d.innerText());
  await w.shot('safe-15-cad');
  await shut(W);
  await W.getByLabel('제목', { exact: true }).fill('현장 도면');
  await W.keyboard.press('Escape');
  await synced(W);
  const ink = keys().filter((k) => k.endsWith('.ink'));
  ok('스케치도 암호화한 폴더에만 있다', ink.length > 0 && ink.every((k) => inBox(k) && text(k).startsWith('JNS1')), ink.join());
  await synced(P);
  await row(P, '현장 도면').click();
  await P.locator('.sheet-open').click();
  await P.locator('.kit').waitFor();
  d = await cad(P);
  ok('클로드를 연결한 기기에서는 드롭박스에 저장할 수 있고, 암호화하지 않는다고 알린다', await d.getByRole('button', { name: '드롭박스에 저장' }).count() === 1 && /도면은 암호화하지 않습니다/.test(await d.innerText()));
  await pc.shot('safe-16-cad-home');
  await shut(P);
  await P.keyboard.press('Escape');
});

const claudeBtn = (p) => p.locator('.side').getByRole('button', { name: /클로드 연결/ });
await step('클로드 연결과 끊기', async () => {
  await claudeBtn(W).click();
  const d = W.getByRole('dialog', { name: '클로드 연결' });
  await w.shot('safe-16-claude');
  await dropboxLogin(W, d);
  await W.locator('.side', { hasText: 'Drive' }).waitFor({ timeout: 15000 });
  await W.locator('button.sync.idle').waitFor({ state: 'attached' });
  const side = await W.locator('.side').innerText();
  ok('연결하면 Drive, Wiki, Proposal까지 나온다', /Drive/.test(side) && /Wiki/.test(side) && /Proposal/.test(side) && /클로드 연결\s*켜짐$/.test(side.trim()), side.replace(/\n/g, ' '));
  await w.shot('safe-17-claude-on');
  await W.locator('.side').getByRole('button', { name: 'Drive' }).click();
  const was = mock.state.revoked;
  await claudeBtn(W).click();
  await d.getByRole('button', { name: '연결 끊기' }).click();
  await d.waitFor({ state: 'detached', timeout: 15000 });
  await W.locator('.side', { hasText: 'Drive' }).waitFor({ state: 'detached' });
  await row(W, '배수 펌프 점검').waitFor();
  ok('끊으면 드롭박스 전체를 보는 연결을 없애고 암호화한 메모만 남긴다', mock.state.revoked === was + 1 && await W.locator('button.sync.idle').count() === 1);
  const seen = await stored(W);
  ok('끊은 뒤에도 글이 그대로 남지 않는다', !/배수 펌프|가족 여행|refresh-/.test(seen), /배수 펌프|가족 여행|refresh-\w+/.exec(seen)?.[0]);
});

await step('QR로 로그인한 기기 모두 로그아웃', async () => {
  const s = await setting(M, TAB);
  await s.getByText('로그인한 PC를 잃어버렸거나').click();
  await s.getByRole('button', { name: 'QR로 로그인한 기기 모두 로그아웃' }).click();
  await M.getByText('모두 로그아웃시켰습니다').waitFor();
  await M.keyboard.press('Escape');
  await M.keyboard.press('Escape');
  mock.state.appLost = true;
  await W.reload();
  await W.locator('button.sync.lost').waitFor({ timeout: 10000 });
  await W.locator('button.sync.lost').click();
  const d = W.getByRole('dialog', { name: 'Setting' });
  await d.getByText('이 기기는 로그아웃되었습니다').waitFor();
  ok('드롭박스 전체에 로그인하는 단추가 없다', await d.getByRole('button', { name: /Dropbox로 로그인|코드 받기/ }).count() === 0);
  mock.state.appLost = false;
  if (!RELAY) {
    // 전달함이 없으면 코드로 이어 준다
    await d.locator('svg.qr').waitFor();
    return;
  }
  await M.evaluate(() => { window.open = (u) => ((window.__auth = u), null); });
  const a = await scan(W);
  await yes(a);
  await a.getByText('건넬 연결이 없습니다').waitFor();
  await a.getByLabel('암호화 폴더 App key').fill('safekey12345abc');
  await a.getByRole('button', { name: '드롭박스에서 허용하기' }).click();
  await a.getByLabel('암호화 폴더 코드').fill('app-code');
  await ph.shot('safe-18-relink');
  await a.getByRole('button', { name: '다음' }).click();
  await a.getByText('로그인했습니다').waitFor({ timeout: 15000 });
  await a.getByRole('button', { name: '닫기' }).last().click();
  await W.getByText('다시 로그인했습니다').waitFor({ timeout: 10000 });
  await W.keyboard.press('Escape');
  await synced(W);
  ok('다시 허용하면 그 자리에서 이어서 쓴다', await row(W, '배수 펌프 점검').count() === 1);
});

await step('로그아웃', async () => {
  if (!RELAY) return;
  const d = await setting(W, '동기화');
  await d.getByRole('button', { name: '이 기기에서 로그아웃' }).click();
  await W.getByRole('main', { name: '로그인' }).waitFor({ timeout: 15000 });
  const seen = await stored(W);
  ok('이 브라우저에 아무것도 남기지 않는다', !/JNS1|safekey|vault|refresh-/.test(seen), /JNS1|safekey|vault|refresh-\w+/.exec(seen)?.[0]);
  ok('다른 기기의 메모는 그대로다', keys().filter((k) => inBox(k) && k.includes('/notes/')).length === 7, String(keys().filter((k) => inBox(k) && k.includes('/notes/')).length));
});

if (RELAY) {
  await step('전달함이 막힌 곳에서 코드로 로그인', async () => {
    mock.state.relayDown = 'blocked';
    expected.push('ERR_EMPTY_RESPONSE');
    await newPc();
    await W.getByLabel('휴대폰에 나온 코드').waitFor({ timeout: 10000 });
    await w.shot('safe-19-code');
    await M.evaluate(() => { window.open = (u) => ((window.__auth = u), null); });
    const a = await scan(W);
    await yes(a);
    await a.getByRole('button', { name: '드롭박스에서 코드 보기' }).click();
    await ph.shot('safe-20-code-phone');
    const u = new URL(await M.evaluate(() => window.__auth));
    ok('휴대폰은 새 PC에서만 통하는 코드를 받는다', u.searchParams.get('client_id') === 'safekey12345abc' && (await read(W)).endsWith(`.${u.searchParams.get('code_challenge')}`), u.href);
    await a.getByRole('button', { name: '끝냈습니다' }).click();
    await W.getByLabel('암호화 폴더 App key').fill('safekey12345abc');
    const old = await read(W);
    await W.getByLabel('휴대폰에 나온 코드').fill('wrong');
    await W.getByRole('button', { name: '로그인', exact: true }).click();
    await W.getByText('코드가 맞지 않거나').waitFor();
    await W.waitForTimeout(300);
    ok('틀리면 새 QR을 보인다', await read(W) !== old);
    const b = await scan(W);
    await yes(b);
    await typeCode(b);
    await W.getByText('휴대폰에서 허용했습니다').waitFor({ timeout: 15000 });
    await W.getByLabel('새 암호').fill('짧다');
    await W.getByRole('button', { name: '암호 정하고 열기' }).click();
    await W.getByText('8자 이상으로').waitFor();
    await W.getByLabel('새 암호').fill(PW);
    await W.getByLabel('암호 한 번 더').fill('다른 암호 1234');
    await W.getByRole('button', { name: '암호 정하고 열기' }).click();
    await W.getByText('두 암호가 서로 다릅니다').waitFor();
    await answerLock(PW);
    await row(W, '배수 펌프 점검').waitFor({ timeout: 15000 });
    ok('코드로도 로그인된다', !/Drive/.test(await W.locator('.side').innerText()));
    await W.locator('button.sync.idle').waitFor({ state: 'attached' });
    const seen = await stored(W);
    ok('암호를 정하면 이 PC에 푸는 열쇠를 남기지 않는다', seen.includes('"wrapped"') && !/"self"|refresh-|배수 펌프/.test(seen) && !seen.includes(await dataKey()), /"self"|refresh-\w+|배수 펌프/.exec(seen)?.[0]);
    await W.reload();
    await W.getByLabel('브라우저 잠금 암호').waitFor();
    ok('다시 열면 암호부터 묻는다', await W.locator('article').count() === 0);
    await W.getByLabel('브라우저 잠금 암호').fill(PW);
    await W.getByRole('button', { name: '열기' }).click();
    await row(W, '배수 펌프 점검').waitFor({ timeout: 10000 });
    ok('암호를 넣으면 이어서 쓴다', true);
    mock.state.relayDown = undefined;
  });

  await step('시간이 지난 QR과 허용하지 않은 QR', async () => {
    const x = await device({ viewport: { width: 1280, height: 860 }, fresh: true });
    const X = x.page;
    await X.clock.install();
    await X.reload();
    await X.locator('svg.qr').waitFor();
    const old = await read(X);
    const a = await scan(X, old);
    await a.getByRole('button', { name: '아니요' }).click();
    ok('아니요를 누르면 아무것도 건네지 않는다', mock.relay.size === 0);
    await X.clock.runFor(125_000);
    ok('휴대폰에서 폴더를 고르는 동안은 살아 있다', await X.locator('svg.qr').count() === 1);
    await X.clock.runFor(120_000);
    await X.getByText('시간이 지났습니다').waitFor();
    await x.shot('safe-21-late');
    await X.getByRole('button', { name: '새 QR 보이기' }).click();
    await X.locator('svg.qr').waitFor();
    ok('4분이 지나면 치우고 새 QR을 만든다', await read(X) !== old);
    await X.getByRole('button', { name: '로그인하지 않고 이 기기에서만 쓰기' }).click();
    await X.getByRole('button', { name: '새 메모' }).first().waitFor();
    ok('로그인하지 않고도 쓸 수 있다', true);
    // 휴대폰의 카메라가 브라우저로 열었다
    await X.goto(old);
    await X.reload();
    const link = X.getByRole('link', { name: 'Journal로 열기' });
    ok('브라우저가 열면 앱으로 넘기는 단추를 보인다', (await link.getAttribute('href')) === `intent://in/${old.split('#in=')[1]}#Intent;scheme=journal;package=app.journal.personal;end`);
    await x.shot('safe-22-open-app');
    const c = await scan(X, 'https://example.com/#in=abc').catch(() => null);
    ok('Journal의 QR이 아니면 알린다', !!c && await c.getByText('Journal의 로그인 QR이 아닙니다').count() === 1);
    await c?.getByRole('button', { name: '닫기' }).click();
  });

  await step('휴대폰 없이 로그인', async () => {
    await newPc();
    await bySpare(W);
    await w.shot('safe-23-spare');
    ok('복구 열쇠를 넣기 전에는 메모가 보이지 않는다', await W.locator('article').count() === 0);
    const was = mock.state.revoked;
    await W.getByLabel('복구 열쇠').fill(spare);
    await W.getByRole('button', { name: '열기' }).click();
    await row(W, '배수 펌프 점검').waitFor({ timeout: 15000 });
    await W.waitForTimeout(300);
    ok('드롭박스 전체를 보는 연결은 바로 끊는다', mock.state.revoked === was + 1 && !/Drive/.test(await W.locator('.side').innerText()), `${mock.state.revoked - was}`);
  });
}

await step('복구 열쇠 다시 만들기', async () => {
  const d = await setting(P, TAB);
  await d.getByRole('button', { name: '복구 열쇠 다시 만들기' }).click();
  const parts = await d.locator('.spare b').allInnerTexts();
  await d.getByRole('button', { name: '적었습니다' }).click();
  for (const n of await d.locator('input[aria-label^="복구 열쇠"]').evaluateAll((l) => l.map((x) => Number(/(\d)번째/.exec(x.ariaLabel)[1])))) await d.getByLabel(`복구 열쇠 ${n}번째 묶음`).fill(parts[n - 1]);
  await d.getByRole('button', { name: '확인', exact: true }).click();
  await P.getByText('복구 열쇠를 새로 만들었습니다').waitFor({ timeout: 10000 });
  await P.keyboard.press('Escape');
  await synced(M);
  ok('로그인한 기기는 묻지 않고 이어서 쓴다', await M.locator('button.sync.idle').count() === 1);
  await newPc();
  await bySpare(W);
  await W.getByLabel('복구 열쇠').fill(spare);
  await W.getByRole('button', { name: '열기' }).click();
  await W.getByText('복구 열쇠가 맞지 않습니다').waitFor({ timeout: 8000 });
  await W.getByLabel('복구 열쇠').fill(parts.join(' '));
  await W.getByRole('button', { name: '열기' }).click();
  await row(W, '배수 펌프 점검').waitFor({ timeout: 15000 });
  ok('새 복구 열쇠로만 열린다', true);
});

await step('암호화 끄기', async () => {
  const d = await setting(P, TAB);
  const off = d.locator('section', { has: P.getByRole('heading', { name: '암호화 끄기' }) });
  await off.getByRole('button', { name: '암호화 끄기' }).click();
  const go = off.getByRole('button', { name: '암호화 끄기 시작' });
  await off.getByRole('list', { name: 'Journal을 쓴 기기' }).waitFor();
  await off.getByLabel('위 목록에 없는 기기에서는 Journal을 쓰지 않습니다').check();
  ok('옛 버전을 쓰는 기기가 있으면 끄지 못한다', await go.isDisabled());
  await off.getByLabel('이제 쓰지 않는 기기입니다').check();
  await off.scrollIntoViewIfNeeded();
  await pc.shot('safe-24-off');
  // 도중에 인터넷이 끊긴다
  expected.push('ERR_EMPTY_RESPONSE');
  mock.state.cut = (url) => (url.includes('finish_batch') ? 'before' : null);
  await go.click();
  await off.getByText('암호화를 끄다가 멈췄습니다').waitFor({ timeout: 30000 });
  mock.state.cut = undefined;
  await off.scrollIntoViewIfNeeded();
  await pc.shot('safe-25-stopped');
  ok('멈추면 암호화한 것이 그대로 있다', keys().some((k) => inBox(k) && k.includes('/notes/')) && !keys().some((k) => k.startsWith('/journal/notes/')));
  await M.locator('button.sync').dispatchEvent('click');
  await M.waitForTimeout(700);
  const waits = await M.evaluate(() => document.querySelector('button.sync')?.outerHTML ?? '');
  ok('그동안 다른 기기는 기다린다', /암호화 작업이 끝나면/.test(waits), waits.slice(0, 300));
  await off.getByRole('button', { name: '이어서 끄기' }).click();
  await P.getByText('암호화를 끄고 메모를 원래 자리로 되돌렸습니다').waitFor({ timeout: 30000 });
  await d.getByRole('button', { name: '암호화 준비하기' }).waitFor();
  await pc.shot('safe-26-back');
  ok('암호화한 폴더를 비운다', !keys().some(inBox), keys().filter(inBox).join());
  ok('메모를 풀어 원래 자리에 둔다', keys().filter((k) => k.startsWith('/journal/notes/')).some((k) => mock.files.get(k).data.toString('utf8').includes('배수 펌프 점검')));
  await P.keyboard.press('Escape');
  await synced(P);
  ok('메모는 그대로 보인다', await row(P, '배수 펌프 점검').count() === 1);
  await synced(M);
  ok('다른 기기는 묻지 않고 이어진다', await M.locator('button.sync.idle').count() === 1 && await M.getByRole('dialog').count() === 0);
  await write(M, '암호화를 끈 뒤에 쓴 글');
  await synced(M);
  await synced(P);
  ok('두 기기가 계속 주고받는다', await row(P, '암호화를 끈 뒤에 쓴 글').count() === 1);
  await W.reload();
  await W.locator('button.sync').first().waitFor();
  // 앱 폴더만 보는 기기는 끈 것을 알 길이 없어 로그아웃되고, 드롭박스에 로그인한 기기는 저절로 이어진다
  const then = RELAY ? 'lost' : 'idle';
  await W.waitForTimeout(1200);
  await W.locator(`button.sync.${then}`).waitFor({ timeout: 15000 }).catch(() => {});
  await w.shot('safe-27-out');
  ok(RELAY ? 'QR로 로그인한 PC는 로그아웃된다' : '드롭박스와 복구 열쇠로 연 PC는 저절로 이어진다', await W.locator(`button.sync.${then}`).count() === 1 && await row(W, '배수 펌프 점검').count() === 1, await W.locator('button.sync').first().getAttribute('class'));
});

await finish();
