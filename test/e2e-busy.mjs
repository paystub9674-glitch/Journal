// 미팅 불가 날짜를 골라 PNG로 내보내기: node test/e2e-busy.mjs [스크린샷 폴더]
import { readFileSync } from 'node:fs';
import { devices, seed, start } from './e2e-lib.mjs';

const t = await start('busy', 9087);
const { mock, ok, step } = t;
const NOW = Date.parse('2026-12-24T09:40:00+09:00');
const out = process.argv[2] ?? 'test-shots';
const ev = (uid, from, to, title, ...rest) => ['BEGIN:VEVENT', `UID:${uid}`, ...[['DTSTART', from], ['DTEND', to]].map(([k, x]) => `${k}${x.length === 8 ? `;VALUE=DATE:${x}` : `;TZID=Asia/Seoul:${x}`}`), `SUMMARY:${title}`, ...rest, 'END:VEVENT'].join('\r\n');
mock.put('/Journal/meta.json', JSON.stringify({ v: 1, tags: [], vault: null, answered: [], tidy: null, folders: [], feeds: [{ id: 'pwork', name: '업무', url: '', color: '#4a7fd4', updatedAt: 1, phone: { owner: 'work@example.com', edit: true } }] }));
mock.put('/Journal/calendar/pwork.ics', ['BEGIN:VCALENDAR', 'VERSION:2.0', ev('w1', '20261228T140000', '20261228T153000', '비밀 회의'), ev('w2', '20261203T100000', '20261203T110000', '주간 회의', 'RRULE:FREQ=WEEKLY;BYDAY=TH'), ev('w3', '20261229', '20270101', '출장'), 'END:VCALENDAR'].join('\r\n'));
seed(mock, [{ id: 'a', title: '메모', at: new Date(NOW - 3600_000).toISOString() }]);

const d = await t.device({ viewport: { width: 1440, height: 900 } });
const P = d.page;
await P.clock.setSystemTime(NOW);
await t.connect(P);
await t.synced(P);
await P.locator('.side .side-link', { hasText: 'Calendar' }).click();
const day = (p, k) => p.locator(`.cal-day[data-day="${k}"]`);
const picked = (p) => p.locator('.cal-day.busy').evaluateAll((l) => l.map((x) => x.dataset.day));
const mid = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const sheet = P.getByRole('dialog', { name: '미팅 불가 날짜 그림' });

await step('날짜 고르기', async () => {
  await day(P, '2026-12-28').locator('.cal-item').first().waitFor();
  await P.getByRole('button', { name: '미팅 불가 날짜 알리기' }).click();
  await P.getByRole('group', { name: '미팅 불가 날짜 고르기' }).waitFor();
  ok('고르지 않으면 그림을 만들 수 없다', await P.getByRole('button', { name: '그림 만들기' }).isDisabled());
  await P.mouse.click(...await mid(day(P, '2026-12-28').locator('.cal-item').first()));
  ok('일정이 있는 자리를 눌러도 일정이 열리지 않고 날짜가 골라진다', (await picked(P)).join() === '2026-12-28' && await P.locator('.sheet, .day-pop, [role=dialog]').count() === 0, (await picked(P)).join());
  await P.mouse.click(...await mid(day(P, '2026-12-23')));
  ok('지난 날은 골라지지 않는다', (await picked(P)).length === 1);
  await P.mouse.wheel(0, 420);
  await P.waitForTimeout(300);
  const [a, b] = [await mid(day(P, '2027-01-04')), await mid(day(P, '2027-01-07'))];
  await P.mouse.move(...a); await P.mouse.down(); await P.mouse.move(...b, { steps: 6 }); await P.mouse.up();
  ok('끌면 지나간 날이 모두 골라진다', (await picked(P)).join() === '2026-12-28,2027-01-04,2027-01-05,2027-01-06,2027-01-07', (await picked(P)).join());
  await P.mouse.click(...await mid(day(P, '2027-01-05')));
  ok('다시 누르면 빠진다', !(await picked(P)).includes('2027-01-05'));
  ok('고른 수가 보인다', (await P.locator('.busy-bar').innerText()).includes('4일'));
  await d.shot('busy-pick');
});

await step('그림', async () => {
  await P.getByRole('button', { name: '그림 만들기' }).click();
  const img = sheet.locator('.busy-view img');
  await img.waitFor();
  await P.waitForTimeout(200);
  await d.shot('busy-sheet');
  const size = () => img.evaluate((x) => [x.naturalWidth, x.naturalHeight]);
  const two = await size();
  ok('고른 달부터 마지막 달까지 그린다', two[0] === (44 * 2 + 434 * 2 + 40) * 2, two.join());
  await sheet.getByRole('button', { name: '마지막 달 미루기' }).click();
  for (let i = 0; i < 30 && (await size())[1] <= two[1]; i++) await P.waitForTimeout(100);
  ok('달을 더하면 그림이 길어진다', (await size())[1] > two[1], (await size()).join());
  await sheet.getByRole('button', { name: '마지막 달 앞당기기' }).click();
  await sheet.getByLabel('그림의 제목').fill('1월 미팅이 어려운 날');
  await P.waitForTimeout(250);
  const got = P.waitForEvent('download');
  await sheet.getByRole('button', { name: 'PNG로 저장' }).click();
  const f = await got;
  await f.saveAs(`${out}/busy.png`);
  ok('PNG 파일로 받는다', f.suggestedFilename() === '1월 미팅이 어려운 날 2026-12~2027-01.png' && readFileSync(`${out}/busy.png`).subarray(1, 4).toString() === 'PNG', f.suggestedFilename());
  await sheet.getByRole('button', { name: '그림 복사' }).click();
  await P.getByText('그림을 복사했습니다').waitFor();
  ok('복사한 것도 PNG다', await P.evaluate(async () => (await navigator.clipboard.read())[0].types.join()) === 'image/png');
  await P.keyboard.press('Escape');
  ok('Esc로 닫으면 고르던 화면으로 온다', await sheet.count() === 0 && (await picked(P)).length === 4);
  await P.getByLabel('토·일 모두').check();
  ok('토·일을 한꺼번에 넣는다', (await picked(P)).includes('2027-01-09') && (await picked(P)).includes('2027-01-10'));
  await P.keyboard.press('Escape');
  ok('한 번 더 누르면 그만둔다', await P.locator('.busy-bar').count() === 0 && (await picked(P)).length === 0);
  await P.reload();
  await P.locator('.side .side-link', { hasText: 'Calendar' }).click();
  await P.getByRole('button', { name: '미팅 불가 날짜 알리기' }).click();
  await P.locator('.busy-bar').waitFor();
  ok('다음에 열면 고른 것이 남아 있다', (await picked(P)).includes('2027-01-04'));
  ok('드롭박스에는 올리지 않는다', ![...mock.files.values()].some((x) => String(x.data).includes('미팅이 어려운')));
  await P.getByRole('button', { name: '모두 지우기' }).click();
  await P.getByLabel('토·일 모두').uncheck();
  ok('모두 지운다', (await picked(P)).length === 0);
});

await step('휴대폰', async () => {
  const m = await t.device({ ...devices['Galaxy S9+'], viewport: { width: 360, height: 760 } });
  const Q = m.page;
  await Q.clock.setSystemTime(NOW);
  await t.connect(Q);
  await Q.getByRole('button', { name: '메뉴', exact: true }).first().click();
  await Q.locator('.side .side-link', { hasText: 'Calendar' }).click();
  await day(Q, '2026-12-28').waitFor();
  await Q.waitForTimeout(400);
  await m.shot('busy-phone-head');
  await Q.getByRole('button', { name: '미팅 불가 날짜 알리기' }).tap();
  await Q.locator('.busy-bar').waitFor();
  // '드롭박스에 연결했습니다'가 아래쪽 날짜를 가리지 않을 때까지 기다린다
  await Q.locator('.toast').first().waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {});
  const top = async () => (await day(Q, '2026-12-28').boundingBox()).y;
  const was = await top();
  for (const k of ['2026-12-28', '2026-12-30', '2026-12-31']) await Q.touchscreen.tap(...await mid(day(Q, k)));
  ok('손가락으로 골라진다', (await picked(Q)).join() === '2026-12-28,2026-12-30,2026-12-31', (await picked(Q)).join());
  ok('고르는 동안 달력이 밀리지 않는다', await top() === was, `${was} ${await top()}`);
  ok('달의 첫날도 한 줄이다', await day(Q, '2026-12-01').locator('.cal-num span').evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getClientRects().length; }) === 1);
  await m.shot('busy-phone');
  await Q.getByRole('button', { name: '그림 만들기' }).tap();
  await Q.locator('.busy-view img').waitFor();
  await Q.waitForTimeout(200);
  await m.shot('busy-phone-sheet');
  const w = await Q.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  ok('화면을 넘지 않는다', w[0] <= w[1], w.join());
});

await t.finish();
