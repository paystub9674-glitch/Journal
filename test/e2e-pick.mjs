// Drive에서 여러 파일 고르기, 한꺼번에 다운로드, 옮기기, 삭제(7.1) 시험: node test/e2e-pick.mjs [스크린샷 폴더]
import { readFileSync } from 'node:fs';
import { bigText, devices, fakeAndroid, seed, setting, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('pick', 9021);

seed(mock, [{ title: '메모 하나', body: '내용', at: '2026-10-01T09:00:00+09:00' }]);
const NAMES = ['가.txt', '나.txt', '다.txt', '라.txt', '마.txt', '바.txt'];
for (const n of NAMES) mock.put(`/자료/${n}`, `글 ${n}`);
mock.put('/자료/사진들/1.txt', '하나');
mock.put('/자료/보관/x.txt', 'x');
mock.put('/Journal/점검.json', '{}');
mock.put('/맨위.txt', '맨위');

const pc = await device({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
const P = pc.page;
const row = (p, name) => p.locator('.drive-row').filter({ has: p.locator('b', { hasText: name }) });
const openDrive = async (p) => { await p.locator('.side').getByRole('button', { name: 'Drive', exact: true }).click(); await p.locator('.drive-row').first().waitFor(); };
const picked = (p) => p.locator('.drive-row.picked b').allInnerTexts().then((l) => l.join());
const box = (p, name) => p.getByLabel(`${name} 고르기`);
const bar = (p) => p.locator('.head.select');
const more = async (p, name) => { await bar(p).getByRole('button', { name: '더보기' }).click(); await p.locator('.menu').getByRole('button', { name, exact: true }).click(); };
await connect(P);
await synced(P);

await step('고르기', async () => {
  await openDrive(P);
  ok('앱이 쓰는 폴더는 고를 수 없다', await box(P, 'Journal').count() === 0 && await box(P, '자료').count() === 1);
  await row(P, '자료').locator('.drive-open').click();
  await row(P, '가.txt').waitFor();
  ok('줄마다 체크박스가 보인다', await P.locator('.drive-pick input').count() === 8 && await box(P, '가.txt').isVisible());
  await pc.shot('p1-rows');
  await box(P, '나.txt').click();
  ok('체크박스로 고른다', await picked(P) === '나.txt' && (await bar(P).innerText()).includes('1개 선택'), await picked(P));
  await box(P, '마.txt').click({ modifiers: ['Shift'] });
  ok('Shift는 그 사이를 모두 고른다', await picked(P) === '나.txt,다.txt,라.txt,마.txt', await picked(P));
  await row(P, '다.txt').locator('.drive-open').click({ modifiers: ['Control'] });
  ok('Ctrl은 하나씩 빼고 더한다', await picked(P) === '나.txt,라.txt,마.txt', await picked(P));
  await pc.shot('p2-picked');
  await P.keyboard.press('Escape');
  ok('Esc는 고른 것을 푼다', await picked(P) === '' && await bar(P).count() === 0);
  await row(P, '나.txt').locator('.drive-open').click({ modifiers: ['Control'] });
  await row(P, '라.txt').locator('.drive-open').click({ modifiers: ['Shift'] });
  ok('Ctrl로 고르고 Shift로 넓힌다', await picked(P) === '나.txt,다.txt,라.txt', await picked(P));
  await P.keyboard.press('Control+a');
  ok('Ctrl+A는 모두 고른다', (await picked(P)).split(',').length === 8);
  await more(P, '전체 선택 해제');
  ok('모두 뺀다', await picked(P) === '');
  await box(P, '나.txt').click();
  await more(P, '전체 선택');
  ok('더보기의 전체 선택', (await picked(P)).split(',').length === 8, await picked(P));
  await P.keyboard.press('Escape');
});

const drag = async (from, to, mods) => {
  if (mods) await P.keyboard.down(mods);
  await P.mouse.move(...from); await P.mouse.down();
  await P.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 5 });
  await P.mouse.move(...to, { steps: 5 });
};
await step('끌어서 고르기', async () => {
  const a = await row(P, '가.txt').boundingBox();
  const b = await row(P, '다.txt').boundingBox();
  await drag([a.x + a.width * 0.6, a.y + 8], [b.x + 120, b.y + b.height / 2]);
  await pc.shot('p3-drag');
  ok('끄는 동안 걸친 줄이 골라진다', await picked(P) === '가.txt,나.txt,다.txt', await picked(P));
  await P.mouse.up();
  await P.waitForTimeout(150);
  ok('줄에서 끌어도 파일이 열리지 않는다', await P.locator('.sheet').count() === 0 && await picked(P) === '가.txt,나.txt,다.txt', await picked(P));
  const c = await row(P, '마.txt').boundingBox();
  await P.waitForTimeout(400);
  await drag([c.x + c.width * 0.6, c.y + 8], [c.x + 200, c.y + c.height + 12], 'Control');
  await P.mouse.up(); await P.keyboard.up('Control');
  ok('Ctrl을 누르고 끌면 더한다', await picked(P) === '가.txt,나.txt,다.txt,마.txt,바.txt', await picked(P));
  ok('끌어도 파일이 옮겨지지 않는다', NAMES.every((n) => mock.files.has(`/자료/${n}`)));
  await P.waitForTimeout(400);
});

await step('여러 파일 다운로드', async () => {
  await box(P, '사진들').click();
  const got = [];
  P.on('download', (d) => got.push(d));
  await bar(P).getByRole('button', { name: '고른 파일 다운로드' }).click();
  await P.locator('.toast', { hasText: '5개를 저장했습니다' }).waitFor({ timeout: 10000 });
  await P.waitForTimeout(300);
  const files = await Promise.all(got.map(async (d) => [d.suggestedFilename(), readFileSync(await d.path(), 'utf8')]));
  ok('고른 파일을 하나씩 모두 받는다', JSON.stringify(files) === JSON.stringify(['가.txt', '나.txt', '다.txt', '마.txt', '바.txt'].map((n) => [n, `글 ${n}`])), JSON.stringify(files));
  ok('폴더는 뺐다고 알린다', /폴더.*1개는 뺐습니다/.test(await P.locator('.toast', { hasText: '저장했습니다' }).innerText()), await P.locator('.toast').last().innerText());
  ok('다 받으면 고른 것을 푼다', await picked(P) === '');
  await box(P, '가.txt').click();
  await box(P, '나.txt').click();
  await P.route('**/2/files/download', async (r) => (/%EB%82%98|\\ub098/i.test(r.request().headers()['dropbox-api-arg'] ?? '') ? r.fulfill({ status: 409, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"error_summary":"path/not_found/"}' }) : r.continue()));
  await P.evaluate(() => 0);
  mock.put('/자료/가.txt', '새 글');
  mock.put('/자료/나.txt', '새 글');
  await synced(P);
  await P.waitForTimeout(300);
  await bar(P).getByRole('button', { name: '고른 파일 다운로드' }).click();
  await P.locator('.toast', { hasText: '1개는 받지 못했습니다' }).waitFor({ timeout: 10000 });
  ok('하나가 안 되어도 나머지는 받는다', got.length === 6 && got.at(-1).suggestedFilename() === '가.txt', String(got.length));
  ok('못 받은 것이 있으면 고른 것을 남긴다', await picked(P) === '가.txt,나.txt', await picked(P));
  await P.unroute('**/2/files/download');
});

await step('옮기기와 삭제', async () => {
  await bar(P).getByRole('button', { name: '다른 폴더로 옮기기' }).click();
  const m = P.getByRole('dialog', { name: '옮길 폴더 고르기' });
  await m.getByRole('button', { name: '보관' }).click();
  await pc.shot('p4-move');
  await m.getByRole('button', { name: '‘보관’으로 옮기기' }).click();
  await P.locator('.toast', { hasText: '2개를' }).waitFor();
  ok('고른 것을 함께 옮긴다', mock.files.has('/자료/보관/가.txt') && mock.files.has('/자료/보관/나.txt') && !mock.files.has('/자료/가.txt'));
  await row(P, '가.txt').waitFor({ state: 'detached' });
  await box(P, '다.txt').click();
  await box(P, '사진들').click();
  let asked = '';
  P.once('dialog', (d) => { asked = d.message(); });
  await bar(P).getByRole('button', { name: '고른 것 삭제' }).click();
  await row(P, '다.txt').waitFor({ state: 'detached' });
  await P.waitForTimeout(300);
  ok('삭제하기 전에 폴더 안까지 지운다고 묻는다', /2개/.test(asked) && /폴더 1개는 그 안의 모든 것까지/.test(asked), asked);
  ok('고른 것만 지운다', !mock.files.has('/자료/다.txt') && ![...mock.files.keys()].some((k) => k.startsWith('/자료/사진들/')) && mock.files.has('/자료/라.txt') && mock.files.has('/자료/보관/x.txt'));
  await P.locator('.crumbs').getByRole('button', { name: 'Drive' }).click();
  await row(P, 'Journal').locator('.drive-open').click();
  await box(P, '점검.json').click();
  ok('앱이 쓰는 폴더 안에서는 받기만 한다', await bar(P).getByRole('button', { name: '고른 파일 다운로드' }).count() === 1 && await bar(P).getByRole('button', { name: /옮기기|삭제/ }).count() === 0);
  await P.keyboard.press('Escape');
  await P.keyboard.press('Control+a');
  await P.locator('.side .side-link', { hasText: 'Inbox' }).click();
  await P.keyboard.press('Control+a');
  ok('Drive를 나가면 다시 메모를 고른다', await P.locator('article.picked').count() === 1);
  await P.keyboard.press('Escape');
});

for (const [name, z] of [['phone', 1], ['phone-big', 1.5]]) {
  await step(`휴대폰 ${z}배`, async () => {
    const ph = await device({ ...(devices['Galaxy S24'] ?? devices['Pixel 7']), init: fakeAndroid });
    if (z > 1) { await bigText(ph.ctx, z); await ph.page.reload(); }
    const M = ph.page;
    await connect(M);
    await M.getByRole('button', { name: '메뉴', exact: true }).click();
    await openDrive(M);
    await row(M, '자료').locator('.drive-open').tap();
    await row(M, '라.txt').waitFor();
    ok('손가락 화면에서는 고르기 전에 체크박스가 없다', !(await box(M, '라.txt').isVisible()));
    const cdp = await ph.ctx.newCDPSession(M);
    const b = await row(M, '라.txt').locator('.drive-open').boundingBox();
    const at = [{ x: b.x + 80, y: b.y + b.height / 2 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at });
    await M.waitForTimeout(700);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await M.waitForTimeout(600);
    ok('길게 누르면 고르기 시작하고 파일은 열리지 않는다', await picked(M) === '라.txt' && await M.locator('.sheet').count() === 0, await picked(M));
    await row(M, '마.txt').locator('.drive-open').tap();
    ok('그다음은 눌러서 더한다', await picked(M) === '라.txt,마.txt', await picked(M));
    await ph.shot(`p5-${name}`);
    const w = await M.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    const parts = await bar(M).locator('> :is(b, button)').evaluateAll((l) => l.map((e) => { const s = document.createRange(); s.selectNodeContents(e); return [s.getBoundingClientRect(), e.getBoundingClientRect()].map((x) => [x.left, x.right]); }));
    ok('위쪽 줄의 글자와 단추가 겹치지 않는다', parts.every((x, i) => !i || Math.min(x[0][0], x[1][0]) >= Math.max(parts[i - 1][0][1], parts[i - 1][1][1]) - 0.5), JSON.stringify(parts));
    const r = await bar(M).getByRole('button', { name: '고른 것 삭제' }).boundingBox();
    ok('단추가 화면 안에 다 있다', w[0] <= w[1] && r.x + r.width <= w[1] + 0.5, JSON.stringify([w, r]));
    await bar(M).getByRole('button', { name: '고른 파일 다운로드' }).tap();
    await M.locator('.toast', { hasText: '2개를 다운로드 폴더에 저장했습니다' }).waitFor();
    const s = await M.evaluate(() => window.calls.saves.map((x) => [x.name, x.down, new TextDecoder().decode(Uint8Array.from(atob(x.data), (c) => c.charCodeAt(0)))]));
    ok('묻지 않고 다운로드 폴더에 하나씩 저장한다', JSON.stringify(s) === JSON.stringify([['라.txt', true, '글 라.txt'], ['마.txt', true, '글 마.txt']]), JSON.stringify(s));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at });
    await M.waitForTimeout(700);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await M.waitForTimeout(500);
    await M.evaluate(() => window.goBack());
    ok('뒤로 가면 고른 것만 풀린다', await picked(M) === '' && await row(M, '라.txt').count() === 1);
    await ph.ctx.close();
  });
}

await step('터미널 화면', async () => {
  await (await setting(P, '일반')).getByRole('button', { name: '터미널' }).click();
  await P.keyboard.press('Escape');
  await openDrive(P);
  await row(P, '자료').locator('.drive-open').click();
  await box(P, '라.txt').click();
  await box(P, '바.txt').click();
  await P.waitForTimeout(200);
  await pc.shot('p6-term');
  ok('터미널에서도 고른다', await picked(P) === '라.txt,바.txt');
  await P.keyboard.press('Escape');
  await P.locator('.side .side-link', { hasText: 'Inbox' }).click();
  await P.locator('article').first().click();
  await P.locator('.editor .ProseMirror').waitFor();
  if (await P.getByRole('button', { name: '서식 도구 접기' }).count()) await P.getByRole('button', { name: '서식 도구 접기' }).click();
  await P.waitForTimeout(200);
  await pc.shot('p7-term-note');
});
await finish();
