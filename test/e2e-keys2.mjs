// 9.1의 단축키와 우클릭 메뉴: node test/e2e-keys2.mjs [스크린샷 폴더]
import { addFolder, seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('keys2', 8921);
const NOW = Date.parse('2026-12-24T09:40:00+09:00');
const ev = (uid, from, to, title, ...rest) => ['BEGIN:VEVENT', `UID:${uid}`, `DTSTART;TZID=Asia/Seoul:${from}`, `DTEND;TZID=Asia/Seoul:${to}`, `SUMMARY:${title}`, ...rest, 'END:VEVENT'].join('\r\n');
mock.put('/Journal/meta.json', JSON.stringify({
  folders: [], tags: [], vault: null, answered: [], tidy: null,
  feeds: [{ id: 'pwork', name: '업무', url: '', color: '#4a7fd4', updatedAt: 1, phone: { owner: 'work@example.com', edit: true } }]
}));
mock.put('/Journal/calendar/pwork.ics', ['BEGIN:VCALENDAR', 'VERSION:2.0', ev('w1', '20261224T140000', '20261224T150000', '현장 확인'), ev('w2', '20261223T100000', '20261223T110000', '되풀이 회의', 'RRULE:FREQ=WEEKLY'), 'END:VCALENDAR'].join('\r\n'));
mock.put('/자료/목록.txt', 'abc');
mock.put('/자료/표.txt', 'def');
seed(mock, [
  { title: '가구', body: '의자 여덟 개\n책상과 의자', at: '2026-12-23T09:00:00+09:00' },
  { title: '조명', body: '매입등과 의자 옆 스탠드', at: '2026-12-23T08:00:00+09:00' },
  { title: '바닥', body: '의자 자국 확인', at: '2026-12-23T07:00:00+09:00' },
  { title: '벽', body: '페인트', at: '2026-12-23T06:00:00+09:00' }
]);
const pc = await device({ viewport: { width: 1360, height: 860 } });
const P = pc.page;
let tick = NOW;
await P.clock.setFixedTime(NOW);
const key = async (k) => { await P.clock.setFixedTime((tick += 1000)); await P.keyboard.press(k); await P.waitForTimeout(220); };
const editor = P.locator('.editor');
const card = (t) => P.locator('article', { hasText: t }).first();
const titles = async () => (await P.locator('article[data-id]').evaluateAll((l) => l.map((a) => a.getAttribute('aria-label')))).map((t) => t.trim());
const picked = async () => (await P.locator('article.picked').evaluateAll((l) => l.map((a) => a.getAttribute('aria-label')))).sort().join();
const opened = async () => (await editor.count()) ? P.getByLabel('제목', { exact: true }).inputValue() : '';
const heading = () => P.locator('.bar-title h1').innerText();
const pop = P.locator('.popover');
const popName = async () => (await pop.count()) ? pop.getAttribute('aria-label') : '';
const said = (t) => P.locator('.toasts').getByText(t).first().waitFor({ timeout: 2000 }).then(() => true, () => false);
const text = () => P.locator('.ProseMirror').innerText();
const side = (t) => P.locator('.side [data-folder]', { hasText: t }).first();
const ctrlClick = async (...l) => { for (const t of l) await card(t).click({ modifiers: ['Control'] }); };
const focus = (t) => card(t).evaluate((e) => e.focus());
const settings = P.getByRole('dialog', { name: 'Setting' });

await step('준비', async () => {
  await connect(P);
  await card('벽').waitFor();
  await addFolder(P, ['Notes'], '공사');
  await addFolder(P, ['Notes'], '견적');
});

await step('새 메모 단추', async () => {
  const [b, w] = [await P.locator('.topbar .new-note').boundingBox(), 1360];
  const right = await P.locator('.topbar button').evaluateAll((l) => Math.max(...l.filter((e) => !e.matches('.new-note')).map((e) => e.getBoundingClientRect().right)));
  ok('새 메모 단추가 창의 오른쪽 위 구석에 있다', b.x >= right && w - b.x - b.width < 20, `${JSON.stringify(b)} ${right}`);
  await pc.shot('910-top');
});

await step('찾아 바꾸기와 F3', async () => {
  await card('가구').click();
  await key('Control+h');
  await P.keyboard.type('의자');
  ok('Ctrl+H로 바꿀 칸이 함께 열린다', await P.locator('.swap-row').count() === 1 && await P.locator('.find-count').innerText() === '1 / 2');
  await P.getByLabel('바꿀 말').fill('걸상');
  await pc.shot('911-swap');
  await P.getByRole('button', { name: '바꾸기', exact: true }).click();
  ok('하나만 바꾸고 다음 것을 가리킨다', (await text()).trim() === '걸상 여덟 개\n\n책상과 의자' || (await text()).replace(/\n+/g, '|') === '걸상 여덟 개|책상과 의자', JSON.stringify(await text()));
  await P.getByRole('button', { name: '모두 바꾸기' }).click();
  ok('나머지를 모두 바꾼다', !(await text()).includes('의자') && await said('1곳을 바꿨습니다'), await text());
  await P.locator('.ProseMirror').click();
  await key('Control+z');
  await key('Control+z');
  ok('Ctrl+Z로 하나씩 되돌린다', (await text()).split('의자').length === 3, await text());
  await key('Control+f');
  await P.getByLabel('메모에서 찾기').fill('의자');
  ok('Ctrl+F는 찾기만 연다', await P.locator('.swap-row').count() === 0);
  await key('Escape');
  await key('F3');
  const hit = () => P.locator('.find-hit.now').evaluateAll((l) => l.map((e) => e.closest('p').innerText).join());
  ok('찾기 창을 닫은 뒤에도 F3으로 다음 것을 찾는다', await hit() === '책상과 의자' && await P.locator('.find-bar').count() === 0, await hit());
  await key('Shift+F3');
  ok('Shift+F3은 이전 것을 찾는다', await hit() === '의자 여덟 개', await hit());
  ok('찾은 글자를 골라 두지 않아 이어서 쳐도 지워지지 않는다', await P.evaluate(() => getSelection().toString()) === '');
  await key('ArrowRight');
  ok('커서를 움직이면 표시가 사라진다', await P.locator('.find-hit').count() === 0);
  await key('Escape');
});

await step('메모에 하는 일', async () => {
  await focus('조명');
  await key('Alt+f');
  ok('Alt+F로 커서가 있는 메모를 Favourite로 정한다', await card('조명').locator('.lucide-star').count() > 0);
  await focus('조명');
  await key('Alt+f');
  await focus('조명');
  await key('Alt+g');
  ok('Alt+G로 태그 창을 연다', await popName() === '태그', await popName());
  await key('Escape');
  await focus('조명');
  await key('Alt+r');
  ok('Alt+R로 리마인더 창을 연다', await popName() === '리마인더', await popName());
  await key('Escape');
  await focus('조명');
  await key('Alt+Enter');
  ok('Alt+Enter로 더보기를 연다', await popName() === '메모 메뉴' && await pop.getByText('메모 사본 만들기').count() === 1);
  await key('Escape');
  await focus('조명');
  await key('Shift+F10');
  ok('Shift+F10으로도 연다', await popName() === '메모 메뉴', await popName());
  await key('Escape');
  await focus('조명');
  await key('F2');
  ok('F2로 그 메모를 열고 제목을 모두 고른다', await opened() === '조명' && await P.evaluate(() => document.activeElement.getAttribute('aria-label') === '제목' && document.activeElement.selectionEnd === 2), await opened());
  await P.keyboard.type('조명등');
  await key('Alt+Enter');
  ok('연 메모에서는 그 메모의 메뉴를 연다', await popName() === '메뉴', await popName());
  await key('Escape');
  await key('Escape');
  ok('이름이 바뀌었다', (await titles()).includes('조명등'), (await titles()).join());
  await focus('조명등');
  await key('Alt+a');
  ok('Alt+A로 보관한다', !(await titles()).includes('조명등'));
  await key('Control+z');
  await focus('조명등');
  await key('Control+e');
  ok('Ctrl+E로도 보관한다', !(await titles()).includes('조명등'));
  await key('Control+z');
  const all = await titles();
  await focus(all[1]);
  await key('Delete');
  ok('Delete로 커서가 있는 메모를 지우고 다음 메모로 간다', !(await titles()).includes(all[1]) && await P.evaluate(() => document.activeElement.getAttribute('aria-label')) === all[2], (await titles()).join());
  await key('Control+z');
  ok('Ctrl+Z로 되돌린다', (await titles()).join() === all.join(), (await titles()).join());
  await P.locator('.search input').click();
  await P.keyboard.type('가');
  await key('Delete');
  await key('Backspace');
  ok('찾는 칸에서는 글자만 지운다', await P.locator('.search input').inputValue() === '');
  await key('Escape');
  ok('메모는 그대로다', (await titles()).join() === all.join(), (await titles()).join());
  await key('Escape');
});

await step('옮기기와 복사', async () => {
  await ctrlClick('바닥', '벽');
  await key('Control+x');
  ok('Ctrl+X를 눌러도 메모는 제자리에 흐리게 있다', (await titles()).includes('바닥') && await P.locator('article.cut').count() === 2);
  await side('공사').locator('.side-link').click();
  await P.evaluate(() => document.activeElement.blur());
  await key('Control+v');
  ok('Ctrl+V로 보고 있는 폴더에 옮긴다', (await titles()).sort().join() === '바닥,벽' && await P.locator('article.cut').count() === 0, (await titles()).join());
  await focus('벽');
  await key('Control+c');
  await key('Control+v');
  await card('벽의 복사본').waitFor();
  ok('같은 폴더에 붙이면 복사본이 된다', (await titles()).sort().join() === '바닥,벽,벽의 복사본', (await titles()).join());
  await key('Alt+1');
  await key('Control+v');
  await card('벽').waitFor();
  ok('다른 폴더에 붙이면 이름이 그대로다', (await titles()).filter((t) => t === '벽').length === 1, (await titles()).join());
  await key('Control+z');
  ok('붙여 넣은 것을 Ctrl+Z로 되돌린다', !(await titles()).includes('벽'), (await titles()).join());
  await card('가구').click();
  await P.locator('.ProseMirror').click();
  await key('Control+Home');
  await P.keyboard.press('Shift+ArrowRight');
  await P.keyboard.press('Shift+ArrowRight');
  await key('Control+c');
  await key('End');
  await key('Control+v');
  ok('글을 치는 중에는 글자를 복사하고 붙인다', (await text()).split('의자').length === 4, await text());
  await key('Control+z');
  await key('Escape');
});

await step('화면', async () => {
  const seen = [];
  for (const k of ['8', '9', '0', '-']) { await key(`Alt+${k}`); seen.push((await P.locator('.side-item.on').first().innerText()).trim().split('\n')[0]); }
  ok('Alt+8, 9, 0, −로 간다', seen.join() === 'Favourite,Archive,Drive,Deleted', seen.join());
  await side('공사').locator('.side-link').click();
  await key('Alt+ArrowUp');
  ok('Alt+↑는 위 폴더로 간다', await heading() === 'Notes', await heading());
  await key('Backspace');
  ok('Backspace는 한 단계 뒤로 간다', await heading() === 'Inbox', await heading());
  const seg = async () => (await P.locator('.view-switch .on').getAttribute('aria-label'));
  const views = [];
  for (const k of [2, 3, 1]) { await key(`Control+Shift+Digit${k}`); views.push(await seg()); }
  ok('Ctrl+Shift+1, 2, 3으로 보기 방식을 바꾼다', views.join() === '목록형,계층형,카드형', views.join());
  await key('Alt+b');
  ok('Alt+B로 왼쪽 메뉴를 접는다', await P.locator('.app.no-side').count() === 1);
  await key('Alt+b');
  await key('F1');
  ok('F1로 단축키 목록을 연다', await settings.locator('.key-group').count() === 9);
  await key('F1');
  await key('Alt+v');
  ok('클립보드가 비어 있으면 알려 준다', await said('클립보드가 비어 있습니다'));
  await card('가구').click();
  await key('Alt+t');
  ok('Alt+T로 두 메모를 같이 본다', await P.locator('.edit-pane').count() === 2);
  await key('Alt+t');
  ok('다시 누르면 하나만 남는다', await P.locator('.edit-pane').count() < 2 && await opened() === '가구', await opened());
  await key('Escape');
  await ctrlClick('가구', '조명등');
  await key('Alt+t');
  ok('두 개를 고르고 누르면 그 둘을 함께 연다', (await P.locator('.edit-pane').getByLabel('제목', { exact: true }).evaluateAll((l) => l.map((e) => e.value))).sort().join() === '가구,조명등');
  await key('Alt+t');
  await key('Escape');
  await key('Alt+Shift+N');
  ok('Alt+Shift+N은 새 폴더의 이름을 묻는다', await popName() === '새 폴더');
  await P.keyboard.type('도면');
  await key('Enter');
  ok('폴더가 생긴다', await side('도면').count() === 1);
  await key('F5');
  ok('F5는 새로 고치지 않고 동기화한다', await said('저장하고 동기화했습니다'));
});

await step('폴더', async () => {
  await side('도면').locator('.side-link').click();
  await key('F2');
  ok('F2로 폴더의 이름을 고친다', await popName() === '폴더 이름 바꾸기');
  await P.keyboard.type('도면집');
  await key('Enter');
  ok('이름이 바뀐다', await side('도면집').count() === 1);
  await side('도면집').locator('.side-link').click();
  await key('Delete');
  ok('Delete는 폴더를 지울지 묻는다', await popName() === '폴더 지우기' && (await pop.innerText()).includes('도면집'));
  await pop.getByRole('button', { name: '폴더 지우기' }).click();
  await P.waitForTimeout(250);
  ok('폴더가 없어진다', await side('도면집').count() === 0);
  await side('견적').locator('.side-link').click({ button: 'right' });
  ok('폴더를 우클릭하면 메뉴가 그 자리에 뜬다', await popName() === '폴더 메뉴' && await pop.getByText('한 칸 위로').count() === 1);
  await pc.shot('912-folder');
  await key('Escape');
  await key('Alt+1');
});

await step('우클릭', async () => {
  const b = await card('가구').boundingBox();
  await P.mouse.click(b.x + 60, b.y + 80, { button: 'right' });
  await P.waitForTimeout(200);
  const q = await pop.boundingBox();
  ok('메모를 우클릭하면 누른 자리에 더보기가 뜬다', await popName() === '메모 메뉴' && Math.abs(q.x - b.x - 60) < 4 && await editor.count() === 0, JSON.stringify([b, q]));
  await pc.shot('913-note');
  await key('Escape');
  await ctrlClick('가구', '조명등');
  await card('가구').click({ button: 'right' });
  ok('고른 것 가운데 하나면 고른 모두의 메뉴다', await popName() === '고른 메모 메뉴' && (await pop.innerText()).includes('고른 메모 2개'));
  await pop.getByRole('button', { name: '고정', exact: true }).click();
  await P.waitForTimeout(200);
  ok('모두에 한다', await P.locator('article .pin-mark, article .lit.pin').count() >= 2 && await picked() === '');
  await ctrlClick('가구', '조명등');
  await key('Alt+q');
  await focus('가구');
  await key('Escape');
  await P.locator('.side [data-drop="inbox"]').click({ button: 'right' });
  ok('메뉴가 없는 곳은 그대로 둔다', await pop.count() === 0);
});

await step('캘린더', async () => {
  await key('Alt+4');
  await P.locator('.cal-item', { hasText: '현장 확인' }).waitFor();
  const form = P.locator('.event-form');
  const made = [];
  for (const k of ['Alt+n', 'Control+n', 'Alt+c', 'Control+c']) {
    await key(k);
    made.push(await form.count());
    await key('Escape');
  }
  ok('Alt+N, Ctrl+N, Alt+C, Ctrl+C로 새 일정을 쓴다', made.join() === '1,1,1,1', made.join());
  await P.locator('.cal-item', { hasText: '현장 확인' }).click({ button: 'right' });
  ok('일정을 우클릭하면 메뉴가 뜬다', (await popName()).startsWith('현장 확인') && await pop.getByText('고치기').count() === 1, await popName());
  await key('Escape');
  await P.locator('.cal-day[data-day="2026-12-28"]').click({ button: 'right', position: { x: 60, y: 90 } });
  ok('날짜를 우클릭하면 그날의 메뉴가 뜬다', (await popName()).includes('28') && await pop.getByText('새 일정').count() === 1, await popName());
  await pop.getByText('새 일정').click();
  ok('그날의 새 일정을 쓴다', await form.locator('.date-btn').first().getAttribute('data-value') === '2026-12-28');
  await key('Escape');
  const edits = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/calendar/edits/')).map((k) => JSON.parse(mock.files.get(k).data));
  await P.locator('.cal-item', { hasText: '되풀이 회의' }).first().evaluate((e) => e.focus());
  await key('Delete');
  ok('되풀이되는 일정은 어디까지 지울지 묻는다', await popName() === '되풀이되는 일정 지우기');
  await key('Escape');
  await P.locator('.cal-item', { hasText: '현장 확인' }).evaluate((e) => e.focus());
  await key('Alt+d');
  await P.waitForTimeout(600);
  ok('Alt+D로 고른 일정을 지운다', await P.locator('.cal-item', { hasText: '현장 확인' }).count() === 0);
  await synced(P);
  ok('캘린더에 지우라고 적는다', edits().some((x) => x.op === 'del' && x.uid === 'w1'), JSON.stringify(edits()));
  await key('Alt+1');
});

await step('Drive', async () => {
  await key('Alt+0');
  await P.locator('.drive-row', { hasText: '자료' }).locator('.drive-open').click();
  const row = (t) => P.locator('.drive-row', { hasText: t });
  await row('목록.txt').waitFor();
  await row('목록.txt').click({ button: 'right' });
  ok('파일을 우클릭하면 메뉴가 뜬다', await popName() === '목록.txt 메뉴' && await pop.getByText('이름 바꾸기').count() === 1, await popName());
  await key('Escape');
  await row('목록.txt').locator('.drive-open').evaluate((e) => e.focus());
  await key('F2');
  ok('F2로 파일의 이름을 고친다', await P.getByRole('dialog', { name: '이름 바꾸기' }).count() === 1);
  await P.keyboard.type('새목록');
  await key('Enter');
  await row('새목록.txt').waitFor();
  await row('표.txt').locator('.drive-open').evaluate((e) => e.focus());
  await key('Delete');
  await P.waitForTimeout(600);
  ok('Delete로 묻고 지운다', await row('표.txt').count() === 0 && !mock.files.has('/자료/표.txt'));
  await key('Alt+1');
});

await step('넣기', async () => {
  await key('Alt+n');
  await P.locator('.ProseMirror-focused').waitFor();
  await key('Alt+Shift+T');
  ok('Alt+Shift+T로 표의 크기를 고른다', await popName() === '표' && await pop.getByText('3행 3열 표 넣기').count() === 1, await popName());
  await key('ArrowDown');
  await key('Enter');
  ok('표가 들어간다', await P.locator('.ProseMirror table tr').count() === 3, `${await P.locator('.ProseMirror table tr').count()}`);
  const chosen = P.waitForEvent('filechooser', { timeout: 2000 }).then(() => true, () => false);
  await key('Alt+Shift+G');
  ok('Alt+Shift+G로 사진을 고른다', await chosen);
  await key('Alt+Shift+K');
  ok('Alt+Shift+K로 스케치의 종류를 고른다', await P.locator('.ask-save').count() === 1);
  await key('Escape');
  await key('Escape');
  await synced(P);
});
await finish();
