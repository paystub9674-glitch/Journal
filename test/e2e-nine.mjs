// 9.0에서 바뀐 것: 폴더 여러 개 고르기, 폴더 지우기와 합치기, 뒤로 가기, 계층형의 제목과 창, 삭제한 메모를 두는 기간
import { devices, fakeAndroid, seed, setting, start } from './e2e-lib.mjs';

const t = await start('nine', 9391);
const { mock, ok, step } = t;
const NOW = Date.parse('2026-12-24T10:00:00+09:00');
const ago = (h) => new Date(NOW - h * 3600_000).toISOString();
const f = (id, name, parentId) => ({ id, name, parentId, updatedAt: 1 });
mock.put('/Journal/meta.json', JSON.stringify({
  v: 1, tags: [], vault: null, answered: [], feeds: [], tidy: null,
  folders: [f('f1', '공사', 'notes'), f('f2', '이층', 'f1'), f('f3', '자재', 'notes'), f('f4', '견적', 'notes'), f('f5', '가벽', 'f2')]
}));
const inside = (folderId) => ({ folderId, archived: true, archivedAt: NOW - 1000, filedAt: NOW - 1000 });
seed(mock, [
  { id: 'a', title: '고정한 메모', body: '맨 위', at: ago(9), pinned: true },
  { id: 'b', title: '보통 메모', body: '아래', at: ago(1) },
  { id: 'c', title: '공사 메모', body: '도면', at: ago(3), ...inside('f1') },
  { id: 'd', title: '이층 메모', body: '도면', at: ago(4), ...inside('f2') },
  { id: 'e', title: '자재 메모', body: '석고보드', at: ago(5), ...inside('f3') },
  { id: 'g', title: '견적 메모', body: '금액', at: ago(6), ...inside('f4') },
  { id: 'h', title: '가벽 메모', body: '벽', at: ago(7), ...inside('f5') },
  { id: 'x', title: '넉 달 전에 지운 메모', body: '옛것', at: ago(9000), trashed: true, trashedAt: NOW - 120 * 86_400_000 },
  { id: 'y', title: '두 해 전에 지운 메모', body: '더 옛것', at: ago(20000), trashed: true, trashedAt: NOW - 740 * 86_400_000 }
]);
const note = (id) => { const x = mock.files.get(`/journal/notes/${id}.json`); return x ? JSON.parse(x.data) : null; };
const meta = () => JSON.parse(mock.files.get('/journal/meta.json').data);
const folder = (id) => meta().folders.find((x) => x.id === id);

const pc = await t.device({ viewport: { width: 1360, height: 860 } });
const P = pc.page;
await P.clock.setFixedTime(NOW);
await t.connect(P);
await t.synced(P);
const side = (s) => P.locator('.side-item[data-drop]', { hasText: s }).first();
const go = (s) => side(s).locator('.side-link').click();
const row = (s) => P.locator('.folder-row', { hasText: s }).first();
const card = (s) => P.locator('article', { hasText: s });
const title = () => P.locator('.bar-title h1').innerText();
const bar = (where = '.topbar') => P.locator(`${where} [aria-label="고른 폴더"]`);
const hold = async (l, p = P) => { const b = await l.boundingBox(); await p.mouse.move(b.x + b.width / 3, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(700); await p.mouse.up(); await p.waitForTimeout(100); };
const root = (s) => P.locator('.side-head.root', { hasText: s }).locator('.side-fold').click();

await step('계층형의 고정한 메모', async () => {
  await P.getByRole('button', { name: '계층형' }).click();
  const y = await P.locator('.list-pane article').evaluateAll((l) => l.map((e) => { const b = e.getBoundingClientRect(); return [b.top, b.bottom]; }));
  ok('제목 없이 고정한 메모가 맨 위에 온다', await P.locator('.notes h2').count() === 0 && (await P.locator('.list-pane article').first().innerText()).includes('고정한 메모'));
  ok('고정한 메모와 그 밖의 메모 사이가 조금 떨어져 있다', y[1][0] - y[0][1] > 8 && y[1][0] - y[0][1] < 50, String(y[1][0] - y[0][1]));
  await pc.shot('900-split');
});

await step('계층형에서 가운데 창으로 열기', async () => {
  await card('보통 메모').click();
  ok('처음에는 옆 칸에 열린다', await P.locator('.edit-pane .editor').count() === 1 && await P.locator('.modal').count() === 0);
  await P.keyboard.press('Control+Shift+T');
  await P.locator('.modal .editor').waitFor();
  ok('Ctrl+Shift+T를 누르면 가운데 창으로 바뀐다', await P.locator('.edit-pane').count() === 0);
  await pc.shot('901-float');
  await P.keyboard.press('Escape');
  await P.waitForTimeout(200);
  await P.reload();
  await P.locator('article').first().waitFor();
  await card('보통 메모').click();
  ok('다시 열어도 가운데 창이다', await P.locator('.modal .editor').count() === 1);
  await P.keyboard.press('Control+Shift+t');
  await P.waitForTimeout(200);
  ok('Ctrl+Shift+T로 옆 칸으로 돌아온다', await P.locator('.edit-pane .editor').count() === 1 && await P.locator('.modal').count() === 0);
  await P.keyboard.press('Alt+t');
  await P.locator('.modal .editor').waitFor();
  ok('Alt+T로도 가운데 창으로 바뀐다', await P.locator('.edit-pane').count() === 0);
  await P.keyboard.press('Alt+t');
  await P.locator('.edit-pane .editor').waitFor();
  ok('Alt+T를 다시 누르면 옆 칸으로 돌아온다', await P.locator('.modal').count() === 0);
  await P.getByRole('button', { name: '카드형' }).click();
  ok('카드형에는 제목이 그대로 있다', (await P.locator('.notes h2').allInnerTexts()).join().includes('고정됨'));
});

await step('폴더 고르기', async () => {
  await root('Notes');
  await hold(row('자재'));
  ok('폴더를 길게 누르면 고른다', await row('자재').evaluate((e) => e.classList.contains('picked')) && await bar().count() === 1 && await title().catch(() => '') !== '자재');
  await row('견적').click();
  ok('이어서 누르면 더 고른다', (await bar().innerText()).includes('폴더 2개'));
  await pc.shot('902-folders');
  await P.keyboard.press('Escape');
  ok('Esc로 놓는다', await bar().count() === 0);
  await row('자재').click({ modifiers: ['Control'] });
  await row('견적').click({ modifiers: ['Control'] });
  await bar().getByRole('button', { name: '다른 폴더로 옮기기' }).click();
  await P.locator('.folder-menu .menu-tree', { hasText: 'Notes' }).locator('.menu-item').click().catch(() => {});
  await P.waitForTimeout(200);
  ok('이미 있는 자리로는 옮기지 않는다', (await P.locator('.toast').last().innerText()).includes('옮길 수 없습니다'), await P.locator('.toast').last().innerText());
  await row('자재').click({ modifiers: ['Control'] });
  await row('견적').click({ modifiers: ['Control'] });
  await bar().getByRole('button', { name: '다른 폴더로 옮기기' }).click();
  await P.locator('.folder-menu .menu-item', { hasText: '공사' }).click();
  await t.synced(P);
  ok('고른 폴더를 함께 옮긴다', folder('f3').parentId === 'f1' && folder('f4').parentId === 'f1');
  await P.locator('.toast').getByRole('button', { name: '되돌리기' }).last().click();
  await t.synced(P);
  ok('한 번에 되돌린다', folder('f3').parentId === 'notes' && folder('f4').parentId === 'notes');
});

await step('1차 로그인 허가', async () => {
  await row('자재').click({ modifiers: ['Control'] });
  await bar().getByRole('button', { name: '1차 로그인에 보이기' }).click();
  await t.synced(P);
  ok('허가한 폴더를 모든 기기가 나눈다', meta().allow?.map((x) => `${x.id}${x.on}`).join() === 'f3true', JSON.stringify(meta().allow));
  await row('자재').click({ modifiers: ['Control'] });
  await bar().getByRole('button', { name: '1차 로그인에 보이지 않게 하기' }).click();
  await t.synced(P);
  ok('다시 거둔다', meta().allow[0].on === false);
});

await step('폴더 합치기', async () => {
  await row('자재').click({ modifiers: ['Control'] });
  await row('공사').click({ modifiers: ['Control'] });
  await bar().getByRole('button', { name: '하나로 합치기' }).click();
  await P.locator('.ask-folder .menu-item', { hasText: '자재' }).click();
  await t.synced(P);
  ok('고른 폴더의 메모와 하위 폴더가 한 폴더에 모인다', note('c').folderId === 'f3' && folder('f2').parentId === 'f3' && folder('f1').deleted === true && note('d').folderId === 'f2');
  await P.locator('.toast').getByRole('button', { name: '되돌리기' }).last().click();
  await t.synced(P);
  ok('합친 것을 되돌린다', note('c').folderId === 'f1' && folder('f2').parentId === 'f1' && !folder('f1').deleted);
});

await step('폴더 지우기', async () => {
  await row('공사').click({ modifiers: ['Control'] });
  await bar().getByRole('button', { name: '폴더 지우기' }).click();
  const ask = P.locator('.ask-folder');
  ok('안에 든 것을 알려 주고 묻는다', /메모 3개와 하위 폴더 2개/.test(await ask.innerText()), await ask.innerText());
  await pc.shot('903-remove');
  await ask.getByRole('button', { name: '메모도 함께 Deleted로' }).click();
  await t.synced(P);
  ok('메모도 함께 Deleted로 간다', ['c', 'd', 'h'].every((x) => note(x).trashed) && ['f1', 'f2', 'f5'].every((x) => folder(x).deleted));
  await P.locator('.toast').getByRole('button', { name: '되돌리기' }).last().click();
  await t.synced(P);
  ok('메모와 폴더가 제자리로 돌아온다', ['c', 'd', 'h'].every((x) => !note(x).trashed) && note('h').folderId === 'f5' && !folder('f5').deleted && folder('f5').parentId === 'f2');
  // 왼쪽 메뉴의 폴더 메뉴에서도 똑같이 묻는다
  await P.getByRole('button', { name: '공사 펼치기' }).click();
  await side('이층').hover();
  await side('이층').getByRole('button', { name: '이층 폴더 메뉴' }).click();
  await P.locator('.menu-item', { hasText: '폴더 지우기' }).click();
  await P.locator('.ask-folder').getByRole('button', { name: '안에 든 것은 위 폴더로 옮기기' }).click();
  await t.synced(P);
  ok('위 폴더로 옮기고 폴더만 지운다', note('d').folderId === 'f1' && folder('f2').deleted && folder('f5').parentId === 'f1' && !note('d').trashed);
  await P.locator('.toast').getByRole('button', { name: '되돌리기' }).last().click();
  await t.synced(P);
});

await step('왼쪽 메뉴에서 고르기', async () => {
  await hold(side('자재').locator('.side-link'));
  ok('메뉴 위쪽에 할 일이 보인다', await bar('.side').count() === 1 && await bar().count() === 0);
  await side('견적').locator('.side-link').click();
  await pc.shot('904-side');
  // 고른 둘을 함께 끌어 옮긴다
  const [a, b] = [await side('견적').locator('.side-link').boundingBox(), await side('공사').locator('.side-link').boundingBox()];
  await P.mouse.move(a.x + 30, a.y + a.height / 2);
  await P.mouse.down();
  await P.mouse.move(a.x + 44, a.y + a.height / 2 - 6, { steps: 4 });
  await P.mouse.move(b.x + 40, b.y + b.height / 2, { steps: 8 });
  await P.mouse.up();
  await t.synced(P);
  ok('고른 폴더를 끌면 함께 옮겨진다', folder('f3').parentId === 'f1' && folder('f4').parentId === 'f1', JSON.stringify([folder('f3'), folder('f4')]));
  await P.locator('.toast').getByRole('button', { name: '되돌리기' }).last().click();
  await t.synced(P);
});

await step('PC에서 뒤로 가기', async () => {
  await go('Inbox');
  await root('Notes');
  await row('공사').click();
  await row('이층').click();
  await row('가벽').click();
  ok('폴더 셋을 들어갔다', await title() === '가벽');
  await P.goBack();
  await P.waitForTimeout(150);
  ok('브라우저의 뒤로 단추로 위 폴더에 간다', await title() === '이층', await title());
  await P.keyboard.press('Alt+ArrowLeft');
  await P.waitForTimeout(150);
  ok('Alt+←로도 간다', await title() === '공사', await title());
  await P.evaluate(() => window.dispatchEvent(new MouseEvent('mouseup', { button: 3, cancelable: true })));
  await P.waitForTimeout(150);
  ok('마우스의 뒤로 단추로도 간다', await title() === 'Notes', await title());
  await P.goBack();
  await P.waitForTimeout(150);
  ok('맨 위 폴더에서는 Inbox로 간다', await title() === 'Inbox', await title());
  await card('보통 메모').click();
  await P.locator('.modal .editor').waitFor();
  await P.goBack();
  await P.waitForTimeout(300);
  ok('메모를 열어 두었으면 메모부터 닫는다', await P.locator('.modal').count() === 0 && await title() === 'Inbox');
});

await step('삭제한 메모를 두는 기간', async () => {
  ok('한 해가 넘은 것만 비운다', !note('y') && note('x')?.trashed);
  await go('Deleted');
  ok('남은 기간을 알려 준다', (await P.locator('.pane-note').innerText()).includes('1년이 지난') && (await card('넉 달 전에').innerText()).includes('245일 뒤'), await card('넉 달 전에').innerText());
  await P.getByRole('button', { name: '기간 바꾸기' }).click();
  const pick = P.getByLabel('Deleted에 두는 기간');
  await pc.shot('905-keep');
  await P.evaluate(() => { window.confirm = (m) => { window.__said = m; return !!window.__yes; }; });
  await pick.selectOption('90');
  await P.waitForTimeout(200);
  const said = await P.evaluate(() => window.__said);
  ok('줄이면 바로 지워질 것을 알리고 묻는다', said.includes('1개') && await pick.inputValue() === '365' && !!note('x'), said);
  await pick.selectOption('0');
  await t.synced(P);
  ok('지우지 않음은 묻지 않고 바꾼다', meta().keep.days === 0);
  await P.evaluate(() => { window.__yes = true; });
  await pick.selectOption('30');
  await P.waitForTimeout(300);
  await t.synced(P);
  ok('허락하면 기간이 지난 것을 바로 비운다', !note('x') && meta().keep.days === 30);
  await P.keyboard.press('Escape');
});

await step('휴대폰에서 뒤로 가기와 폴더 끌기', async () => {
  const { defaultBrowserType: _, ...s9 } = devices['Galaxy S9+'];
  const d = await t.device({ ...s9, viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true, init: fakeAndroid });
  const M = d.page;
  await M.clock.setFixedTime(NOW);
  await t.connect(M);
  await t.synced(M);
  const mrow = (s) => M.locator('.folder-row', { hasText: s }).first();
  await M.getByRole('button', { name: '메뉴', exact: true }).first().tap();
  await M.waitForTimeout(300);
  await M.locator('.side-head.root', { hasText: 'Notes' }).locator('.side-fold').tap();
  await M.waitForTimeout(300);
  await mrow('공사').tap();
  await mrow('이층').tap();
  const head = () => M.locator('.bar-title h1').innerText();
  const back = async () => { await M.evaluate(() => window.goBack()); await M.waitForTimeout(150); };
  ok('하위 폴더에 들어왔다', await head() === '이층');
  await back();
  ok('뒤로 가면 위 폴더다', await head() === '공사', await head());
  await back();
  ok('또 가면 맨 위 폴더다', await head() === 'Notes', await head());
  // 손가락으로 길게 눌러 고른다
  const b = await mrow('자재').boundingBox();
  const cdp = await d.ctx.newCDPSession(M);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + 60, y: b.y + 20 }] });
  await M.waitForTimeout(500);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await M.waitForTimeout(150);
  ok('휴대폰에서도 길게 누르면 고른다', await M.locator('.topbar [aria-label="고른 폴더"]').count() === 1);
  await d.shot('906-phone-folders');
  const w = await M.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok('고른 폴더의 줄이 화면을 넘지 않는다', w <= 0, String(w));
  await back();
  ok('뒤로 가면 고른 것부터 놓는다', await M.locator('[aria-label="고른 폴더"]').count() === 0 && await head() === 'Notes');
  await back();
  ok('그다음은 Inbox다', await head() === 'Inbox');
});

await t.finish();
