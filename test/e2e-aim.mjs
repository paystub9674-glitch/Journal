// 9.5: 보고 있는 메모에만 하기(J, K 뒤의 삭제와 보관), 옮긴 메모의 이름, 밀어 보관한 알림, 끌어 고른 글이 풀리지 않기: node test/e2e-aim.mjs [스크린샷 폴더]
import { devices, seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('aim', 9511);
const NOW = Date.parse('2026-12-24T09:40:00+09:00');
const at = (i) => new Date(NOW - i * 3_600_000).toISOString();
const long = Array.from({ length: 12 }, (_, i) => `${i + 1}번째 줄에 적은 글`).join('\n');
seed(mock, [
  { title: '하나', body: long, at: at(1) }, { title: '둘', body: '두 번째', at: at(2) }, { title: '셋', body: '세 번째', at: at(3) },
  { title: '넷', body: '네 번째', at: at(4) }, { title: '다섯', body: '다섯 번째', at: at(5) }, { title: '여섯', body: '여섯 번째', at: at(6) },
  { title: '', body: '제목 없이 적은 아주 긴 첫 줄이라서 알림에서는 줄여야 하는 메모', at: at(7) }
]);
const pc = await device({ viewport: { width: 1360, height: 860 } });
const P = pc.page;
let tick = NOW;
const time = async () => P.clock.setFixedTime((tick += 1000));
await time();
const key = async (k) => { await time(); await P.keyboard.press(k); await P.waitForTimeout(220); };
const card = (t, on = P) => on.locator('article[data-id]', { hasText: t }).first();
const titles = async (on = P) => on.locator('article[data-id]').evaluateAll((l) => l.map((a) => a.getAttribute('aria-label').trim()));
const opened = async () => (await P.locator('.editor').count()) ? P.getByLabel('제목', { exact: true }).inputValue() : '';
const said = (on = P) => on.locator('.toasts').innerText();
const focused = () => P.evaluate(() => document.activeElement?.closest('article[data-id]')?.getAttribute('aria-label')?.trim() ?? '');

await step('준비', async () => {
  await connect(P);
  await card('여섯').waitFor();
  await P.getByRole('button', { name: '계층형' }).click();
  await P.waitForTimeout(300);
});

await step('J와 K로 넘긴 뒤', async () => {
  await card('하나').click();
  await P.locator('.editor .ProseMirror').waitFor();
  await card('하나').evaluate((e) => e.focus());
  await key('j');
  ok('J로 다음 메모를 본다', await opened() === '둘', await opened());
  ok('목록의 네모도 따라온다', ['둘', ''].includes(await focused()), await focused());
  await key('Alt+d');
  ok('Alt+D는 보고 있는 메모를 지운다', !(await titles()).includes('둘') && (await titles()).includes('하나'), (await titles()).join());
  ok('알림에 메모의 이름이 있다', (await said()).includes('‘둘’을 Deleted로 옮겼습니다'), await said());
  await key('Control+z');
  ok('되돌린다', (await titles()).includes('둘'));
  await card('하나').click();
  await P.locator('.editor .ProseMirror').waitFor();
  await card('하나').evaluate((e) => e.focus());
  await key('j'); await key('j');
  await key('Alt+a');
  ok('Alt+A는 보고 있는 메모를 보관한다', !(await titles()).includes('셋') && (await titles()).includes('하나') && (await said()).includes('‘셋’을 보관했습니다'), `${(await titles()).join()} ${await said()}`);
  await key('Control+z');
});

await step('골라 둔 것이 남아 있을 때', async () => {
  if (await opened()) await key('Escape');
  await card('하나').click();
  await P.locator('.editor .ProseMirror').waitFor();
  await card('다섯').click({ modifiers: ['Control'] });
  await P.evaluate(() => document.activeElement.blur());
  await key('j');
  ok('J로 넘기면 앞서 골라 둔 것이 풀린다', await P.locator('article.picked').count() === 0 && await opened() === '둘', await opened());
  await key('Alt+d');
  ok('골라 두었던 메모는 그대로다', (await titles()).includes('다섯') && !(await titles()).includes('둘'), (await titles()).join());
  await key('j');
  ok('지운 자리에서 이어 간다', await opened() === '셋' || await focused() === '셋', `${await opened()} ${await focused()}`);
  if (await opened()) await key('Escape');
  await key('Control+z');
  ok('되돌리면 돌아온다', (await titles()).includes('둘'), (await titles()).join());
});

await step('끌어 고른 글', async () => {
  await card('하나').click();
  await P.locator('.editor .ProseMirror').waitFor();
  await P.waitForTimeout(400);
  const s = await P.locator('.editor-scroll').boundingBox();
  const q = await P.locator('.ProseMirror p').nth(4).boundingBox();
  const drag = async (to) => {
    await time();
    await P.mouse.move(q.x + 60, q.y + 10);
    await P.mouse.down();
    await P.mouse.move(q.x + 90, q.y + 12, { steps: 3 });
    await P.mouse.move(to.x, to.y, { steps: 6 });
    const during = await P.evaluate(() => getSelection().toString());
    await P.mouse.up();
    await P.waitForTimeout(150);
    const after = await P.evaluate(() => getSelection().toString());
    return during.length > 0 && during === after ? '' : `${JSON.stringify(during)} → ${JSON.stringify(after)}`;
  };
  for (const [where, to] of Object.entries({
    '오른쪽 여백': { x: s.x + s.width - 10, y: q.y + 60 }, '왼쪽 여백': { x: s.x + 6, y: q.y + 60 }, '제목': { x: s.x + s.width / 2, y: s.y + 22 }, '글 아래': { x: q.x + 160, y: s.y + s.height - 8 },
    '목록': { x: s.x - 80, y: q.y + 60 }, '서식 도구': { x: q.x + 200, y: s.y - 16 }, '창의 맨 위': { x: q.x + 200, y: 12 }
  })) { const bad = await drag(to); ok(`${where}에서 손을 떼도 고른 글이 풀리지 않는다`, !bad, bad); }
  // 여백에서 시작해 글 안으로 끌어 고르는 때도 있다
  await P.mouse.move(s.x + 6, q.y + 10); await P.mouse.down(); await P.mouse.move(q.x + 120, q.y + 70, { steps: 6 }); await P.mouse.up();
  await P.waitForTimeout(150);
  await P.mouse.click(q.x + 160, s.y + s.height - 8);
  await P.locator('.ProseMirror-focused').waitFor();
  await P.keyboard.type('끝');
  ok('빈 곳을 누르면 글의 끝에서 이어 쓴다', (await P.locator('.ProseMirror').innerText()).split('\n').filter(Boolean).at(-1).includes('끝'), (await P.locator('.ProseMirror').innerText()).slice(-60));
  await synced(P);
});

await step('휴대폰에서 밀어 보관하기', async () => {
  const ph = await device({ ...devices['Galaxy S9+'], viewport: { width: 384, height: 780 } });
  const M = ph.page;
  await connect(M);
  await synced(M);
  const cdp = await M.context().newCDPSession(M);
  const flick = async (t) => {
    const b = await card(t, M).boundingBox();
    const [x, y] = [b.x + b.width * 0.7, b.y + Math.min(40, b.height / 2)];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - i * 16, y }] }); await M.waitForTimeout(12); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await M.waitForTimeout(500);
  };
  await flick('넷');
  await M.waitForTimeout(300);
  ok('무엇을 옮겼는지 알린다', (await said(M)).includes('‘넷’을 보관했습니다') && !(await titles(M)).includes('넷'), await said(M));
  await ph.shot('951-swipe');
  await M.locator('.toasts').getByRole('button', { name: '되돌리기' }).first().tap();
  await M.waitForTimeout(400);
  ok('되돌리기를 누르면 돌아온다', (await titles(M)).includes('넷'), (await titles(M)).join());
  await card('제목 없이', M).scrollIntoViewIfNeeded();
  await flick('제목 없이');
  await ph.shot('952-untitled');
  ok('제목이 없으면 첫 줄을 짧게 적는다', (await said(M)).includes('‘제목 없이 적은 아주 긴 첫 줄이…’'), await said(M));
});
await finish();
