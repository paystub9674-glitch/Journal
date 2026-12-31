// 6.0의 캘린더: 끝없이 이어지는 월간, 연간, 막대, 찾기, 켜고 끄기, 휴대폰 캘린더 고치기: node test/e2e-cal.mjs [스크린샷 폴더]
import { devices, fakeAndroid, seed, setting, start } from './e2e-lib.mjs';

const t = await start('cal', 8931);
const { mock, ok, step } = t;
const NOW = Date.parse('2026-12-24T09:40:00+09:00');
const at = (d, h) => Date.parse(`${d}T${h}:00+09:00`);
const ev = (uid, from, to, title, ...rest) => {
  const day = from.length === 8;
  const v = (x) => (day ? `;VALUE=DATE:${x}` : `;TZID=Asia/Seoul:${x}`);
  return ['BEGIN:VEVENT', `UID:${uid}`, `DTSTART${v(from)}`, `DTEND${v(to)}`, `SUMMARY:${title}`, ...rest, 'END:VEVENT'].join('\r\n');
};
const cal = (...e) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...e, 'END:VCALENDAR'].join('\r\n');
const WORK = cal(
  ev('w1', '20261201T100000', '20261201T110000', '주간 공정 회의', 'RRULE:FREQ=WEEKLY;BYDAY=TU', 'LOCATION:3층 회의실'),
  ev('w2', '20261219', '20261221', '공사 없는 날'), ev('w3', '20261230', '20270103', '연말 휴무'),
  ev('w4', '20261209T140000', '20261209T150000', '견적 | 별관 8층 가벽'), ev('w5', '20261209T160000', '20261209T170000', '자재 반입'),
  ev('w6', '20261214', '20261215', '정산 출력'), ev('w7', '20261216T090000', '20261216T100000', '견적 | 본관 3층 천장 보수와 조명 교체'), ev('w8', '20261217', '20261219', '도면 검토 기간'),
  ev('w9', '20261224T140000', '20261224T153000', '현장 확인 | 별관', 'X-JOURNAL-ALARM:10 1440', 'DESCRIPTION:담당 <kim@example.com>\\n자료 https://example.com/plan'), ev('w10', '20270105', '20270106', '새해 첫 회의'), ev('w11', '20251215T100000', '20251215T110000', '작년 준공 검사'), ev('w12', '20271118', '20271119', '내년 하자 점검')
);
const HOME = cal(
  ev('h1', '20261212T110000', '20261212T120000', '치과'), ev('h2', '20261210', '20261211', '도서관 책 반납'), ev('h3', '20261210T190000', '20261210T200000', '저녁 약속'),
  ev('h4', '20261227T103000', '20261227T120000', '연합 모임 준비'), ev('h5', '20261224', '20261225', '영화 보는 날'), ev('h6', '20261213T140000', '20261213T150000', '독서 모임'), ev('h7', '20261213', '20261214', '생일')
);
const RED = cal(ev('r1', '20261225', '20261226', '크리스마스', 'DESCRIPTION:공휴일'), ev('r2', '20270101', '20270102', '새해 첫날', 'DESCRIPTION:공휴일'), ev('r3', '20261222', '20261223', '동지', 'DESCRIPTION:기념일'));
mock.put('/Journal/meta.json', JSON.stringify({
  folders: [], tags: [], vault: null, answered: [], tidy: null,
  feeds: [
    { id: 'pwork', name: '업무', url: '', color: '#4a7fd4', updatedAt: 1, phone: { owner: 'work@example.com', edit: true } },
    { id: 'phome', name: '개인', url: '', color: '#e0695f', updatedAt: 1, phone: { owner: 'home@example.com', edit: true } },
    { id: 'pred', name: '대한민국의 휴일', url: '', color: '#d2574b', updatedAt: 1, phone: { owner: 'ko.south_korea#holiday@group.v.calendar.google.com', edit: false } },
    { id: 'old', name: '업무(주소)', url: 'https://calendar.google.com/calendar/ical/work%40example.com/private-x/basic.ics', color: 'green', updatedAt: 1 }
  ]
}));
mock.put('/Journal/calendar/pwork.ics', WORK);
mock.put('/Journal/calendar/phome.ics', HOME);
mock.put('/Journal/calendar/pred.ics', RED);
mock.put('/Journal/calendar/old.ics', WORK);
seed(mock, [
  { id: 'a', title: '도면 수정본 보내기', body: '별관 3층', at: '2026-12-20T00:00:00Z', reminder: { start: at('2026-12-28', '09:00'), at: at('2026-12-28', '09:00'), repeat: 'none' } },
  { id: 'b', title: '자재 주문', body: '석고보드', at: '2026-12-21T00:00:00Z', todos: [{ id: 'td1', date: '2026-12-29', time: '15:00', text: '석고보드 주문', done: false }] },
  { id: 'c', title: '견적', body: '12/30까지 견적 제출', at: '2026-12-21T00:00:00Z' }
]);
const edits = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/calendar/edits/')).map((k) => JSON.parse(mock.files.get(k).data));
const clearEdits = () => { for (const k of [...mock.files.keys()]) if (k.startsWith('/journal/calendar/edits/')) mock.files.delete(k); };

const pc = await t.device({ viewport: { width: 1440, height: 900 } });
const P = pc.page;
await P.clock.setFixedTime(NOW);
await t.connect(P);
await t.synced(P);
const link = (p, name) => p.locator('.side-item', { hasText: name }).first().locator('.side-link');
const day = (p, d) => p.locator(`.cal-day[data-day="${d}"]`);
const chip = (p, text) => p.locator('.cal-item', { hasText: text }).first();
const title = (p) => p.locator('.cal-title-btn h1').innerText();
/** 여러 줄로 놓은 일정 가운데 글보다 줄이 많거나, 자리가 남는데 글이 잘린 것 */
const loose = (p) => p.locator('.cal-day .cal-item').evaluateAll((l) => l.flatMap((e) => {
  const r = document.createRange();
  r.selectNodeContents(e);
  const tops = new Set([...r.getClientRects()].filter((b) => b.width > 0).map((b) => Math.round(b.top / 4)));
  const line = parseFloat(e.style.lineHeight);
  const lines = Math.floor(parseFloat(e.style.height) / line);
  return lines > 1 && tops.size < lines ? [`${e.textContent} ${tops.size}/${lines}`] : [];
}).join());
/** 글이 칸 밖으로 잘린 것과 서로 겹친 것 */
const cut = (p) => p.locator('.cal-wk').evaluateAll((weeks) => weeks.flatMap((w) => {
  const all = [...w.querySelectorAll('.cal-item')].map((e) => { const r = document.createRange(); r.selectNodeContents(e); return { t: e.textContent, b: e.getBoundingClientRect(), x: r.getBoundingClientRect() }; });
  const end = w.getBoundingClientRect().bottom;
  return all.flatMap((a) => [
    ...(a.x.bottom > a.b.bottom + 3 || a.x.right > a.b.right + 3 || a.b.bottom > end ? [`잘림 ${a.t}`] : []),
    ...all.filter((o) => o !== a && o.b.left < a.b.right - 1 && o.b.right > a.b.left + 1 && o.b.top < a.b.bottom - 1 && o.b.bottom > a.b.top + 1).map((o) => `겹침 ${a.t}/${o.t}`)]);
}).join());
const settle = (p) => p.waitForTimeout(500);

await step('월간 보기', async () => {
  await link(P, 'Calendar').click();
  await chip(P, '현장 확인').waitFor();
  await settle(P);
  ok('달 이름이 맨 위 줄에 보인다', (await title(P)).trim() === '12월' && await P.locator('.topbar .cal-title-btn').count() === 1, await title(P));
  const g = await P.locator('.cal-grid').boundingBox();
  const wk = await day(P, '2026-12-01').boundingBox();
  ok('그달의 첫 주가 맨 위에 온다', Math.abs(wk.y - g.y) < 3, `${wk.y} ${g.y}`);
  ok('주 번호를 보여 준다', (await P.locator('.cal-no').allInnerTexts()).includes('52'));
  const six = await P.locator('.cal-grid').evaluate((g) => [g.clientHeight, ...[...g.querySelectorAll('.cal-wk')].map((w) => w.offsetHeight)]);
  ok('여섯 주가 화면을 채우고, 글이 많은 주는 더 높다', Math.min(...six.slice(1)) >= Math.floor(six[0] / 6) - 1, six.join());
  ok('제목이 잘리거나 겹치지 않는다', await cut(P) === '', await cut(P));
  const bar = await chip(P, '공사 없는 날').boundingBox();
  const [sa, su] = [await day(P, '2026-12-19').boundingBox(), await day(P, '2026-12-20').boundingBox()];
  ok('이틀에 걸친 일정이 하나로 이어진다', await P.locator('.cal-item', { hasText: '공사 없는 날' }).count() === 1 && bar.width > sa.width + su.width - 12, `${bar.width} ${sa.width}`);
  ok('다음 주로 넘어가는 일정은 두 토막이다', await P.locator('.cal-item.after', { hasText: '연말 휴무' }).count() === 0 && await P.locator('.cal-item.bar', { hasText: '연말 휴무' }).count() === 1);
  ok('빈 줄이 있으면 긴 글을 여러 줄로 적는다', (await chip(P, '본관 3층 천장').boundingBox()).height > (await chip(P, '자재 반입').boundingBox()).height * 1.7);
  ok('글이 차지하는 줄만큼만 자리를 준다', await loose(P) === '', await loose(P));
  ok('쉬는 날은 빨갛고 기념일은 아니다', await day(P, '2026-12-25').evaluate((e) => e.classList.contains('red')) && !await day(P, '2026-12-22').evaluate((e) => e.classList.contains('red')));
  ok('주소로도 구독한 같은 캘린더는 한 번만 보인다', await day(P, '2026-12-14').locator('.cal-item', { hasText: '정산 출력' }).count() === 1);
  ok('알림도 함께 보이고, 예전에 올린 할 일은 그 시각의 알림이 된다', await day(P, '2026-12-28').locator('.cal-item.reminder').count() === 1 && await day(P, '2026-12-29').locator('.cal-item.reminder', { hasText: '자재 주문' }).count() === 1);
  ok('본문에 적힌 날짜만으로는 나오지 않는다', await day(P, '2026-12-30').locator('.cal-item', { hasText: '견적' }).count() === 0);
  await pc.shot('620-month');
});

await step('끝없이 굴리기', async () => {
  const box = P.locator('.cal-grid');
  const b = await box.boundingBox();
  await P.mouse.move(b.x + 300, b.y + 300);
  const seen = new Set();
  for (let i = 0; i < 40; i++) { await P.mouse.wheel(0, 400); await P.waitForTimeout(25); seen.add(await title(P)); }
  await settle(P);
  ok('아래로 굴리면 다음 달들이 이어진다', seen.size >= 10, [...seen].join());
  // 스크롤 앞뒤로 빈 주가 없다
  const holes = async () => P.evaluate(() => { const g = document.querySelector('.cal-grid').getBoundingClientRect(); const w = [...document.querySelectorAll('.cal-wk')].map((e) => e.getBoundingClientRect()).sort((a, b) => a.y - b.y); return w[0].y > g.y || w.at(-1).bottom < g.bottom || w.some((r, i) => i && Math.abs(r.y - w[i - 1].bottom) > 1); });
  ok('보이는 곳에 빈 주가 없다', !await holes());
  await P.getByRole('button', { name: '날짜로 가기' }).click();
  await P.getByRole('dialog').getByRole('button', { name: '다음 달' }).waitFor();
  await P.keyboard.press('Escape');
  await P.locator('.popover').waitFor({ state: 'detached' });
  await P.mouse.move(b.x + 300, b.y + 301);
  for (let i = 0; i < 60; i++) { await P.mouse.wheel(0, -900); await P.waitForTimeout(16); }
  await settle(P);
  ok('위로도 몇 해 전까지 이어진다', Number((await title(P)).match(/20\d\d/)?.[0]) <= 2023 && !await holes(), await title(P));
  await P.getByRole('button', { name: '오늘', exact: true }).click();
  await P.waitForTimeout(900);
  ok('오늘 단추로 돌아온다', (await title(P)).trim() === '12월' && await day(P, '2026-12-24').isVisible());
});

await step('여러 날 끌어 보기', async () => {
  const at = async (d) => { const b = await day(P, d).boundingBox(); return [b.x + b.width - 12, b.y + 12]; };
  const pull = async (from, to) => { await P.mouse.move(...await at(from)); await P.mouse.down(); await P.mouse.move(...await at(to), { steps: 8 }); };
  await pull('2026-12-10', '2026-12-08');
  ok('거꾸로 끌어도 앞에서부터 센다', await P.locator('.cal-pull').innerText() === '12월 8일 – 12월 10일, 3일', await P.locator('.cal-pull').innerText());
  await P.keyboard.press('Escape');
  await P.mouse.up();
  await P.waitForTimeout(500);
  ok('Esc로 그만둔다', await P.locator('.range-pop, .cal-pull, .day-pop').count() === 0);
  await pull('2026-12-08', '2026-12-20');
  await P.mouse.up();
  const pop = P.locator('.range-pop');
  await pop.waitFor();
  await P.waitForTimeout(250);
  await pc.shot('952-range');
  const all = await pop.locator('.day-row').count();
  ok('기간의 일정이 날짜마다 나오고 이틀짜리는 한 번만 나온다', all > 3 && await pop.locator('.day-row', { hasText: '공사 없는 날' }).count() === 1 && (await pop.locator('.range-find [role=status]').innerText()) === `13일, 일정 ${all}개`, await pop.locator('.range-find').innerText());
  await pop.getByLabel('이 기간에서 찾기').fill('책 반납');
  ok('그 안에서 찾는다', await pop.locator('.day-row').count() === 1 && (await pop.locator('.day-row').innerText()).includes('도서관 책 반납'));
  await pop.getByLabel('이 기간에서 찾기').press('Escape');
  ok('Esc는 찾는 말부터 지운다', await pop.count() === 1 && await pop.locator('.day-row').count() === all);
  await pop.getByRole('button', { name: '다음 13일' }).click();
  ok('다음 기간으로 넘긴다', (await pop.locator('h2').innerText()) === '12월 21일 – 1월 2일' || (await pop.locator('h2').innerText()) === '12월 21일 – 2027년 1월 2일', await pop.locator('h2').innerText());
  await pop.getByRole('button', { name: '앞의 13일' }).click();
  await pop.getByRole('button', { name: '이 기간으로 일정 쓰기' }).click();
  const form = P.locator('.event-form');
  await form.waitFor();
  ok('그 기간의 하루 종일 일정으로 시작한다', /12월 8일/.test(await form.innerText()) && /12월 20일/.test(await form.innerText()) && await form.locator('.event-check input').first().isChecked(), (await form.innerText()).slice(0, 200));
  await P.keyboard.press('Escape');
  await form.waitFor({ state: 'detached' });
  await P.keyboard.press('Escape');
  await pop.waitFor({ state: 'detached' });
  await settle(P);
});

await step('일 년 넘은 일정과 찾기', async () => {
  await P.keyboard.press('Control+f');
  const q = P.getByLabel('일정 찾기', { exact: true }).last();
  await q.fill('준공');
  await P.locator('.cal-hit').first().waitFor();
  await pc.shot('621-find');
  ok('일 년 전 일정을 찾는다', (await P.locator('.cal-hit').innerText()).includes('작년 준공 검사'));
  await P.locator('.cal-hit').click();
  await settle(P);
  ok('찾은 날로 간다', (await title(P)).includes('2025') && await chip(P, '작년 준공 검사').isVisible(), await title(P));
  await P.getByRole('button', { name: '일정 찾기' }).click();
  await q.fill('하자');
  await P.locator('.cal-hit', { hasText: '내년 하자 점검' }).waitFor();
  ok('내년 일정도 찾는다', await P.locator('.cal-hit', { hasText: '내년 하자 점검' }).count() === 1);
  await q.fill('주간 공정');
  await P.waitForTimeout(200);
  ok('되풀이되는 일정은 다음 것과 지난 것 하나씩만 보인다', await P.locator('.cal-hit').count() === 2);
  await P.keyboard.press('Escape');
  await P.getByRole('button', { name: '오늘', exact: true }).click();
  await P.waitForTimeout(900);
});

await step('왼쪽 메뉴', async () => {
  const menu = P.locator('.cal-menu');
  const rows = async () => (await menu.locator('.cal-view, .cal-toggle').allInnerTexts()).map((x) => x.trim().replace(/\s+/g, ' ')).join();
  ok('Calendar 아래에 보기와 프리셋, Edit만 있다', await rows() === '연간 보기,월간 보기,기본,Edit', await rows());
  await menu.getByRole('button', { name: 'Edit' }).click();
  const d = P.getByRole('dialog', { name: '캘린더 프리셋' });
  const heads = await d.locator('.preset-group h4').allInnerTexts();
  ok('캘린더를 계정마다 묶어 보여 준다', heads.join() === 'Journal,work@example.com,home@example.com,휴대폰의 다른 캘린더', heads.join());
  ok('처음에는 모두 기본 프리셋에 들어 있다', await d.locator('.preset-chips button[aria-pressed="true"]').count() === 5);
  await d.getByLabel('기본 이름').fill('업무만');
  await d.getByLabel('기본 이름').press('Enter');
  await d.getByRole('button', { name: '프리셋 추가' }).click();
  await d.getByLabel('프리셋 2 이름').fill('집');
  await d.getByLabel('프리셋 2 이름').press('Enter');
  const put = (c, p) => d.getByRole('group', { name: c, exact: true }).getByRole('button', { name: p, exact: true }).click();
  await put('개인', '집');
  await put('개인', '업무만');
  await put('대한민국의 휴일', '집');
  await put('리마인더', '업무만');
  await pc.shot('626-presets');
  await d.getByRole('button', { name: '닫기' }).click();
  ok('만든 프리셋이 메뉴에 나오고 넣지 않은 캘린더 수를 알려 준다', await rows() === '연간 보기,월간 보기,업무만,집,Edit 1', await rows());
  const seen = async () => { await P.waitForTimeout(200); return [['정산 출력', '업무'], ['치과', '개인'], ['크리스마스', '휴일']].reduce(async (a, [x, n]) => [...await a, ...(await P.locator('.cal-item', { hasText: x }).count() ? [n] : [])], Promise.resolve([])); };
  ok('둘 다 켜면 모두 보이고, 넣지 않은 리마인더는 보이지 않는다', (await seen()).join() === '업무,개인,휴일' && await P.locator('.cal-item.reminder').count() === 0);
  await menu.getByLabel('업무만').uncheck();
  ok('프리셋 하나를 끄면 거기에만 든 캘린더가 사라진다', (await seen()).join() === '개인,휴일', (await seen()).join());
  await menu.getByLabel('업무만').check();
  await menu.getByLabel('집').uncheck();
  ok('여러 프리셋에 든 캘린더는 하나만 켜져 있어도 보인다', (await seen()).join() === '업무,휴일', (await seen()).join());
  await t.synced(P);
  const saved = JSON.parse(mock.files.get('/journal/meta.json').data).presets;
  ok('프리셋을 다른 기기와 나눈다', saved.length === 2 && saved.find((p) => p.name === '집').has.join() === 'phome,pred', JSON.stringify(saved));
  await menu.getByRole('button', { name: 'Edit' }).click();
  // 시계를 멈춰 두면 고친 때가 모두 같아, 합칠 때 어느 것이 나중인지 가릴 수 없다
  await P.clock.setFixedTime(new Date(+new Date(NOW) + 1000));
  await put('개인', '업무만');
  await P.clock.setFixedTime(new Date(+new Date(NOW) + 2000));
  await put('리마인더', '업무만');
  await P.clock.setFixedTime(new Date(+new Date(NOW) + 3000));
  await d.getByRole('button', { name: '집 지우기' }).click();
  await P.keyboard.press('Escape');
  await d.waitFor({ state: 'detached' });
  const kept = (await seen()).join();
  ok('프리셋을 지워도 캘린더는 남는다', await rows() === '연간 보기,월간 보기,업무만,Edit' && kept === '업무,개인,휴일', `${await rows()} / ${kept} / ${JSON.stringify(await P.evaluate(() => new Promise((f) => { const r = indexedDB.open('journal'); r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('meta'); g.onsuccess = () => f(g.result?.presets); }; })))}`);
  await menu.getByRole('button', { name: '연간 보기' }).click();
  await P.locator('.cal-mini').first().waitFor();
  await settle(P);
  await pc.shot('622-year');
  ok('연간 보기에 열두 달이 보인다', (await title(P)).trim() === '2026년' && await P.locator('.cal-year', { hasText: '2026년' }).locator('.cal-mini').count() === 12);
  await P.locator('.cal-years').evaluate((e) => { e.scrollTop += e.clientHeight * 3; });
  await settle(P);
  ok('연간 보기도 이어서 굴러간다', Number((await title(P)).slice(0, 4)) > 2026, await title(P));
  await P.getByRole('button', { name: '오늘', exact: true }).click();
  await P.waitForTimeout(900);
  await P.getByRole('button', { name: '2026년 9월' }).click();
  await settle(P);
  ok('달을 누르면 그달로 간다', (await title(P)).trim() === '9월', await title(P));
  await link(P, 'Inbox').click();
  ok('캘린더를 벗어나면 메뉴가 사라진다', await menu.count() === 0);
  await link(P, 'Calendar').click();
  await chip(P, '현장 확인').waitFor();
  await settle(P);
});

await step('기기마다 켜 둔 프리셋을 기억한다', async () => {
  const box = (p) => p.locator('.cal-menu').getByLabel('업무만');
  const again = async (p) => { await p.reload(); await link(p, 'Calendar').click(); await box(p).waitFor(); };
  await box(P).uncheck();
  await P.waitForTimeout(200);
  await again(P);
  ok('다시 열어도 끈 것이 꺼져 있다', !await box(P).isChecked());
  // 창을 하나 더 열어 거기서 켜고, 먼저 연 창에서는 다른 설정을 바꾼다
  const W = await pc.ctx.newPage();
  await W.goto(P.url());
  await link(W, 'Calendar').click();
  await box(W).check();
  await W.waitForTimeout(200);
  await P.locator('.cal-menu').getByRole('button', { name: '연간 보기' }).click();
  await P.locator('.cal-mini').first().waitFor();
  await P.waitForTimeout(200);
  await W.close();
  await again(P);
  ok('다른 창에서 켠 것을 이 창이 되돌리지 않는다', await box(P).isChecked());
  ok('보던 보기도 기억한다', await P.locator('.cal-mini').count() > 0);
  await P.locator('.cal-menu').getByRole('button', { name: '월간 보기' }).click();
  await P.getByRole('button', { name: '오늘', exact: true }).click();
  await chip(P, '현장 확인').waitFor();
  await settle(P);
});

await step('PC에서 일정 고치기', async () => {
  await chip(P, '현장 확인').click();
  await P.locator('.event-card').waitFor();
  await pc.shot('623-card');
  const card = await P.locator('.event-card').innerText();
  ok('제목, 때, 캘린더, 알림, 메모를 한 줄씩 보여 준다', /현장 확인[\s\S]*14:00[\s\S]*15:30[\s\S]*업무[\s\S]*10분 전[\s\S]*1일 전[\s\S]*담당 <kim@example\.com>/.test(card), card);
  ok('메모의 주소를 누를 수 있다', (await P.locator('.event-card a').evaluateAll((l) => l.map((a) => a.getAttribute('href')))).join() === 'mailto:kim@example.com,https://example.com/plan');
  ok('할 수 있는 일은 아래 막대에 있다', (await P.locator('.event-bar button').allInnerTexts()).join() === '복제,고치기,공유,지우기');
  await P.getByRole('button', { name: '고치기' }).click();
  const f = P.getByRole('dialog', { name: '일정 고치기' });
  await f.getByLabel('일정 제목').fill('현장 확인 | 본관');
  await f.getByLabel('시작하는 시각').fill('1530');
  await f.getByLabel('시작하는 시각').press('Tab');
  await pc.shot('624-form');
  ok('시작을 옮기면 끝도 따라간다', await f.getByLabel('끝나는 시각').inputValue() === '17:00');
  await f.getByRole('button', { name: '저장' }).click();
  await chip(P, '현장 확인 | 본관').waitFor();
  await t.synced(P);
  const [e] = edits();
  ok('휴대폰에 맡길 지시를 드롭박스에 올린다', edits().length === 1 && e.op === 'set' && e.uid === 'w9' && e.set.start === at('2026-12-24', '15:30') && e.set.end === at('2026-12-24', '17:00') && !('note' in e.set) && !('alarms' in e.set), JSON.stringify(e));
  ok('기다리는 일정임을 알려 준다', await P.locator('.cal-item.wait', { hasText: '본관' }).count() === 1);
  // 휴대폰이 옮기기 전에 다른 까닭으로 사본을 새로 올려도 고친 것이 보인다
  mock.put('/Journal/calendar/pwork.ics', WORK.replace('자재 반입', '자재 반입 2차'));
  await t.synced(P);
  await chip(P, '자재 반입 2차').waitFor();
  ok('옛 사본이 와도 고친 것을 잃지 않는다', await P.locator('.cal-item', { hasText: '현장 확인 | 본관' }).count() === 1);
  // 휴대폰이 가져가 옮겼다
  clearEdits();
  mock.log?.push?.({});
});

await step('끌어서 옮기기', async () => {
  const drag = async (from, to) => {
    const [a, b] = [await from.boundingBox(), await to.boundingBox()];
    await P.mouse.move(a.x + 12, a.y + 8);
    await P.mouse.down();
    await P.mouse.move(a.x + 30, a.y + 14, { steps: 3 });
    await P.mouse.move(b.x + b.width / 2, b.y + b.height * 0.7, { steps: 8 });
    await P.waitForTimeout(80);
    await P.mouse.up();
    await P.waitForTimeout(250);
  };
  await drag(chip(P, '치과'), day(P, '2026-12-17'));
  ok('일정을 다른 날로 끌어 옮긴다', await day(P, '2026-12-17').locator('.cal-item', { hasText: '치과' }).count() === 1);
  await drag(day(P, '2026-12-08').locator('.cal-item', { hasText: '주간 공정' }), day(P, '2026-12-09'));
  await P.getByRole('dialog').getByRole('button', { name: '이번만' }).waitFor();
  await pc.shot('625-scope');
  await P.getByRole('dialog').getByRole('button', { name: '이번만' }).click();
  await P.waitForTimeout(300);
  ok('되풀이 일정은 이번만 옮길 수 있다', await day(P, '2026-12-09').locator('.cal-item', { hasText: '주간 공정' }).count() === 1 && await day(P, '2026-12-15').locator('.cal-item', { hasText: '주간 공정' }).count() === 1 && await day(P, '2026-12-08').locator('.cal-item', { hasText: '주간 공정' }).count() === 0);
  await drag(chip(P, '공사 없는 날'), day(P, '2026-12-26'));
  const b = await chip(P, '공사 없는 날').boundingBox();
  ok('여러 날 일정은 통째로 옮겨 간다', Math.abs(b.x - (await day(P, '2026-12-26').boundingBox()).x) < 7 && b.width > 150, JSON.stringify(b));
  await drag(chip(P, '도면 수정본 보내기'), day(P, '2026-12-29'));
  ok('리마인더도 전처럼 옮긴다', await day(P, '2026-12-29').locator('.cal-item.reminder', { hasText: '도면 수정본' }).count() === 1);
});

await step('새 일정과 지우기', async () => {
  await day(P, '2026-12-22').locator('.cal-num').click();
  await P.locator('.day-pop').getByRole('button', { name: '새 일정' }).click();
  const f = P.getByRole('dialog', { name: '새 일정' });
  await f.getByLabel('일정 제목').fill('도장 샘플 확인');
  await f.getByLabel('캘린더', { exact: true }).selectOption({ label: '개인' });
  ok('고른 날로 새 일정을 쓴다', (await f.getByLabel('반복', { exact: true }).innerText()).includes('매주 화요일'), await f.innerText());
  await f.getByLabel('반복', { exact: true }).selectOption({ label: '매주 화요일' });
  await f.getByLabel('끝나는 날 정하기').check();
  await f.getByLabel('알림 추가').selectOption({ label: '30분 전' });
  await pc.shot('627-new-form');
  await f.getByRole('button', { name: '저장' }).click();
  await P.locator('.day-pop').getByRole('button', { name: '닫기' }).click();
  await P.locator('.day-pop').waitFor({ state: 'detached' });
  await day(P, '2026-12-29').locator('.cal-item', { hasText: '도장 샘플' }).waitFor();
  await t.synced(P);
  const e = edits().find((x) => x.op === 'add');
  ok('새 되풀이 일정을 넣는다', e?.feed === 'phome' && /^FREQ=WEEKLY;BYDAY=TU;UNTIL=2027\d{4}T145900Z$/.test(e.set.rrule), JSON.stringify(e));
  await day(P, '2026-12-29').locator('.cal-item', { hasText: '도장 샘플' }).click();
  await P.locator('.event-card').getByRole('button', { name: '지우기' }).click();
  await P.locator('.event-card').getByRole('button', { name: '이후 모두' }).click();
  await P.waitForTimeout(300);
  await t.synced(P);
  ok('새 일정에는 알림이 함께 들어간다', JSON.stringify(e.set.alarms) === '[10,30]', JSON.stringify(e.set.alarms));
  ok('이후 모두 지운다', await P.locator('.cal-item', { hasText: '도장 샘플' }).count() === 1, JSON.stringify([await P.locator('.cal-item', { hasText: '도장 샘플' }).evaluateAll((l) => l.map((x) => x.closest('.cal-day')?.dataset.day)), edits().at(-1)]));
  await day(P, '2026-12-25').locator('.cal-item', { hasText: '크리스마스' }).click();
  ok('고칠 수 없는 캘린더는 보기만 한다', await P.locator('.event-card').getByRole('button', { name: '고치기' }).count() === 0);
  await P.keyboard.press('Escape');
  await P.keyboard.press('Escape');
});

const m = await t.device({ ...devices['Galaxy S9+'], viewport: { width: 384, height: 780 } });
const M = m.page;
await M.clock.setFixedTime(NOW);
await t.connect(M);
await t.synced(M);
await step('휴대폰', async () => {
  await M.getByRole('button', { name: '메뉴', exact: true }).click();
  await link(M, 'Calendar').tap();
  await M.locator('.cal-item').first().waitFor();
  await M.waitForTimeout(500);
  await m.shot('630-phone-month');
  const head = await M.locator('.topbar button').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label')));
  ok('휴대폰에서도 글이 차지하는 줄만큼만 자리를 준다', await loose(M) === '', await loose(M));
  ok('휴대폰에서도 제목이 잘리거나 겹치지 않는다', await cut(M) === '', await cut(M));
  const type = await M.locator('.cal-item').first().evaluate((e) => [parseFloat(getComputedStyle(e).fontSize), parseFloat(e.style.lineHeight)]);
  ok('휴대폰의 글줄은 12.5px 글자에 13.5px이다', type.join() === '12.5,13.5', type.join());
  ok('위쪽에는 메뉴, 달 이름, 미팅 불가 날짜, 찾기, 오늘만 있다', head.join() === '메뉴,날짜로 가기,미팅 불가 날짜 알리기,일정 찾기,오늘', head.join());
  ok('옆으로 넘치지 않는다', await M.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // 길게 누른 채로 끌면 여러 날을 한꺼번에 본다. 그동안 달력은 넘어가지 않는다
  const cdp = await M.context().newCDPSession(M);
  const at = async (d) => { const b = await day(M, d).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height - 6 }; };
  const [a, b, top] = [await at('2026-12-08'), await at('2026-12-17'), await M.locator('.cal-grid').evaluate((e) => e.scrollTop)];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
  await M.waitForTimeout(700);
  for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 }] }); await M.waitForTimeout(25); }
  await m.shot('950-phone-pull');
  ok('끄는 동안 고른 기간을 보여 준다', (await M.locator('.cal-pull').innerText()) === '12월 8일 – 12월 17일, 10일' && await M.locator('.cal-day.pull').count() === 10, await M.locator('.cal-pull').innerText().catch(() => ''));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await M.locator('.range-pop').waitFor();
  await M.waitForTimeout(300);
  await m.shot('951-phone-range');
  ok('손을 떼면 그 기간의 일정이 날짜마다 나온다', (await M.locator('.range-pop').innerText()).includes('도서관 책 반납') && await M.locator('.range-pop h3').count() > 2 && await M.locator('.cal-grid').evaluate((e) => e.scrollTop) === top);
  await M.locator('.range-pop').getByRole('button', { name: '닫기' }).tap();
  await M.locator('.range-pop').waitFor({ state: 'detached' });
  await day(M, '2026-12-10').locator('.cal-num').tap();
  await M.locator('.day-pop').waitFor();
  await M.waitForTimeout(300);
  await m.shot('631-phone-sheet');
  ok('날짜를 누르면 그날 일이 나온다', (await M.locator('.day-pop').innerText()).includes('도서관 책 반납'));
  await M.locator('.day-pop').getByRole('button', { name: '닫기' }).tap();
  await M.getByRole('button', { name: '메뉴', exact: true }).tap();
  await M.waitForTimeout(350);
  await m.shot('632-phone-menu');
  await M.locator('.cal-menu').getByRole('button', { name: '연간 보기' }).tap();
  await M.locator('.cal-mini').first().waitFor();
  await M.waitForTimeout(500);
  await m.shot('633-phone-year');
  ok('보기를 고르면 메뉴가 닫힌다', await M.locator('.side.open').count() === 0);
  await M.getByRole('button', { name: '2026년 12월' }).tap();
  await M.waitForTimeout(400);
  await M.setViewportSize({ width: 780, height: 384 });
  await M.waitForTimeout(500);
  await m.shot('634-phone-lying');
  ok('눕히면 단추가 왼쪽에 서고 달력이 온 폭을 쓴다', (await M.locator('.cal-grid').boundingBox()).width > 700 && (await M.locator('.today-btn').boundingBox()).x < 44);
  await day(M, '2026-12-10').locator('.cal-num').tap();
  await M.waitForTimeout(400);
  await m.shot('636-lying-day');
  await M.locator('.day-pop').getByRole('button', { name: '닫기' }).tap();
  await M.setViewportSize({ width: 384, height: 780 });
  await M.waitForTimeout(400);
  ok('다시 세워도 보던 달이 그대로다', (await title(M)).trim() === '12월', await title(M));
  await M.getByRole('button', { name: '날짜로 가기' }).tap();
  await M.waitForTimeout(250);
  await m.shot('637-phone-goto');
  const g = await M.locator('.month-pop').boundingBox();
  const round = await M.locator('.month-pop .mini-grid button').evaluateAll((l) => l.map((b) => { const r = b.getBoundingClientRect(); return [r.width, r.height]; }));
  ok('작은 달력이 화면 좌우를 거의 채운다', g.width > 384 - 24, `${g.width}`);
  ok('날짜 칸이 크고 고른 날의 표시가 동그랗다', round.every(([w, h]) => w >= 42 && Math.abs(w - h) < 0.6), JSON.stringify(round[0]));
  await M.keyboard.press('Escape');
  await chip(M, '도서관').tap();
  const page = M.locator('.event-page');
  await page.waitFor();
  await M.waitForTimeout(250);
  await m.shot('638-phone-event');
  const full = async () => page.evaluate((e) => { const r = e.getBoundingClientRect(); return r.width === innerWidth && Math.round(r.height) === innerHeight; });
  ok('휴대폰에서는 일정이 화면을 다 쓴다', await full());
  await page.getByRole('button', { name: '고치기' }).tap();
  await M.waitForTimeout(250);
  await m.shot('639-phone-form');
  ok('고치는 화면도 화면을 다 쓴다', await full() && await M.getByRole('dialog', { name: '일정 고치기' }).count() === 1);
  await page.getByRole('button', { name: '취소' }).tap();
  await page.waitFor({ state: 'detached' });
  await M.emulateMedia({ colorScheme: 'dark' });
  await M.waitForTimeout(400);
  await m.shot('635-phone-dark');
});

await step('세운 태블릿', async () => {
  const T = await t.device({ viewport: { width: 800, height: 1280 }, hasTouch: true });
  const p = T.page;
  await p.clock.setFixedTime(NOW);
  await t.connect(p);
  await t.synced(p);
  await link(p, 'Calendar').tap();
  await settle(p);
  const [m, s] = [await p.locator('.cal-main').boundingBox(), await p.locator('.cal-side').boundingBox()];
  ok('고른 날은 달력 아래에 있고 달력이 가로를 다 쓴다', m.width > 550 && s.y >= m.y + m.height - 1 && s.height > 200, JSON.stringify([m, s]));
  await T.shot('643-tablet-port');
  await T.ctx.close();
});

await step('없앤 테마를 쓰던 기기', async () => {
  await P.evaluate(async () => { const r = indexedDB.open('journal'); await new Promise((f) => (r.onsuccess = f)); const x = r.result.transaction('kv', 'readwrite').objectStore('kv'); const g = x.get('settings'); await new Promise((f) => (g.onsuccess = f)); x.put({ ...(g.result ?? {}), theme: 'terminal', calView: 'month' }, 'settings'); });
  await P.reload();
  await P.waitForTimeout(800);
  ok('터미널 테마였던 기기는 기기 설정을 따른다', await P.evaluate(() => document.documentElement.dataset.theme) === 'light');
  await link(P, 'Calendar').click();
  await P.locator('.cal-item').first().waitFor();
});

/* ---------- 휴대폰 앱: 휴대폰의 캘린더를 직접 읽고 쓴다 ---------- */
const a = await t.device({ ...devices['Galaxy S9+'], viewport: { width: 384, height: 780 }, init: fakeAndroid });
const A = a.page;
const NEW = cal(ev('n1', '20261221T100000', '20261221T110000', '앱에서 읽은 일정'), ev('w9', '20261224T140000', '20261224T153000', '현장 확인'));
await step('휴대폰 앱', async () => {
  await A.clock.setFixedTime(NOW);
  clearEdits();
  await A.evaluate(([work, hid]) => {
    window.phone.cal.list = [
      { id: 'pwork', name: '업무', owner: 'work@example.com', account: 'work@example.com', edit: true, shown: true, color: '#4a7fd4', text: work },
      { id: 'phid', name: '꺼 둔 캘린더', owner: 'x@group.calendar.google.com', account: 'other@example.com', edit: true, shown: false, color: '#888888', text: hid }
    ];
  }, [NEW, cal(ev('z', '20261223', '20261224', '숨긴 일정'))]);
  await t.connect(A);
  await t.synced(A);
  await A.getByRole('button', { name: '메뉴', exact: true }).tap();
  await link(A, 'Calendar').tap();
  await A.locator('.cal-offer').waitFor();
  await a.shot('640-app-offer');
  await A.locator('.cal-offer').getByRole('button', { name: '연결' }).tap();
  await chip(A, '앱에서 읽은').waitFor();
  await A.locator('.cal-offer').waitFor({ state: 'detached' });
  ok('연결하면 휴대폰의 일정이 보이고 권유가 사라진다', true);
  ok('휴대폰에서 꺼 둔 캘린더는 꺼진 채 들어온다', await A.locator('.cal-item', { hasText: '숨긴 일정' }).count() === 0);
  await t.synced(A);
  ok('다른 기기가 볼 사본을 올린다', String(mock.files.get('/journal/calendar/pwork.ics').data).includes('앱에서 읽은 일정') && mock.files.has('/journal/calendar/phid.ics'));
  await A.evaluate((x) => { window.phone.cal.next = x; }, NEW.replace('현장 확인', '현장 확인 끝'));
  await chip(A, '현장 확인').tap();
  await A.getByRole('button', { name: '고치기' }).tap();
  const f = A.getByRole('dialog', { name: '일정 고치기' });
  await A.waitForTimeout(200);
  await a.shot('641-app-form');
  await f.getByLabel('일정 제목').fill('현장 확인 끝');
  await f.getByRole('button', { name: '저장' }).tap();
  await chip(A, '현장 확인 끝').waitFor();
  const done = () => A.evaluate(() => window.phone.cal.done);
  ok('앱에서 고치면 휴대폰의 캘린더에 바로 쓴다', (await done()).length === 1 && (await done())[0].uid === 'w9' && edits().length === 0 && await A.locator('.cal-item.wait').count() === 0);
  // 구글 캘린더 앱에서 바뀐 것
  await A.evaluate((x) => { window.phone.cal.list[0].text = x; window.calWakes.forEach((f) => f({})); }, NEW.replace('앱에서 읽은 일정', '구글 앱에서 고침'));
  await chip(A, '구글 앱에서 고침').waitFor();
  ok('다른 캘린더 앱에서 바꾼 것을 바로 보여 준다', true);
  // PC가 맡긴 지시
  await A.evaluate((x) => { window.phone.cal.next = x; }, NEW.replace('앱에서 읽은 일정', 'PC에서 고침'));
  mock.put('/Journal/calendar/edits/zz.json', JSON.stringify({ id: 'zz', at: NOW, feed: 'pwork', op: 'set', scope: 'all', uid: 'n1', set: { title: 'PC에서 고침', where: '', allDay: false, start: at('2026-12-21', '10:00'), end: at('2026-12-21', '11:00'), zone: 'Asia/Seoul', rrule: null } }));
  await t.synced(A);
  await chip(A, 'PC에서 고침').waitFor();
  await t.synced(A);
  ok('PC가 맡긴 것을 옮기고 지시를 지운다', (await done()).at(-1).id === 'zz' && edits().length === 0 && String(mock.files.get('/journal/calendar/pwork.ics').data).includes('PC에서 고침'));
  await t.synced(P);
  await chip(P, 'PC에서 고침').waitFor();
  ok('PC에는 휴대폰이 보낸 사본이 보인다', await P.locator('.cal-item.wait', { hasText: 'PC에서 고침' }).count() === 0);
  await setting(A, '캘린더');
  await A.waitForTimeout(300);
  await a.shot('642-app-settings');
  await A.getByRole('button', { name: '꺼 둔 캘린더 목록에서 빼기' }).tap();
  await A.waitForTimeout(300);
  ok('목록에서 뺀다', await A.getByText('꺼 둔 캘린더').count() === 0);
  await A.getByRole('button', { name: '휴대폰 캘린더 다시 찾기' }).tap();
  await A.getByText('꺼 둔 캘린더').first().waitFor();
  ok('다시 찾으면 돌아온다', true);
});

await step('계정 감추기', async () => {
  const work = '/journal/calendar/pwork.ics';
  const feed = () => mock.json('/journal/meta.json').feeds.find((f) => f.id === 'pwork');
  // 시계를 멈춰 두었으므로, 나중에 고친 것이 이기도록 한 걸음씩 넘긴다
  const later = async (n) => { for (const p of [A, P]) await p.clock.setFixedTime(new Date(+new Date(NOW) + n * 60_000)); };
  await later(10);
  await setting(A, '캘린더');
  const list = A.getByRole('group', { name: '계정', exact: true });
  ok('스위치의 모양이 눌리지 않는다', await list.getByRole('switch').first().evaluate((e) => e.offsetWidth === 42 && e.offsetHeight === 24));
  ok('휴대폰에 동기화된 계정마다 스위치가 있다', (await list.locator('.check-row').allInnerTexts()).map((x) => x.split('\n')[0]).join() === 'home@example.com,other@example.com,work@example.com,휴대폰의 다른 캘린더', (await list.locator('.check-row').allInnerTexts()).join('/'));
  await list.getByLabel('work@example.com 캘린더 보이기').tap();
  await A.getByText('모든 기기에서 감추었습니다').waitFor();
  await t.synced(A);
  await A.waitForTimeout(400);
  ok('드롭박스에 둔 사본을 지운다', !mock.files.has(work) && feed().deleted === true && mock.json('/journal/meta.json').accounts[0].off === true, JSON.stringify(feed()));
  await A.evaluate(() => window.calWakes.forEach((f) => f({})));
  await A.waitForTimeout(400);
  await t.synced(A);
  ok('일정이 바뀌어도 휴대폰이 다시 읽지 않는다', !mock.files.has(work) && feed().deleted === true);
  await t.synced(P);
  await chip(P, 'PC에서 고침').waitFor({ state: 'detached' });
  ok('PC에서도 사라진다', true);

  await later(20);
  await link(P, 'Calendar').click();
  await P.locator('.cal-menu').getByRole('button', { name: /^Edit/ }).click();
  const d = P.getByRole('dialog', { name: '캘린더 프리셋과 계정' });
  const box = d.getByRole('group', { name: 'work@example.com' });
  ok('감춘 계정도 창에는 남아 있다', (await box.innerText()).includes('모든 기기에서 감추었습니다') && await box.locator('.preset-cal').count() === 0);
  await pc.shot('643-accounts');
  await box.getByRole('switch').click();
  await box.locator('.preset-cal').waitFor();
  await P.keyboard.press('Escape');
  await t.synced(P);
  await t.synced(A);
  await A.evaluate(() => window.calWakes.forEach((f) => f({})));
  await A.waitForTimeout(500);
  await t.synced(A);
  ok('다시 켜면 휴대폰이 바뀌지 않은 일정도 새로 올린다', String(mock.files.get(work)?.data).includes('PC에서 고침') && !feed().deleted, JSON.stringify(feed()));
  await t.synced(P);
  await chip(P, 'PC에서 고침').waitFor();
  ok('PC에 색과 일정이 그대로 돌아온다', feed().color === '#4a7fd4', feed().color);
});
await t.finish();
