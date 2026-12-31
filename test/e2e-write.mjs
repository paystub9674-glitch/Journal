// 메모 하나를 다루는 것: 서식 없는 글로 복사하고 붙여넣기, PDF로 내보내기, 자판이 올라왔을 때, J와 K, 사본의 이름
import { readFileSync } from 'node:fs';
import { devices, fakeAndroid, seed, setting, start } from './e2e-lib.mjs';

const t = await start('write', 9041);
const { mock, ok, step } = t;
const NOW = Date.parse('2026-12-24T10:00:00+09:00');
const ago = (h) => new Date(NOW - h * 3600_000).toISOString();
const p = (text, marks) => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text, ...(marks ? { marks } : {}) }] } : {}) });
const cell = (type, text) => ({ type, attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [p(text)] });
const png = readFileSync('public/icon-192.png');
mock.put('/Journal/files/pic.png', png);
mock.put('/Journal/files/doc.txt', '첨부의 내용');
seed(mock, [
  { id: 'a', title: '자재 목록', at: ago(1), color: 'blue', content: { type: 'doc', content: [
    p('첫 줄'), p('둘째 줄'), p(), p('빈 줄 다음', [{ type: 'bold' }]),
    { type: 'bulletList', content: ['가', '나'].map((x) => ({ type: 'listItem', content: [p(x)] })) },
    { type: 'taskList', content: [['한 일', true], ['할 일', false]].map(([x, checked]) => ({ type: 'taskItem', attrs: { checked }, content: [p(x)] })) },
    { type: 'table', content: [{ type: 'tableRow', content: [cell('tableHeader', '품명'), cell('tableHeader', '수량')] }, { type: 'tableRow', content: [cell('tableCell', '볼트'), cell('tableCell', '12')] }] },
    { type: 'photo', attrs: { attId: 'pic.png', strokesId: null } }, { type: 'fileChip', attrs: { attId: 'doc.txt', name: '견적.txt' } }, p()
  ] }, attachments: [{ id: 'pic.png', name: '사진.png', mime: 'image/png', size: png.length }, { id: 'doc.txt', name: '견적.txt', mime: 'text/plain', size: 16 }] },
  { id: 'b', title: '', body: '제목 없는 메모의 첫 줄', at: ago(2) },
  { id: 'c', title: '셋째', body: '셋째 내용', at: ago(3) }
]);

const d = await t.device({ viewport: { width: 1440, height: 900 } });
const P = d.page;
await P.clock.setSystemTime(NOW);
await t.connect(P);
await t.synced(P);
await P.getByRole('button', { name: '계층형' }).click();
const row = (id) => P.locator(`.list-pane article[data-id="${id}"]`);
const clip = () => P.evaluate(() => navigator.clipboard.readText());
const title = () => P.locator('.title-input').inputValue();

await step('서식 없는 글로 복사하기', async () => {
  await row('a').click();
  await P.locator('.ProseMirror p', { hasText: '첫 줄' }).click();
  await P.keyboard.press('Control+a');
  await P.keyboard.press('Control+c');
  const got = await clip();
  ok('한 줄이 한 줄로, 빈 줄은 하나로 나간다', got.startsWith('첫 줄\n둘째 줄\n\n빈 줄 다음\n가\n나\n한 일\n할 일\n품명\t수량\n볼트\t12'), JSON.stringify(got));
});

await step('서식 없는 글을 붙여넣기', async () => {
  await row('c').click();
  await P.locator('.ProseMirror p', { hasText: '셋째 내용' }).click();
  await P.keyboard.press('End');
  await P.keyboard.press('Enter');
  await P.evaluate(() => navigator.clipboard.writeText('하나\r\n둘\r\n\r\n셋'));
  await P.keyboard.press('Control+v');
  await P.waitForTimeout(200);
  const lines = await P.locator('.ProseMirror > p').evaluateAll((l) => l.map((x) => x.textContent));
  ok('줄 수가 그대로다', lines.slice(0, 5).join('|') === '셋째 내용|하나|둘||셋', JSON.stringify(lines));
  await P.keyboard.press('Control+a');
  await P.keyboard.press('Control+c');
  ok('다시 복사해도 늘어나지 않는다', (await clip()).startsWith('셋째 내용\n하나\n둘\n\n셋'), JSON.stringify(await clip()));
});

await step('말머리와 번호는 손으로만, * 와 -> 는 글자로', async () => {
  await row('c').click();
  const body = P.locator('.ProseMirror');
  await body.click();
  await P.keyboard.press('Control+End');
  const from = await P.locator('.ProseMirror > p').count();
  for (const l of ['- 하나', '1. 둘', '+ 셋', '* 넷', '다음 줄', '3 * 4', '가 -> 나']) { await P.keyboard.press('Enter'); await P.keyboard.type(l); }
  const lines = async () => (await P.locator('.ProseMirror > *').evaluateAll((l) => l.map((x) => `${x.tagName} ${x.textContent}`))).slice(from);
  let l = await lines();
  ok('줄 앞에 - 나 1. 을 쳐도 목록이 되지 않는다', l.slice(0, 3).join('|') === 'P - 하나|P 1. 둘|P + 셋', l.join('|'));
  ok('* 와 띄어쓰기는 • 로 바뀌고, 다음 줄에는 저절로 붙지 않는다', l.slice(3, 5).join('|') === 'P • 넷|P 다음 줄', l.join('|'));
  ok('글 가운데의 * 는 그대로다', l[5] === 'P 3 * 4', l[5]);
  ok('-> 는 → 로 바뀐다', l[6] === 'P 가 → 나', l[6]);
  await P.keyboard.type(' ->');
  await P.keyboard.press('Backspace');
  ok('바로 지우기를 누르면 친 그대로 돌아온다', (await lines())[6] === 'P 가 → 나 ->', (await lines())[6]);
  await P.keyboard.press('Shift+Enter');
  await P.keyboard.type('* 다섯');
  ok('줄만 바꾼 자리에서도 된다', (await lines())[6].endsWith('• 다섯'), (await lines())[6]);
  await P.keyboard.press('Enter');
  await P.keyboard.type('``` ');
  await P.keyboard.type('a->b');
  ok('코드 칸 안에서는 바꾸지 않는다', (await P.locator('.ProseMirror pre').innerText()).trim() === 'a->b', await P.locator('.ProseMirror pre').innerText());
  await P.keyboard.press('Control+End');
  await P.keyboard.press('Enter'); await P.keyboard.press('Enter'); await P.keyboard.press('Enter');
  await P.keyboard.type('목록');
  await P.keyboard.press('Control+Shift+8');
  ok('단축키로는 말머리를 붙인다', await P.locator('.ProseMirror ul:not([data-type]) li', { hasText: '목록' }).count() === 1);
  await P.keyboard.press('Control+Shift+7');
  ok('번호도 단축키로 붙인다', await P.locator('.ProseMirror ol li', { hasText: '목록' }).count() === 1);
});

await step('메모 안에서 옮겨 적으면 서식이 남는다', async () => {
  await row('a').click();
  await P.locator('.ProseMirror p', { hasText: '빈 줄 다음' }).click({ clickCount: 3 });
  await P.keyboard.press('Control+c');
  await row('b').click();
  await P.locator('.ProseMirror p').first().click();
  await P.keyboard.press('End');
  await P.keyboard.press('Enter');
  await P.keyboard.press('Control+v');
  ok('굵은 글씨로 붙는다', await P.locator('.ProseMirror strong', { hasText: '빈 줄 다음' }).count() === 1);
});

await step('PDF로 내보내기', async () => {
  await row('a').click();
  await P.locator('.ProseMirror .photo img').waitFor();
  await P.evaluate(() => { window.print = () => { window.__print = { title: document.title, html: document.querySelector('#print-note')?.innerHTML, on: document.documentElement.classList.contains('printing') }; }; });
  await P.getByRole('button', { name: '메뉴', exact: true }).last().click();
  await P.getByRole('menuitem', { name: 'PDF로 내보내기' }).or(P.getByRole('button', { name: 'PDF로 내보내기' })).click();
  await P.waitForFunction(() => window.__print);
  const x = await P.evaluate(() => window.__print);
  ok('저장할 때의 이름이 메모의 제목이다', x.title === '자재 목록' && x.on, x.title);
  ok('본문과 표와 사진과 첨부의 이름이 든다', ['<h1>자재 목록</h1>', '둘째 줄', '볼트', '<img', '첨부: 견적.txt', '☑', '☐'].every((s) => x.html.includes(s)), x.html.slice(0, 1500));
  const pdf = await P.pdf({ path: `${process.argv[2] ?? 'test-shots'}/write-note.pdf`, format: 'A4' });
  ok('한 쪽짜리 PDF가 된다', (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length === 1);
  await P.waitForTimeout(1200);
  ok('끝나면 흔적이 남지 않는다', await P.locator('#print-note').count() === 0 && !(await P.evaluate(() => document.documentElement.classList.contains('printing'))) && (await P.title()) !== '자재 목록', await P.title());
});

await step('J와 K', async () => {
  await row('a').click();
  await P.waitForTimeout(200);
  await P.evaluate(() => document.activeElement?.blur());
  await P.keyboard.press('j');
  await P.waitForTimeout(250);
  const first = await title();
  await P.keyboard.press('j');
  await P.waitForTimeout(250);
  const second = await title();
  await P.keyboard.press('k');
  await P.waitForTimeout(250);
  ok('J는 다음 메모, K는 이전 메모를 연다', first === '' && second === '셋째' && (await title()) === '', `${first}|${second}|${await title()}`);
  await P.locator('.title-input').click();
  await P.keyboard.type('jk');
  ok('글을 치는 중에는 글자로 적힌다', (await title()) === 'jk');
  for (let i = 0; i < 2; i++) await P.keyboard.press('Backspace');
});

await step('사본의 이름', async () => {
  const copy = async (id) => {
    await row(id).click();
    await P.waitForTimeout(200);
    await P.getByRole('button', { name: '메뉴', exact: true }).last().click();
    await P.getByRole('menuitem', { name: '사본 만들기' }).or(P.getByRole('button', { name: '사본 만들기' })).click();
    await P.waitForTimeout(400);
  };
  await copy('a');
  await copy('b');
  const names = await P.locator('.list-pane article').evaluateAll((l) => l.map((x) => x.getAttribute('aria-label')));
  ok('‘의 복사본’이 붙는다', names.includes('자재 목록의 복사본') && names.includes('제목 없는 메모의 첫 줄의 복사본'), names.join(' | '));
});

await step('화면 자판이 올라왔을 때', async () => {
  const m = await t.device({ ...devices['Galaxy S9+'] });
  const M = m.page;
  await M.clock.setSystemTime(NOW);
  await t.connect(M);
  await t.synced(M);
  await M.locator('article[data-id="c"]').tap();
  await M.locator('.ProseMirror').tap();
  const h = await M.evaluate(() => innerHeight);
  const bar = async () => (await M.locator('.editor .toolbar').boundingBox());
  const before = await bar();
  // 안드로이드 앱이 자판의 높이를 알려 준 것처럼 한다
  await M.evaluate(() => { window.journalKeys = 300; dispatchEvent(new Event('journal-keys')); });
  await M.waitForTimeout(150);
  const b = await bar();
  ok('서식 줄이 자판 바로 위에 보인다', b && b.y + b.height <= h - 300 + 1 && b.y > h / 3, JSON.stringify({ h, before, b }));
  await m.shot('write-keys');
  await M.evaluate(() => { window.journalKeys = 0; dispatchEvent(new Event('journal-keys')); });
  await M.waitForTimeout(150);
  ok('자판이 내려가면 제자리로 온다', JSON.stringify(await bar()) === JSON.stringify(before));
});

await step('새 버전 확인', async () => {
  const now = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const a = await t.device({ ...devices['Galaxy S9+'], init: fakeAndroid });
  const A = a.page;
  // 게시한 버전을 적은 파일. 보안 규칙(CSP)이 막으면 여기까지 오지 못한다
  let web = '99.0.0';
  await a.ctx.route('https://paystub9674-glitch.github.io/**', (r) => (r.request().url().endsWith('/Journal/version.json') && web
    ? r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ version: web }) }) : r.fulfill({ status: 404, body: '' })));
  await t.connect(A);
  const d = await setting(A, '일반');
  const say = async () => {
    await d.getByRole('button', { name: '새 버전 확인' }).click();
    const s = d.locator('[role=status]').filter({ hasNotText: '찾는 중' });
    await s.waitFor();
    return s.innerText();
  };
  const none = await say();
  ok('새 버전이 나왔는데 설치 파일이 없으면 그렇다고 알린다', none.includes('99.0.0') && none.includes('설치 파일이 아직 없습니다') && none.includes('journal-99.0.0.apk'), none);
  web = now;
  const same = await say();
  ok('게시한 것과 같으면 최신이라고 한다', same === '최신 버전을 쓰고 있습니다', same);
  web = '';
  const lost = await say();
  ok('게시한 버전을 알 수 없으면 최신이라고 하지 않는다', lost.includes('확인하지 못했습니다'), lost);
  mock.put('/Journal/app/journal-98.0.0.apk', '설치 파일');
  await d.getByRole('button', { name: '새 버전 확인' }).click();
  await d.getByRole('button', { name: '98.0.0 설치' }).waitFor();
  ok('드롭박스에 넣으면 바로 설치할 수 있다', await d.locator('[role=status]').count() === 0);
  mock.files.delete('/journal/app/journal-98.0.0.apk');
  await a.ctx.close();
});

await step('드롭박스에 넣은 새 버전', async () => {
  const apk = Buffer.from(Array.from({ length: 3_000_000 }, (_, i) => (i * 7) % 251));
  mock.put('/Journal/app/journal-7.2.0.apk', '옛 버전');
  mock.put('/Journal/app/journal-99.1.0.apk', apk);
  const a = await t.device({ ...devices['Galaxy S9+'], init: fakeAndroid });
  const A = a.page;
  let times = 0;
  A.on('request', (r) => { if (r.headers()['dropbox-api-arg']?.includes('journal-99.1.0.apk') && r.method() === 'POST') times++; });
  await t.connect(A);
  const box = A.getByRole('dialog', { name: '새 버전' });
  await box.waitFor();
  await a.shot('write-update');
  ok('새 버전과 지금 버전을 알린다', (await box.innerText()).includes('99.1.0') && (await box.innerText()).includes(JSON.parse(readFileSync('package.json', 'utf8')).version));
  await box.getByRole('button', { name: '99.1.0 설치' }).click();
  await box.getByText('이 출처 허용').waitFor();
  const got = await A.evaluate(() => ({ saved: window.calls.saved, name: window.calls.saveName }));
  ok('받은 파일을 그대로 설치 화면에 넘긴다', got.name === 'journal.apk' && Buffer.from(got.saved, 'base64').equals(apk));
  await box.getByRole('button', { name: '99.1.0 설치' }).click();
  await A.waitForTimeout(200);
  ok('허용한 다음에는 다시 받지 않고 연다', await A.evaluate(() => window.calls.install) === 2 && times === 1, String(times));
  await box.getByRole('button', { name: '나중에' }).click();
  await A.reload();
  await A.locator('article').first().waitFor();
  await A.waitForTimeout(600);
  ok('미루면 바로 다시 묻지 않는다', await box.count() === 0);
});

await step('정렬과 차례를 모든 기기에서 나눈다', async () => {
  await P.keyboard.press('Escape');
  await P.locator('.topbar').getByRole('button', { name: /정렬/ }).first().click();
  await P.getByRole('menuitemradio', { name: '사용자 지정' }).or(P.getByRole('button', { name: '사용자 지정' })).or(P.getByText('사용자 지정', { exact: true })).first().click();
  await P.waitForTimeout(200);
  const list = (p) => p.locator('article[data-id]').evaluateAll((l) => l.map((x) => x.dataset.id).filter((x) => x.length === 1).join(''));
  const [x, y] = [await row('c').boundingBox(), await row('a').boundingBox()];
  await P.mouse.move(x.x + 60, x.y + x.height / 2);
  await P.mouse.down();
  await P.mouse.move(x.x + 60, x.y - 20, { steps: 4 });
  await P.mouse.move(y.x + 60, y.y + 6, { steps: 8 });
  await P.waitForTimeout(100);
  await P.mouse.up();
  await P.waitForTimeout(400);
  const mine = await list(P);
  ok('끌어서 차례를 바꾼다', mine.indexOf('c') < mine.indexOf('a'), mine);
  await t.synced(P);
  const o = await t.device({ viewport: { width: 1200, height: 800 } });
  await t.connect(o.page);
  await t.synced(o.page);
  await o.page.getByRole('button', { name: '계층형' }).click();
  await o.page.waitForTimeout(300);
  ok('다른 기기에서도 같은 차례로 보인다', (await list(o.page)) === mine, `${mine} / ${await list(o.page)}`);
});
await t.finish();
