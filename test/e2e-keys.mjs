// 찾기와 단축키, 무채색 화면 시험: node test/e2e-keys.mjs [스크린샷 폴더]
import { addFolder, ASK, FIND, seed, seekFast, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('keys', 8871);
mock.put('/업무위키/00_운영규칙.md', '# 업무위키 운영규칙\n');
seed(mock, [
  { title: '가구', body: '의자 여덟 개\n책상과 의자', at: '2026-12-23T09:00:00+09:00' },
  { title: '조명', body: '매입등과 의자 옆 스탠드', at: '2026-12-23T08:00:00+09:00' },
  { title: '바닥', body: '의자 자국 확인', at: '2026-12-23T07:00:00+09:00' },
  { title: '벽', body: '페인트', at: '2026-12-23T06:00:00+09:00' },
  { title: '천장', body: '석고보드', at: '2026-12-23T05:00:00+09:00', readOnly: true }
]);
const pc = await device({ viewport: { width: 1280, height: 820 } });
const P = pc.page;
await P.clock.install({ time: new Date('2026-12-24T09:40:00+09:00') });
await P.reload();
const editor = P.locator('.editor');
const search = P.locator('.search input');
const key = async (k) => { await P.keyboard.press(k); await P.waitForTimeout(200); };
const card = (t) => P.locator('article', { hasText: t }).first();
const titles = async () => (await P.locator('article').evaluateAll((l) => l.map((a) => a.getAttribute('aria-label')))).map((t) => t.trim());
const picked = async () => (await P.locator('article.picked').evaluateAll((l) => l.map((a) => a.getAttribute('aria-label')))).sort().join();
const inSearch = () => search.evaluate((e) => e === document.activeElement);
const opened = async () => (await editor.count()) ? P.getByLabel('제목', { exact: true }).inputValue() : '';
const heading = () => P.locator('.bar-title h1').innerText();
const notes = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => mock.json(k));
const note = (t) => notes().find((n) => n.title === t);
const settings = P.getByRole('dialog', { name: 'Setting' });
const ctrlClick = async (...l) => { for (const t of l) await card(t).click({ modifiers: ['Control'] }); };

await step('준비', async () => {
  await connect(P);
  await card('천장').waitFor();
  await addFolder(P, ['Notes'], '공사');
});

await step('색과 글꼴', async () => {
  /** 화면에 칠해진 색 가운데 회색이 아닌 것 */
  const colored = () => P.evaluate(() => {
    const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
    const out = new Set();
    for (const e of document.querySelectorAll('body *')) {
      const s = getComputedStyle(e);
      for (const p of ['color', 'backgroundColor', 'borderTopColor', 'fill', 'stroke']) {
        if (s[p] === 'none') continue;
        const [r, g, b, a] = rgb(s[p]);
        if (a > 8 && Math.max(r, g, b) - Math.min(r, g, b) > 3) out.add(`${e.tagName}.${e.getAttribute('class')} ${p} ${s[p]}`);
      }
    }
    return [...out];
  });
  for (const [name, theme] of [['밝게', 'light'], ['어둡게', 'dark']]) {
    await key('Control+,');
    await settings.getByRole('button', { name, exact: true }).click();
    ok(`${name}: 설정 화면에 색이 없다`, (await colored()).length === 0, (await colored()).slice(0, 4).join(' / '));
    await key('Control+,');
    ok(`${name}: 목록에 색이 없다`, (await colored()).length === 0, (await colored()).slice(0, 4).join(' / '));
    await card('가구').click();
    const bad = await colored();
    ok(`${name}: 메모에 색이 없다`, bad.length === 0, bad.slice(0, 4).join(' / '));
    await editor.getByRole('button', { name: '메뉴', exact: true }).click();
    const red = await colored();
    ok(`${name}: 메모 삭제만 빨강이다`, red.length > 0 && red.every((x) => x.includes('danger') || /svg|path|line|SPAN/i.test(x)) && await P.locator('.menu-item.danger').count() === 1, red.slice(0, 6).join(' / '));
    await pc.shot(`300-gray-${theme}`);
    await key('Escape');
    const font = await P.locator('.ProseMirror').evaluate((e) => getComputedStyle(e).fontFamily);
    ok(`${name}: 메모의 글꼴은 나눔스퀘어라운드다`, font.replace(/"/g, '').startsWith('NanumSquareRound'), font);
    await key('Escape');
  }
  await key('Control+,');
  await settings.getByRole('button', { name: '밝게', exact: true }).click();
  await key('Control+,');
  ok('색을 고른 메모는 그 색으로 보인다', await (async () => {
    await card('벽').click();
    await editor.getByRole('button', { name: '메뉴', exact: true }).click();
    await P.getByRole('button', { name: '메모 색상' }).click();
    await P.locator('.popover [data-color="yellow"]').click();
    await key('Escape');
    return (await colored()).length > 0;
  })());
});

await step('서식 없이 붙여넣기', async () => {
  await key('Alt+n');
  await P.locator('.ProseMirror-focused').waitFor();
  await P.evaluate(() => {
    const d = new DataTransfer();
    d.setData('text/html', '<p style="font-family:Batang;font-size:30px;color:red">다른 글꼴의 글</p>');
    d.setData('text/plain', '다른 글꼴의 글');
    document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
  });
  const s = await P.locator('.ProseMirror p', { hasText: '다른 글꼴의 글' }).evaluate((e) => { const c = getComputedStyle(e.firstElementChild ?? e); return [c.fontFamily.replace(/"/g, '').split(',')[0], c.fontSize]; });
  ok('다른 곳에서 붙여넣은 글도 나눔스퀘어라운드가 된다', s.join() === 'NanumSquareRound,16px', s.join());
  await key('Escape');
});

await step('Ctrl+F', async () => {
  await card('가구').click();
  await key('Control+f');
  await P.keyboard.type('의자');
  await P.waitForTimeout(100);
  ok('메모를 열었으면 그 메모 안에서 찾는다', await P.locator('.find-hit').count() === 2 && await P.locator('.find-count').innerText() === '1 / 2');
  await P.locator('.ProseMirror').click();
  await key('Control+f');
  ok('한 번 더 누르면 찾던 칸으로 돌아간다', await P.getByLabel('메모에서 찾기').evaluate((e) => e === document.activeElement && e.selectionEnd === 2) && await editor.count() === 1);
  await key('Control+Shift+F');
  ok('Ctrl+Shift+F는 메모를 연 상태에서도 전체에서 찾는다', await editor.count() === 0 && await inSearch());
  await P.keyboard.type('의자');
  await P.waitForTimeout(200);
  ok('전체에서 세 개를 찾는다', (await titles()).join() === '가구,조명,바닥', (await titles()).join());
  await key('Enter');
  ok('Enter로 찾은 목록에 가서', await P.evaluate(() => document.activeElement.getAttribute('aria-label')) === '가구');
  await key('ArrowDown');
  await key('Enter');
  ok('화살표로 고르고 Enter로 연다', await opened() === '조명', await opened());
  await key('Escape');
  await key('Escape');
  ok('Esc로 찾기를 끝낸다', (await titles()).length === 6, (await titles()).join());

  await ctrlClick('조명', '바닥', '벽');
  await key('Control+f');
  ok('여러 개를 골랐으면 고른 메모 안에서 찾는다', await inSearch() && (await titles()).sort().join() === '바닥,벽,조명' && await heading() === '고른 메모 3개에서 찾기', `${await titles()} / ${await heading()}`);
  await P.keyboard.type('의자');
  await P.waitForTimeout(200);
  ok('고르지 않은 메모는 나오지 않는다', (await titles()).sort().join() === '바닥,조명', (await titles()).join());
  await pc.shot('301-within');
  await key('Control+Shift+F');
  await P.waitForTimeout(100);
  ok('거기서 Ctrl+Shift+F를 누르면 전체로 넓힌다', (await titles()).sort().join() === '가구,바닥,조명', (await titles()).join());
  await key('Escape');
  await key('Escape');
  await ctrlClick('바닥');
  await key('Control+f');
  await editor.waitFor();
  ok('하나만 골랐으면 그 메모를 열어 찾는다', await opened() === '바닥' && await P.locator('.find-bar').count() === 1 && await picked() === '');
  await key('Escape');
  await key('Escape');
  await key('Control+f');
  ok('연 메모도 고른 메모도 없으면 전체에서 찾는다', await inSearch() && await editor.count() === 0);
  await key('Escape');
});

await step('찾기 칸에 바로 커서가 들어간다', async () => {
  const view = (n) => P.getByRole('button', { name: n, exact: true }).click();
  const slow = [];
  for (const [what, go, k = FIND] of [
    ['카드형', () => view('카드형')],
    ['목록형에서 연 메모', async () => { await view('목록형'); await card('가구').click(); await editor.waitFor(); }],
    ['계층형에서 연 메모', async () => { await view('계층형'); await card('가구').click(); await editor.waitFor(); }],
    ['고른 메모', () => ctrlClick('조명', '바닥')],
    ['캘린더', () => key('Alt+4')],
    ['가계부', () => key('Alt+7')],
    ['묻기', () => view('카드형'), ASK],
    ['캘린더에서 묻기', () => key('Alt+4'), ASK]
  ]) {
    await go();
    const bad = await seekFast(P, k);
    if (bad) slow.push(`${what}: ${bad}`);
    for (let i = 0; i < 4; i++) await P.keyboard.press('Escape');
    await key('Alt+1');
  }
  ok('어느 화면에서 눌러도 바로 친 글자가 빠지지 않는다', slow.length === 0, slow.join(' / '));
  await view('카드형');
  await ctrlClick('조명', '바닥');
  const ask = await seekFast(P, ASK, '둘을 견줘 줘');
  const seen = await P.locator('.finder.ask').innerText();
  ok('메모를 고른 채 물으면 고른 메모를 함께 알려 준다', ask === '' && seen.includes('조명') && seen.includes('바닥') && !seen.includes('가구'), `${ask} ${seen}`);
  await pc.shot('303-ask-picked');
  await key('Escape');
  ok('Esc로 묻기만 그만두고 고른 메모는 그대로다', await picked() === '바닥,조명' && await P.locator('.head.select').count() === 1, await picked());
  await key('Escape');
  await seekFast(P, FIND, '의자');
  await P.keyboard.press('Control+Shift+F');
  await P.keyboard.type('조명');
  ok('찾던 중에 다시 누르면 적힌 말을 골라 새 말로 바꾼다', await search.inputValue() === '조명', await search.inputValue());
  await key('Escape');
  await key('Escape');
  await card('가구').click();
  await P.getByRole('button', { name: '옆에 다른 메모 열기' }).click();
  await P.locator('.pick article', { hasText: '조명' }).click();
  await P.locator('.edit-pane').nth(1).locator('.ProseMirror').click();
  const dual = await seekFast(P, FIND);
  ok('두 메모를 띄워 둔 채로도 바로 찾는다', dual === '', dual);
  await key('Escape');
  await key('Escape');
  await P.locator('.edit-pane').first().getByRole('button', { name: '닫기' }).click();
  await P.waitForTimeout(150);
  await key('Escape');
});

await step('메모 단축키', async () => {
  await P.evaluate(() => document.activeElement.blur());
  await card('가구').click();
  await key('Alt+q');
  ok('Alt+Q로 고정한다', await editor.getByRole('button', { name: '상단 고정 해제' }).count() === 1 && await editor.count() === 1);
  await key('Alt+q');
  ok('다시 누르면 풀린다', await editor.getByRole('button', { name: '상단 고정', exact: true }).count() === 1);
  await key('Alt+r');
  ok('Alt+R은 이제 리마인더다', await P.locator('.popover').getAttribute('aria-label') === '리마인더' && await P.locator('.ProseMirror').getAttribute('contenteditable') === 'true');
  await key('Escape');
  await editor.getByRole('button', { name: '읽기 모드', exact: true }).click();
  ok('읽기 모드는 단추로 켠다', await P.locator('.ProseMirror').getAttribute('contenteditable') === 'false');
  await key('Control+;');
  ok('읽기 모드에는 날짜를 넣지 않는다', await P.getByText('넣을 수 없습니다').count() === 1);
  await editor.getByRole('button', { name: '읽기 모드 끄기' }).click();
  await P.locator('.ProseMirror').click();
  await key('Control+End');
  await P.keyboard.type(' ');
  await key('Control+;');
  await P.keyboard.type(' ');
  await key('Control+Shift+;');
  ok('오늘 날짜와 지금 시각을 넣는다', (await P.locator('.ProseMirror').innerText()).trim().endsWith('2026-12-24 09:40'), await P.locator('.ProseMirror').innerText());
  await P.getByLabel('제목', { exact: true }).click();
  await key('End');
  await key('Control+;');
  ok('제목에도 넣는다', await opened() === '가구2026-12-24', await opened());
  await P.getByLabel('제목', { exact: true }).fill('가구');
  await P.keyboard.type('!');
  await key('Control+s');
  await P.getByText('저장하고 동기화했습니다').waitFor();
  ok('Ctrl+S는 바로 저장하고 동기화한다', note('가구!').text.includes('2026-12-24 09:40'), JSON.stringify(notes().map((n) => n.title)));
  await P.locator('.ProseMirror').click();
  await key('Control+m');
  ok('Ctrl+M은 폴더 고르기를 연다', await P.locator('.popover .folder-menu').count() === 1);
  const at = () => P.evaluate(() => document.activeElement.innerText?.trim());
  ok('커서가 첫 항목에 있다', (await at())?.startsWith('Inbox'), await at());
  for (let i = 0; i < 5 && await at() !== '공사'; i++) await key('ArrowDown');
  await key('Enter');
  await P.waitForTimeout(200);
  ok('화살표와 Enter로 옮긴다', (await editor.locator('.place').innerText()).includes('공사'), await editor.locator('.place').innerText());
  ok('커서가 메모로 돌아온다', await P.evaluate(() => !!document.activeElement.closest('.ProseMirror')));
  await key('Escape');
  ok('Inbox에서 빠졌다', !(await titles()).includes('가구!'));
  await key('Control+z');
  ok('Ctrl+Z로 되돌린다', (await titles()).includes('가구!') && await P.getByText('되돌렸습니다').count() === 1, (await titles()).join());
  await ctrlClick('조명', '바닥');
  await key('Alt+q');
  ok('고른 메모를 한꺼번에 고정한다', (await P.locator('.notes h2').first().innerText()).includes('고정됨') && (await titles()).slice(0, 2).sort().join() === '바닥,조명' && await picked() === '', (await titles()).join());
  await ctrlClick('조명', '바닥');
  await key('Alt+q');
  await ctrlClick('조명', '바닥');
  await key('Control+m');
  ok('고른 메모도 Ctrl+M으로 옮긴다', await P.locator('.popover .folder-menu').count() === 1);
  await key('Escape');
  await key('Escape');
  await key('Control+a');
  ok('Ctrl+A는 목록을 모두 고른다', (await picked()).split(',').length === 6, await picked());
  await key('Control+d');
  ok('모두 Deleted로 간다', (await titles()).length === 0);
  await P.clock.fastForward(20_000);
  await key('Control+z');
  ok('알림 메시지가 사라진 뒤에도 Ctrl+Z로 되돌린다', (await titles()).length === 6, (await titles()).join());
});

await step('화면 옮기기', async () => {
  const on = async () => (await P.locator('.side-item.on').first().innerText()).trim().split('\n')[0];
  const seen = [];
  for (const k of [2, 3, 4, 5, 1]) { await key(`Alt+${k}`); seen.push(await on()); }
  ok('Alt+1~5로 화면을 바꾼다', seen.join() === 'Reminders,Recent,Calendar,Proposal,Inbox', seen.join());
  await P.getByRole('button', { name: '목록형' }).click();
  const order = await titles();
  await key('Alt+PageDown');
  await key('Alt+PageDown');
  ok('목록에서는 커서가 움직인다', await P.evaluate(() => document.activeElement.getAttribute('aria-label')) === order[1] && await editor.count() === 0);
  await key('Enter');
  await key('Alt+PageDown');
  ok('메모를 연 상태에서는 다음 메모가 열린다', await opened() === order[2], `${await opened()} ${order}`);
  await key('Alt+PageUp');
  await key('Alt+PageUp');
  const first = await opened() || (await editor.locator('.ProseMirror').innerText()).trim(); // 제목이 없으면 첫 줄이 제목이다
  ok('이전 메모로도 간다', first === order[0], first);
  await key('Alt+4');
  ok('메모를 연 상태에서 화면을 바꾸면 메모가 닫힌다', await editor.count() === 0 && await on() === 'Calendar');
  await key('Alt+1');
  await P.getByRole('button', { name: '계층형' }).click();
  await card('천장').click();
  await key('Alt+4');
  ok('나란히 보던 메모가 캘린더를 덮지 않는다', await editor.count() === 0);
  await key('Alt+1');
  await P.getByRole('button', { name: '카드형' }).click();
});

await step('편집 단축키가 소개한 대로 움직인다', async () => {
  await key('Control+n');
  await P.locator('.ProseMirror-focused').waitFor();
  const html = () => P.locator('.ProseMirror').innerHTML();
  await P.keyboard.type('글');
  const made = {};
  for (const [k, tag] of [['Control+b', '<strong>'], ['Control+i', '<em>'], ['Control+u', '<u>'], ['Alt+Shift+Digit5', '<s>'], ['Control+Shift+H', '<mark']]) {
    await key('Control+a');
    await key(k);
    made[k] = (await html()).includes(tag);
    await key(k);
  }
  for (const [k, tag] of [['Control+Alt+2', '<h2>'], ['Control+Shift+Digit7', '<ol'], ['Control+Shift+Digit8', '<ul'], ['Control+Shift+Digit9', 'data-type="taskList"'], ['Control+Shift+B', '<blockquote>'], ['Control+Shift+L', '<ul']]) {
    await key(k);
    made[k] = (await html()).includes(tag);
    await key(k);
  }
  ok('굵게부터 인용까지 모두 듣는다', Object.values(made).every(Boolean), JSON.stringify(made));
  await key('Control+a');
  await key('Delete');
  await key('Escape');
});

await step('Setting', async () => {
  await key('Control+/');
  ok('Ctrl+/로 단축키 탭을 바로 연다', await settings.locator('.key-group').count() === 9 && await settings.getByText('Ctrl + Shift + F').isVisible());
  await pc.shot('302-keys');
  await key('Control+n');
  ok('설정이 떠 있으면 메모를 건드리지 않는다', await editor.count() === 0);
  await key('Control+/');
  ok('다시 누르면 닫힌다', await settings.count() === 0);
  await key('Control+,');
  ok('Ctrl+,로 설정을 연다', await settings.count() === 1 && await settings.locator('.key-group').count() === 0);
  await key('Escape');
  await synced(P);
});
await finish();
