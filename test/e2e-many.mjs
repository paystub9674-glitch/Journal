// 길게 눌러 고르기, 더보기의 전체 선택(8.3) 시험: node test/e2e-many.mjs [스크린샷 폴더]
import { devices, seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('many', 9073);

seed(mock, Array.from({ length: 70 }, (_, i) => ({ title: `메모 ${i + 1}`, body: '가나다 라마', at: new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString() })));
for (const n of ['가.txt', '나.txt', '다.txt']) mock.put(`/자료/${n}`, n);

const pc = await device({ viewport: { width: 1280, height: 860 } });
const phone = await device({ ...devices['Pixel 7'] });
const [P, M] = [pc.page, phone.page];
for (const p of [P, M]) { await connect(p); await synced(p); await p.locator('article').first().waitFor(); }
const bar = (p) => p.locator('.head.select');
const said = async (p) => (await bar(p).count()) ? bar(p).locator('b').innerText() : '';
const more = async (p, name) => { await bar(p).getByRole('button', { name: '더보기' }).click(); await p.locator('.menu').getByRole('button', { name, exact: true }).click(); };
const press = async (p, el, ms) => {
  const b = await el.boundingBox();
  const at = [b.x + b.width / 2, b.y + b.height / 2];
  await p.mouse.move(...at); await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up();
  await p.waitForTimeout(150);
};
/** 손가락으로 누르고 있다가 뗀다 */
const finger = async (p, el, ms, by = [0, 0]) => {
  const c = await p.context().newCDPSession(p);
  const b = await el.boundingBox();
  const at = { x: b.x + b.width / 2, y: b.y + Math.min(40, b.height / 2) };
  await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await p.waitForTimeout(ms);
  if (by[0] || by[1]) for (let i = 1; i <= 6; i++) await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x + (by[0] * i) / 6, y: at.y + (by[1] * i) / 6 }] });
  await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await p.waitForTimeout(150);
};

await step('마우스로 길게 누르기', async () => {
  await press(P, P.locator('article').nth(1), 700);
  ok('누르고 있으면 고르기가 된다', await said(P) === '1개 선택' && await P.locator('.editor').count() === 0, await said(P));
  await P.locator('article').nth(2).click();
  ok('이어서 누르면 더해진다', await said(P) === '2개 선택', await said(P));
  await more(P, '전체 선택');
  ok('더보기의 전체 선택은 아직 그리지 않은 것까지 고른다', await said(P) === '70개 선택', await said(P));
  await bar(P).getByRole('button', { name: '더보기' }).click();
  const count = P.locator('.menu-item', { hasText: '글자 수' });
  ok('고른 메모의 글자 수를 보여 준다', (await count.innerText()).replace(/\s+/g, ' ').includes('글자 수 420자'), await count.innerText());
  await pc.shot('many-more');
  await count.click();
  ok('누르면 자세히 보이고, 뒤로 가면 메뉴로 돌아온다', (await P.locator('.letter-list').innerText()).replace(/\s+/g, ' ').includes('띄어쓰기 제외 350자'), await P.locator('.letter-list').innerText());
  await P.locator('.menu-back').click();
  await P.locator('.menu').getByRole('button', { name: '전체 선택 해제' }).click();
  ok('다시 누르면 모두 푼다', await said(P) === '');
  await press(P, P.locator('article').nth(1), 60);
  ok('짧게 누르면 메모가 열린다', await P.locator('.editor').count() === 1 && await said(P) === '');
  await P.keyboard.press('Escape');
  await P.locator('.editor').waitFor({ state: 'detached' });
});

await step('손가락으로 길게 누르기', async () => {
  await finger(M, M.locator('article').nth(1), 600);
  ok('누르고 있으면 고르기가 된다', await said(M) === '1개 선택' && await M.locator('.editor').count() === 0, await said(M));
  await M.locator('article').nth(2).tap();
  ok('이어서 누르면 더해진다', await said(M) === '2개 선택', await said(M));
  const b = await bar(M).boundingBox();
  const last = await bar(M).getByRole('button', { name: '더보기' }).boundingBox();
  ok('단추가 화면을 벗어나지 않는다', last.x + last.width <= 412 && b.height < 70, JSON.stringify([b, last]));
  await phone.shot('many-phone');
  await more(M, '전체 선택');
  ok('전체 선택', await said(M) === '70개 선택', await said(M));
  await bar(M).getByRole('button', { name: '선택 끝내기' }).tap();
  ok('선택을 끝낸다', await said(M) === '');
});

await step('Drive', async () => {
  for (const [p, d] of [[P, pc], [M, phone]]) {
    if (p === M) await M.locator('.burger').tap();
    await p.locator('.side').getByRole('button', { name: 'Drive', exact: true }).click();
    await p.locator('.drive-row', { hasText: '자료' }).locator('.drive-open').click();
    const row = p.locator('.drive-row', { hasText: '가.txt' }).locator('.drive-open');
    await row.waitFor();
    await p.waitForTimeout(400);
    await (p === M ? finger(p, row, 750) : press(p, row, 750));
    ok('파일을 누르고 있으면 고르기가 된다', await said(p) === '1개 선택', await said(p));
    await more(p, '전체 선택');
    ok('파일 전체 선택', await said(p) === '3개 선택', await said(p));
    await d.shot(`many-drive-${p === M ? 'phone' : 'pc'}`);
    await more(p, '전체 선택 해제');
    ok('모두 푼다', await said(p) === '');
  }
});
await finish();
