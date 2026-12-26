// 6.0의 화면: node test/e2e-six.mjs [스크린샷 폴더]
import { ASK, devices, FIND, seed, seekFast, start } from './e2e-lib.mjs';

const t = await start('six', 8925);
const { mock, ok, step } = t;
const NOW = Date.parse('2026-12-24T09:40:00+09:00');
const ago = (h) => new Date(NOW - h * 3600_000).toISOString();
mock.put('/Journal/meta.json', JSON.stringify({
  folders: [{ id: 'f1', name: '2층 공사', parentId: 'todo', updatedAt: 1 }, { id: 'f2', name: '성가', parentId: 'notes', updatedAt: 1 }],
  tags: [{ id: 't1', name: '회의', updatedAt: 1 }], vault: null, answered: [], feeds: [], tidy: null
}));
seed(mock, [
  { id: 'a', title: '내일 회의 준비', body: '자료를 뽑는다\n둘째 줄', at: ago(1), tags: ['t1'] },
  { id: 'b', title: '장보기', body: '[ ] 우유\n[x] 달걀', at: ago(2) },
  { id: 'c', title: '책 목록', body: '읽을 책', at: ago(3), pinned: true },
  { id: 'd', title: '주차 자리', body: '지하 2층 B12', at: ago(4) },
  { id: 'old', title: '예전 폴더 메모', body: '5.3에서 폴더에 넣은 메모', at: ago(90), folderId: 'f1' },
  { id: 'ar1', title: '먼저 보관한 메모', body: '폴더 없음', at: ago(80), archived: true, archivedAt: NOW - 50 * 3600_000 },
  { id: 'ar2', title: '폴더에 보관한 메모', body: '성가 연습', at: ago(70), archived: true, archivedAt: NOW - 5 * 3600_000, folderId: 'f2' }
]);
const note = (id) => JSON.parse(mock.files.get(`/journal/notes/${id}.json`).data);
const bubble = (p) => p.locator('.name-tip');
const lay = async (d, w, h) => { await d.page.setViewportSize({ width: w, height: h }); await d.page.waitForTimeout(350); };
const hold = async (d, sel, ms = 650) => {
  const b = await sel.boundingBox();
  const cdp = await d.ctx.newCDPSession(d.page);
  const pt = [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt });
  await d.page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await d.page.waitForTimeout(80);
};

const pc = await t.device({ viewport: { width: 1600, height: 900 } });
await pc.page.clock.setFixedTime(NOW);
await t.connect(pc.page);
await t.synced(pc.page);
const P = pc.page;
const side = (p, name) => p.locator('.side-item, .side-head', { hasText: name }).first();
const editor = P.locator('.editor');

await step('PC 화면', async () => {
  await P.getByRole('button', { name: '카드형' }).click();
  ok('폴더에 있던 예전 메모는 Inbox에 나오지 않는다', await P.locator('article').count() === 4, `${await P.locator('article').count()}`);
  // 바깥을 누르면 닫기만 한다
  await P.locator('article', { hasText: '내일 회의 준비' }).click();
  await editor.waitFor();
  const other = await P.locator('article', { hasText: '책 목록' }).boundingBox();
  await P.mouse.click(other.x + 6, other.y + 6);
  await P.waitForTimeout(250);
  ok('메모 바깥의 다른 메모를 눌러도 닫히기만 한다', await editor.count() === 0);
  // 안에서 글을 끌어 고르다 바깥에서 놓아도 닫히지 않는다
  await P.locator('article', { hasText: '내일 회의 준비' }).click();
  const box = await editor.locator('.ProseMirror').boundingBox();
  await P.mouse.move(box.x + 60, box.y + 12);
  await P.mouse.down();
  await P.mouse.move(20, box.y + 40, { steps: 5 });
  await P.mouse.up();
  await P.waitForTimeout(200);
  ok('글을 끌어 고르다 바깥에서 놓으면 닫지 않는다', await editor.count() === 1);
  ok('웹에서는 서식 도구가 펼쳐져 있다', await editor.getByRole('toolbar').count() === 1);
  await editor.getByRole('button', { name: '서식 도구 접기' }).click();
  ok('접을 수 있다', await editor.getByRole('toolbar').count() === 0);
  await pc.shot('600-note-folded');
  await editor.getByRole('button', { name: '서식 도구 펼치기' }).click();
  ok('다시 펼친다', await editor.getByRole('toolbar').count() === 1);
  // 키워드는 메뉴에 있다
  ok('메모 아래에는 키워드 칸이 없다', await editor.locator('.keywords').count() === 0);
  await editor.getByRole('button', { name: '메뉴', exact: true }).click();
  const items = await P.locator('.note-menu .menu-item .grow').allInnerTexts();
  ok('키워드는 이전 버전 바로 위에 있다', items.indexOf('키워드') === items.indexOf('이전 버전') - 1, items.join());
  await P.locator('.note-menu .menu-item', { hasText: '키워드' }).click();
  await P.getByLabel('키워드 추가').fill('총회');
  await P.keyboard.press('Enter');
  await P.locator('.chip.word', { hasText: '총회' }).waitFor();
  await P.keyboard.press('Escape');
  // Favourite
  const star = editor.getByRole('button', { name: 'Favourite', exact: true });
  const names = await editor.locator('.top-actions button').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label')));
  ok('별은 고정 바로 옆에 있다', names.indexOf('Favourite') === names.indexOf('상단 고정') + 1, names.join());
  const fill = (l) => l.locator('svg').evaluate((s) => getComputedStyle(s).fill);
  ok('처음에는 윤곽만 있다', (await fill(star)) === 'none', await fill(star));
  await star.click();
  ok('누르면 노란색으로 채워진다', (await fill(editor.getByRole('button', { name: 'Favourite 해제' }))) === 'rgb(247, 195, 37)', await fill(editor.getByRole('button', { name: 'Favourite 해제' })));
  await pc.shot('601-note-star');
  await P.keyboard.press('Escape');
  const order = await P.locator('.side-item .grow, .side-head .grow').allInnerTexts();
  ok('Favourite는 Reminders 바로 아래에 있다', order.indexOf('Favourite') === order.indexOf('Reminders') + 1, order.join());
  ok('Sync는 Deleted 바로 아래에 있다', order.indexOf('Sync') === order.indexOf('Deleted') + 1, order.join());
  ok('위쪽 줄에는 동기화 단추가 없다', await P.locator('.topbar .sync').count() === 0);
  await side(P, 'Favourite').locator('.side-link').click();
  ok('Favourite에 모인다', (await P.locator('article').allInnerTexts()).length === 1 && (await P.locator('article').innerText()).includes('내일 회의 준비'));
});

await step('폴더와 Archive', async () => {
  await side(P, 'Inbox').locator('.side-link').click();
  await P.locator('article', { hasText: '주차 자리' }).click();
  await editor.getByRole('button', { name: '폴더 고르기' }).click();
  await P.locator('.menu-tree', { hasText: '성가' }).locator('.menu-item').click();
  await P.keyboard.press('Escape');
  await t.synced(P);
  const d = note('d');
  ok('폴더에 넣으면 보관한 것이 된다', d.folderId === 'f2' && d.archived === true && d.archivedAt > 0, JSON.stringify([d.folderId, d.archived, d.archivedAt]));
  await side(P, 'Archive').locator('.side-link').click();
  const heads = await P.locator('.notes h2').allInnerTexts();
  const list = await P.locator('article').evaluateAll((l) => l.map((a) => a.getAttribute('aria-label')));
  ok('폴더에 없는 메모가 먼저, 그 아래에 폴더 메모가 보관한 차례로 나온다', heads.join() === '폴더에 없는 메모,폴더에 있는 메모' && list.join() === '먼저 보관한 메모,주차 자리,폴더에 보관한 메모,예전 폴더 메모', `${heads} / ${list}`);
  await pc.shot('602-archive');
  await P.locator('article', { hasText: '예전 폴더 메모' }).click();
  await editor.getByRole('button', { name: 'Archive에서 꺼내기' }).click();
  await side(P, 'Inbox').locator('.side-link').click();
  await P.locator('article', { hasText: '예전 폴더 메모' }).click();
  ok('꺼내면 Inbox로 나온다', await editor.count() === 1);
  await editor.getByRole('button', { name: '보관', exact: true }).click();
  await t.synced(P);
  ok('다시 보관하면 원래 폴더로 간다', note('old').folderId === 'f1' && note('old').archived === true && !note('old').surfaced, JSON.stringify(note('old')));
});

await step('선택 윤곽과 보기 전환', async () => {
  await P.getByRole('button', { name: '목록형' }).click();
  await P.keyboard.press('Control+a');
  await pc.shot('603-picked-list');
  await P.getByRole('button', { name: '카드형' }).click();
  await pc.shot('604-picked-cards');
  await P.keyboard.press('Escape');
  await P.getByRole('button', { name: '계층형' }).click();
  await P.locator('article', { hasText: '장보기' }).click();
  await P.locator('.edit-pane .editor').waitFor();
  const before = mock.files.size;
  await P.getByRole('button', { name: '목록형' }).click();
  await P.waitForTimeout(300);
  ok('계층형에서 목록형으로 바꾸면 메모 창이 뜨지 않는다', await P.locator('.modal').count() === 0 && await editor.count() === 0 && mock.files.size === before);
});

await step('동기화 문제', async () => {
  const dot = () => P.locator('.burger').evaluate((b) => getComputedStyle(b, '::after').backgroundColor);
  ok('문제가 없으면 점이 없다', await P.locator('.burger.trouble').count() === 0);
  t.expected.push('status of 500', 'Failed to load');
  await P.route('**/2/files/**', (r) => r.fulfill({ status: 400, body: 'bad' }));
  await P.locator('button.sync').click();
  await P.locator('.burger.trouble').waitFor({ timeout: 15000 }).catch(() => {});
  ok('문제가 생기면 메뉴 단추에 빨간 점이 생긴다', await P.locator('.burger.trouble').count() === 1 && await dot() === 'rgb(229, 52, 42)', await dot());
  await pc.shot('605-sync-trouble');
  await P.unroute('**/2/files/**');
  await t.synced(P);
  ok('풀리면 점이 사라진다', await P.locator('.burger.trouble').count() === 0);
});

const iphone = devices['Galaxy S9+'];
const ph = await t.device({ ...iphone, viewport: { width: 384, height: 832 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const M = ph.page;
await M.clock.setFixedTime(NOW);
await t.connect(M);
// 게시된 판은 로그인하면서 화면을 새로 읽으므로 그 뒤에 넣는다
await M.evaluate(() => {
  document.documentElement.style.setProperty('--safe-area-inset-top', '32px');
  document.documentElement.style.setProperty('--safe-area-inset-bottom', '20px');
});
await t.synced(M);

await step('휴대폰', async () => {
  await M.waitForTimeout(300);
  ok('휴대폰의 오른쪽 아래에는 새 메모 단추만 있다', (await M.locator('.fab-row button').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label')))).join() === '새 메모');
  await hold(ph, M.getByRole('button', { name: '보기와 정렬' }));
  ok('그림 단추를 길게 누르면 이름이 나온다', await bubble(M).innerText().catch(() => '') === '보기와 정렬' && await M.locator('.popover').count() === 0);
  await ph.shot('610-name');
  await M.waitForTimeout(1300);
  ok('손을 떼면 잠시 뒤 사라진다', await bubble(M).count() === 0);
  await M.getByRole('button', { name: '정렬' }).tap();
  ok('짧게 누르면 그대로 눌린다', await M.locator('.popover').count() === 1);
  await M.touchscreen.tap(200, 700);
  await M.locator('article', { hasText: '내일 회의 준비' }).tap();
  await M.waitForTimeout(300);
  await hold(ph, M.locator('.editor').getByRole('button', { name: '리마인더' }));
  ok('메모의 단추도 이름이 나온다', await bubble(M).innerText().catch(() => '') === '리마인더');
  await M.waitForTimeout(1300);
  await M.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).tap();
  await M.waitForTimeout(200);
  const pop = await M.locator('.popover').boundingBox();
  ok('메뉴가 상태 표시줄 아래에서 시작하고 화면 안에 있다', pop.y >= 32 && pop.y + pop.height <= 832 - 20, JSON.stringify(pop));
  await ph.shot('611-note-menu');
  const tops = await M.locator('.editor-top > button, .place-box, .top-actions button').evaluateAll((l) => l.map((b) => b.getBoundingClientRect().y));
  ok('메모 위쪽 단추가 한 줄에 놓인다', Math.max(...tops) - Math.min(...tops) < 10, tops.join());
  // 아주 낮은 화면에서도 항목을 모두 누를 수 있다
  await lay(ph, 384, 420);
  const low = await M.locator('.popover').boundingBox();
  const last = M.locator('.note-menu .menu-item').last();
  await last.scrollIntoViewIfNeeded();
  const lb = await last.boundingBox();
  ok('화면이 낮으면 메뉴 안에서 굴린다', low.y >= 32 && low.y + low.height <= 420 && lb.y + lb.height <= low.y + low.height + 1, JSON.stringify([low, lb]));
  await lay(ph, 384, 832);
  await M.touchscreen.tap(60, 700);
  await M.locator('.editor').getByRole('button', { name: '닫기' }).tap();
  await M.getByRole('button', { name: '메뉴', exact: true }).tap();
  await M.waitForTimeout(350);
  await ph.shot('612-drawer');
  const find = await seekFast(M, FIND);
  ok('서랍을 연 채 찾기 단축키를 눌러도 서랍이 닫히고 바로 찾는다', find === '' && await M.locator('.drawer.open').count() === 0, find);
  for (let i = 0; i < 3; i++) await M.keyboard.press('Escape');
});

await step('눕힌 휴대폰', async () => {
  await M.evaluate(() => {
    const s = document.documentElement.style;
    s.setProperty('--safe-area-inset-top', '24px');
    s.setProperty('--safe-area-inset-bottom', '16px');
    s.setProperty('--safe-area-inset-left', '34px');
  });
  await lay(ph, 832, 384);
  const icons = await M.locator('.topbar button:visible').evaluateAll((l) => l.map((b) => { const r = b.getBoundingClientRect(); return [b.getAttribute('aria-label'), Math.round(r.x), Math.round(r.y), Math.round(r.bottom)]; }));
  ok('단추가 모두 왼쪽 끝에 세로로 놓인다', icons.length === 6 && icons.every(([, x]) => x < 12), JSON.stringify(icons));
  ok('가운데 카메라 구멍 자리를 비운다', icons.every(([, , a, b]) => b <= 192 - 20 || a >= 192 + 20), JSON.stringify(icons));
  ok('상태 표시줄과 겹치지 않는다', icons.every(([, , a, b]) => a >= 24 && b <= 384 - 16), JSON.stringify(icons));
  const top = await M.locator('.main').boundingBox();
  ok('위쪽을 차지하는 줄이 없다', top.y <= 26, JSON.stringify(top));
  await M.locator('article', { hasText: '내일 회의 준비' }).tap();
  await M.waitForTimeout(250);
  const pane = await M.locator('.edit-pane').boundingBox();
  ok('본문이 화면의 3분의 1을 넘는다', pane.width >= 832 / 3, JSON.stringify(pane));
  await ph.shot('613-lying');
  const tops = await M.locator('.editor-top > button, .place-box, .top-actions button').evaluateAll((l) => l.map((b) => b.getBoundingClientRect().y));
  ok('눕혀도 메모 위쪽 단추가 한 줄에 놓인다', Math.max(...tops) - Math.min(...tops) < 10, tops.join());
  await M.getByRole('button', { name: '찾기', exact: true }).tap();
  await M.waitForTimeout(200);
  await ph.shot('614-lying-search');
  await M.getByLabel('Search').fill('장보기');
  await M.waitForTimeout(200);
  ok('찾기 단추로 찾을 수 있다', await M.locator('article').count() === 1);
  await ph.shot('615-lying-found');
  await M.getByRole('button', { name: '찾기', exact: true }).tap();
  ok('다시 누르면 찾기를 끝낸다', await M.locator('.search-box:visible').count() === 0 && await M.locator('article').count() > 1);
  const slow = [];
  for (const [what, go, k] of [['찾기', null, FIND], ['묻기', null, ASK], ['캘린더에서 찾기', 'Alt+4', FIND], ['캘린더에서 묻기', 'Alt+4', ASK]]) {
    if (go) await M.keyboard.press(go);
    await M.waitForTimeout(200);
    const bad = await seekFast(M, k);
    if (bad) slow.push(`${what}: ${bad}`);
    for (let i = 0; i < 3; i++) await M.keyboard.press('Escape');
    await M.keyboard.press('Alt+1');
    await M.waitForTimeout(200);
  }
  ok('숨어 있던 찾기 칸도 단축키로 펼쳐 바로 찾는다', slow.length === 0, slow.join(' / '));
  await M.getByRole('button', { name: '목록형' }).tap();
  await M.waitForTimeout(200);
  ok('눕힌 채 목록형으로 바꿔도 메모 창이 뜨지 않는다', await M.locator('.modal').count() === 0);
  await ph.shot('616-lying-list');
});
await t.finish();
