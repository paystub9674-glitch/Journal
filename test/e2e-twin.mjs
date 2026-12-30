// 9.4의 창 두 개: 같은 메모와 같은 스케치를 두 창에서 고치기, 열어 둔 사이 다른 기기에서 고친 필기, 다른 창에서 치는 중인 글
import { fakeAndroid, newDrawing, seed, setting, start } from './e2e-lib.mjs';

const t = await start('twin', 9491);
const { mock, ok, step } = t;
seed(mock, [{ title: '두 창', body: '첫 줄', at: '2026-01-05T09:00:00Z' }]);
const view = { viewport: { width: 1100, height: 760 } };
const pc = await t.device(view);
const A = pc.page;
await t.connect(A);
const B = await pc.ctx.newPage();
B.on('pageerror', (e) => ok('둘째 창의 오류', false, e.message));
await B.goto(A.url());
const wait = (ms) => A.waitForTimeout(ms);
/** 그렇게 될 때까지 잠깐 기다린다 */
const until = async (f, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await f()) return true; return !!(await f()); };
const card = (p, name) => p.locator('article', { hasText: name }).first();
const text = (p) => p.locator('.ProseMirror').innerText();
const draw = async (p, x0, y0, x1, y1) => {
  const b = await p.locator('.board').boundingBox();
  await p.mouse.move(b.x + x0, b.y + y0);
  await p.mouse.down();
  for (let i = 1; i <= 8; i++) await p.mouse.move(b.x + x0 + ((x1 - x0) * i) / 8, b.y + y0 + ((y1 - y0) * i) / 8);
  await p.mouse.up();
};
/** 판의 그 자리에 그려진 것이 있는지 */
const drawn = (p, x, y, r = 14) => p.evaluate(([x, y, r]) => {
  const c = document.querySelector('.board-layer');
  const k = c.width / c.getBoundingClientRect().width;
  const d = c.getContext('2d').getImageData((x - r) * k, (y - r) * k, 2 * r * k, 2 * r * k).data;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] && Math.min(d[i], d[i + 1], d[i + 2]) < 190) return true;
  return false;
}, [x, y, r]);
const tool = (p, name) => p.locator('.sheet').getByRole('button', { name, exact: true });
const openSheet = async (p) => { await p.locator('.sheet-open').first().click(); await tool(p, '펜').waitFor(); await tool(p, '펜').click(); if (await p.locator('.tray').count()) await tool(p, '펜').click(); await wait(200); };
const shut = async (p) => { await tool(p, '필기 닫기').click(); await p.locator('.sheet').waitFor({ state: 'detached' }); await wait(300); };
/** 드롭박스에 있는 그 메모들의 필기. 겹쳐서 따로 남긴 메모가 있으면 여럿이다 */
const inks = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => mock.json(k)).filter((x) => x.title?.includes('함께 그리기'))
  .map((n) => { const a = n.attachments[0]; return a?.ink ? Object.values(JSON.parse(mock.text(`/journal/files/${a.ink}`.toLowerCase())).pages).flat() : []; });
const inkOf = () => inks()[0];

await step('같은 메모를 두 창에서', async () => {
  for (const p of [A, B]) { await card(p, '두 창').click(); await p.locator('.ProseMirror').waitFor(); }
  await A.locator('.ProseMirror p').last().click();
  await A.keyboard.press('End');
  await A.keyboard.type(' 왼쪽에서');
  ok('한 창에서 친 글이 다른 창에 바로 보인다', await until(async () => (await text(B)).includes('첫 줄 왼쪽에서')), await text(B));
  await B.locator('.ProseMirror p').last().click();
  await B.keyboard.press('End');
  await B.keyboard.type(' 오른쪽에서');
  ok('이어서 다른 창에서 친 것도 온다', await until(async () => (await text(A)).includes('첫 줄 왼쪽에서 오른쪽에서')), await text(A));
  await A.keyboard.press('Escape');
  await B.keyboard.press('Escape');
  ok('복사본이 생기지 않는다', await A.locator('article').count() === 1, String(await A.locator('article').count()));
});

await step('같은 스케치를 두 창에서', async () => {
  await newDrawing(A, '필기');
  await tool(A, '펜').waitFor();
  await wait(300);
  await draw(A, 200, 150, 400, 150);
  await shut(A);
  await A.locator('.editor input').first().fill('함께 그리기');
  await wait(600);
  await t.synced(A);
  await openSheet(A);
  await draw(A, 200, 250, 400, 250);
  // 아직 저장하지 않은 것도 나중에 연 창에 보인다
  await card(B, '함께 그리기').click();
  await openSheet(B);
  ok('다른 창에서 아직 닫지 않은 스케치도 지금의 모습으로 열린다', await until(() => drawn(B, 300, 250)) && await drawn(B, 300, 150));
  await draw(A, 200, 350, 400, 350);
  ok('한 창에서 그으면 다른 창에 바로 보인다', await until(() => drawn(B, 300, 350)));
  await draw(B, 500, 150, 700, 150);
  ok('반대쪽도 그렇다', await until(() => drawn(A, 600, 150)));
  await tool(B, '필기 되돌리기').click();
  ok('한 창에서 되돌리면 다른 창에서도 없어진다', await until(async () => !(await drawn(A, 600, 150))) && await drawn(A, 300, 350));
  ok('다른 창에서 그은 것은 되돌리기에 들지 않는다', await tool(B, '필기 되돌리기').isDisabled());
  await draw(B, 500, 250, 700, 250);
  await until(() => drawn(A, 600, 250));
  await pc.shot('940-twin');
  await shut(A);
  await draw(B, 500, 350, 700, 350);
  await shut(B);
  await t.synced(B);
  ok('두 창에서 그은 것이 모두 저장된다', inkOf().length === 5, String(inkOf().length));
  ok('겹친 메모가 생기지 않는다', await B.locator('article').count() === 2, String(await B.locator('article').count()));
});

await step('스케치를 열어 둔 사이 다른 기기에서 고치면', async () => {
  const far = await t.device(view);
  const C = far.page;
  await t.connect(C);
  await openSheet(A);
  await draw(A, 200, 450, 400, 450);
  await card(C, '함께 그리기').click();
  await openSheet(C);
  await draw(C, 500, 450, 700, 450);
  await shut(C);
  await t.synced(C);
  // 스케치에 가려진 단추 대신 화면에 돌아온 것으로 동기화한다
  await A.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  ok('열어 둔 화면에 바로 들어온다', await until(() => drawn(A, 600, 450), 6000));
  ok('여기에 쓰던 것도 그대로다', await drawn(A, 300, 450));
  await shut(A);
  await t.synced(A);
  ok('두 기기에서 그은 것이 모두 남는다', inkOf().length === 7, String(inkOf().length));
  // 서로 모른 채 고쳤으면 덮어쓰지 않고, 겹친 글처럼 메모를 따로 남긴다
  await t.synced(C);
  await openSheet(C);
  await openSheet(A);
  await draw(A, 200, 550, 400, 550);
  await shut(A);
  await t.synced(A);
  await draw(C, 500, 550, 700, 550);
  await shut(C);
  await t.synced(C);
  await t.synced(C);
  const all = new Set(inks().flat().map((s) => s.id));
  ok('늦게 닫은 기기가 먼저 저장한 필기를 덮어쓰지 않는다', all.size === 9, String(all.size));
  await far.ctx.close();
});

await step('휴대폰에서 창을 하나 더 열 때', async () => {
  const ph = await t.device({ ...view, init: fakeAndroid });
  const M = ph.page;
  await t.connect(M);
  await card(M, '두 창').click();
  await M.locator('.ProseMirror p').last().click();
  await M.keyboard.press('End');
  const before = await M.locator('article').count();
  const N = await ph.ctx.newPage();
  const typing = M.keyboard.type(' 치는 동안 새 창을 연다 가나다라마바사 아자차카타파하', { delay: 60 });
  await N.goto(M.url());
  await card(N, '두 창').waitFor();
  await typing;
  const whole = '치는 동안 새 창을 연다 가나다라마바사 아자차카타파하';
  ok('치던 글이 되돌아가지 않는다', (await text(M)).endsWith(whole), await text(M));
  await wait(4200);
  ok('새 창이 다시 살펴본 다음에도 그대로다', (await text(M)).endsWith(whole), await text(M));
  await M.keyboard.press('Escape');
  await t.synced(M);
  ok('치던 메모의 복사본이 생기지 않는다', await N.locator('article').count() === before, String(await N.locator('article').count()));
  await ph.ctx.close();
});

await step('한 창에서 붙이는 사이 다른 창이 같은 메모를 닫으면', async () => {
  for (const p of [A, B]) while (await p.locator('.ProseMirror').count()) { await p.keyboard.press('Escape'); await wait(300); }
  // 앞에서 휴대폰이 고친 글을 먼저 받는다
  await t.synced(A);
  for (const p of [A, B]) { await card(p, '두 창').click(); await p.locator('.ProseMirror').waitFor(); }
  // 붙인 첨부가 본문에 옮겨 적히기 전의 짧은 틈을 늘려 놓는다
  await A.evaluate(() => { const was = window.setTimeout; window.setTimeout = (f, ms, ...a) => was(f, ms === 400 ? 2500 : ms, ...a); window.slow = was; });
  const [fc] = await Promise.all([A.waitForEvent('filechooser'), A.getByRole('button', { name: /파일 첨부/ }).click()]);
  await fc.setFiles({ name: '현장.txt', mimeType: 'text/plain', buffer: Buffer.from('치수 1200') });
  await A.locator('.ProseMirror').getByText('현장.txt').waitFor();
  await B.keyboard.press('Escape');
  await B.locator('.ProseMirror').waitFor({ state: 'detached' });
  await wait(3500);
  await A.evaluate(() => { window.setTimeout = window.slow; });
  await A.keyboard.press('Escape');
  await t.synced(A);
  const n = mock.json([...mock.files.keys()].find((k) => k.startsWith('/journal/notes/') && mock.json(k).title === '두 창'));
  const a = n.attachments.find((x) => x.name === '현장.txt');
  const here = a && await A.evaluate((id) => new Promise((ok) => {
    const q = indexedDB.open('journal');
    q.onsuccess = () => { const g = q.result.transaction('files').objectStore('files').getKey(id); g.onsuccess = () => { q.result.close(); ok(g.result === id); }; };
  }), a.id);
  ok('붙인 파일이 메모와 기기, 드롭박스에 모두 남는다', !!a && here && JSON.stringify(n.content).includes(a.id) && mock.text(`/journal/files/${a.id}`.toLowerCase()) === '치수 1200', JSON.stringify([n.attachments.length, here]));
});

await step('한 창에서 연결을 끊으면', async () => {
  await setting(A, '동기화');
  await A.getByRole('button', { name: '연결 끊기' }).click();
  await A.getByText('드롭박스 연결을 끊었습니다').waitFor();
  ok('다른 창도 끊긴다', await until(async () => !(await B.locator('button.sync.idle, button.sync.busy, button.sync.lost').count())));
  await card(B, '두 창').click();
  await B.locator('.ProseMirror p').first().click();
  await B.keyboard.type('끊은 뒤 ');
  await B.keyboard.press('Escape');
  await wait(2500);
  ok('끊은 뒤에 쓴 글은 드롭박스로 가지 않는다', ![...mock.files.keys()].some((k) => k.startsWith('/journal/notes/') && JSON.stringify(mock.json(k)).includes('끊은 뒤')));
});

await t.finish();
