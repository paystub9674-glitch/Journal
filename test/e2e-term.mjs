// 터미널 화면 시험: node test/e2e-term.mjs [스크린샷 폴더] [pc|phone]
import { devices, FIND, pickMode, seed, seekFast, setting, start } from './e2e-lib.mjs';
const only = process.argv[3];
const { mock, ok, step, device, connect, synced, finish } = await start(only === 'phone' ? 'term2' : 'term', only === 'phone' ? 8881 : 8861);
mock.put('/업무위키/00_운영규칙.md', '# 업무위키 운영규칙\n');
mock.put('/업무위키/02_위키/조명 기준.md', '# 조명 기준\n\n- 매입등은 3000K (출처: 2026-12-01 기록)\n- 확인필요: 조도 기준\n\n| 자리 | 조도 |\n|---|---|\n| 회의실 | 500 |\n');
const day = (d, t) => Date.parse(`2026-12-${d}T${t}:00+09:00`);
mock.put('/Journal/meta.json', JSON.stringify({
  folders: [{ id: 'f1', name: '공사', parentId: 'notes', updatedAt: 1 }, { id: 'f2', name: '전기', parentId: 'f1', updatedAt: 1 }, { id: 'f3', name: '회의', parentId: 'notes', updatedAt: 1 }],
  tags: [{ id: 't1', name: '회의실', updatedAt: 1 }], vault: null, answered: [], feeds: [], tidy: null
}));
seed(mock, [
  { title: '[백업] 백업 실패', body: '디스크가 가득 찼습니다', at: '2026-12-24T09:12:00+09:00', pinned: true, alert: { at: day(24, '09:12'), count: 2 } },
  { title: '3층 회의실 가구 배치', at: '2026-12-24T09:40:00+09:00', tags: ['t1'], keywords: ['가구'], reminder: { start: day(28, '09:00'), at: day(28, '09:00'), repeat: 'none' },
    body: '탁자 2400 x 1200 한 개, 의자 여덟 개로 정함.\n[x] 벽 치수 다시 재기\n[x] 콘센트 위치 표시\n[ ] 의자 사이 간격 600 확인\n[ ] 도면에 반영\n\n# 남은 일\n문이 안쪽으로 열리므로 입구 쪽 의자는 한 칸 비움.' },
  { title: '주간 회의 메모', body: '의자 이야기', at: '2026-12-24T07:40:00+09:00', color: 'yellow' },
  { title: '', body: '조명 단가 비교\n매입등 12,000원', at: '2026-12-24T04:40:00+09:00' },
  { title: '장보기', body: '[ ] 우유\n[ ] 달걀', at: '2026-12-23T07:40:00+09:00' },
  { title: '전기 도면 확인', body: '차단기 위치', at: '2026-12-20T07:40:00+09:00', folderId: 'f2' },
  { title: '치과', body: '예약', at: '2026-12-20T07:40:00+09:00', todos: [{ id: 'td', date: '2026-12-29', time: '10:00', text: '', done: false }] }
]);

/** 화면에 칠해진 색 가운데 초록 계열도 검정도 아닌 것 */
const odd = (page, allow) => page.evaluate((allow) => {
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgb = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
  const out = new Set();
  for (const e of document.querySelectorAll('body *')) {
    if (e.closest('svg') || (allow && e.closest(allow)) || !e.checkVisibility()) continue;
    const s = getComputedStyle(e);
    for (const p of ['color', 'backgroundColor']) {
      const [r, g, b, a] = rgb(s[p]);
      if (a > 8 && Math.max(r, g, b) > 24 && !(g > r && g > b)) out.add(`${e.tagName}.${e.className} ${p} ${s[p]}`);
    }
  }
  return [...out];
}, allow);
const RED = '.danger, .t-alert, .swatch, .side-colors, .cal-day:nth-child(7n), .cal-week, .error, .feed-colors, .bad';
/** 글자가 바탕과 충분히 다른지. 가장 낮은 대비를 돌려준다. */
const contrast = (page) => page.evaluate(() => {
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const lum = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#000'; cv.fillRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); const [r, g, b] = cv.getImageData(0, 0, 1, 1).data; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  let min = [99, ''];
  for (const e of document.querySelectorAll('body *')) {
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || !e.checkVisibility() || e.closest('.tildes, :disabled, .cal-day.other, [inert]')) continue;
    let bg = e;
    while (bg && /, 0\)$|^transparent$/.test(getComputedStyle(bg).backgroundColor)) bg = bg.parentElement;
    const [a, b] = [lum(getComputedStyle(e).color), bg ? lum(getComputedStyle(bg).backgroundColor) : 0].sort((x, y) => y - x);
    const r = (a + 0.05) / (b + 0.05);
    if (r < min[0]) min = [r, `${e.tagName}.${e.className} ${e.textContent.trim().slice(0, 20)}`];
  }
  return min;
});
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.app').scrollWidth <= innerWidth);

if (only !== 'phone') {
  const pc = await device({ viewport: { width: 1440, height: 900 } });
  const P = pc.page;
  await P.clock.install({ time: new Date('2026-12-24T09:41:00+09:00') });
  await P.reload();
  const editor = P.locator('.editor');
  const search = P.locator('.search input');
  const key = async (k) => { await P.keyboard.press(k); await P.waitForTimeout(200); };
  const card = (t) => P.locator('article', { hasText: t }).first();
  const titles = async () => (await P.locator('article h3').allInnerTexts()).map((t) => t.trim());
  const cmd = async (t) => { await key('/'); await P.keyboard.type(t); await P.waitForTimeout(150); await key('Enter'); };
  const bar = P.locator('.topbar');

  await step('준비', async () => {
    await connect(P);
    await card('3층').waitFor();
    await key('Control+,');
    await P.getByRole('button', { name: '터미널' }).click();
    await P.waitForTimeout(300);
    ok('검은 화면이 된다', await P.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgb(0, 0, 0)');
    ok('글꼴은 폭이 고른 나눔고딕코딩이다', await P.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.family.includes('NanumGothicCoding') && f.status === 'loaded').length; }) === 2);
    await P.mouse.move(700, 890);
    ok('설정 화면이 초록 계열이다', (await odd(P, RED)).length === 0, (await odd(P, RED)).slice(0, 5).join(' / '));
    await pc.shot('201-term-settings');
    await key('Control+,');
  });

  await step('목록과 나무', async () => {
    const tree = await P.locator('.side [data-tree]').evaluateAll((l) => l.map((e) => e.dataset.tree + e.innerText.replace(/\s+/g, ' ').trim()));
    ok('폴더가 나무 모양이다', tree.includes('|-- Notes') && tree.some((x) => x.startsWith('|   |-- 공사')) && tree.some((x) => x.startsWith('|   `-- 회의')) && tree.includes('|-- Setting') && tree.at(-1) === '`-- 클로드 연결 켜짐' && tree.includes('|   `-- 가계부'), tree.join(' ⏎ '));
    ok('목록 위에 명령이 보인다', (await P.locator('.head h1').innerText()) === 'journal:~/Inbox$ ls');
    const row = await card('3층').innerText();
    ok('한 줄에 체크한 수와 알림이 보인다', row.includes('2/4') && row.includes('@12-28 09:00') && (await card('3층').boundingBox()).height <= 32, row);
    ok('프로그램 알림은 몇 번째인지 보인다', (await card('백업').innerText()).includes('! 2번째') && (await titles())[0] === '[백업] 백업 실패');
    ok('목록이 초록 계열이다', (await odd(P, RED)).length === 0, (await odd(P, RED)).slice(0, 5).join(' / '));
    ok('메모를 열지 않으면 목록이 화면을 다 쓴다', await P.locator('.edit-pane').count() === 0);
    await pc.shot('202-term-list');
    await P.getByRole('button', { name: '공사 펼치기' }).click();
    await P.locator('.side-link', { hasText: '공사' }).click();
    ok('폴더로 가면 길이 보인다', (await P.locator('.head h1').innerText()) === 'journal:~/Notes/공사$ ls');
    await key('Alt+1');
  });

  await step('메모', async () => {
    await card('3층').click();
    await P.locator('.ProseMirror').click();
    await P.waitForTimeout(200);
    ok('목록 아래에 메모가 열린다', (await editor.boundingBox()).y > (await card('치과').boundingBox()).y);
    ok('줄 번호가 붙는다', await P.locator('.ProseMirror p').first().evaluate((e) => getComputedStyle(e, '::before').content.includes('counter(ln)')));
    ok('고른 줄은 바탕과 글자가 뒤집힌다', await card('3층').evaluate((e) => getComputedStyle(e).backgroundColor) === 'rgb(157, 255, 185)');
    const st = await P.locator('.term-status').innerText();
    ok('아래 줄에 상태가 보인다', ['편집', 'Inbox/3층 회의실', '@12-28 09:00', '#회의실', '#가구', '저장됨 09:40'].every((x) => st.includes(x)), st);
    ok('메모가 초록 계열이다', (await odd(P, RED)).length === 0, (await odd(P, RED)).slice(0, 5).join(' / '));
    const [c, where] = await contrast(P);
    ok('글자가 바탕에서 또렷하다(4.5:1 이상)', c >= 4.5, `${c.toFixed(2)} ${where}`);
    await pc.shot('203-term-note');
    ok('명령 줄에 메모 버튼이 모인다', (await Promise.all(['상단 고정', '리마인더', '읽기 모드', '보관', '메뉴', '메모 삭제'].map((n) => bar.getByRole('button', { name: n, exact: true }).count()))).join('') === '111111');
    await bar.getByRole('button', { name: '메뉴', exact: true }).click();
    await P.locator('.popover').waitFor();
    await pc.shot('204-term-menu');
    await key('Escape');
    await bar.getByRole('button', { name: '리마인더' }).click();
    await pc.shot('205-term-remind');
    await key('Escape');
    await editor.getByRole('checkbox').nth(2).click();
    await P.waitForTimeout(600);
    ok('체크하면 목록의 수가 바뀐다', (await card('3층').innerText()).includes('3/4'), await card('3층').innerText());
    await P.locator('.ProseMirror p').last().click();
    await key('End');
    await key('Enter');
    await P.keyboard.type('덧붙임');
    await P.waitForTimeout(600);
    ok('글을 이어 쓴다', (await P.locator('.ProseMirror').innerText()).trim().endsWith('덧붙임'));
    await key('Control+m');
    ok('경로를 눌러 폴더를 옮긴다', await P.locator('.popover .folder-menu').count() === 1);
    await pc.shot('206-term-move');
    await key('Escape');
    await key('Escape');
    ok('Esc로 메모를 닫는다', await editor.count() === 0);
  });

  await step('명령 줄', async () => {
    await key('/');
    ok('/를 치면 명령 줄로 간다', await search.inputValue() === '/' && await P.getByRole('listbox', { name: '명령' }).count() === 1);
    await pc.shot('207-term-cmds');
    ok('명령을 치는 동안 목록은 그대로다', (await titles()).length === 6);
    await key('Escape');
    ok('Esc로 거둔다', await search.inputValue() === '');
    const slash = await seekFast(P, { code: 'Slash', key: '/' }, 'cal', '/cal');
    await key('Escape');
    const find = await seekFast(P, FIND);
    ok('/나 Ctrl+Shift+F에 이어 바로 친 글자가 빠지지 않는다', slash === '' && find === '', `${slash} / ${find}`);
    await key('Escape');
    await key('Escape');
    await P.evaluate(() => document.activeElement.blur());
    await cmd('전기');
    ok('폴더 이름으로 간다', (await P.locator('.head h1').innerText()) === 'journal:~/Notes/공사/전기$ ls', await P.locator('.head h1').innerText());
    await cmd('cal');
    ok('영문 이름도 듣는다', await P.locator('.cal-grid').count() === 1);
    ok('캘린더가 초록 계열이다', (await odd(P, RED)).length === 0, (await odd(P, RED)).slice(0, 5).join(' / '));
    await pc.shot('208-term-cal');
    await cmd('inbox');
    await cmd('새메모');
    await P.locator('.ProseMirror-focused').waitFor();
    await P.keyboard.type('명령으로 만든 메모');
    await P.waitForTimeout(500);
    await key('Escape');
    ok('명령으로 메모를 만든다', (await titles()).includes('명령으로 만든 메모'), (await titles()).join());
    await card('명령으로').click();
    await cmd('고정');
    ok('명령으로 고정한다', (await card('명령으로').locator('.t-mark').innerText()) === '^');
    await cmd('rm');
    ok('명령으로 지운다', !(await titles()).includes('명령으로 만든 메모') && await editor.count() === 0);
    await key('Control+z');
    ok('되돌린다', (await titles()).includes('명령으로 만든 메모'));
    await key('Control+Shift+F');
    await P.keyboard.type('의자');
    await P.waitForTimeout(200);
    ok('찾으면 grep으로 보인다', (await P.locator('.head h1').innerText()) === 'journal:~$ grep "의자"' && (await titles()).length === 2, `${await P.locator('.head h1').innerText()} ${await titles()}`);
    await pc.shot('209-term-grep');
    await key('Enter');
    await key('Enter');
    await key('Control+f');
    await P.keyboard.type('의자');
    await P.waitForTimeout(150);
    ok('메모 안에서도 찾는다', await P.locator('.find-hit').count() > 0);
    await pc.shot('210-term-find');
    await key('Escape');
    await key('Escape');
    await key('Escape');
  });

  await step('다른 화면', async () => {
    await card('3층').click({ modifiers: ['Control'] });
    await card('주간').click({ modifiers: ['Control'] });
    await pc.shot('211-term-pick');
    await key('Escape');
    await cmd('wiki/위키');
    ok('위키 문서 이름이 한 줄에 보인다', (await P.locator('.doc-row b').first().boundingBox()).height <= 30);
    await P.locator('.doc-row', { hasText: '조명 기준' }).click();
    await P.waitForTimeout(300);
    ok('위키가 초록 계열이다', (await odd(P, RED)).length === 0, (await odd(P, RED)).slice(0, 5).join(' / '));
    await pc.shot('212-term-wiki');
    await cmd('업무기록');
    await pc.shot('213-term-records');
    await key('Alt+1');
    await card('3층').click();
    await editor.getByRole('button', { name: '옆에 다른 메모 열기' }).click();
    await P.locator('.pick article', { hasText: '주간' }).click();
    await P.waitForTimeout(300);
    ok('두 메모를 나란히 띄운다', await editor.count() === 2 && await editor.first().getByRole('button', { name: '상단 고정' }).count() === 1);
    await pc.shot('214-term-dual');
    await editor.last().getByRole('button', { name: '닫기' }).click();
    await cmd('스케치');
    await pc.shot('215-term-ask');
    await pickMode(P);
    await P.locator('.board').waitFor();
    await P.waitForTimeout(500);
    await pc.shot('215-term-paper');
    await key('Escape');
    await P.waitForTimeout(300);
    await key('Escape');
    await cmd('밝게');
    ok('명령으로 밝은 화면으로 돌아간다', await P.evaluate(() => document.documentElement.dataset.theme) === 'light' && await P.locator('.view-switch').count() === 1);
    await synced(P);
  });

  const tb = await device({ viewport: { width: 800, height: 1200 }, hasTouch: true });
  await step('태블릿 세로', async () => {
    const T = tb.page;
    await connect(T);
    await T.locator('article', { hasText: '3층' }).waitFor();
    await T.keyboard.press('Control+,');
    await T.getByRole('button', { name: '터미널' }).click();
    await T.keyboard.press('Control+,');
    await T.locator('article', { hasText: '3층' }).click();
    await T.waitForTimeout(300);
    ok('태블릿 세로 화면에 넘치는 것이 없다', await fits(T));
    await tb.shot('220-term-tablet');
  });
}

if (only !== 'pc') {
  const ph = await device({ ...devices['Galaxy S9+'] });
  const M = ph.page;
  const tap = async (l) => { await l.tap(); await M.waitForTimeout(350); };
  await step('휴대폰', async () => {
    await connect(M);
    await M.locator('article', { hasText: '3층' }).waitFor();
    await setting(M, '일반');
    await tap(M.getByRole('button', { name: '터미널' }));
    await ph.shot('230-term-phone-settings');
    await tap(M.getByRole('dialog').getByRole('button', { name: '닫기' }));
    ok('목록에 넘치는 것이 없다', await fits(M));
    ok('메모 하나의 높이는 손가락에 맞다', (await M.locator('article').first().boundingBox()).height >= 60);
    const small = await M.locator('.topbar button').evaluateAll((l) => l.map((b) => [b.getAttribute('aria-label'), b.getBoundingClientRect().height]).filter(([, h]) => h < 44));
    ok('아래 버튼은 모두 44px 이상이다', small.length === 0, JSON.stringify(small));
    const [c, where] = await contrast(M);
    ok('글자가 바탕에서 또렷하다(4.5:1 이상)', c >= 4.5, `${c.toFixed(2)} ${where}`);
    await ph.shot('231-term-phone-list');
    await tap(M.getByRole('button', { name: '메뉴' }).first());
    await ph.shot('232-term-phone-tree');
    await M.touchscreen.tap(310, 300);
    await M.waitForTimeout(400);
    await tap(M.locator('article', { hasText: '3층' }));
    ok('메모에 넘치는 것이 없다', await fits(M));
    await ph.shot('233-term-phone-note');
    await tap(M.locator('.editor').getByRole('button', { name: '메뉴', exact: true }));
    await ph.shot('234-term-phone-menu');
    await M.keyboard.press('Escape');
    await tap(M.locator('.editor').getByRole('button', { name: '닫기' }));
    await tap(M.getByRole('button', { name: '메뉴' }).first());
    const find = await seekFast(M, FIND);
    ok('서랍을 연 채 단축키를 눌러도 서랍이 닫히고 바로 찾는다', find === '' && await M.locator('.drawer.open').count() === 0, find);
    await M.getByLabel('Search').fill('');
    await tap(M.getByLabel('Search'));
    await M.keyboard.type('/cal');
    await M.waitForTimeout(200);
    await ph.shot('235-term-phone-cmd');
    await M.keyboard.press('Enter');
    await M.waitForTimeout(400);
    ok('캘린더에 넘치는 것이 없다', await M.locator('.cal-grid').count() === 1 && await fits(M));
    await ph.shot('236-term-phone-cal');
  });
}
await finish();
