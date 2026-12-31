// 6.1에서 바뀐 화면: 메모 위쪽 줄, 옆으로 밀기, 토스트, 전체 화면 찾기, 태블릿의 새로 쓰기 단추
import { devices, fakeAndroid, newSketch, seed, start } from './e2e-lib.mjs';

const t = await start('seven', 9071);
const { mock, ok, step } = t;
const NOW = Date.parse('2026-12-24T10:00:00+09:00');
const ago = (h) => new Date(NOW - h * 3600_000).toISOString();
mock.put('/Journal/meta.json', JSON.stringify({
  v: 1, tags: [], vault: null, answered: [], feeds: [], tidy: null,
  folders: [{ id: 'f1', name: '아주 긴 이름을 가진 3층 회의실 칸막이 공사', parentId: 'notes', updatedAt: 1 }]
}));
seed(mock, [
  { id: 'a', title: '견적 보내기', body: '업체에 견적을 보낸다', at: ago(1) },
  { id: 'b', title: '회의록', body: '지난 회의', at: ago(2) },
  { id: 'c', title: '날짜가 든 메모', body: '2026년 12월 30일 오후 3시에 점검', at: ago(3) },
  { id: 'd', title: '폴더 메모', body: '도면', at: ago(4), folderId: 'f1', archived: true, archivedAt: NOW - 1000 },
  { id: 'e', title: '남는 메모', body: '그대로', at: ago(5) },
  { id: 'g', title: '치울 메모', body: '보관할 것', at: ago(6) }
]);
const note = (id) => JSON.parse(mock.files.get(`/journal/notes/${id}.json`).data);
const { defaultBrowserType: _, ...phone } = devices['Galaxy S9+'];
const lay = async (p, w, h) => { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(300); };
/** 손가락으로 민다 */
const slide = async (d, sel, dx, { hold = false } = {}) => {
  const b = await sel.boundingBox();
  const cdp = await d.ctx.newCDPSession(d.page);
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  const go = (type, i) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x + (dx * i) / 8, y }] });
  await go('touchStart', 0);
  for (let i = 1; i <= 8; i++) { await go('touchMove', i); await d.page.waitForTimeout(16); }
  if (hold) return () => go('touchEnd');
  await d.page.waitForTimeout(80);
  await go('touchEnd');
  await d.page.waitForTimeout(450);
};

const ph = await t.device({ ...phone, viewport: { width: 384, height: 832 }, isMobile: true, hasTouch: true });
const M = ph.page;
await M.clock.setFixedTime(NOW);
await t.connect(M);
await t.synced(M);
const card = (s) => M.locator('article', { hasText: s });
const editor = M.locator('.editor');
const btn = (name) => editor.getByRole('button', { name, exact: true });
const fill = (l) => l.locator('svg').first().evaluate((e) => getComputedStyle(e).fill);
/** 아이콘의 모든 선과 면에 쓰인 색 */
const paints = (l) => l.locator('svg').first().evaluate((e) => [...new Set([...e.querySelectorAll('*')].flatMap((x) => { const c = getComputedStyle(x); return [c.fill, c.stroke]; }))].join(' '));
const bg = (l) => l.evaluate((e) => getComputedStyle(e).backgroundColor);
const CLEAR = 'rgba(0, 0, 0, 0)';

await step('옆으로 밀기', async () => {
  const drop = await slide(ph, card('견적 보내기'), -170, { hold: true });
  const under = M.locator('.slide-under.left.ready');
  ok('미는 동안 Archive와 그림이 보인다', await under.innerText() === 'Archive' && await under.locator('svg path').count() === 3);
  ok('다 밀면 진한 회색이 된다', await bg(under) === 'rgb(74, 74, 74)', await bg(under));
  await ph.shot('700-slide');
  await drop();
  await M.waitForTimeout(450);
  await t.synced(M);
  ok('왼쪽으로 밀면 Archive로 간다', note('a').archived && note('a').folderId === null && await card('견적 보내기').count() === 0);
  await slide(ph, card('회의록'), 170);
  await t.synced(M);
  ok('오른쪽으로 밀어도 Archive로 간다', note('b').archived && await card('회의록').count() === 0);
  ok('밀어서 옮긴 것도 이름을 대고 되돌릴 수 있게 알린다', (await M.locator('.toast').last().innerText()).replace(/\s+/g, ' ') === '‘회의록’을 보관했습니다 되돌리기', await M.locator('.toast').last().innerText());
  await slide(ph, M.locator('.toast').last(), -150);
  await M.locator('.toast').waitFor({ state: 'detached' });
  await slide(ph, card('남는 메모'), 50);
  ok('조금만 밀면 제자리로 돌아오고 열리지 않는다', note('e').folderId === null && await card('남는 메모').count() === 1 && await editor.count() === 0 && await M.locator('.slide-under').count() === 0 && !(await card('남는 메모').getAttribute('style')));
});

await step('되돌리기 토스트', async () => {
  const away = async (s) => { await card(s).tap(); await editor.waitFor(); await btn('보관').tap(); await M.locator('.toast', { hasText: '되돌리기' }).waitFor(); };
  await away('치울 메모');
  ok('옮기면 되돌리기가 나온다', await M.locator('.toast').getByRole('button', { name: '되돌리기' }).count() === 1);
  await slide(ph, M.locator('.toast'), 20);
  ok('조금 밀면 그대로 있다', await M.locator('.toast').count() === 1);
  await slide(ph, M.locator('.toast'), -150);
  ok('왼쪽으로 밀면 사라진다', await M.locator('.toast').count() === 0);
  await away('남는 메모');
  await slide(ph, M.locator('.toast'), 150);
  ok('오른쪽으로 밀어도 사라지고, 되돌리기가 눌리지는 않는다', await M.locator('.toast').count() === 0 && await card('남는 메모').count() === 0);
});

await step('메모 위쪽 줄', async () => {
  await card('날짜가 든 메모').tap();
  await M.waitForTimeout(300);
  ok('본문에 날짜가 있으면 리마인더가 진한 회색으로 찬다', await fill(btn('리마인더')) === 'rgb(74, 74, 74)', await fill(btn('리마인더')));
  ok('꺼진 단추는 윤곽만 있다', await fill(btn('상단 고정')) === 'none' && await fill(btn('보관')) === 'none' && await fill(btn('읽기 모드')) === 'none');
  await btn('리마인더').tap();
  await M.waitForTimeout(400);
  await M.keyboard.press('Escape');
  await M.waitForTimeout(200);
  ok('알림이 걸리면 노랑이다', await fill(btn('리마인더')) === 'rgb(247, 195, 37)' && await bg(btn('리마인더')) === CLEAR, await fill(btn('리마인더')));
  await btn('상단 고정').tap();
  await btn('읽기 모드').tap();
  await M.waitForTimeout(300);
  ok('고정과 읽기 모드는 진한 회색이고 음영이 없다', await fill(btn('상단 고정 해제')) === 'rgb(74, 74, 74)' && await fill(btn('읽기 모드 끄기')) === 'rgb(74, 74, 74)' && await bg(btn('상단 고정 해제')) === CLEAR && await bg(btn('읽기 모드 끄기')) === CLEAR);
  ok('읽기 모드의 책은 안의 줄까지 모두 진한 회색이다', await paints(btn('읽기 모드 끄기')) === 'rgb(74, 74, 74)', await paints(btn('읽기 모드 끄기')));
  await ph.shot('701-icons');
  await btn('닫기').tap();
  await M.getByRole('button', { name: '메뉴', exact: true }).tap();
  await M.waitForTimeout(300);
  await M.locator('.side').getByRole('button', { name: /^Archive/ }).tap();
  await M.waitForTimeout(400);
  await card('폴더 메모').tap();
  await M.waitForTimeout(300);
  ok('보관한 메모의 상자는 진한 회색으로 차고, 뚜껑의 틈과 손잡이는 뚫려 있다', await paints(btn('Archive에서 꺼내기')) === 'rgb(74, 74, 74) none' && await btn('Archive에서 꺼내기').locator('svg > *').count() === 2 && await bg(btn('Archive에서 꺼내기')) === CLEAR);
  await ph.shot('702-away');
  const line = async () => M.locator('.editor-top').evaluate((e) => {
    const all = [...e.querySelectorAll('button')].map((b) => b.getBoundingClientRect());
    const mid = all.map((r) => r.y + r.height / 2);
    return { one: Math.max(...mid) - Math.min(...mid) < 3, inside: all.every((r) => r.left >= 0 && r.right <= innerWidth + 0.5), apart: all.every((r, i) => !i || r.left >= all[i - 1].right - 0.5), n: all.length };
  });
  const name = editor.locator('.place span').last();
  for (const w of [600, 430, 384, 344, 300, 280]) {
    await lay(M, w, 832);
    const l = await line();
    ok(`폭 ${w}에서도 한 줄이다`, l.one && l.inside && l.apart && l.n >= 8, JSON.stringify(l));
    if (w === 600) ok('넓으면 폴더 이름이 보인다', await name.isVisible());
  }
  // 이름이 자리를 차지한 채로 단추 사이가 좁아지지 않는다
  for (const w of [430, 384, 360, 344, 300]) {
    await lay(M, w, 832);
    const wide = await M.locator('.editor-top').evaluate((e) => Math.min(...[...e.querySelectorAll('.icon')].map((b) => b.getBoundingClientRect().width)));
    ok(`폭 ${w}: 폴더 이름이 보이면 단추는 제 너비다`, !(await name.isVisible()) || wide > 37.5, `${await name.isVisible()} ${wide}`);
  }
  await lay(M, 280, 832);
  ok('좁으면 폴더 이름 없이 아이콘 하나만 보인다', !(await name.isVisible()) && await editor.locator('.place svg:visible').count() === 1);
  await ph.shot('703-narrow');
  await editor.locator('.place').tap();
  await M.waitForTimeout(200);
  ok('눌러서 지금 폴더를 확인한다', (await M.locator('.folder-now').innerText()).includes('아주 긴 이름을 가진 3층 회의실 칸막이 공사'));
  await M.locator('.folder-menu').getByRole('button', { name: 'To do', exact: true }).tap();
  await t.synced(M);
  ok('눌러서 다른 폴더로 옮긴다', note('d').folderId === 'todo');
  await lay(M, 384, 832);
});

await step('휴대폰의 찾기', async () => {
  if (await editor.count()) await btn('닫기').tap();
  await M.getByLabel('Search', { exact: true }).tap();
  await M.waitForTimeout(200);
  await ph.shot('704-search');
  const full = () => M.locator('.search-box').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top === 0 && r.left === 0 && r.width === innerWidth && r.height === innerHeight; });
  ok('검색창과 조건 창이 화면을 가득 채운다', await full() && await M.locator('.finder').isVisible());
  await M.keyboard.type('메모');
  await M.waitForTimeout(200);
  ok('적기 시작하면 결과가 보인다', !(await full()) && await M.locator('article').count() >= 2 && await M.locator('.search input').inputValue() === '메모');
  await M.getByRole('button', { name: '찾기 지우기' }).tap();
  await M.getByLabel('Search', { exact: true }).tap();
  await M.getByRole('button', { name: '찾기 닫기' }).tap();
  ok('화살표를 누르면 닫힌다', !(await full()) && await M.locator('.finder').count() === 0);
});

const tb = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1, init: fakeAndroid });
const T = tb.page;
await T.clock.setFixedTime(NOW);
await t.connect(T);
await t.synced(T);
const names = (p) => p.locator('.fab-row button').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label')).join());
await step('태블릿과 PC의 새로 쓰기 단추', async () => {
  await T.waitForTimeout(300);
  ok('태블릿에는 펜으로 그리기와 새 메모가 있다', await names(T) === '새 스케치,새 메모', await names(T));
  await tb.shot('705-tablet');
  const r = await T.locator('.fab-row').boundingBox();
  const l = await T.locator('.list-pane').boundingBox();
  ok('목록 칸 안에 놓인다', r.x >= l.x && r.x + r.width <= l.x + l.width, JSON.stringify([r, l]));
  await newSketch(T);
  await T.locator('.sheet').waitFor();
  await T.getByRole('button', { name: '필기 닫기' }).tap();
  await lay(T, 800, 1280);
  ok('세워도 두 단추가 있다', await names(T) === '새 스케치,새 메모' || await T.locator('.editor').count() > 0, await names(T));
  const pc = await t.device({ viewport: { width: 1280, height: 820 } });
  await t.connect(pc.page);
  ok('웹에는 그림 단추가 없고 새 메모는 있다', await pc.page.getByRole('button', { name: '새 스케치' }).count() === 0 && await pc.page.getByRole('button', { name: '새 메모' }).count() === 1);
  await pc.page.locator('.side').getByRole('button', { name: /^Recent/ }).click();
  await pc.page.getByRole('button', { name: '목록형' }).click();
  await pc.page.waitForTimeout(200);
  const cards = await pc.page.locator('.notes.one .card').evaluateAll((l) => l.map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.width), Math.round(b.y)]; }));
  ok('목록형은 같은 폭의 카드가 한 줄에 하나씩 놓인다', cards.length > 1 && cards.every(([x, w], i) => x === cards[0][0] && w === cards[0][1] && w <= 760 && (!i || cards[i][2] > cards[i - 1][2])), JSON.stringify(cards));
  await pc.page.getByRole('button', { name: '계층형' }).click();
  await pc.page.waitForTimeout(200);
  const round = await pc.page.locator('.row').evaluateAll((l) => l.map((e) => getComputedStyle(e).borderRadius));
  ok('계층형의 메모는 모두 직각이다', round.length > 1 && round.every((x) => x === '0px'), round.join());
  await pc.shot('706-square');
});

await t.finish();
