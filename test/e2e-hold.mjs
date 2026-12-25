// 5.3에서 더한 것 시험: node test/e2e-hold.mjs [스크린샷 폴더] [pc|touch]
// 알림 지정 화면과 반복, 달력에서 길게 누르기와 끌기, 폴더 순서, 눕힌 화면, 병합, 메모 화면의 배치
import { devices, seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start(`hold-${process.argv[3] ?? 'all'}`, process.argv[3] === 'touch' ? 8894 : 8891);
const only = process.argv[3];

const NOW = '2026-12-07T10:00:00+09:00';
const ms = (t) => Date.parse(`${t}:00+09:00`);
const F = (id, name, parentId, rank) => ({ id, name, parentId, updatedAt: 1, ...(rank ? { rank } : {}) });
mock.put('/Journal/meta.json', JSON.stringify({ folders: [F('a', '가설', 'notes'), F('b', '나무', 'notes'), F('c', '다락', 'notes'), F('a1', '1층', 'a'), F('a2', '2층', 'a')], tags: [{ id: 't1', name: '현장', updatedAt: 1 }, { id: 't2', name: '급함', updatedAt: 1 }] }));
seed(mock, [
  { title: '주간 점검', body: '소화기 확인', at: '2026-12-01T09:00:00Z', reminder: { start: ms('2026-12-08T09:00'), at: ms('2026-12-08T09:00'), repeat: 'weekly' } },
  { title: '치과 예약', body: '정기 검진', at: '2026-12-02T09:00:00Z', reminder: { start: ms('2026-12-10T14:30'), at: ms('2026-12-10T14:30'), repeat: 'none' } },
  { title: '자재 목록', body: '# 1차\n석고보드 12장\n[ ] 앙카 확인\n', at: '2026-12-03T09:00:00Z', tags: ['t1'], folderId: 'b' },
  { title: '', body: '제목 없는 글\n둘째 줄', at: '2026-12-04T09:00:00Z', tags: ['t2'], folderId: 'b' },
  { title: '현장 사진 정리', body: '사진 고르기\n\n\n', at: '2026-12-05T09:00:00Z', folderId: 'b', reminder: { start: ms('2026-12-20T09:00'), at: ms('2026-12-20T09:00'), repeat: 'none' } },
  { title: '긴 글', body: Array.from({ length: 60 }, (_, i) => `${i + 1}번째 줄입니다`).join('\n'), at: '2026-12-06T09:00:00Z' }
]);
const notes = () => [...mock.files.entries()].filter(([k]) => k.startsWith('/journal/notes/')).map(([, v]) => JSON.parse(v.data.toString()));
const note = (t) => notes().find((n) => n.title === t);

const day = (D, d) => D.locator(`.cal-day[data-day="${d}"]`);
const center = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
if (only !== 'touch') {
const pc = await device({ viewport: { width: 1280, height: 820 }, init: 0 });
const P = pc.page;
await P.clock.install({ time: new Date(NOW) });
await P.reload();
await connect(P);
await P.locator('article').first().waitFor();
const link = (t) => P.locator('.side-item, .side-head.root', { hasText: t }).locator('.side-link, .side-fold').first().click();
/** 마우스로 끌어 to의 세로 y 자리(0~1)에 놓는다 */
const drag = async (from, to, y = 0.5, shot) => {
  await P.mouse.move(...await center(from));
  await P.mouse.down();
  const b = await to.boundingBox();
  await P.mouse.move(b.x + b.width / 2, b.y + b.height * y, { steps: 8 });
  await P.waitForTimeout(80);
  if (shot) await pc.shot(shot);
  await P.mouse.up();
  await P.waitForTimeout(250);
};

await step('알림 지정 화면', async () => {
  await P.locator('article', { hasText: '긴 글' }).click();
  await P.locator('.editor').getByRole('button', { name: '리마인더', exact: true }).click();
  const m = P.locator('.reminder-menu');
  ok('달력은 펼쳐져 있고 때를 적는 칸은 하나뿐이다', await m.locator('.mini-grid').count() === 1 && await m.locator('input').count() === 1 && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(await m.locator('.when').inputValue()), await m.locator('.when').inputValue());
  await P.keyboard.type('2612251300');
  ok('숫자 열 자리를 치면 연도부터 분까지 채워진다', await m.locator('.when').inputValue() === '2026-12-25 13:00', await m.locator('.when').inputValue());
  await P.waitForTimeout(200);
  ok('확인을 누르지 않아도 그때로 알림이 걸린다', (await m.locator('[role=status]').innerText()).includes('알림을 걸었습니다') && await m.getByRole('button', { name: '2026년 12월 25일' }).getAttribute('aria-pressed') === 'true');
  await pc.shot('300-alarm');
  await m.getByRole('button', { name: '2026년 12월 31일' }).click();
  await P.keyboard.type('1745');
  ok('시각만 치면 고른 날의 그 시각이다', (await m.locator('.alarm-next').innerText()) === '2026-12-31 17:45', await m.locator('.alarm-next').innerText());
  await m.locator('.repeat-line, button', { hasText: '반복' }).first().click();
  await P.locator('.repeat-page').getByRole('button', { name: '매월' }).click();
  await pc.shot('301-repeat');
  await P.locator('.repeat-page').getByLabel('마지막 날').check();
  await P.locator('.repeat-foot').getByRole('button', { name: '확인' }).click();
  await m.getByRole('button', { name: '확인' }).click();
  await P.keyboard.press('Escape');
  await synced(P);
  const r = note('긴 글').reminder;
  ok('매월 마지막 날로 저장된다', r?.repeat === 'monthly' && r.rule?.last === true && r.at === ms('2026-12-31T17:45'), JSON.stringify(r));
});
await P.keyboard.press('Escape');
await P.keyboard.press('Escape');

await step('달력에서 길게 누르기', async () => {
  await link('Calendar');
  const [x, y] = await center(day(P, '2026-12-16'));
  await P.mouse.move(x, y + 20);
  await P.mouse.down();
  await P.waitForTimeout(700);
  await P.mouse.up();
  await P.locator('.editor').waitFor();
  await P.keyboard.type('안전 교육');
  await P.waitForTimeout(500);
  await pc.shot('303-held');
  await P.keyboard.press('Escape');
  await synced(P);
  const n = notes().find((v) => v.text.includes('안전 교육'));
  ok('그날 08시 알림이 걸린 메모가 Inbox에 생긴다', n?.reminder?.at === ms('2026-12-16T08:00') && !n.folderId && n.reminder.repeat === 'none', JSON.stringify(n?.reminder));
  ok('달력에 바로 보인다', (await day(P, '2026-12-16').locator('.cal-item.reminder').innerText()).includes('안전 교육'));
  await P.mouse.move(...await center(day(P, '2026-12-01')));
  await P.mouse.down();
  await P.waitForTimeout(700);
  await P.mouse.up();
  await P.locator('.editor').waitFor();
  ok('이미 지난 날이면 알림 없이 만들고 알려 준다', await P.getByText('08시가 이미 지나').count() === 1);
  await P.keyboard.press('Escape');
  await P.waitForTimeout(300);
  ok('아무것도 쓰지 않으면 남기지 않는다', await day(P, '2026-12-01').locator('.cal-item').count() === 0);
});

await step('알림 끌어 옮기기', async () => {
  await drag(day(P, '2026-12-10').locator('.cal-item', { hasText: '치과' }), day(P, '2026-12-18'), 0.6, '304-cal-drag');
  await synced(P);
  ok('한 번 울리는 알림은 바로 옮기고 시각은 그대로다', note('치과 예약').reminder.at === ms('2026-12-18T14:30'), JSON.stringify(note('치과 예약').reminder));
  await P.keyboard.press('Control+z');
  await synced(P);
  ok('되돌릴 수 있다', note('치과 예약').reminder.at === ms('2026-12-10T14:30'));
  await drag(day(P, '2026-12-10').locator('.cal-item', { hasText: '치과' }), day(P, '2026-12-03'));
  ok('지난 날로는 옮기지 않는다', await P.getByText('이미 지난 때라').count() === 1 && await day(P, '2026-12-10').locator('.cal-item', { hasText: '치과' }).count() === 1);
  await drag(day(P, '2026-12-15').locator('.cal-item', { hasText: '주간 점검' }), day(P, '2026-12-17'));
  ok('반복 알림은 이번만 옮길지 묻는다', await P.locator('.move-menu').count() === 1);
  await pc.shot('305-move-menu');
  await P.locator('.move-menu').getByRole('button', { name: /이번만/ }).click();
  await P.waitForTimeout(200);
  const has = async (d) => await day(P, d).locator('.cal-item', { hasText: '주간 점검' }).count() === 1;
  ok('이번 것만 옮긴다', await has('2026-12-08') && !await has('2026-12-15') && await has('2026-12-17') && await has('2026-12-22') && await has('2026-12-29'));
  await drag(day(P, '2026-12-22').locator('.cal-item', { hasText: '주간 점검' }), day(P, '2026-12-23'));
  await P.locator('.move-menu').getByRole('button', { name: /이후 모두/ }).click();
  await P.waitForTimeout(200);
  ok('이후 것을 모두 옮긴다', !await has('2026-12-22') && await has('2026-12-23') && await has('2026-12-30') && !await has('2026-12-29'));
  await pc.shot('306-moved');
});

await step('폴더 순서', async () => {
  await link('Notes');
  const folder = (t) => P.locator('.side-item[data-order]', { hasText: t });
  const order = async () => (await P.locator('.side-item[data-order] .grow').allInnerTexts()).join();
  ok('처음에는 이름순이고 하위 폴더는 접혀 있다', await order() === '가설,나무,다락', await order());
  await drag(folder('다락').locator('.side-link'), folder('가설'), 0.1, '307-order');
  ok('끌어서 맨 위로 옮긴다', await order() === '다락,가설,나무', await order());
  await drag(folder('다락').locator('.side-link'), folder('나무'), 0.95);
  ok('맨 아래로 옮긴다', await order() === '가설,나무,다락', await order());
  await drag(folder('나무').locator('.side-link'), folder('가설'), 0.1);
  await folder('가설').getByRole('button', { name: '가설 폴더 메뉴' }).click();
  await P.getByRole('button', { name: '한 칸 아래로' }).click();
  await P.waitForTimeout(200);
  ok('메뉴로도 한 칸씩 옮긴다', await order() === '나무,다락,가설', await order());
  await P.getByRole('button', { name: '가설 펼치기' }).click();
  await drag(folder('다락').locator('.side-link'), folder('2층'), 0.1);
  ok('다른 폴더 안의 원하는 자리에 넣는다', await order() === '나무,가설,1층,다락,2층', await order());
  await drag(folder('다락').locator('.side-link'), folder('나무'), 0.95);
  ok('하위 폴더를 밖으로 꺼낸다', await order() === '나무,다락,가설,1층,2층', await order());
  await P.locator('.folder-row').first().waitFor();
  ok('오른쪽 폴더 목록도 같은 차례다', (await P.locator('.folder-row .grow').allInnerTexts()).join() === '나무,다락,가설');
  await synced(P);
  await P.reload();
  await P.locator('article').first().waitFor();
  ok('다시 열어도 순서가 남고 폴더는 접혀 있다', await order() === '나무,다락,가설', await order());
});

await step('병합', async () => {
  await link('나무');
  const A = (t) => P.locator('article', { hasText: t });
  await A('자재 목록').click({ modifiers: ['Control'] });
  await A('제목 없는 글').click({ modifiers: ['Control'] });
  await A('현장 사진').click({ modifiers: ['Control'] });
  await pc.shot('308-picked');
  await P.getByRole('button', { name: '하나로 병합' }).click();
  await P.locator('.editor').waitFor();
  await P.waitForTimeout(400);
  await pc.shot('309-merged');
  await P.keyboard.press('Escape');
  await synced(P);
  const m = notes().find((n) => n.title.endsWith('외 2개') && !n.trashed);
  ok('보이는 차례대로 이어지고 제목은 소제목이 된다', m?.text.replace(/\s+/g, ' ').trim() === '현장 사진 정리 사진 고르기 제목 없는 글 둘째 줄 자재 목록 1차 석고보드 12장 앙카 확인', m?.text);
  ok('태그와 폴더, 알림이 따라온다', m?.tags.sort().join() === 't1,t2' && m.folderId === 'b' && m.reminder?.at === ms('2026-12-20T09:00'));
  ok('원래 메모는 Deleted로 간다', note('자재 목록').trashed && note('현장 사진 정리').trashed);
  await P.keyboard.press('Control+z');
  await P.waitForTimeout(300);
  await synced(P);
  ok('되돌리면 원래대로 돌아온다', !note('자재 목록').trashed && !note('현장 사진 정리').trashed && !notes().some((n) => n.title.endsWith('외 2개')));
});

}
if (only !== 'pc') {
const lay = async (d, w, h) => { await d.page.setViewportSize({ width: w, height: h }); await d.page.waitForTimeout(350); };
const boxes = async (M) => M.evaluate(() => {
  const w = (s) => document.querySelector(s)?.getBoundingClientRect().width ?? 0;
  return { side: w('.side'), list: w('.list-pane'), note: w('.edit-pane'), all: innerWidth, over: document.documentElement.scrollWidth > innerWidth };
});

await step('태블릿을 눕히고 세우기', async () => {
  const t = await device({ ...devices['Galaxy Tab S9'], viewport: { width: 800, height: 1280 }, init: 0 });
  const M = t.page;
  await M.clock.install({ time: new Date(NOW) });
  await M.reload();
  await connect(M);
  await M.locator('article').first().waitFor();
  const kind = () => M.locator('main.main').evaluate((e) => ['cards', 'list', 'split'].find((c) => e.classList.contains(c)));
  ok('세우면 카드형이다', await kind() === 'cards');
  await t.shot('310-tab-portrait');
  await lay(t, 1280, 800);
  const b = await boxes(M);
  ok('눕히면 폴더, 목록, 본문이 나란히 보인다', await kind() === 'split' && b.side > 150 && b.list > 200 && b.note > b.all / 3 && !b.over, JSON.stringify(b));
  await M.locator('article', { hasText: '긴 글' }).tap();
  await M.locator('.editor.inline').waitFor();
  await t.shot('311-tab-landscape');
  await M.getByRole('button', { name: '목록형' }).tap();
  ok('눕힌 동안에도 보기를 바꿀 수 있다', await kind() === 'list');
  await lay(t, 800, 1280);
  ok('세우면 원래의 카드형으로 돌아온다', await kind() === 'cards');
  await lay(t, 1280, 800);
  ok('다시 눕히면 또 계층 보기로 시작한다', await kind() === 'split');
  await lay(t, 800, 1280);
  ok('눕힌 동안 열어 둔 메모는 세우면 닫힌다', await M.locator('.editor').count() === 0 && await kind() === 'cards');
  // 쓰던 중에 돌리면 커서와 읽던 자리가 남아야 한다
  await M.locator('article', { hasText: '긴 글' }).tap();
  await M.locator('.ProseMirror p').nth(30).tap();
  await M.keyboard.press('End');
  await M.keyboard.type('가');
  const top = await M.locator('.editor-scroll').evaluate((e) => (e.scrollTop = 400));
  await lay(t, 1280, 800);
  await M.keyboard.type('나');
  const s = await M.locator('.editor-scroll').evaluate((e) => e.scrollTop);
  ok('쓰던 중에 눕혀도 같은 자리에서 이어 쓴다', (await M.locator('.ProseMirror p').nth(30).innerText()).endsWith('가나') && Math.abs(s - top) < 5, `${s} ${await M.locator('.ProseMirror p').nth(30).innerText()}`);
  await lay(t, 800, 1280);
  await M.keyboard.type('다');
  ok('쓰던 중에 세우면 메모를 닫지 않는다', (await M.locator('.ProseMirror p').nth(30).innerText()).endsWith('가나다'));
  await M.getByRole('button', { name: '실행 취소' }).tap();
  ok('실행 취소 내역도 남는다', !(await M.locator('.ProseMirror p').nth(30).innerText()).endsWith('가나다'));
  await M.getByRole('button', { name: '닫기' }).tap();
  await M.getByRole('button', { name: '계층형' }).tap();
  const c = await boxes(M);
  ok('세운 화면의 계층 보기도 본문이 3분의 1을 넘는다', c.note >= c.all / 3 && !c.over, JSON.stringify(c));
  await M.locator('article', { hasText: '긴 글' }).tap();
  await M.waitForTimeout(200);
  await t.shot('312-tab-portrait-split');
  // 자판이 올라와 창이 납작해져도 눕힌 것으로 보지 않는다
  await M.getByRole('button', { name: '카드형' }).tap();
  const cdp = await t.ctx.newCDPSession(M);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 420, deviceScaleFactor: 1, mobile: true, screenWidth: 800, screenHeight: 1280, screenOrientation: { type: 'portraitPrimary', angle: 0 } });
  await M.waitForTimeout(300);
  ok('자판이 올라와도 보기가 바뀌지 않는다', await kind() === 'cards');
});

await step('휴대폰을 눕히기', async () => {
  const t = await device({ ...devices['Galaxy S9+'], viewport: { width: 384, height: 832 }, init: 0 });
  const M = t.page;
  await M.clock.install({ time: new Date(NOW) });
  await M.reload();
  await connect(M);
  await M.locator('article').first().waitFor();
  await M.locator('article', { hasText: '긴 글' }).tap();
  await M.waitForTimeout(300);
  await t.shot('313-phone-note');
  const top = await M.locator('.editor-top').evaluate((e) => [...e.children].map((c) => c.getBoundingClientRect()).map((r) => [Math.round(r.left), Math.round(r.top)]));
  ok('폴더 메뉴가 뒤로 가기 바로 오른쪽, 같은 줄에 있다', await M.locator('.editor-top > *').nth(1).evaluate((e) => e.classList.contains('place-box')) && Math.abs(top[0][1] - top[1][1]) < 8, JSON.stringify(top));
  ok('제목이 본문과 같은 종이의 맨 위에 있다', await M.locator('.editor-scroll > .title-row + div .ProseMirror, .editor-scroll > .title-row + .ProseMirror').count() === 1);
  await M.getByRole('button', { name: '닫기' }).tap();
  await lay(t, 832, 384);
  const b = await boxes(M);
  ok('휴대폰도 눕히면 계층 보기다', b.side > 100 && b.note >= b.all / 3 && !b.over, JSON.stringify(b));
  await M.locator('article', { hasText: '긴 글' }).tap();
  await M.waitForTimeout(200);
  await t.shot('314-phone-landscape');
  await lay(t, 384, 832);
  await M.getByRole('button', { name: '메뉴', exact: true }).tap();
  await M.waitForTimeout(300);
  await t.shot('315-phone-tree');
  await M.locator('.side-item', { hasText: 'Calendar' }).locator('.side-link').tap();
  await M.waitForTimeout(300);
  // 손가락으로 길게 눌러 끈다
  const cdp = await t.ctx.newCDPSession(M);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const [x, y] = await center(day(M, '2026-12-10').locator('.cal-item', { hasText: '치과' }));
  const [x2, y2] = await center(day(M, '2026-12-11'));
  await touch('touchStart', x, y);
  await M.waitForTimeout(500);
  for (let i = 1; i <= 6; i++) await touch('touchMove', x + ((x2 - x) * i) / 6, y + ((y2 - y) * i) / 6);
  await M.waitForTimeout(100);
  await t.shot('316-phone-cal-drag');
  await touch('touchEnd');
  await M.waitForTimeout(300);
  ok('손가락으로 길게 눌러 알림을 옮긴다', await day(M, '2026-12-11').locator('.cal-item', { hasText: '치과' }).count() === 1);
  const [x3, y3] = await center(day(M, '2026-12-24'));
  await touch('touchStart', x3, y3);
  await M.waitForTimeout(700);
  await touch('touchEnd');
  await M.locator('.editor').waitFor();
  await M.locator('.editor').getByRole('button', { name: '리마인더', exact: true }).tap();
  await M.waitForTimeout(300);
  ok('휴대폰에서도 길게 누르면 그날 08시 알림이다', (await M.locator('.when').inputValue()).endsWith(' 08:00'));
  await t.shot('317-phone-alarm');
  await lay(t, 832, 384);
  await t.shot('318-phone-alarm-landscape');
  await M.keyboard.press('Escape');
  // 눕힌 채 자판까지 올라오면 도구 줄이 함께 굴러가 쓰는 줄이 보여야 한다
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 832, height: 190, deviceScaleFactor: 2, mobile: true, screenWidth: 832, screenHeight: 384, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await M.locator('.ProseMirror').click();
  await M.keyboard.type('첫 줄');
  for (let i = 0; i < 8; i++) await M.keyboard.press('Enter');
  await M.keyboard.type('마지막 줄');
  await M.waitForTimeout(200);
  const last = await M.locator('.ProseMirror p').last().boundingBox();
  ok('자판이 올라온 낮은 화면에서도 쓰는 줄이 보인다', last.y >= 0 && last.y + last.height <= 190, JSON.stringify(last));
  await t.shot('319-phone-low');
});

}
if (only !== 'pc') await step('터미널 테마로 눕히기', async () => {
  const t = await device({ ...devices['Galaxy S9+'], viewport: { width: 832, height: 384 }, init: 0 });
  const M = t.page;
  await M.clock.install({ time: new Date(NOW) });
  await M.reload();
  await connect(M);
  await M.locator('article').first().waitFor();
  await M.locator('.side-link', { hasText: 'Setting' }).tap();
  await M.getByRole('button', { name: '터미널' }).tap();
  await M.locator('.settings').getByRole('button', { name: '닫기' }).tap();
  await M.locator('article', { hasText: '긴 글' }).tap();
  await M.waitForTimeout(300);
  const b = await M.evaluate(() => ({ note: document.querySelector('.edit-pane').getBoundingClientRect(), list: document.querySelector('.list-pane').getBoundingClientRect() }));
  ok('터미널 화면도 낮으면 목록 옆에 메모를 둔다', b.note.left >= b.list.right - 1 && b.note.width >= 832 / 3 && b.note.height > 200, JSON.stringify(b));
  await t.shot('320-term-phone-landscape');
  await M.getByRole('button', { name: '리마인더', exact: true }).tap();
  await M.waitForTimeout(200);
  await t.shot('321-term-alarm-landscape');
  await M.keyboard.press('Escape');
  await t.page.setViewportSize({ width: 384, height: 832 });
  await M.waitForTimeout(400);
  await M.getByRole('button', { name: '메뉴', exact: true }).tap();
  await M.waitForTimeout(300);
  await t.shot('322-term-phone-tree');
  await M.locator('.scrim').tap({ position: { x: 370, y: 400 } });
  await M.locator('article', { hasText: '긴 글' }).tap();
  await M.locator('.editor').getByRole('button', { name: '리마인더', exact: true }).tap();
  await M.waitForTimeout(200);
  await t.shot('323-term-phone-alarm');
  await M.locator('.reminder-menu').getByRole('button', { name: /반복/ }).tap();
  await M.locator('.repeat-page').getByRole('button', { name: '매월' }).tap();
  await t.shot('324-term-phone-repeat');
});
await finish();
