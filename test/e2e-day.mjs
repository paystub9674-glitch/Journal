// 8.0의 캘린더: 시각 없는 월간 칸, 하루 팝업과 단축키, 메모와 일정 잇기, 큰 창, Ctrl+S: node test/e2e-day.mjs [스크린샷 폴더]
import { devices, seed, setting, start } from './e2e-lib.mjs';

const t = await start('day', 8961);
const { mock, ok, step } = t;
const NOW = Date.parse('2026-12-24T09:40:00+09:00');
const ev = (uid, from, to, title, ...rest) => {
  const v = (x) => (x.length === 8 ? `;VALUE=DATE:${x}` : `;TZID=Asia/Seoul:${x}`);
  return ['BEGIN:VEVENT', `UID:${uid}`, `DTSTART${v(from)}`, `DTEND${v(to)}`, `SUMMARY:${title}`, ...rest, 'END:VEVENT'].join('\r\n');
};
const cal = (...e) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...e, 'END:VCALENDAR'].join('\r\n');
const WORK = cal(
  ev('w1', '20261201T100000', '20261201T110000', '주간 공정 회의', 'RRULE:FREQ=WEEKLY;BYDAY=TU', 'LOCATION:3층 회의실'),
  ev('w2', '20261216T160000', '20261216T170000', '늦은 회의'), ev('w3', '20261216T090000', '20261216T100000', '이른 회의'), ev('w4', '20261216', '20261217', '종일 교육'), ev('w5', '20261215', '20261218', '전시 기간'),
  ev('w9', '20261224T140000', '20261224T153000', '현장 확인')
);
mock.put('/Journal/meta.json', JSON.stringify({
  folders: [], tags: [], vault: null, answered: [], tidy: null,
  feeds: [
    { id: 'pwork', name: '업무', url: '', color: '#4a7fd4', updatedAt: 1, phone: { owner: 'work@example.com', edit: true } },
    { id: 'pred', name: '휴일', url: '', color: '#d2574b', updatedAt: 1, phone: { owner: 'ko.south_korea#holiday@group.v.calendar.google.com', edit: false } }
  ]
}));
mock.put('/Journal/calendar/pwork.ics', WORK);
mock.put('/Journal/calendar/pred.ics', cal(ev('r1', '20261225', '20261226', '크리스마스')));
seed(mock, [
  { id: 'a', title: '도면 수정본 보내기', body: '별관 3층', at: '2026-12-20T00:00:00Z', reminder: { start: Date.parse('2026-12-24T17:00:00+09:00'), at: Date.parse('2026-12-24T17:00:00+09:00'), repeat: 'none' } },
  { id: 'b', title: '현장 확인 준비물', body: '줄자, 카메라', at: '2026-12-21T00:00:00Z' },
  { id: 'c', title: '비밀 메모', body: '잠글 것', at: '2026-12-21T00:00:00Z' }
]);
const edits = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/calendar/edits/')).map((k) => JSON.parse(mock.files.get(k).data)).sort((a, b) => a.at - b.at);
const note = (id) => JSON.parse(mock.files.get(`/journal/notes/${id}.json`).data);

const pc = await t.device({ viewport: { width: 1440, height: 900 } });
const P = pc.page;
let tick = NOW;
/** 고친 때가 모두 같으면 어느 것이 나중인지 가릴 수 없다 */
const later = (p = P) => p.clock.setFixedTime((tick += 1000));
await later();
await t.connect(P);
await t.synced(P);
const link = (p, name) => p.locator('.side-item', { hasText: name }).first().locator('.side-link');
const day = (p, d) => p.locator(`.cal-day[data-day="${d}"]`);
const pop = (p) => p.locator('.day-pop');
const rows = async (p) => (await pop(p).locator('.day-row').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
const head = (p) => pop(p).locator('h2').innerText();

await step('월간 칸', async () => {
  await link(P, 'Calendar').click();
  await P.locator('.cal-item', { hasText: '현장 확인' }).waitFor();
  await P.waitForTimeout(500);
  await pc.shot('800-month');
  ok('월간 보기에는 일정의 시각을 적지 않는다', !(await P.locator('.cal-item').allInnerTexts()).some((x) => /\d\d:\d\d/.test(x)));
  const at = async (x) => (await P.locator('.cal-item', { hasText: x }).first().boundingBox()).y;
  const y = [await at('종일 교육'), await at('이른 회의'), await at('늦은 회의')];
  ok('종일 일정을 맨 위에, 그 아래에 시각이 있는 일정을 시각 순서로 놓는다', await at('전시 기간') < y[1] && y[0] < y[1] && y[1] < y[2], y.join());
  ok('글자가 전보다 크다', await P.locator('.cal-item').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize)) >= 14, await P.locator('.cal-item').first().evaluate((e) => getComputedStyle(e).fontSize));
});

await step('하루 팝업', async () => {
  await day(P, '2026-12-16').locator('.cal-num').click();
  await pop(P).waitFor();
  await P.waitForTimeout(250);
  await pc.shot('801-day');
  ok('날짜 숫자를 누르면 그날의 일정이 시각과 함께 나온다', (await rows(P)).join('|') === '하루 종일 종일 교육 업무|2일째 전시 기간 업무|09:00 – 10:00 이른 회의 업무|16:00 – 17:00 늦은 회의 업무' || (await rows(P)).join('|') === '2일째 전시 기간 업무|하루 종일 종일 교육 업무|09:00 – 10:00 이른 회의 업무|16:00 – 17:00 늦은 회의 업무', (await rows(P)).join('|'));
  const size = await pop(P).boundingBox();
  ok('메모를 열 때와 비슷한 크기의 창이다', size.width === 760 && size.height > 860, JSON.stringify(size));
  await P.keyboard.press('l');
  ok('L은 다음 날', (await head(P)).includes('17'), await head(P));
  await P.keyboard.press('ArrowRight');
  ok('오른쪽 화살표도 다음 날', (await head(P)).includes('18'), await head(P));
  await P.keyboard.press('j');
  await P.keyboard.press('ArrowLeft');
  ok('J와 왼쪽 화살표는 전날', (await head(P)).includes('16'), await head(P));
  await P.keyboard.press('ㅓ').catch(() => {});
  await P.keyboard.press('Escape');
  await pop(P).waitFor({ state: 'detached' });
  await day(P, '2026-12-23').click({ position: { x: 60, y: 100 } });
  await pop(P).waitFor();
  ok('빈 공간을 눌러도 나온다', (await head(P)).includes('23') && (await rows(P)).length === 0);
  await P.keyboard.press('Escape');
  await pop(P).waitFor({ state: 'detached' });
  await P.keyboard.press('ArrowRight');
  await P.keyboard.press('Enter');
  await pop(P).waitFor();
  ok('달력에서 Enter로도 연다', (await head(P)).includes('24'), await head(P));
});

await step('C와 E, Ctrl+S', async () => {
  await later();
  await P.keyboard.press('c');
  const f = P.getByRole('dialog', { name: '새 일정' });
  await f.waitFor();
  await P.waitForTimeout(250);
  await pc.shot('802-new');
  const size = await f.boundingBox();
  ok('일정을 쓰는 창도 같은 크기다', size.width === 760 && size.height > 860, JSON.stringify(size));
  await P.keyboard.type('자재 검수');
  await f.getByLabel('시작하는 시각').click();
  await P.keyboard.press('Control+a');
  await P.keyboard.type('1100');
  await P.keyboard.press('Control+s');
  await f.waitFor({ state: 'detached' });
  await pop(P).locator('.day-row', { hasText: '자재 검수' }).waitFor();
  ok('Ctrl+S로 저장되고 창이 닫히며 적던 시각도 들어간다', (await rows(P)).some((x) => x.startsWith('11:00 – 12:00 자재 검수')), (await rows(P)).join('|'));
  ok('하루 팝업은 그대로 남아 있다', await pop(P).count() === 1 && await P.locator('.event-page').count() === 1);
  // 자재 검수(11:00), 현장 확인(14:00), 리마인더(17:00)
  await P.keyboard.press('ArrowDown');
  await P.keyboard.press('ArrowDown');
  ok('위아래 화살표로 고른다', (await pop(P).locator('.day-row.on').innerText()).includes('현장 확인'), await pop(P).locator('.day-row.on').innerText());
  await later();
  await P.keyboard.press('e');
  const g = P.getByRole('dialog', { name: '일정 고치기' });
  await g.waitFor();
  ok('E는 고른 일정을 고친다', await g.getByLabel('일정 제목').inputValue() === '현장 확인');
  await g.getByLabel('일정 제목').fill('현장 확인 | 별관');
  await P.keyboard.press('Control+s');
  await g.waitFor({ state: 'detached' });
  await pop(P).locator('.day-row', { hasText: '현장 확인 | 별관' }).waitFor();
  await t.synced(P);
  ok('고친 것이 저장된다', edits().some((e) => e.op === 'set' && e.uid === 'w9' && e.set.title === '현장 확인 | 별관'), JSON.stringify(edits().map((e) => [e.op, e.set?.title])));
  await pop(P).locator('.day-row', { hasText: '현장 확인 | 별관' }).click();
  await P.locator('.event-card').waitFor();
  await P.waitForTimeout(250);
  await pc.shot('803-event');
  const size2 = await P.locator('.event-card').boundingBox();
  ok('일정을 보는 창도 같은 크기다', size2.width === 760 && size2.height > 860, JSON.stringify(size2));
  await P.keyboard.press('e');
  await g.waitFor();
  ok('일정을 보다가 E를 눌러도 고친다', await g.count() === 1);
  await P.keyboard.press('Escape');
  await g.waitFor({ state: 'detached' });
  ok('Esc는 한 단계씩 닫는다', await pop(P).count() === 1);
  // 되풀이 일정은 어디까지 고칠지 묻는다
  await P.keyboard.press('j');
  await P.keyboard.press('j');
  await P.keyboard.press('ArrowDown');
  await P.keyboard.press('e');
  await g.waitFor();
  await g.getByLabel('일정 제목').fill('주간 공정 회의(대회의실)');
  await later();
  await P.keyboard.press('Control+s');
  await g.getByRole('button', { name: '이번만' }).waitFor();
  await g.getByRole('button', { name: '이번만' }).click();
  await g.waitFor({ state: 'detached' });
  ok('되풀이 일정은 어디까지 고칠지 물은 뒤 저장한다', (await rows(P)).some((x) => x.includes('대회의실')), (await rows(P)).join('|'));
  await P.keyboard.press('Escape');
  await pop(P).waitFor({ state: 'detached' });
  await P.keyboard.press('Escape');
});

await step('일정에서 메모 잇기', async () => {
  await later();
  await P.locator('.cal-item', { hasText: '현장 확인 | 별관' }).click();
  const card = P.locator('.event-card');
  await card.waitFor();
  await card.getByRole('button', { name: '메모 잇기' }).click();
  const m = P.getByRole('dialog', { name: '메모 잇기' });
  const best = m.getByRole('group', { name: '비슷한 메모' }).getByRole('checkbox');
  ok('제목이 비슷한 메모를 먼저 권한다', (await best.first().innerText()).trim() === '현장 확인 준비물', (await best.allInnerTexts()).join('|'));
  await pc.shot('804-near');
  await m.getByLabel('이을 메모 찾기').fill('준비물');
  await m.getByRole('checkbox', { name: '현장 확인 준비물' }).click();
  await P.waitForTimeout(200);
  await pc.shot('804-tie');
  await P.keyboard.press('Escape');
  ok('이은 메모가 일정에 나온다', (await card.locator('.event-ties .related-row').allInnerTexts()).join().includes('현장 확인 준비물'));
  await t.synced(P);
  const [l] = note('b').events ?? [];
  ok('메모 쪽에 저장된다', l?.uid === 'w9' && l.feed === 'pwork' && l.date === '2026-12-24' && l.time === '14:00' && l.title === '현장 확인 | 별관', JSON.stringify(l));
  ok('일정은 바뀌지 않는다', !edits().some((e) => JSON.stringify(e).includes('준비물')));
  await card.getByRole('button', { name: '현장 확인 준비물', exact: true }).click();
  const ed = P.locator('.editor');
  await ed.waitFor();
  await ed.getByRole('group', { name: '이어진 일정' }).waitFor();
  await P.waitForTimeout(400);
  await pc.shot('805-note');
  ok('메모에도 이어진 일정이 나온다', /현장 확인 \| 별관\s*12월 24일 \(목\) 14:00/.test(await ed.getByRole('group', { name: '이어진 일정' }).innerText()), await ed.getByRole('group', { name: '이어진 일정' }).innerText());
  await P.keyboard.press('Escape');
  await ed.waitFor({ state: 'detached' });
  ok('메모를 닫으면 보던 일정으로 돌아온다', await card.count() === 1);
  await P.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
});

await step('일정을 옮기면 메모도 따라간다', async () => {
  await later();
  const [a, b] = [await P.locator('.cal-item', { hasText: '현장 확인 | 별관' }).boundingBox(), await day(P, '2026-12-22').boundingBox()];
  await P.mouse.move(a.x + 12, a.y + 8);
  await P.mouse.down();
  await P.mouse.move(a.x + 30, a.y + 14, { steps: 3 });
  await P.mouse.move(b.x + b.width / 2, b.y + b.height * 0.7, { steps: 8 });
  await P.waitForTimeout(80);
  await P.mouse.up();
  await day(P, '2026-12-22').locator('.cal-item', { hasText: '현장 확인' }).waitFor();
  await P.waitForTimeout(300);
  await t.synced(P);
  ok('이어 둔 메모의 날짜도 바뀐다', note('b').events?.[0].date === '2026-12-22' && note('b').events[0].time === '14:00', JSON.stringify(note('b').events));
  await day(P, '2026-12-22').locator('.cal-num').click();
  ok('하루 목록에 이어진 메모가 있다는 표시가 있다', await pop(P).locator('.day-row', { hasText: '현장 확인' }).locator('.day-tied').count() === 1);
  await P.keyboard.press('Escape');
  await pop(P).waitFor({ state: 'detached' });
});

await step('메모에서 일정 잇기', async () => {
  await later();
  await link(P, 'Inbox').click();
  await P.locator('.notes').getByText('도면 수정본 보내기').first().click();
  const ed = P.locator('.editor');
  await ed.waitFor();
  await ed.getByRole('button', { name: '메뉴', exact: true }).click();
  await P.getByRole('button', { name: '일정 잇기' }).click();
  await P.locator('.tie-menu').getByRole('checkbox').first().waitFor();
  await pc.shot('806-near-event');
  ok('메모의 글에 나온 말(별관)이 든 일정을 먼저 권한다', (await P.getByRole('group', { name: '비슷한 일정' }).getByRole('checkbox').allInnerTexts()).join('|').startsWith('현장 확인 | 별관'), await P.locator('.tie-menu').innerText());
  await P.getByLabel('이을 일정 찾기').fill('크리스마스');
  await P.getByRole('checkbox', { name: '크리스마스' }).waitFor();
  await pc.shot('806-pick-event');
  await P.getByRole('checkbox', { name: '크리스마스' }).click();
  await P.keyboard.press('Escape');
  const g = ed.getByRole('group', { name: '이어진 일정' });
  await g.waitFor();
  await g.getByRole('button', { name: /^크리스마스/ }).first().click();
  await P.locator('.event-card').waitFor();
  ok('이어진 일정을 누르면 캘린더에서 그 일정이 열린다', (await P.locator('.event-card h2').innerText()) === '크리스마스' && await ed.count() === 0 && await day(P, '2026-12-25').isVisible());
  ok('고칠 수 없는 캘린더의 일정도 이을 수 있다', (await P.locator('.event-ties .related-row').allInnerTexts()).join().includes('도면 수정본'));
  await P.keyboard.press('e');
  await P.waitForTimeout(150);
  ok('고칠 수 없는 일정은 E로도 고치지 않는다', await P.locator('.event-form').count() === 0);
  await later();
  await P.getByRole('button', { name: '새 메모', exact: true }).last().click();
  await ed.waitFor();
  ok('일정에서 새 메모를 쓰면 이름과 이음이 들어간다', await ed.getByLabel('제목', { exact: true }).inputValue() === '크리스마스' && await ed.getByRole('group', { name: '이어진 일정' }).count() === 1);
  await P.keyboard.press('Escape');
  await ed.waitFor({ state: 'detached' });
  await later();
  await P.locator('.event-ties').getByRole('button', { name: '도면 수정본 보내기 이음 끊기' }).click();
  await P.waitForTimeout(200);
  await t.synced(P);
  ok('이음을 끊는다', note('a').events?.length === 0, JSON.stringify(note('a').events));
  await P.keyboard.press('Escape');
});

await step('잠겨진 메모', async () => {
  await later();
  await link(P, 'Inbox').click();
  await P.locator('.notes').getByText('비밀 메모').first().click();
  const ed = P.locator('.editor');
  await ed.waitFor();
  await ed.getByRole('button', { name: '메뉴', exact: true }).click();
  await P.getByRole('button', { name: '일정 잇기' }).click();
  await P.getByRole('checkbox', { name: /자재 검수/ }).click();
  await P.getByRole('button', { name: '일정 잇기' }).click();
  await P.getByRole('button', { name: '일정 잇기' }).click();
  await P.getByRole('checkbox', { name: /자재 검수/ }).click();
  await P.getByRole('checkbox', { name: /늦은 회의/ }).click();
  await P.getByRole('button', { name: '일정 잇기' }).click();
  await later();
  await P.getByRole('button', { name: '메모 잠금', exact: true }).click();
  for (const i of await P.locator('.popover input[type="password"]').all()) await i.fill('correct horse battery');
  await P.locator('.popover input[type="password"]').last().press('Enter');
  await ed.locator('.lock-note').waitFor({ timeout: 20_000 });
  await P.waitForTimeout(300);
  await t.synced(P);
  ok('잠그면 이어진 일정의 이름을 메모에 남기지 않는다', note('c').locked && note('c').events?.length === 1 && note('c').events[0].uid === 'w2' && !('title' in note('c').events[0]), JSON.stringify(note('c').events));
  ok('화면에는 캘린더에서 찾아 적는다', (await ed.getByRole('group', { name: '이어진 일정' }).innerText()).includes('늦은 회의'));
  await P.keyboard.press('Escape');
});

await step('단축키 목록', async () => {
  await setting(P, '단축키');
  ok('설정의 단축키에 캘린더가 있다', await P.getByRole('heading', { name: '캘린더', exact: true }).count() >= 1 && (await P.locator('.modal').last().innerText()).includes('그날의 목록에서 전날'));
  await P.keyboard.press('Escape');
});

const m = await t.device({ ...devices['Galaxy S9+'], viewport: { width: 384, height: 780 } });
const M = m.page;
await later(M);
await t.connect(M);
await t.synced(M);
await step('휴대폰', async () => {
  await M.getByRole('button', { name: '메뉴', exact: true }).click();
  await link(M, 'Calendar').tap();
  await M.locator('.cal-item').first().waitFor();
  await M.waitForTimeout(400);
  await m.shot('810-phone-month');
  await day(M, '2026-12-16').locator('.cal-num').tap();
  await pop(M).waitFor();
  await M.waitForTimeout(250);
  await m.shot('811-phone-day');
  ok('화면을 다 쓴다', await pop(M).evaluate((e) => { const r = e.getBoundingClientRect(); return r.width === innerWidth && Math.round(r.height) === innerHeight; }));
  ok('옆으로 넘치지 않는다', await pop(M).evaluate((e) => e.scrollWidth <= e.clientWidth && document.documentElement.scrollWidth <= innerWidth));
  await pop(M).getByRole('button', { name: '다음 날' }).tap();
  ok('단추로 날을 옮긴다', (await head(M)).includes('17'), await head(M));
  const swipe = (dx) => pop(M).evaluate((e, d) => {
    const at = (x) => new Touch({ identifier: 1, target: e, clientX: x, clientY: 400 });
    e.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [at(200)], changedTouches: [at(200)] }));
    e.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [at(200 + d)] }));
  }, dx);
  await swipe(110);
  ok('오른쪽으로 밀면 전날', (await head(M)).includes('16'), await head(M));
  await pop(M).locator('.day-row', { hasText: '이른 회의' }).tap();
  await M.locator('.event-card').waitFor();
  await M.waitForTimeout(250);
  await m.shot('812-phone-event');
  await M.locator('.event-card').getByRole('button', { name: '닫기' }).tap();
  await M.locator('.event-card').waitFor({ state: 'detached' });
  await pop(M).getByRole('button', { name: '닫기' }).tap();
  await pop(M).waitFor({ state: 'detached' });
  await M.setViewportSize({ width: 780, height: 384 });
  await M.waitForTimeout(400);
  await day(M, '2026-12-16').locator('.cal-num').tap();
  await M.waitForTimeout(300);
  await m.shot('813-phone-lying');
  await pop(M).getByRole('button', { name: '닫기' }).tap();
});

await step('터미널 테마', async () => {
  await P.evaluate(async () => { const r = indexedDB.open('journal'); await new Promise((f) => (r.onsuccess = f)); const x = r.result.transaction('kv', 'readwrite').objectStore('kv'); const g = x.get('settings'); await new Promise((f) => (g.onsuccess = f)); x.put({ ...(g.result ?? {}), theme: 'terminal' }, 'settings'); });
  await P.reload();
  await P.waitForTimeout(800);
  await link(P, 'Calendar').click();
  await day(P, '2026-12-16').locator('.cal-num').click();
  await pop(P).waitFor();
  await P.waitForTimeout(250);
  await pc.shot('820-term-day');
  await pop(P).locator('.day-row', { hasText: '이른 회의' }).click();
  await P.locator('.event-card').waitFor();
  await P.waitForTimeout(250);
  await pc.shot('821-term-event');
  ok('터미널 테마에서도 열린다', await P.locator('.event-card').count() === 1);
});

await t.finish();
