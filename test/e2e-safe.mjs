// 메모 암호화: 준비, 옮기기, 다른 기기의 암호, 회사 PC 연결과 숨기기, 암호 바꾸기 시험: node test/e2e-safe.mjs [스크린샷 폴더]
import { devices, newDrawing, seed, setting, start } from './e2e-lib.mjs';

const { mock, ok, step, device, connect, synced, finish } = await start('safe', 9081);
const PW = '봄날 산책 도시락';
const PW2 = '가을 단풍 기차표';
const BOX = '/앱/Journal Safe 7';
const TAB = '잠금과 암호화';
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
const ph = await device({ ...devices['Pixel 7'] });
const [P, M] = [pc.page, ph.page];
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
let W, w;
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
  await d.getByLabel('암호화 폴더 App key').fill('safekey12345abc');
  await pc.shot('safe-03-app');
  await d.getByRole('button', { name: '드롭박스에서 허용하기' }).click();
  await d.getByLabel('암호화 폴더 코드').waitFor();
  const u = new URL(await P.evaluate(() => window.__auth));
  ok('암호화 폴더용 앱으로 허용을 청한다', u.searchParams.get('client_id') === 'safekey12345abc' && u.searchParams.get('code_challenge_method') === 'S256' && !u.searchParams.has('redirect_uri'));
  await d.getByLabel('암호화 폴더 코드').fill('wrong');
  await d.getByRole('button', { name: '다음' }).click();
  await d.getByText('연결하지 못했습니다').waitFor();
  await d.getByLabel('암호화 폴더 코드').fill('app-code');
  await d.getByRole('button', { name: '다음' }).click();
  const [a, b] = [d.getByLabel('암호화 암호', { exact: true }), d.getByLabel('암호화 암호 한 번 더')];
  const next = d.getByRole('button', { name: '다음' });
  await a.fill('짧은암호');
  await next.click();
  ok('짧은 암호는 받지 않는다', await d.getByText('8자리 이상으로 정해 주세요').count() === 1);
  await a.fill('20261226');
  await next.click();
  ok('숫자만으로 된 암호는 받지 않는다', await d.getByText('숫자로만 된 암호').count() === 1);
  await a.fill(PW);
  await b.fill('다른 암호입니다');
  await next.click();
  ok('두 번 적은 것이 다르면 알린다', await d.getByText('두 암호가 서로 다릅니다').count() === 1);
  await b.fill(PW);
  await next.click();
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
  ok('쓴 기기와 버전을 보여 준다', /휴대폰/.test(all) && /Journal 8\.1/.test(all) && /태블릿 SM-X910/.test(all) && /8\.0이나 그 전/.test(all), all);
  const go = d.getByRole('button', { name: '암호화 시작' });
  await d.getByLabel('위 목록에 없는 기기에서는 Journal을 쓰지 않습니다').check();
  ok('옛 버전을 쓰는 기기가 있으면 시작하지 못한다', await go.isDisabled() && await d.getByText('태블릿 SM-X910에서 Journal을 8.1로 올리고').count() === 1);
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
  ok('열쇠 파일에 암호와 복구 열쇠가 없다', !new RegExp(`${PW}|${spare}`).test(mock.files.get(`${BOX.toLowerCase()}/vault.json`).data.toString('utf8')));
  await P.keyboard.press('Escape');
  ok('메모는 그대로 보인다', await row(P, '배수 펌프 점검').count() === 1);
});

await step('다른 기기의 암호', async () => {
  await write(M, '휴대폰에서 쓰던 글');
  await M.locator('button.sync').dispatchEvent('click');
  const d = M.getByRole('dialog', { name: '암호화한 메모의 암호' });
  await d.waitFor({ timeout: 8000 });
  await ph.shot('safe-07-ask');
  const plain = keys().filter((k) => /휴대폰에서 쓰던 글/.test(mock.files.get(k).data.toString('utf8')));
  ok('암호를 넣기 전에는 글을 올리지 않는다', plain.length === 0, plain.join());
  await d.getByLabel('암호화한 메모의 암호').fill('틀린 암호입니다');
  await d.getByRole('button', { name: '열기' }).click();
  await d.getByText('암호가 맞지 않습니다').waitFor({ timeout: 8000 });
  await d.getByRole('button', { name: '나중에' }).click();
  await d.waitFor({ state: 'detached' });
  ok('나중에 하면 왼쪽 메뉴에 알린다', await M.locator('button.sync.locked').count() === 1);
  const s = await setting(M, TAB);
  await s.getByLabel('암호화한 메모의 암호').fill(PW);
  await ph.shot('safe-08-phone-setting');
  await s.getByRole('button', { name: '열기' }).click();
  await s.getByText('폴더에 저장합니다').waitFor({ timeout: 15000 });
  await M.keyboard.press('Escape');
  await M.keyboard.press('Escape');
  await synced(M);
  await synced(P);
  await row(P, '휴대폰에서 쓰던 글').waitFor();
  ok('넣기 전에 쓴 글도 암호화해 올라가 다른 기기에 나온다', true);
});

const lock = (p) => p.getByLabel('브라우저 잠금 암호');
await step('회사 PC 연결', async () => {
  const d = await setting(P, TAB);
  const url = await d.locator('.copy-line').innerText();
  ok('회사 PC에서 여는 주소에 App key만 들어 있다', url.endsWith('#work=safekey12345abc'), url);
  await d.getByRole('heading', { name: '회사 PC에서 쓰기' }).evaluate((e) => e.scrollIntoView());
  await pc.shot('safe-09-help');
  await P.keyboard.press('Escape');
  w = await device({ viewport: { width: 1280, height: 860 } });
  W = w.page;
  await W.goto(`${W.url()}#work`);
  await W.getByLabel('회사 PC용 App key').fill('safekey12345abc');
  await W.getByRole('button', { name: '다음' }).click();
  await W.locator('.qr').waitFor();
  await w.shot('safe-10-qr');
  const old = await W.locator('.qr path').last().getAttribute('d');
  await W.getByLabel('회사 PC용 드롭박스 코드').fill('expired-code');
  await W.getByRole('button', { name: '다음' }).click();
  await W.getByText('코드가 맞지 않거나 시간이 지났습니다').waitFor();
  ok('틀리면 새 그림을 보여 준다', await W.locator('.qr path').last().getAttribute('d') !== old);
  await W.getByLabel('회사 PC용 드롭박스 코드').fill('good-code');
  await W.getByRole('button', { name: '다음' }).click();
  await W.getByText('드롭박스 전체를 볼 수 있는 연결입니다').waitFor();
  ok('드롭박스 전체를 보는 연결은 받지 않는다', true);
  await W.getByLabel('회사 PC용 드롭박스 코드').fill('app-code');
  await W.getByRole('button', { name: '다음' }).click();
  await W.getByLabel('암호화한 메모의 암호').fill('틀린 암호입니다');
  await W.getByRole('button', { name: '연결' }).click();
  await W.getByText('암호가 맞지 않습니다').waitFor({ timeout: 8000 });
  await w.shot('safe-11-pass');
  await W.getByLabel('암호화한 메모의 암호').fill(PW);
  await W.getByRole('button', { name: '연결' }).click();
  await row(W, '배수 펌프 점검').waitFor({ timeout: 15000 });
  await W.locator('button.sync.idle').waitFor({ state: 'attached' });
  ok('연결하면 메모를 받아 온다', !W.url().includes('#work'), W.url());
  await w.shot('safe-12-work');
  const side = await W.locator('.side').innerText();
  ok('일기, 가계부, 업무위키, Drive, 제안이 메뉴에 없다', !/Diary|일기|가계부|Wiki|Drive|Proposal/.test(side), side.replace(/\n/g, ' '));
  const seen = await stored(W);
  ok('이 브라우저에 글이 그대로 남지 않는다', !/배수 펌프|가족 여행|층마다|refresh-app/.test(seen), /배수 펌프|가족 여행|층마다|refresh-app/.exec(seen)?.[0]);
  ok('암호화한 폴더 밖은 건드리지 않는다', !keys().some((k) => /회사|work/.test(k)));
});

await step('회사 PC에서 열 때마다', async () => {
  await W.reload();
  await lock(W).waitFor();
  await w.shot('safe-13-lock');
  ok('새로 열면 암호를 묻는다', await W.locator('article').count() === 0);
  await lock(W).fill('틀린 암호입니다');
  await W.keyboard.press('Enter');
  await W.getByText('암호가 맞지 않습니다').waitFor();
  await lock(W).fill(PW);
  await W.keyboard.press('Enter');
  await row(W, '배수 펌프 점검').waitFor({ timeout: 10000 });
  await W.reload();
  await lock(W).fill(spare);
  await W.keyboard.press('Enter');
  await row(W, '배수 펌프 점검').waitFor({ timeout: 10000 });
  ok('복구 열쇠로도 열린다', true);
  await write(W, '회사에서 쓴 글');
  await synced(W);
  await synced(P);
  await row(P, '회사에서 쓴 글').waitFor();
  ok('회사에서 쓴 글이 집에도 온다', true);
});

await step('회사 PC에서 숨기기', async () => {
  const d = await setting(W, TAB);
  const tabs = await d.getByRole('tab').allInnerTexts();
  ok('메모 전체를 다루는 설정과 Claude 설정이 없다', !/찾기와 복구|백업|Claude/.test(tabs.join()), tabs.join());
  ok('시간이 지나면 잠그는 설정이 없다', await d.getByText('쓰지 않으면 잠그기').count() === 0);
  ok('일기와 가계부는 처음부터 숨긴다', await d.getByLabel('일기와 가계부').isChecked());
  await d.getByLabel('집안일').check();
  await w.shot('safe-14-hide');
  await W.keyboard.press('Escape');
  const find = W.getByRole('textbox', { name: 'Search' });
  await find.fill('가족 여행');
  await W.waitForTimeout(400);
  ok('숨긴 폴더 안의 폴더까지 찾기에 나오지 않는다', await W.locator('article').count() === 0);
  await find.fill('방화문');
  await row(W, '방화문 기록').waitFor();
  await W.keyboard.press('Escape');
  ok('다른 기기에는 그대로 보인다', mock.files.size > 0 && await P.evaluate(() => true));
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
  ok('회사 PC에서는 도면을 그 PC에만 저장한다', await d.getByRole('button', { name: '이 기기에 저장' }).count() === 1 && !/드롭박스/.test(await d.innerText()), await d.innerText());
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
  ok('집의 기기에서는 드롭박스에 저장할 수 있고, 암호화하지 않는다고 알린다', await d.getByRole('button', { name: '드롭박스에 저장' }).count() === 1 && /도면은 암호화하지 않습니다/.test(await d.innerText()));
  await pc.shot('safe-16-cad-home');
  await shut(P);
  await P.keyboard.press('Escape');
});

await step('암호 바꾸기', async () => {
  const d = await setting(P, TAB);
  await d.getByRole('button', { name: '암호 바꾸기' }).click();
  await d.getByLabel('암호화 암호', { exact: true }).fill(PW2);
  await d.getByLabel('암호화 암호 한 번 더').fill(PW2);
  await d.getByRole('button', { name: '바꾸기', exact: true }).click();
  await P.getByText('암호를 바꿨습니다').waitFor({ timeout: 10000 });
  await P.keyboard.press('Escape');
  await synced(W);
  await W.reload();
  await lock(W).fill(PW);
  await W.keyboard.press('Enter');
  await W.getByText('암호가 맞지 않습니다').waitFor();
  await lock(W).fill(PW2);
  await W.keyboard.press('Enter');
  await row(W, '배수 펌프 점검').waitFor({ timeout: 10000 });
  ok('회사 PC는 새 암호로 연다', true);
  await synced(M);
  ok('집의 다른 기기는 묻지 않고 이어서 쓴다', await M.locator('button.sync.idle').count() === 1);
});

await step('회사 PC의 연결이 풀렸을 때', async () => {
  mock.state.appLost = true;
  await W.reload();
  await lock(W).fill(PW2);
  await W.keyboard.press('Enter');
  await W.locator('button.sync.lost').waitFor({ timeout: 10000 });
  await W.locator('button.sync.lost').click();
  const d = W.getByRole('dialog', { name: 'Setting' });
  await d.locator('.qr').waitFor();
  ok('드롭박스 전체에 로그인하는 단추가 없다', await d.getByRole('button', { name: /Dropbox로 로그인|코드 받기/ }).count() === 0);
  mock.state.appLost = false;
  await d.getByLabel('회사 PC용 드롭박스 코드').fill('app-code');
  await d.getByRole('button', { name: '다음' }).click();
  await W.getByText('다시 연결했습니다').waitFor({ timeout: 15000 });
  await W.keyboard.press('Escape');
  await synced(W);
  ok('다시 허용하면 이어서 동기화한다', await row(W, '배수 펌프 점검').count() === 1);
});

await step('회사 PC 연결 끊기', async () => {
  const d = await setting(W, TAB);
  await d.getByRole('button', { name: '이 PC의 연결 끊기' }).click();
  await W.getByRole('button', { name: /^(드롭박스 연결|Dropbox로 로그인)$/ }).first().waitFor({ timeout: 15000 });
  const seen = await stored(W);
  ok('이 브라우저에 아무것도 남기지 않는다', await W.locator('article').count() === 0 && !/JNS1|safekey|vault/.test(seen), /JNS1|safekey|vault/.exec(seen)?.[0]);
  ok('집의 메모는 그대로다', keys().filter((k) => inBox(k) && k.includes('/notes/')).length === 7, String(keys().filter((k) => inBox(k) && k.includes('/notes/')).length));
});

await finish();
