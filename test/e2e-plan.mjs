// Search 조건, 임의 정렬, 메모 메뉴, 캘린더 보기와 구독, 정리 주기 시험: node test/e2e-plan.mjs [스크린샷 폴더]
import { devices, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('plan', 8819);
mock.put('/업무위키/00_운영규칙.md', '# 업무위키 운영규칙\n');

const FEED = 'https://calendar.google.com/calendar/ical/someone%40example.com/private-abc/basic.ics';
const many = Array.from({ length: 11 }, (_, i) => `BEGIN:VEVENT\r\nUID:m${i}\r\nDTSTART;TZID=Asia/Seoul:20261216T${String(8 + i).padStart(2, '0')}0000\r\nDTEND;TZID=Asia/Seoul:20261216T${String(8 + i).padStart(2, '0')}3000\r\nSUMMARY:바쁜 날 ${i + 1}\r\nEND:VEVENT`).join('\r\n');
const ICS = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:현장 일정\r\nBEGIN:VTIMEZONE\r\nTZID:Asia/Seoul\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:+0900\r\nTZOFFSETTO:+0900\r\nTZNAME:KST\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n${many}\r\nBEGIN:VEVENT\r\nUID:w\r\nDTSTART;TZID=Asia/Seoul:20261207T093000\r\nDTEND;TZID=Asia/Seoul:20261207T100000\r\nRRULE:FREQ=WEEKLY;BYDAY=MO\r\nEXDATE;TZID=Asia/Seoul:20261221T093000\r\nSUMMARY:주간 회의\r\nLOCATION:3층 회의실\r\nATTENDEE:mailto:guest@example.com\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:t\r\nDTSTART;VALUE=DATE:20261229\r\nDTEND;VALUE=DATE:20270101\r\nSUMMARY:연말 휴가\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
/** PC 확장 프로그램 흉내. 앱이 부탁한 말을 적어 두고 정해 둔 답을 돌려준다. */
const bridge = `(() => {
  const ics = ${JSON.stringify(ICS)};
  window.__asked = [];
  window.__fire = { status: 200, data: { claude_code_session_url: 'https://claude.ai/code/session_x' } };
  const b64 = (s) => { const u = new TextEncoder().encode(s); let o = ''; for (const c of u) o += String.fromCharCode(c); return btoa(o); };
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m) return;
    if (m.journal === 'hello') window.postMessage({ journal: 'here', version: 2 }, location.origin);
    if (m.journal !== 'ask') return;
    window.__asked.push(m);
    const value = m.op === 'fire' ? window.__fire : { status: m.url.includes('private-abc') ? 200 : 404, url: m.url, type: 'text/calendar; charset=UTF-8', data: b64(ics) };
    window.postMessage({ journal: 'reply', id: m.id, value }, location.origin);
  });
})()`;

const pc = await device({ viewport: { width: 1280, height: 820 }, init: bridge });
const P = pc.page;
await P.clock.install({ time: new Date('2026-12-24T10:00:00+09:00') });
await P.reload();
const side = (t) => P.locator('.side-item, .side-head', { hasText: t }).first();
const link = (t) => side(t).locator('.side-link').click();
const search = P.getByLabel('Search', { exact: true });
const write = async (title, body) => {
  await P.getByRole('button', { name: '새 메모' }).first().click();
  // 새 메모는 커서를 본문에 두므로 그 뒤에 적는다
  await P.locator('.ProseMirror-focused').waitFor();
  await P.getByLabel('제목', { exact: true }).fill(title);
  await P.locator('.ProseMirror').click();
  await P.keyboard.type(body);
  await P.waitForTimeout(500);
};
const close = async () => { await P.locator('.editor-top').getByRole('button', { name: '닫기' }).click(); await P.waitForTimeout(200); };
const menu = () => P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
const titles = async (page = P) => (await page.locator('article').evaluateAll((l) => l.map((a) => a.getAttribute('aria-label') ?? a.innerText.split('\n')[0]))).map((t) => t.trim());
const settings = async (page = P) => { await page.getByRole('button', { name: 'Setting' }).click(); return page.getByRole('dialog', { name: 'Setting' }); };
const notes = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => mock.json(k));

await step('메모 화면 위쪽 메뉴', async () => {
  await connect(P);
  await write('가벽 공사', '석고보드 두 겹. 석고보드 단가 확인. 석고보드 주문');
  const top = await P.locator('.editor-top button').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label')));
  ok('오른쪽 위에 상단 고정, 리마인더, 읽기 모드, 보관, 메뉴 순으로 놓인다', top.slice(-5).join() === '상단 고정,리마인더,읽기 모드,보관,메뉴', top.join());
  await menu();
  const items = (await P.locator('.note-menu .menu-item .grow').allInnerTexts()).join();
  ok('메뉴에 여덟 가지가 순서대로 있다', items === '노트 색상,폴더,태그,노트 잠금,노트 사본 만들기,노트에서 찾기,이전 버전,노트 삭제', items);
  const [r, g, b] = (await P.locator('.note-menu .menu-item').last().evaluate((e) => getComputedStyle(e.querySelector('svg')).color)).match(/[\d.]+/g).map(Number);
  ok('삭제 아이콘은 빨간색이다', r > 190 && g < 60 && b < 60, [r, g, b].join());
  await pc.shot('90-note-menu');
  await P.getByRole('button', { name: '노트에서 찾기' }).click();
  await P.getByLabel('노트에서 찾기').fill('석고보드');
  ok('노트 안에서 찾은 곳을 세고 표시한다', await P.locator('.find-count').innerText() === '1 / 3' && await P.locator('.ProseMirror .find-hit').count() === 3, await P.locator('.find-count').innerText());
  await P.keyboard.press('Enter');
  ok('Enter로 다음 자리로 간다', await P.locator('.find-count').innerText() === '2 / 3');
  await pc.shot('91-find');
  await P.keyboard.press('Escape');
  ok('Esc는 찾기만 닫는다', await P.locator('.find-bar').count() === 0 && await P.locator('.editor').count() === 1);
  await menu();
  await P.getByRole('button', { name: /노트 색상/ }).click();
  await P.locator('.popover').getByRole('button', { name: '노랑' }).click();
  await menu();
  await P.getByRole('button', { name: '노트 사본 만들기' }).click();
  await P.getByText('사본을 만들었습니다').waitFor();
  await close();
  ok('사본이 색상과 내용까지 똑같이 생긴다', await P.locator('article', { hasText: '석고보드 단가' }).count() === 2 && await P.locator('article[data-color]:not([data-color=default])').count() === 2);
});

await step('To do와 Notes', async () => {
  for (const [root, name] of [['To do', '이번 주'], ['Notes', '공사']]) {
    await P.getByRole('button', { name: `${root}에 새 폴더` }).click();
    await P.getByLabel('폴더 이름').fill(name);
    await P.keyboard.press('Enter');
    await P.waitForTimeout(150);
  }
  const t = (await P.locator('.side-scroll').innerText()).split('\n').map((x) => x.trim());
  ok('폴더가 저마다 To do와 Notes 아래에 생긴다', t.indexOf('To do') < t.indexOf('이번 주') && t.indexOf('이번 주') < t.indexOf('Notes') && t.indexOf('Notes') < t.indexOf('공사'), t.join());
  await P.getByRole('button', { name: '새 체크리스트' }).click();
  await P.locator('.ProseMirror').click();
  await P.keyboard.type('줄자');
  await P.getByLabel('제목', { exact: true }).fill('준비물');
  await P.waitForTimeout(500);
  await menu();
  await P.locator('.note-menu .menu-item', { hasText: '폴더' }).click();
  await P.locator('.popover').getByRole('button', { name: '이번 주', exact: true }).click();
  await P.waitForTimeout(200);
  ok('메모 메뉴에서 To do 폴더로 옮긴다', (await P.locator('.place').innerText()).includes('To do / 이번 주'), await P.locator('.place').innerText());
  await close();
  await P.locator('.side-head', { hasText: 'To do' }).locator('.side-fold').click();
  await P.waitForTimeout(200);
  ok('To do를 누르면 그 아래 메모가 모두 보인다', (await titles()).join() === '준비물', (await titles()).join());
  await write('참고 주소', 'https://example.com/a 참고');
  await close();
  await synced(P);
  ok('뿌리 폴더에 만든 메모도 저장된다', notes().find((n) => n.title === '참고 주소').folderId === 'todo');
});

await step('Search 조건', async () => {
  await link('Inbox');
  await search.click();
  const f = P.locator('.finder');
  const heads = (await f.innerText()).split('\n').map((x) => x.trim()).filter(Boolean);
  ok('누르면 Lists, Images, URLs, 색상, 폴더, 태그를 고르는 창이 나온다', ['Lists', 'Images', 'URLs', '색상', '폴더', '태그'].every((x) => heads.includes(x)), heads.join());
  await pc.shot('92-finder');
  await f.getByRole('button', { name: 'Lists' }).click();
  await P.waitForTimeout(150);
  ok('조건을 누르면 맞는 노트만 나온다', (await titles()).join() === '준비물', (await titles()).join());
  await P.getByRole('button', { name: '조건 더하기' }).click();
  await f.getByRole('button', { name: 'URLs' }).click();
  await P.waitForTimeout(150);
  ok('조건을 더하면 모두 맞아야 한다', await P.locator('article').count() === 0);
  await P.getByRole('button', { name: 'URLs 조건 빼기' }).click();
  await P.getByRole('button', { name: 'Lists 조건 빼기' }).click();
  await search.click();
  await f.getByRole('button', { name: '노랑' }).click();
  await search.fill('단가');
  await P.waitForTimeout(200);
  ok('조건 안에서 낱말로 찾는다', await P.locator('article').count() === 2);
  await search.fill('준비물');
  await P.waitForTimeout(200);
  ok('조건에 맞지 않는 노트는 낱말이 맞아도 나오지 않는다', await P.locator('article').count() === 0);
  await pc.shot('93-filtered');
  await P.getByLabel('찾기 지우기').click();
  await P.getByLabel('찾기 지우기').click();
});

await step('사용자 지정 정렬', async () => {
  await link('Inbox');
  await P.getByRole('button', { name: '목록형' }).click();
  for (const t of ['하나', '둘', '셋']) { await write(t, `${t} 내용`); await close(); }
  await P.getByRole('button', { name: '정렬', exact: true }).click();
  await P.getByRole('button', { name: '사용자 지정' }).click();
  await P.waitForTimeout(200);
  const was = await titles();
  ok('처음에는 새로 만든 순서다', was.slice(0, 3).join() === '셋,둘,하나', was.join());
  const a = await P.locator('article', { hasText: '하나 내용' }).boundingBox();
  const b = await P.locator('article', { hasText: '셋 내용' }).boundingBox();
  await P.mouse.move(a.x + 60, a.y + a.height / 2);
  await P.mouse.down();
  await P.mouse.move(a.x + 70, a.y + a.height / 2 - 14, { steps: 4 });
  await P.mouse.move(b.x + 70, b.y + 5, { steps: 8 });
  await P.waitForTimeout(100);
  await pc.shot('94-reorder');
  await P.mouse.up();
  await P.waitForTimeout(300);
  ok('끌어서 맨 위로 옮긴다', (await titles()).slice(0, 3).join() === '하나,셋,둘', (await titles()).join());
  await write('넷', '넷 내용');
  await close();
  ok('새 노트는 맨 위에 놓인다', (await titles()).slice(0, 4).join() === '넷,하나,셋,둘', (await titles()).join());
  await synced(P);
  await P.reload();
  await P.locator('article').first().waitFor();
  await P.waitForTimeout(300);
  ok('다시 열어도 순서가 그대로다', (await titles()).slice(0, 4).join() === '넷,하나,셋,둘', (await titles()).join());
});

await step('캘린더 보기', async () => {
  const d = await settings();
  await d.getByLabel('iCal 형식의 비공개 주소').fill('https://calendar.google.com/calendar/u/0/r');
  await d.getByRole('button', { name: '구독', exact: true }).click();
  ok('화면 주소를 잘못 넣으면 알려 준다', await d.getByText('캘린더 화면의 주소입니다').count() === 1);
  await d.getByLabel('iCal 형식의 비공개 주소').fill(FEED);
  await d.getByRole('button', { name: '구독', exact: true }).click();
  await d.getByText('현장 일정').waitFor();
  await d.getByRole('heading', { name: '구글 캘린더 함께 보기' }).scrollIntoViewIfNeeded();
  await pc.shot('95-feed-settings');
  await d.getByRole('button', { name: '닫기' }).click();
  await link('Calendar');
  await P.locator('.cal-item.event').first().waitFor();
  ok('월요일부터 시작한다', (await P.locator('.cal-week span').allInnerTexts()).join('') === '월화수목금토일' && await P.locator('.cal-day').first().getAttribute('data-day') === '2026-11-30');
  const day = (k) => P.locator(`.cal-day[data-day="${k}"]`);
  ok('한 날에 일정이 많아도 모두 보인다', await day('2026-12-16').locator('.cal-item').count() === 11 && await day('2026-12-16').locator('.cal-item').last().isVisible());
  const over = await P.locator('.cal-day').evaluateAll((l) => l.filter((x) => x.scrollHeight > x.clientHeight + 1).map((x) => x.dataset.day));
  ok('잘리는 칸이 없다', over.length === 0, over.join());
  const h = async (k) => (await day(k).boundingBox()).height;
  ok('일정이 많은 주만 키가 커진다', await h('2026-12-16') > await h('2026-12-24') * 1.5 && await h('2026-12-16') === await h('2026-12-18'), `${await h('2026-12-16')} ${await h('2026-12-24')}`);
  ok('되풀이하는 일정과 빠진 날을 지킨다', await day('2026-12-14').locator('.event', { hasText: '주간 회의' }).count() === 1 && await day('2026-12-21').locator('.event').count() === 0 && await day('2026-12-28').locator('.event', { hasText: '주간 회의' }).count() === 1);
  ok('여러 날 일정은 날마다 보인다', await day('2026-12-29').locator('.event', { hasText: '연말 휴가' }).count() === 1 && await day('2026-12-31').locator('.event', { hasText: '연말 휴가' }).count() === 1 && await day('2027-01-01').locator('.event').count() === 0);
  await pc.shot('96-month');
  for (const [name, n, from] of [['1주', 7, '2026-12-21'], ['2주', 14, '2026-12-21'], ['3주', 21, '2026-12-21'], ['4주', 28, '2026-12-21']]) {
    await P.getByRole('group', { name: '보기 기간' }).getByRole('button', { name }).click();
    await P.waitForTimeout(120);
    ok(`${name}씩 본다`, await P.locator('.cal-day').count() === n && await P.locator('.cal-day').first().getAttribute('data-day') === from);
    if (name === '1주' || name === '2주') await pc.shot(`97-${n}`);
  }
  await P.getByRole('group', { name: '보기 기간' }).getByRole('button', { name: '2주' }).click();
  await P.getByRole('button', { name: '이전 2주' }).click();
  ok('고른 기간만큼 넘긴다', await P.locator('.cal-day').first().getAttribute('data-day') === '2026-12-07');
  await day('2026-12-14').locator('.event', { hasText: '주간 회의' }).click();
  ok('일정을 누르면 내용이 보인다', (await P.locator('.event-card').innerText()).includes('3층 회의실'));
  await P.keyboard.press('Escape');
  await synced(P);
  const kept = [...mock.files.keys()].find((k) => k.startsWith('/journal/calendar/'));
  ok('받은 일정은 드롭박스로 나누되 참석자 이메일은 남기지 않는다', !!kept && !mock.files.get(kept).data.toString().includes('guest@') && mock.files.get(kept).data.toString().includes('연말 휴가'));
});

await step('리마인더 달력', async () => {
  await link('Inbox');
  await P.locator('article', { hasText: '넷 내용' }).click();
  await P.locator('.editor').getByRole('button', { name: '리마인더', exact: true }).click();
  ok('리마인더의 달력도 월요일부터 시작한다', (await P.locator('.mini-grid span').allInnerTexts()).join('') === '월화수목금토일');
  await pc.shot('98-reminder');
  await P.getByRole('button', { name: '2026년 12월 30일' }).click();
  for (const k of '0830') await P.locator('.keypad').getByRole('button', { name: k, exact: true }).click();
  ok('숫자 단추로 시각을 넣는다', await P.locator('.clock').getAttribute('data-value') === '08:30');
  await P.locator('.reminder-menu').getByRole('button', { name: '확인' }).click();
  await close();
  await synced(P);
  ok('고른 날짜와 시각으로 저장된다', notes().find((n) => n.title === '넷').reminder.at === new Date('2026-12-30T08:30:00+09:00').getTime());
});

await step('정리 주기와 수동 실행', async () => {
  const d = await settings();
  await d.getByRole('heading', { name: '업무위키 정리' }).scrollIntoViewIfNeeded();
  ok('처음에는 매주 금요일이다', await d.getByRole('button', { name: '매주' }).getAttribute('aria-pressed') === 'true' && await d.getByRole('button', { name: '금요일' }).getAttribute('aria-pressed') === 'true');
  await d.getByRole('button', { name: '화요일' }).click();
  await d.getByRole('button', { name: '금요일' }).click();
  await d.getByLabel('정리 시각').fill('07:15');
  await d.getByLabel('정리 시각').blur();
  await P.waitForTimeout(200);
  await pc.shot('99-tidy');
  await d.getByLabel('예약 작업 주소').fill('https://api.anthropic.com/v1/claude_code/routines/trig_01Test/fire');
  await d.getByLabel('예약 작업 토큰').fill('sk-test');
  await d.getByRole('button', { name: '저장', exact: true }).click();
  await d.getByRole('button', { name: '닫기' }).click();
  await synced(P);
  const meta = mock.json('/journal/meta.json');
  ok('고른 주기가 다른 기기로 간다', meta.tidy.mode === 'weekly' && meta.tidy.days.join() === '2' && meta.tidy.time === '07:15', JSON.stringify(meta.tidy));
  ok('토큰은 드롭박스로 가지 않는다', ![...mock.files.values()].some((f) => f.data.toString().includes('sk-test')));
  await link('업무 기록');
  await P.getByRole('button', { name: '지금 정리' }).click();
  await P.waitForFunction(() => window.__asked.some((m) => m.op === 'fire'));
  const m = await P.evaluate(() => window.__asked.find((x) => x.op === 'fire'));
  ok('버튼으로 바로 정리를 시작한다', m.routine === 'trig_01Test' && m.token === 'sk-test' && m.text.startsWith('Journal 앱에서'), JSON.stringify(m));
  await P.waitForTimeout(300);
  await pc.shot('99-tidy-run');
});

await step('휴대폰', async () => {
  const m = await device({ ...devices['Galaxy S9+'], viewport: { width: 393, height: 800 } });
  const M = m.page;
  const fits = () => M.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  await M.clock.install({ time: new Date('2026-12-24T10:00:00+09:00') });
  await M.reload();
  await connect(M);
  await M.locator('article').first().waitFor();
  await M.getByLabel('Search', { exact: true }).click();
  await m.shot('a0-phone-finder');
  ok('휴대폰에서도 조건 창이 넘치지 않는다', await M.locator('.finder').evaluate((e) => e.offsetWidth > innerWidth - 40 && ((r) => r.top > 40 && r.top < 90 && r.bottom <= innerHeight)(e.getBoundingClientRect()) && [...e.querySelectorAll('.finder-kinds button')].every((b) => b.offsetHeight < 90)) && await fits());
  await M.locator('.finder').getByRole('button', { name: '노랑' }).click();
  await M.waitForTimeout(200);
  ok('휴대폰에서 조건으로 찾는다', await M.locator('article').count() === 2);
  await M.getByLabel('찾기 지우기').click();
  await M.locator('article').first().click();
  await M.waitForTimeout(200);
  await M.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  await m.shot('a1-phone-menu');
  ok('메모 메뉴가 화면 안에 들어온다', await fits() && await M.getByRole('button', { name: '노트 삭제' }).isVisible());
  await M.keyboard.press('Escape');
  await M.locator('.editor-top').getByRole('button', { name: '닫기' }).click();
  await M.getByRole('button', { name: '메뉴', exact: true }).click();
  await M.waitForTimeout(300);
  await m.shot('a2-phone-side');
  await M.locator('.side-item', { hasText: 'Calendar' }).locator('.side-link').click();
  await M.locator('.cal-item.event').first().waitFor();
  ok('확장 프로그램이 없는 기기도 드롭박스로 받은 일정을 본다', true);
  await M.waitForTimeout(200);
  await m.shot('a3-phone-month');
  await M.getByRole('group', { name: '보기 기간' }).getByRole('button', { name: '1주' }).click();
  await M.waitForTimeout(200);
  await m.shot('a4-phone-week');
  ok('휴대폰 캘린더가 옆으로 넘치지 않는다', await fits());
});
await finish();
