// 메뉴 순서, 하위 폴더, 실시간 저장, 일기, 가계부, Claude에게 묻기와 시키기 시험: node test/e2e-diary.mjs [스크린샷 폴더]
import { seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('diary', 8951);

const F = (id, name, parentId) => ({ id, name, parentId, order: 0, updatedAt: 1 });
mock.put('/Journal/meta.json', JSON.stringify({ folders: [F('notes', 'Notes', null), F('site', '현장', 'notes'), F('s2', '나동', 'site'), F('s10', '가동 10층', 'site'), F('s9', '가동 9층', 'site'), F('deep', '깊은 곳', 's2')], tags: [] }));
const pay = (id, date, time, kind, amount, shop, extra = {}, memo = '') => ({ id, title: `${shop} ${amount.toLocaleString()}원`, body: memo, at: `${date}T${time}:00+09:00`, archived: true, archivedAt: 1, ledger: { date, time, kind, amount, shop, ...extra } });
const month = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 7);
const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
seed(mock, [
  { id: 'n-old', title: '현장 메모', body: '바닥 먹매김', folderId: 'site', at: '2026-12-01T10:00:00+09:00' },
  { id: 'n-deep', title: '깊은 메모', body: '속에 있는 것', folderId: 'deep', at: '2026-12-02T10:00:00+09:00' },
  { id: 'n-lock', title: '통장 비밀번호', body: '', locked: true, enc: { iv: 'x', data: 'y' }, at: '2026-12-03T10:00:00+09:00' },
  { id: 'n-edit', title: '회의 준비', body: '참석자 확인\n자료 만들기', at: '2026-12-04T10:00:00+09:00' },
  { id: 'n-tag', title: '태그 없는 것', body: '타일 견적', at: '2026-12-05T10:00:00+09:00' },
  { id: 'n-trash', title: '필요 없는 것', body: '지워도 되는 글', at: '2026-12-06T10:00:00+09:00' },
  pay('p1', `${month}-01`, '12:10', 'out', 12500, '김밥집', { method: '국민카드' }),
  pay('p2', `${month}-01`, '18:40', 'out', 48000, '이마트', { method: '국민카드' }),
  pay('p3', `${month}-02`, '09:00', 'in', 3000000, '급여', { category: '급여' }),
  pay('p4', `${month}-02`, '09:30', 'out', 300000, '내 적금', { category: '내 계좌 이동' }),
  pay('p5', `${month}-02`, '20:10', 'cancel', 8000, '이마트', { method: '국민카드' })
]);

const pc = await device({ viewport: { width: 1360, height: 860 } });
const P = pc.page;
const folder = (n) => P.locator('.side .side-link:not([data-id])', { hasText: n }).first();
const side = (n) => P.locator('.side').getByRole('button', { name: n, exact: true });
const note = (id) => JSON.parse(mock.text(`/journal/notes/${id}.json`));
const all = () => [...mock.files].filter(([k]) => k.startsWith('/journal/notes/')).map(([, f]) => JSON.parse(f.data.toString()));
const editor = P.locator('.editor .ProseMirror');
await connect(P);

await step('메뉴', async () => {
  const t = (await P.locator('.side-scroll').innerText()).split('\n').map((x) => x.trim()).filter(Boolean);
  const want = ['Inbox', 'Reminders', 'Recent', 'Calendar', 'Proposal', 'To do', 'Notes', 'Tag', 'Diary', 'Wiki', 'Archive', 'Deleted', 'Setting'];
  ok('메뉴가 정한 순서대로 놓인다', t.filter((x) => want.includes(x)).join() === want.join(), t.join());
  ok('색상 메뉴가 없다', !t.includes('색상') && await P.locator('.side [data-color]').count() === 0);
  ok('Diary 아래에 일기와 가계부가 있다', t[t.indexOf('Diary') + 1] === '일기' && t[t.indexOf('Diary') + 2] === '가계부');
});

await step('하위 폴더', async () => {
  await folder('현장').click();
  const rows = P.locator('.folder-row');
  await rows.first().waitFor();
  ok('하위 폴더를 이름 차례로 보여 준다', (await rows.allInnerTexts()).map((x) => x.split('\n')[0]).join() === '가동 9층,가동 10층,나동', (await rows.allInnerTexts()).join());
  const top = await rows.last().boundingBox();
  const card = await P.locator('article', { hasText: '현장 메모' }).boundingBox();
  ok('폴더가 메모보다 위에 있다', top.y + top.height <= card.y);
  ok('더 깊은 폴더의 메모는 세지 않는다', await rows.last().locator('.count').count() === 0);
  ok('다른 폴더의 메모에는 폴더를 적는다', (await P.locator('article', { hasText: '깊은 메모' }).innerText()).includes('깊은 곳') && !(await P.locator('article', { hasText: '현장 메모' }).innerText()).includes('현장\n'));
  await pc.shot('300-folders');
  await rows.filter({ hasText: '나동' }).click();
  ok('누르면 그 폴더로 들어간다', (await P.locator('.bar-title h1').innerText()).includes('나동') && await P.locator('.folder-row').count() === 1);
  await P.locator('.folder-row').click();
  await P.locator('article', { hasText: '깊은 메모' }).waitFor();
  ok('하위 폴더가 없으면 폴더 줄이 없다', await P.locator('.folder-row').count() === 0);
  // 메모를 끌어다 폴더 줄에 놓는다
  await folder('현장').click();
  const a = await P.locator('article', { hasText: '현장 메모' }).boundingBox();
  const b = await P.locator('.folder-row', { hasText: '가동 9층' }).boundingBox();
  await P.mouse.move(a.x + 60, a.y + 14);
  await P.mouse.down();
  await P.mouse.move(a.x + 90, a.y - 10, { steps: 4 });
  await P.mouse.move(b.x + 80, b.y + b.height / 2, { steps: 8 });
  await P.mouse.up();
  await synced(P);
  ok('메모를 폴더 줄에 끌어다 놓으면 옮긴다', note('n-old').folderId === 's9', note('n-old').folderId);
});

/** 화면을 정리할 틈 없이 닫는다 */
const kill = async (page) => { await page.close({ runBeforeUnload: false }); };
await step('실시간 저장', async () => {
  const d = await device({ viewport: { width: 1100, height: 800 } });
  for (const [what, act, want] of [
    ['새 메모에 글자를 치자마자 닫는다', async (q) => { await q.keyboard.press('Alt+n'); await q.locator('.editor .ProseMirror').click(); await q.keyboard.type('바로 꺼도 남는 글'); }, '바로 꺼도 남는 글'],
    ['있던 메모를 고치자마자 닫는다', async (q) => { await q.locator('article', { hasText: '바로 꺼도' }).click(); await q.locator('.editor .ProseMirror').click(); await q.keyboard.press('End'); await q.keyboard.type(' 덧붙임'); }, '바로 꺼도 남는 글 덧붙임'],
    ['제목을 치자마자 닫는다', async (q) => { await q.locator('article', { hasText: '바로 꺼도' }).click(); await q.getByLabel('제목', { exact: true }).pressSequentially('급한 제목'); }, '급한 제목']
  ]) {
    const q = await d.ctx.newPage();
    await q.goto(d.page.url());
    await q.locator('.side').waitFor();
    await act(q);
    await kill(q);
    const r = await d.ctx.newPage();
    await r.goto(d.page.url());
    await r.locator('.side').waitFor();
    const found = await r.locator('article', { hasText: want }).waitFor({ timeout: 6000 }).then(() => true, () => false);
    ok(what, found, (await r.locator('article').allInnerTexts()).join(' / '));
    await kill(r);
  }
  // 한글을 조합하는 중에 닫아도 화면에 보이던 글자는 남는다
  const q = await d.ctx.newPage();
  await q.goto(d.page.url());
  await q.locator('.side').waitFor();
  await q.keyboard.press('Alt+n');
  await q.locator('.editor .ProseMirror').click();
  const cdp = await d.ctx.newCDPSession(q);
  await cdp.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '한' });
  await cdp.send('Input.imeSetComposition', { text: '그', selectionStart: 1, selectionEnd: 1 });
  await q.waitForTimeout(30);
  await kill(q);
  const r = await d.ctx.newPage();
  await r.goto(d.page.url());
  const got = await r.locator('article', { hasText: '한그' }).waitFor({ timeout: 6000 }).then(() => true, () => false);
  ok('한글을 조합하다가 닫아도 남는다', got, (await r.locator('article').allInnerTexts()).join(' / '));
  await d.ctx.close();
});
await step('드롭박스에도 곧 올라간다', async () => {
  const q = await pc.ctx.newPage();
  await q.goto(P.url());
  await q.locator('.side').waitFor();
  await q.waitForTimeout(500);
  await q.keyboard.press('Alt+n');
  await q.locator('.editor .ProseMirror').click();
  await q.keyboard.type('쓰자마자 닫은 메모');
  await q.waitForTimeout(500);
  // 화면 파일을 보관하는 일꾼(sw.js)이 바빠도 드롭박스로 보내는 것은 그 일꾼을 거치지 않고 나가야 한다
  const workers = pc.ctx.serviceWorkers();
  for (const w of workers) await w.evaluate(() => { const U = self.URL; self.URL = function (...a) { for (const t = Date.now(); Date.now() - t < 100;); return new U(...a); }; self.fast = () => { self.URL = U; }; });
  await kill(q);
  await P.waitForTimeout(700);
  for (const w of workers) await w.evaluate(() => self.fast());
  ok('창을 닫으면 기다리지 않고 드롭박스로 보낸다', all().some((n) => n.text.includes('쓰자마자 닫은')), all().map((n) => n.title).join());
});

await step('일기', async () => {
  await side('일기').click();
  await P.getByRole('button', { name: /오늘 일기 쓰기/ }).click();
  await editor.click();
  await P.keyboard.type('눈이 왔다. 내일까지 신발을 말린다.');
  await P.keyboard.press('Escape');
  await P.locator('.diary-list article').waitFor();
  await synced(P);
  const mine = all().filter((n) => n.diary);
  ok('오늘 날짜의 일기가 하나 생긴다', mine.length === 1 && mine[0].diary === today && mine[0].id === `diary-${today}`, JSON.stringify(mine.map((n) => [n.id, n.diary])));
  ok('달력에 쓴 날이 표시된다', await P.locator('.mini-grid .mark').count() === 1);
  await P.getByRole('button', { name: /오늘 일기 이어 쓰기/ }).click();
  ok('다시 누르면 같은 일기가 열린다', (await editor.innerText()).includes('눈이 왔다'));
  ok('편집 화면에 Diary로 나온다', (await P.locator('.editor .place').innerText()).replace(/\s+/g, ' ').includes('Diary / 일기'));
  await pc.shot('301-diary');
  await P.keyboard.press('Escape');
  await folder('Inbox').click();
  await P.waitForTimeout(200);
  ok('일기는 Inbox에 섞이지 않는다', await P.locator('article', { hasText: '눈이 왔다' }).count() === 0);
  await side('Calendar').click();
  await P.locator('.cal-item.diary').waitFor();
  ok('캘린더에 일기가 나온다', (await P.locator('.cal-item.diary').innerText()).includes('눈이 왔다'));
  // 쓰지 않고 닫으면 남지 않는다
  await side('일기').click();
  const days = P.locator('.diary-side .mini-grid button:not([disabled]):not(.other)');
  if (await days.count() > 1) {
    await days.first().click();
    await editor.waitFor();
    await P.keyboard.press('Escape');
    await synced(P);
    ok('빈 일기는 남지 않는다', all().filter((n) => n.diary && !n.trashed).length === 1);
  }
});

await step('가계부', async () => {
  await side('가계부').click();
  await P.locator('.ledger-row').first().waitFor();
  ok('지출은 취소를 빼고, 내 계좌 이동은 넣지 않는다', (await P.locator('.ledger-sum').innerText()).includes('52,500') && (await P.locator('.ledger-sum').innerText()).includes('3,000,000'), await P.locator('.ledger-sum').innerText());
  const by = await P.locator('.ledger-by button').allInnerTexts();
  ok('분류를 짐작해 많이 쓴 것부터 보여 준다', by.length === 2 && by[0].includes('40,000') && by[1].includes('식비'), by.join(' / '));
  await pc.shot('302-ledger');
  await P.getByRole('button', { name: '내역 추가' }).click();
  const f = P.locator('.ledger-form');
  await f.getByLabel('금액').pressSequentially('4500');
  await f.getByLabel('거래처').fill('스타벅스');
  ok('거래처를 보고 분류를 짐작한다', (await f.getByLabel('분류').inputValue()) === '카페·간식', await f.getByLabel('분류').inputValue());
  await f.getByLabel('구매 물품').fill('아메리카노');
  await f.getByLabel('메모').fill('회의 전 커피');
  await pc.shot('303-ledger-form');
  await f.getByRole('button', { name: '저장' }).click();
  await P.locator('.ledger-row', { hasText: '스타벅스' }).waitFor();
  await synced(P);
  const cafe = all().find((n) => n.ledger?.shop === '스타벅스');
  ok('직접 적은 내역은 Archive에 들어간다', cafe?.archived && cafe.ledger.amount === 4500 && cafe.ledger.item === '아메리카노' && cafe.text === '회의 전 커피' && cafe.ledger.date === today, JSON.stringify(cafe?.ledger));
  await P.locator('.ledger-row', { hasText: '김밥집' }).click();
  await f.getByLabel('분류').selectOption('직접 입력…');
  await f.getByLabel('분류 직접 입력').fill('현장 식대');
  await f.getByRole('button', { name: '저장' }).click();
  await P.locator('.ledger-by', { hasText: '현장 식대' }).waitFor();
  await P.locator('.ledger-by button', { hasText: '현장 식대' }).click();
  ok('분류를 누르면 그 내역만 보인다', await P.locator('.ledger-row').count() === 1);
  await P.locator('.ledger-by button', { hasText: '현장 식대' }).click();
  const [down] = await Promise.all([P.waitForEvent('download'), P.getByRole('button', { name: '엑셀용 CSV로 저장' }).click()]);
  const { readFileSync } = await import('node:fs');
  const csv = readFileSync(await down.path(), 'utf8');
  ok('CSV로 저장한다', csv.startsWith('\ufeff') && csv.includes('현장 식대') && csv.trim().split('\n').length === 7, csv);
  await P.locator('.ledger-row', { hasText: '스타벅스' }).click();
  await f.getByRole('button', { name: '메모로 열기' }).click();
  ok('메모로 열면 금액과 분류가 나온다', /4,500/.test(await P.locator('.ledger-bar').innerText()));
  await pc.shot('304-ledger-note');
  await P.getByRole('button', { name: '가계부 내역 고치기' }).click();
  await f.getByLabel('금액').fill('5000');
  await f.getByRole('button', { name: '저장' }).click();
  await P.waitForTimeout(150);
  ok('메모 안에서 고쳐도 글은 그대로다', /5,000/.test(await P.locator('.ledger-bar').innerText()) && (await editor.innerText()).includes('회의 전 커피'));
  await P.keyboard.press('Escape');
  await P.locator('.side-item', { hasText: 'Archive' }).locator('.side-link').click();
  await P.waitForTimeout(200);
  ok('Archive 목록에는 가계부가 섞이지 않는다', await P.locator('article', { hasText: '스타벅스' }).count() === 0);
  await P.keyboard.press('Control+Shift+F');
  await P.keyboard.type('스타벅스');
  await P.locator('article', { hasText: '스타벅스' }).waitFor();
  ok('찾기에서는 가계부 묶음으로 나온다', (await P.locator('.notes h2').allInnerTexts()).some((x) => x.includes('가계부')));
  // 글자를 다 치기 전의 결과가 먼저 보일 수 있다
  ok('찾기 결과 맨 위에 Claude에게 묻기가 있다', await P.locator('.ask-row', { hasText: '스타벅스' }).waitFor().then(() => true, () => false));
  await pc.shot('305-search-ask');
  await P.keyboard.press('Escape');
});

await step('가계부: 물품 적기와 배우기', async () => {
  const made = (id, shop, amount, more = {}) => { const t = Date.now(); mock.put(`/Journal/notes/${id}.json`, JSON.stringify({ id, title: `${shop} ${amount.toLocaleString()}원`, content: { type: 'doc', content: [{ type: 'paragraph' }] }, text: '', color: 'default', pinned: false, archived: true, archivedAt: t, trashed: false, trashedAt: null, folderId: null, tags: [], reminder: null, snoozeAt: null, firedAt: null, locked: false, enc: null, attachments: [], createdAt: t, editedAt: t, updatedAt: t, heard: { app: '신한카드', at: t }, ledger: { date: today, time: '23:50', kind: 'out', amount, shop, method: '신한카드' }, ...more })); };
  made('pay-a', '우아한형제들', 18000);
  made('pay-b', '스타벅스', 5000);
  await synced(P);
  await side('가계부').click();
  const row = (t) => P.locator('.ledger-row', { hasText: t });
  await row('우아한형제들').waitFor();
  ok('같은 거래처, 같은 금액이면 물품을 저절로 채운다', /스타벅스 아메리카노\s*자동/.test(await row('23:50').filter({ hasText: '스타벅스' }).innerText()), await row('스타벅스').allInnerTexts().then((x) => x.join(' / ')));
  ok('돈을 옮긴 내역에는 물품을 묻지 않는다', !(await row('내 적금').innerText()).includes('물품 적기'));
  ok('모르는 것은 적으라고 알린다', (await row('우아한형제들').innerText()).includes('물품 적기'));
  await row('우아한형제들').click();
  const f = P.locator('.ledger-form');
  ok('물품 칸에 커서가 들어간다', await f.getByLabel('구매 물품').evaluate((e) => e === document.activeElement));
  await f.getByLabel('거래처').fill('배달의민족');
  await f.getByLabel('구매 물품').fill('김치찌개');
  await pc.shot('314-item-form');
  await f.getByRole('button', { name: '저장' }).click();
  await synced(P);
  const a = all().find((n) => n.id === 'pay-a');
  ok('고친 거래처 이름과 원래 이름을 함께 적는다', a.ledger.shop === '배달의민족' && a.ledger.read === '우아한형제들' && a.title === '배달의민족 18,000원', JSON.stringify([a.title, a.ledger]));
  made('pay-c', '(주)우아한형제들', 18000);
  made('pay-d', '우아한형제들', 27000);
  made('pay-e', '처음 간 곳', 900);
  await synced(P);
  await P.waitForFunction(() => [...document.querySelectorAll('.ledger-row')].filter((r) => r.textContent.includes('배달의민족')).length === 3);
  ok('다음부터 고친 이름으로 바꾸고 물품도 채운다', (await row('18,000').allInnerTexts()).every((t) => t.includes('배달의민족') && t.includes('김치찌개')) && (await row('27,000').innerText()).includes('물품 적기'));
  const before = await P.locator('.ledger-row').count();
  await P.getByRole('button', { name: /물품이 빈 결제 \d+건 이어서 적기/ }).click();
  const todo = await P.locator('.item-row').count();
  ok('물품이 빈 결제만 모아 보여 준다', todo < before && todo === await P.locator('.ledger-row').count(), `${todo} / ${before}`);
  await pc.shot('315-item-todo');
  const pick = P.locator('.ledger-row', { hasText: '27,000' }).locator('xpath=following-sibling::form[1]');
  await pick.getByRole('button', { name: '김치찌개' }).click();
  await P.waitForFunction((n) => document.querySelectorAll('.item-row').length === n - 1, todo);
  const first = P.locator('.item-row input').first();
  await first.fill('볼펜');
  await first.press('Enter');
  await P.waitForFunction((n) => document.querySelectorAll('.item-row').length === n - 2, todo);
  ok('적고 Enter를 누르면 다음 칸으로 간다', await P.evaluate(() => document.querySelectorAll('.item-row').length === 0 || document.activeElement?.matches('.item-row input')));
  while (await P.locator('.item-row').count()) { const n = await P.locator('.item-row').count(); await P.locator('.item-row').first().getByRole('button', { name: '비워 두기' }).click(); await P.waitForFunction((k) => document.querySelectorAll('.item-row').length !== k, n); }
  ok('모두 적으면 전체 목록으로 돌아온다', await P.locator('.ledger-row').count() === before);
  await synced(P);
  ok('눌러 고른 물품을 적는다', all().find((n) => n.id === 'pay-d').ledger.item === '김치찌개' && all().some((n) => n.ledger?.item === '볼펜'));
  await P.keyboard.press('Control+Shift+F');
  await P.keyboard.type('김치찌개');
  await P.locator('article').first().waitFor();
  await P.waitForTimeout(200);
  ok('물품으로도 찾는다', await P.locator('article').count() === 3, String(await P.locator('article').count()));
  await P.keyboard.press('Escape');
});

await step('Claude에게 묻기', async () => {
  await synced(P);
  await P.waitForTimeout(400);
  await P.evaluate(() => {
    window.links = [];
    document.addEventListener('click', (e) => { const a = e.target.closest?.('a[href^="claude:"]'); if (a) { e.preventDefault(); window.links.push(a.href); } }, true);
    window.open = (u) => { window.links.push(u); return null; };
  });
  await P.keyboard.press('Alt+c');
  await P.locator('.finder.ask').waitFor();
  await pc.shot('306-ask');
  await P.keyboard.type('이번 달 식비가 얼마야?');
  await P.waitForTimeout(100);
  ok('묻는 동안에는 메모를 거르지 않는다', await P.locator('.ask-row').count() === 0);
  await P.keyboard.press('Enter');
  await P.waitForTimeout(200);
  const [url] = await P.evaluate(() => window.links);
  const text = url && new URL(url).searchParams.get('q');
  ok('Claude 앱에 질문을 넣어 연다', url?.startsWith('claude://claude.ai/new?q=') && text.includes('이번 달 식비가 얼마야?') && text.includes('/Journal/claude'), text ?? url);
  ok('질문을 복사해 둔다', (await P.evaluate(() => navigator.clipboard.readText())).includes('이번 달 식비가 얼마야?'));
  await P.getByRole('button', { name: '안 열리면 웹으로' }).click();
  ok('앱이 안 열리면 웹으로 연다', (await P.evaluate(() => window.links.at(-1))).startsWith('https://claude.ai/new?q='));
  await synced(P);
  await P.waitForTimeout(800);
  const files = [...mock.files.keys()].filter((k) => k.startsWith('/journal/claude/'));
  const body = files.map((k) => mock.text(k)).join('\n');
  ok('Claude가 읽을 자료를 드롭박스에 둔다', files.some((k) => k.endsWith('목록.md')) && files.some((k) => k.includes('/가계부/')) && body.includes('참석자 확인') && body.includes('현장 식대') && body.includes('눈이 왔다'), files.join());
  ok('잠겨진 메모는 제목도 넣지 않는다', !body.includes('통장 비밀번호') && !body.includes('n-lock'));
});

await step('Claude에게 시키기', async () => {
  const J = [
    { 일: '새 노트', 제목: 'Claude가 만든 메모', 본문: '## 할 일\n- [ ] 첫째\n- [x] 둘째', 태그: ['정리'] },
    { 일: '태그', 노트: 'n-tag', 더하기: ['타일'] },
    { 일: '고치기', 노트: 'n-edit', 제목: '회의 준비 (정리)', 본문: '참석자 확인\n\n**자료** 만들기', 까닭: '맞춤법을 고쳤습니다' },
    { 일: '지우기', 노트: ['n-trash'] },
    { 일: '고치기', 노트: 'n-lock', 본문: '훔쳐보기' }
  ];
  mock.put('/Journal/claude/지시/2026-12-24 정리.md', `# 시킨 일\n\n\`\`\`json\n${JSON.stringify({ 지시: J }, null, 1)}\n\`\`\`\n`);
  await synced(P);
  await P.waitForTimeout(800);
  await synced(P);
  const made = all().find((n) => n.title === 'Claude가 만든 메모');
  ok('새 메모는 바로 만든다', made?.content.content.some((b) => b.type === 'taskList') && made.tags.length === 1, JSON.stringify(made?.content));
  ok('태그는 바로 붙인다', note('n-tag').tags.length === 1);
  ok('본문은 확인하기 전에 바뀌지 않는다', note('n-edit').title === '회의 준비' && note('n-edit').text === '참석자 확인\n자료 만들기' && !note('n-trash').trashed);
  ok('잠겨진 메모에는 손대지 못한다', note('n-lock').enc.data === 'y' && !note('n-lock').asked?.length);
  ok('못 한 일을 Inbox에 알린다', all().some((n) => n.alert && n.alert.source === 'Claude' && n.pinned));
  ok('지시 파일은 처리한 뒤 지운다', ![...mock.files.keys()].some((k) => k.includes('/지시/')));
  await folder('Proposal').click();
  const card = P.locator('.suggestion.asked', { hasText: '맞춤법' });
  await card.waitFor();
  ok('바꾸기 전과 뒤를 나란히 보여 준다', (await card.locator('.compare').innerText()).includes('참석자 확인') && (await card.locator('.compare').innerText()).includes('회의 준비 (정리)'));
  await pc.shot('307-asked');
  await card.getByRole('button', { name: '바꾸기' }).click();
  await synced(P);
  ok('확인하면 바뀐다', note('n-edit').title === '회의 준비 (정리)' && note('n-edit').text.includes('자료 만들기') && JSON.stringify(note('n-edit').content).includes('bold') && !note('n-edit').asked?.length, JSON.stringify(note('n-edit').content));
  await P.locator('.suggestion.asked[data-id="n-trash"]').getByRole('button', { name: '그대로 두기' }).click();
  await P.locator('.suggestion.asked[data-id="n-tag"]').getByRole('button', { name: '되돌리기' }).click();
  await synced(P);
  ok('거절하면 그대로 있다', !note('n-trash').trashed && !note('n-trash').asked?.length);
  ok('되돌리면 태그가 빠진다', note('n-tag').tags.length === 0);
});

await step('어두운 화면과 터미널', async () => {
  const theme = async (t) => { await P.keyboard.press('Control+,'); await P.getByRole('button', { name: t, exact: true }).click(); await P.keyboard.press('Control+,'); await P.waitForTimeout(150); };
  await theme('어둡게');
  await P.keyboard.press('Alt+7');
  await P.locator('.ledger-row').first().waitFor();
  await pc.shot('308-ledger-dark');
  await theme('터미널');
  await pc.shot('309-ledger-term');
  await P.keyboard.press('Alt+6');
  await pc.shot('310-diary-term');
  await folder('현장').click();
  await P.locator('.folder-row').first().waitFor();
  await pc.shot('311-folders-term');
  await P.keyboard.press('Alt+c');
  await pc.shot('312-ask-term');
  await P.keyboard.press('Escape');
  await P.keyboard.press('Alt+5');
  await pc.shot('313-asked-term');
  await theme('밝게');
});

const ph = await device({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
await step('좁은 화면', async () => {
  const Q = ph.page;
  await connect(Q);
  await Q.waitForTimeout(600);
  const open = async (n) => { await Q.getByRole('button', { name: '메뉴', exact: true }).first().click(); await Q.locator('.side').getByRole('button', { name: n, exact: true }).click(); await Q.waitForTimeout(350); };
  await open('가계부');
  await ph.shot('320-ledger-phone');
  const wide = await Q.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  ok('가계부가 휴대폰 폭을 넘지 않는다', !wide);
  await Q.getByRole('button', { name: '내역 추가' }).click();
  const b = await Q.locator('.popover').boundingBox();
  ok('내역 창이 휴대폰 화면 안에 들어온다', b.x >= 0 && b.x + b.width <= 390 && b.y >= 0 && b.y + b.height <= 844, JSON.stringify(b));
  await ph.shot('321-form-phone');
  await Q.keyboard.press('Escape');
  await open('일기');
  await ph.shot('322-diary-phone');
  ok('일기가 휴대폰 폭을 넘지 않는다', !(await Q.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
});

await finish();
