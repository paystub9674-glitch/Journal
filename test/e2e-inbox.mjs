// Recent, 고정, 읽기 모드, 단축키, 다중 선택, 이전 버전, 프로그램 알림, 캘린더 접기 시험: node test/e2e-inbox.mjs [스크린샷 폴더]
import { devices, LIVE, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('inbox', 8823);
mock.put('/업무위키/00_운영규칙.md', '# 업무위키 운영규칙\n');

const pc = await device({ viewport: { width: 1280, height: 820 }, init: `window.__popups = []; window.Notification = class { static permission = 'granted'; static requestPermission = async () => 'granted'; constructor(title, o) { window.__popups.push([title, o.body]); } close() {} };` });
const P = pc.page;
await P.clock.install({ time: new Date('2026-12-24T10:00:00+09:00') });
await P.reload();
const side = (t) => P.locator('.side-item, .side-head', { hasText: t }).first();
const link = async (t) => { await side(t).locator('.side-link').click(); await P.waitForTimeout(150); };
const card = (t) => P.locator('article', { hasText: t }).first();
const editor = P.locator('.editor');
const write = async (title, body) => {
  await P.getByRole('button', { name: '새 메모' }).first().click();
  await P.locator('.ProseMirror-focused').waitFor();
  await P.getByLabel('제목', { exact: true }).fill(title);
  await P.locator('.ProseMirror').click();
  await P.keyboard.type(body);
  await P.waitForTimeout(450);
};
const close = async () => { await P.locator('.editor-top').getByRole('button', { name: '닫기' }).first().click(); await P.waitForTimeout(150); };
const titles = async () => (await P.locator('article').evaluateAll((l) => l.map((a) => a.getAttribute('aria-label')))).map((t) => t.trim());
const heads = async () => (await P.locator('.notes h2').allInnerTexts()).map((t) => t.trim());
const picked = async () => (await P.locator('article.picked').evaluateAll((l) => l.map((a) => a.getAttribute('aria-label')))).sort().join();
const key = async (k) => { await P.keyboard.press(k); await P.waitForTimeout(250); };
const notes = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => mock.json(k));
const note = (t) => notes().find((n) => n.title === t);

await step('준비', async () => {
  await connect(P);
  await P.getByRole('button', { name: 'Notes에 새 폴더' }).click();
  await P.getByLabel('폴더 이름').fill('공사');
  await key('Enter');
  for (const [i, t] of ['하나', '둘', '셋', '넷', '다섯', '여섯'].entries()) {
    await write(t, `본문 ${i + 1}`);
    await close();
    await P.clock.fastForward(1000);
  }
});

await step('글꼴', async () => {
  const font = (l) => l.first().evaluate((e) => getComputedStyle(e).fontFamily.split(',')[0].replace(/["']/g, ''));
  await card('하나').click();
  const ui = [side('Inbox'), P.locator('.search input'), P.locator('.bar-title h1'), editor.locator('.place')];
  const body = [card('둘').locator('h3'), card('둘').locator('.card-body'), editor.getByLabel('제목', { exact: true }), editor.locator('.ProseMirror')];
  const [a, b] = [await Promise.all(ui.map(font)), await Promise.all(body.map(font))];
  ok('제목과 본문을 뺀 화면은 나눔스퀘어라운드다', a.every((x) => x === 'NanumSquareRound'), a.join());
  ok('노트의 제목과 본문도 나눔스퀘어라운드다', b.every((x) => x === 'NanumSquareRound'), b.join());
  ok('글꼴 파일이 실제로 쓰인다', await P.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.family.includes('NanumSquareRound') && f.status === 'loaded').length; }) === 2);
  await close();
});

await step('Recent', async () => {
  const t = (await P.locator('.side-scroll').innerText()).split('\n').map((x) => x.trim()).filter(Boolean);
  ok('Reminders, Favourite 다음에 있다', t[t.indexOf('Reminders') + 1] === 'Favourite' && t[t.indexOf('Favourite') + 1] === 'Recent', t.slice(0, 8).join());
  await P.clock.fastForward(26 * 3600_000);
  await card('둘').click();
  await P.locator('.ProseMirror').click();
  await P.keyboard.type(' 고침');
  await P.waitForTimeout(450);
  await close();
  await link('Recent');
  ok('마지막에 고친 노트가 맨 위에 오고, 고친 날로 나뉜다', (await titles())[0] === '둘' && (await heads()).join() === '오늘,어제', `${await titles()} / ${await heads()}`);
  ok('폴더나 Archive에 있는 노트도 나온다', (await titles()).length === 6);
  await pc.shot('100-recent');
  await link('Inbox');
});

await step('고정', async () => {
  await card('셋').click();
  await editor.locator('.place').click();
  await P.locator('.popover').getByRole('button', { name: '공사', exact: true }).click();
  await close();
  await link('공사');
  ok('폴더로 옮겼다', (await titles()).join() === '셋');
  await card('셋').click();
  await editor.getByRole('button', { name: '상단 고정' }).click();
  await P.getByText('Inbox 맨 위에 고정했습니다').waitFor();
  await close();
  ok('고정하면 폴더에서 나온다', await P.locator('article').count() === 0);
  await link('Inbox');
  ok('Inbox 맨 위에 고정된다', (await titles())[0] === '셋' && (await heads())[0] === '고정됨');
  await card('셋').click();
  const b = editor.getByRole('button', { name: '보관', exact: true });
  ok('보관 버튼이 돌아갈 폴더를 알려 준다', (await b.getAttribute('title')).includes('‘공사’ 폴더로'), await b.getAttribute('title'));
  await b.click();
  await P.waitForTimeout(200);
  ok('보관하면 Inbox에서 사라진다', !(await titles()).includes('셋'));
  await link('공사');
  ok('원래 폴더로 돌아가고 고정은 풀린다', (await titles()).join() === '셋' && await P.locator('.pin-mark').count() === 0);
  await link('Inbox');
});

await step('읽기 모드', async () => {
  await card('하나').click();
  const names = await P.locator('.editor-top button').evaluateAll((l) => l.map((x) => x.getAttribute('aria-label')));
  ok('보관 버튼 왼쪽에 있다', names[names.indexOf('보관') - 1] === '읽기 모드', names.join());
  await P.locator('.ProseMirror').click();
  await P.keyboard.type(' 마지막 줄');
  await editor.getByRole('button', { name: '읽기 모드', exact: true }).click();
  await P.locator('.ProseMirror[contenteditable=false]').waitFor();
  ok('적던 글을 저장하고 고칠 수 없게 된다', await editor.getByLabel('제목', { exact: true }).getAttribute('readonly') !== null && await P.locator('.toolbar').count() === 0 && (await P.locator('.ProseMirror').innerText()).includes('마지막 줄'));
  await P.locator('.ProseMirror').click();
  await P.keyboard.type('들어가면 안 됨');
  await pc.shot('101-read');
  await close();
  await synced(P);
  ok('다른 기기에도 읽기 모드로 간다', note('하나').readOnly === true && note('하나').text.endsWith('마지막 줄'), JSON.stringify(note('하나')?.text));
  await card('하나').click();
  ok('다시 열어도 읽기 모드다', await P.locator('.ProseMirror[contenteditable=false]').count() === 1);
  await editor.getByRole('button', { name: '읽기 모드 끄기' }).click();
  await P.locator('.ProseMirror[contenteditable=true]').waitFor();
  await P.locator('.ProseMirror').click();
  await key('End');
  await P.keyboard.type(' 다시');
  await P.waitForTimeout(450);
  await close();
  await synced(P);
  ok('끄면 다시 고칠 수 있다', note('하나').text.endsWith('다시') && !note('하나').readOnly);
});

await step('여러 개 고르기', async () => {
  await P.getByRole('button', { name: '목록' }).first().click();
  await P.waitForTimeout(200);
  const order = await titles();
  await card(order[0]).click({ modifiers: ['Control'] });
  await card(order[2]).click({ modifiers: ['Control'] });
  ok('Ctrl을 누르고 하나씩 고른다', await picked() === [order[0], order[2]].sort().join(), await picked());
  await card(order[4]).click({ modifiers: ['Shift'] });
  ok('Shift를 누르면 마지막에 고른 것부터 이어서 고른다', await picked() === [order[0], order[2], order[3], order[4]].sort().join(), await picked());
  await card(order[1]).click({ modifiers: ['Shift'] });
  ok('다시 Shift를 누르고 누르면 범위를 고쳐 잡는다', await picked() === [order[0], order[1], order[2]].sort().join(), await picked());
  await key('Escape');
  ok('Esc로 모두 푼다', await picked() === '');
  const drag = async (from, to, k) => {
    if (k) await P.keyboard.down(k);
    await P.mouse.move(...from);
    await P.mouse.down();
    await P.mouse.move(...to, { steps: 6 });
    await P.waitForTimeout(80);
    await pc.shot('102-marquee');
    await P.mouse.up();
    if (k) await P.keyboard.up(k);
    await P.waitForTimeout(150);
  };
  const box = async (t) => { const b = await card(t).boundingBox(); return { ...b, mid: b.y + b.height / 2 }; };
  const list = await P.locator('.notes').boundingBox();
  const [b1, b3, last] = [await box(order[1]), await box(order[3]), await box(order[4])];
  await drag([list.x + 400, last.y + last.height + 60], [list.x + 200, b3.mid]);
  ok('빈 곳에서 끌면 네모에 걸친 노트를 모두 고른다', await picked() === [order[3], order[4]].sort().join(), await picked());
  await drag([list.x + 300, b1.mid], [list.x + 500, b1.mid + 12], 'Control');
  ok('Ctrl을 누르고 노트 위에서 끌면 더 고른다', await picked() === [order[1], order[3], order[4]].sort().join(), await picked());
  ok('끌고 난 뒤에 노트가 열리지 않는다', await editor.count() === 0);
  await P.mouse.click(list.x + 400, last.y + last.height + 90);
  await P.waitForTimeout(100);
  ok('빈 곳을 누르면 풀린다', await picked() === '');
  await P.getByRole('button', { name: '카드' }).first().click();
});

await step('단축키', async () => {
  await key('Control+n');
  await P.locator('.ProseMirror-focused').waitFor();
  await P.getByLabel('제목', { exact: true }).fill('단축키로 만든 노트');
  await P.waitForTimeout(450);
  await key('Control+f');
  ok('노트를 연 상태의 Ctrl+F는 노트 안에서 찾는다', await P.locator('.find-bar').count() === 1);
  await key('Control+f');
  await key('Control+Shift+F');
  ok('Ctrl+Shift+F는 Search로 간다', await editor.count() === 0 && await P.locator('.search input').evaluate((e) => e === document.activeElement));
  await key('Escape');
  await card('단축키로 만든').click();
  await P.locator('.ProseMirror').click();
  await P.keyboard.type('쓰다가 바로');
  await key('Control+e');
  await synced(P);
  ok('Ctrl+E는 연 노트를 저장하고 보관한다', await editor.count() === 0 && note('단축키로 만든 노트').archived && note('단축키로 만든 노트').text === '쓰다가 바로', JSON.stringify(note('단축키로 만든 노트')));
  await key('Control+e');
  ok('고른 노트가 없으면 안내한다', await P.getByText('노트를 열거나 고른 다음').count() === 1);
  await card('넷').click({ modifiers: ['Control'] });
  await card('다섯').click({ modifiers: ['Control'] });
  await key('Control+d');
  ok('Ctrl+D는 고른 노트를 Deleted로 보낸다', !(await titles()).some((t) => ['넷', '다섯'].includes(t)) && await picked() === '');
  await P.getByRole('button', { name: '되돌리기' }).click();
  await P.waitForTimeout(200);
  ok('되돌릴 수 있다', (await titles()).includes('넷') && (await titles()).includes('다섯'));
  // 한글 자판이 켜져 있으면 글쇠 이름이 달라진다
  await P.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ㅜ', code: 'KeyN', altKey: true, bubbles: true, cancelable: true })));
  await P.locator('.ProseMirror-focused').waitFor();
  await close();
  await P.getByRole('button', { name: 'Setting' }).click();
  await key('Control+n');
  ok('설정이 떠 있으면 움직이지 않는다', await editor.count() === 0 && await P.getByRole('dialog', { name: 'Setting' }).count() === 1);
  await P.getByRole('dialog', { name: 'Setting' }).getByText('단축키', { exact: true }).scrollIntoViewIfNeeded();
  await pc.shot('103-settings-keys');
  await key('Escape');
});

await step('이전 버전', async () => {
  await card('여섯').click();
  await P.locator('.ProseMirror').click();
  await P.keyboard.press('Control+a');
  await P.keyboard.type('완전히 다른 글');
  await P.waitForTimeout(450);
  await editor.getByRole('button', { name: '메뉴', exact: true }).click();
  await P.getByRole('button', { name: '이전 버전' }).click();
  const v = P.getByRole('dialog', { name: '이전 버전' });
  await v.locator('.version-view .ProseMirror').waitFor();
  ok('고치기 전의 내용을 보여 준다', (await v.locator('.version-view .ProseMirror').innerText()).trim() === '본문 6' && await v.locator('.version-title').innerText() === '여섯');
  await pc.shot('104-versions');
  await v.getByRole('button', { name: '이 버전으로 복구' }).click();
  await P.waitForTimeout(400);
  ok('복구하면 편집 중인 화면도 바뀐다', await v.count() === 0 && (await P.locator('.ProseMirror').innerText()).trim() === '본문 6', await P.locator('.ProseMirror').innerText());
  await editor.getByRole('button', { name: '메뉴', exact: true }).click();
  await P.getByRole('button', { name: '이전 버전' }).click();
  await v.locator('.version-view .ProseMirror').waitFor();
  ok('복구하기 전의 내용도 남아 있다', (await v.locator('.version-view .ProseMirror').innerText()).trim() === '완전히 다른 글' && await v.locator('.version-list button').count() === 2, `${await v.locator('.version-list').innerText()}`);
  await key('Escape');
  ok('Esc는 이전 버전 창만 닫는다', await v.count() === 0 && await editor.count() === 1);
  await close();
  await synced(P);
  ok('드롭박스에도 남는다', [...mock.files.keys()].filter((k) => k.startsWith('/journal/history/')).length >= 2);
});

await step('프로그램 알림', async () => {
  await link('Inbox');
  mock.put('/Journal/alerts/a1.json', JSON.stringify({ source: '백업', title: '백업 실패', body: 'Traceback:\n  디스크가 가득 참', time: '2026-12-25T03:00:00Z' }));
  await P.clock.fastForward(60_000);
  await card('[백업] 백업 실패').waitFor();
  ok('누르지 않아도 1분 안에 Inbox 맨 위에 고정되어 나타난다', (await titles())[0] === '[백업] 백업 실패' && (await heads())[0] === '고정됨');
  ok('알림창과 화면 안내가 뜬다', (await P.evaluate(() => window.__popups)).some(([t, b]) => t === '[백업] 백업 실패' && b.includes('가득')) && await P.getByText('프로그램 알림: [백업] 백업 실패').count() === 1);
  mock.put('/Journal/alerts/a2.json', JSON.stringify({ source: '백업', title: '백업 실패', body: '네트워크 끊김', time: '2026-12-25T04:00:00Z' }));
  await synced(P);
  ok('같은 알림은 노트 하나에 모인다', (await titles()).filter((t) => t.includes('백업')).length === 1 && (await card('[백업]').innerText()).includes('2번째'), await card('[백업]').innerText());
  await pc.shot('105-alert');
  await card('[백업]').click();
  await pc.shot('106-alert-note');
  await key('Control+e');
  mock.put('/Journal/alerts/a3.json', JSON.stringify({ source: '백업', title: '백업 실패', body: '또 실패' }));
  await synced(P);
  ok('보관한 뒤에 온 알림은 새 노트다', notes().filter((n) => n.title === '[백업] 백업 실패').length === 2 && (await titles())[0].includes('백업'));
  await P.getByRole('button', { name: 'Setting' }).click();
  const s = P.getByRole('dialog', { name: 'Setting' });
  await s.getByText('PC에서 보내는 방법').click();
  await s.getByRole('button', { name: '시험 알림 보내기' }).scrollIntoViewIfNeeded();
  await pc.shot('107-alert-settings');
  await s.getByRole('button', { name: '시험 알림 보내기' }).click();
  await P.getByText('시험 알림이 왔는지').waitFor();
  await s.getByRole('button', { name: '앱 키 복사' }).click();
  await P.waitForTimeout(100);
  ok('앱 키를 복사한다', await P.evaluate(() => navigator.clipboard.readText()) === 'testkey' || (LIVE && /^[a-z0-9]{15}$/.test(await P.evaluate(() => navigator.clipboard.readText()))));
  const zip = await P.request.get(new URL('journal-alert.zip', P.url()).href);
  ok('보내는 스크립트를 내려받을 수 있다', zip.ok() && (await zip.body()).subarray(0, 2).toString() === 'PK');
  await key('Escape');
  ok('시험 알림이 Inbox에 고정된다', (await titles()).includes('[시험] 알림 시험'));
});

await step('캘린더 접기', async () => {
  await P.setViewportSize({ width: 1180, height: 800 });
  await link('Calendar');
  const order = await P.locator('.topbar > button, .topbar > .icon').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label')));
  const fold = await P.getByRole('button', { name: '이날 할 일 접기' }).boundingBox();
  ok('달 이름이 있는 줄의 맨 오른쪽에 있다', order.join() === '메뉴' && fold.x + fold.width > 1150 && fold.y < 60, `${order} ${JSON.stringify(fold)}`);
  const w = async () => (await P.locator('.cal-grid').boundingBox()).width;
  const before = await w();
  await P.getByRole('button', { name: '이날 할 일 접기' }).click();
  await P.waitForTimeout(200);
  ok('접으면 달력이 넓어진다', await P.locator('.cal-side').count() === 0 && await w() > before + 200, `${before} ${await w()}`);
  await pc.shot('108-cal-fold');
  await P.reload();
  await link('Calendar');
  ok('다시 열어도 접혀 있다', await P.locator('.cal-side').count() === 0);
  // 태블릿을 세웠을 때
  await P.setViewportSize({ width: 820, height: 1180 });
  await P.waitForTimeout(200);
  const g = await P.locator('.cal-grid').boundingBox();
  ok('세운 태블릿에서도 달력이 화면을 채운다', g.y + g.height > 1100 && g.y + g.height <= 1180, JSON.stringify(g));
  await pc.shot('109-cal-fold-tall');
  await P.getByRole('button', { name: '이날 할 일 펼치기' }).click();
  ok('다시 펼친다', await P.locator('.cal-side').count() === 1);
});

await step('휴대폰', async () => {
  const m = await device({ ...devices['Galaxy S9+'], viewport: { width: 393, height: 800 } });
  const M = m.page;
  await connect(M);
  await synced(M);
  await m.shot('110-phone-inbox');
  await M.locator('article', { hasText: '여섯' }).click();
  const r = await M.locator('.editor-top').evaluate((e) => [e.scrollWidth, e.clientWidth, ...[...e.querySelectorAll('button')].map((b) => b.getBoundingClientRect()).map((b) => Math.round(b.right))]);
  ok('위쪽 버튼이 모두 화면 안에 있다', r[0] <= r[1] && r.slice(2).every((x) => x <= 393), r.join());
  await m.shot('111-phone-note');
  await M.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  await M.getByRole('button', { name: '이전 버전' }).click();
  await M.locator('.version-list button').first().click();
  await M.locator('.version-view .ProseMirror').waitFor();
  await m.shot('112-phone-version');
  ok('다른 기기가 남긴 버전도 받아 본다', (await M.locator('.version-view .ProseMirror').innerText()).trim().length > 0);
  await M.getByRole('button', { name: '목록으로' }).click();
  ok('목록으로 돌아간다', await M.locator('.version-list button').count() >= 2 && await M.locator('.version-view').count() === 0);
});
await finish();
