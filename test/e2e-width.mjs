// 칸의 너비 조절과 휴대폰의 계층형 시험: node test/e2e-width.mjs [스크린샷 폴더]
import { addFolder, devices, seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('width', 9069);
seed(mock, Array.from({ length: 9 }, (_, i) => ({ title: `메모 ${i + 1}`, body: `${i + 1}번째 메모의 글\n둘째 줄`, at: `2026-12-${10 + i}T10:00:00+09:00` })));
const { page: P } = await device({ viewport: { width: 1400, height: 820 } });
const { page: M } = await device({ ...devices['Pixel 7'] });
const { page: L } = await device({ ...devices['Pixel 7 landscape'] });
const { page: T } = await device({ ...devices['Galaxy Tab S9 landscape'] });
const shot = (p, n) => p.screenshot({ path: `${process.argv[2] ?? 'test-shots'}/${n}.png` });
const w = (p, s) => p.locator(s).first().evaluate((e) => Math.round(e.getBoundingClientRect().width));
const view = (p, v) => p.getByRole('button', { name: v, exact: true }).click();
const side = (p, t) => p.locator('.side .side-link', { hasText: t }).first();
/** 계층형의 본문이 화면의 오른쪽 끝까지 닿고 남은 틈 */
const gap = (p) => p.locator('.edit-pane').evaluate((e) => Math.round(innerWidth - e.getBoundingClientRect().right));
const grip = (p, name) => p.getByRole('separator', { name });
const drag = async (p, g, by, y = 500) => {
  const b = await g.boundingBox();
  const x = b.x + b.width / 2;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x + by, y, { steps: 8 });
  await p.mouse.up();
};
await step('준비', async () => {
  await connect(P); await synced(P);
  await addFolder(P, ['Notes'], '현장');
  await synced(P);
  for (const p of [M, L, T]) { await connect(p); await synced(p); }
});

await step('계층형의 목록과 본문', async () => {
  await view(P, '계층형');
  await P.locator('.row', { hasText: '메모 3' }).click();
  await P.locator('.editor').waitFor();
  const [list, note] = [await w(P, '.list-pane'), await w(P, '.edit-pane')];
  await drag(P, grip(P, '메모 목록 너비'), 120);
  ok('목록을 넓히면 그만큼 본문이 좁아진다', await w(P, '.list-pane') === list + 120 && await w(P, '.edit-pane') === note - 120, `${list} ${note} ${await w(P, '.list-pane')} ${await w(P, '.edit-pane')}`);
  ok('끄는 동안 메모가 골라지지 않는다', await P.locator('.picked').count() === 0);
  ok('본문의 오른쪽 끝에는 손잡이가 없고 화면 끝까지 쓴다', await grip(P, '메모 본문 너비').count() === 0 && await gap(P) === 0, String(await gap(P)));
  await shot(P, 'width-split');
  await drag(P, grip(P, '메모 목록 너비'), 2000);
  ok('목록을 끝까지 넓혀도 본문의 자리가 남는다', await w(P, '.edit-pane') >= 299, `${await w(P, '.edit-pane')}`);
  await drag(P, grip(P, '메모 목록 너비'), -2000);
  ok('목록을 끝까지 좁혀도 읽을 만큼 남는다', await w(P, '.list-pane') === 180, `${await w(P, '.list-pane')}`);
  await grip(P, '메모 목록 너비').focus();
  await P.keyboard.press('ArrowRight');
  ok('화살표로도 바꾼다', await w(P, '.list-pane') === 192, `${await w(P, '.list-pane')}`);
  await grip(P, '메모 목록 너비').dblclick();
  ok('두 번 누르면 처음 너비로 돌아간다', await w(P, '.list-pane') === list, `${await w(P, '.list-pane')}`);
  await drag(P, grip(P, '메모 목록 너비'), 60);
});

await step('왼쪽 메뉴는 어디서나 같은 너비', async () => {
  await drag(P, grip(P, '왼쪽 메뉴 너비'), 50);
  const want = await w(P, '.side');
  const got = {};
  for (const v of ['카드형', '목록형', '계층형']) { await view(P, v); got[v] = await w(P, '.side'); }
  for (const s of ['Calendar', '일기', '모든 기록', '위키', 'Drive', 'Archive']) { await side(P, s).click(); await P.waitForTimeout(150); got[s] = await w(P, '.side'); }
  ok('계층형에서 바꾼 너비가 다른 보기와 캘린더에도 그대로다', Object.values(got).every((x) => x === want), `${want} ${JSON.stringify(got)}`);
  await side(P, 'Calendar').click();
  await drag(P, grip(P, '왼쪽 메뉴 너비'), -30);
  await side(P, 'Inbox').click();
  ok('캘린더에서 바꾸면 목록에도 적용된다', await w(P, '.side') === want - 30, `${await w(P, '.side')}`);
});

await step('떠오르는 메모 창과 목록형', async () => {
  await view(P, '카드형');
  await P.locator('.card', { hasText: '메모 3' }).click();
  await P.locator('.modal .editor').waitFor();
  const was = await w(P, '.modal .editor');
  await drag(P, grip(P, '메모 본문 너비').last(), 70);
  ok('창의 오른쪽 끝을 끌면 양쪽으로 넓어진다', await w(P, '.modal .editor') === was + 140, `${was} ${await w(P, '.modal .editor')}`);
  await drag(P, grip(P, '메모 본문 너비').first(), 20);
  ok('왼쪽 끝으로도 바꾼다', await w(P, '.modal .editor') === was + 100, `${await w(P, '.modal .editor')}`);
  ok('끌고 놓아도 창이 닫히지 않는다', await P.locator('.modal .editor').count() === 1);
  await drag(P, grip(P, '메모 본문 너비').last(), -230);
  ok('가운데 창은 좁힐 수도 있다', await w(P, '.modal .editor') === was - 360, `${await w(P, '.modal .editor')}`);
  await shot(P, 'width-modal');
  await P.keyboard.press('Escape');
  await view(P, '목록형');
  const one = await w(P, '.card');
  await drag(P, grip(P, '목록형 너비'), 60);
  ok('목록형의 카드도 넓어진다', await w(P, '.card') === one + 120, `${one} ${await w(P, '.card')}`);
  await shot(P, 'width-list');
  await P.reload();
  await P.locator('.card').first().waitFor();
  const [card, menu] = [await w(P, '.card'), await w(P, '.side')];
  await view(P, '계층형');
  await P.locator('.row', { hasText: '메모 3' }).click();
  await P.locator('.edit-pane .editor').waitFor();
  ok('좁혀 둔 너비가 있어도 계층형의 본문은 남은 자리를 모두 쓴다', await gap(P) === 0 && await w(P, '.edit-pane .editor') > was - 300, `${await gap(P)} ${await w(P, '.edit-pane .editor')}`);
  ok('다시 열어도 이 기기에서 정한 너비 그대로다', card === one + 120 && await w(P, '.list-pane') === 400, `${card} ${menu} ${await w(P, '.list-pane')}`);
});

await step('휴대폰을 세운 계층형', async () => {
  const menu = async (v) => { await M.getByRole('button', { name: '보기와 정렬' }).tap(); await M.getByRole('button', { name: v, exact: true }).tap(); };
  await menu('계층형');
  await M.locator('.app.halves').waitFor();
  const [bar, top, list] = await Promise.all(['.topbar', '.side', '.main'].map((s) => M.locator(s).boundingBox()));
  const h = await M.evaluate(() => innerHeight);
  ok('위 절반은 메뉴, 아래 절반은 목록이다', Math.abs(top.height - list.height) <= 2 && Math.abs(top.y - bar.height) <= 2 && Math.abs(list.y + list.height - h) <= 2 && list.y >= top.y + top.height - 1 && top.width === list.width, JSON.stringify([bar, top, list, h]));
  ok('메모는 목록형의 카드로 보인다', await M.locator('.notes.one .card').count() === 9);
  await shot(M, 'width-phone');
  await side(M, 'Calendar').tap();
  await M.locator('.cal-grid, .cal').first().waitFor();
  ok('캘린더는 화면을 다 쓴다', await M.locator('.app.halves').count() === 0 && (await M.locator('.side').boundingBox()).x < 0);
  await M.getByRole('button', { name: '메뉴', exact: true }).first().tap();
  await side(M, 'Inbox').tap();
  await M.locator('.app.halves').waitFor();
  await M.locator('.side .side-fold', { hasText: 'Notes' }).tap();
  ok('위에서 폴더를 누르면 아래 목록이 바뀐다', await M.getByRole('heading', { name: 'Notes' }).count() === 1 && await M.locator('.folder-row', { hasText: '현장' }).count() === 1 && await M.locator('.app.halves').count() === 1);
  await side(M, 'Inbox').tap();
  await M.locator('.card', { hasText: '메모 5' }).tap();
  await M.locator('.editor').waitFor();
  ok('메모를 누르면 온 화면으로 열린다', (await M.locator('.editor').boundingBox()).height === h);
  await M.locator('.editor').getByRole('button', { name: '닫기' }).tap();
  await M.locator('.editor').waitFor({ state: 'detached' });
  await M.getByRole('button', { name: '메뉴', exact: true }).first().tap();
  ok('메뉴 단추로 위 절반을 접는다', await M.locator('.app.halves').count() === 0 && (await M.locator('.main').boundingBox()).height > h * 0.8);
  await M.getByRole('button', { name: '메뉴', exact: true }).first().tap();
  ok('다시 누르면 펴진다', await M.locator('.app.halves').count() === 1);
  await M.reload();
  await M.locator('.app.halves').waitFor();
  ok('다시 열어도 계층형이다', true);
  await menu('카드형');
  ok('카드형으로 돌아온다', await M.locator('.app.halves').count() === 0 && await M.locator('.masonry').count() === 1);
});

await step('휴대폰을 눕힌 계층형', async () => {
  await L.locator('.row').first().waitFor();
  const x = await Promise.all(['.side', '.list-pane', '.edit-pane'].map((s) => L.locator(s).boundingBox()));
  ok('메뉴, 목록, 본문의 세 칸이다', x[0].x < x[1].x && x[1].x < x[2].x && x.every((b) => Math.abs(b.y - x[0].y) < 2 && b.width > 80), JSON.stringify(x));
  await L.locator('.row').first().tap();
  await L.locator('.editor').waitFor();
  const [g, l] = [await grip(L, '메모 목록 너비').boundingBox(), await L.locator('.list-pane').boundingBox()];
  ok('목록과 본문의 경계에 손잡이가 있다', Math.abs(g.x + g.width / 2 - l.x - l.width) < 2, JSON.stringify([g, l]));
  ok('자리가 좁아 본문의 끝에는 두지 않는다', await grip(L, '메모 본문 너비').count() === 0);
  await drag(L, grip(L, '메모 목록 너비'), -40, 250);
  ok('끌면 목록이 좁아진다', Math.abs(await w(L, '.list-pane') - (l.width - 40)) < 2, `${await w(L, '.list-pane')} ${l.width}`);
  await shot(L, 'width-lying');
});
await step('태블릿', async () => {
  await view(T, '계층형').catch(() => {});
  await T.locator('.row').first().tap();
  await T.locator('.editor').waitFor();
  ok('태블릿에서도 본문의 오른쪽 끝에 손잡이가 없고 화면 끝까지 쓴다', await grip(T, '메모 본문 너비').count() === 0 && await gap(T) === 0, String(await gap(T)));
  const [e, x] = await Promise.all([T.locator('.edit-pane').boundingBox(), T.locator('.ProseMirror').boundingBox()]);
  ok('손잡이를 피해 비워 두던 자리도 글이 쓴다', e.x + e.width - x.x - x.width < 40, JSON.stringify([e, x]));
  await shot(T, 'width-tablet');
});
await finish();
