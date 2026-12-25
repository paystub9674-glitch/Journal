// 끌어 놓기: 목록의 메모를 달력 날짜와 다른 메모의 본문에, 첨부를 다른 메모와 Drive와 바탕 화면으로, 바깥의 파일을 Journal로
import { readFileSync } from 'node:fs';
import { seed, start } from './e2e-lib.mjs';

const t = await start('carry', 9031);
const { mock, ok, step } = t;
const NOW = Date.parse('2026-12-24T10:00:00+09:00');
const ago = (h) => new Date(NOW - h * 3600_000).toISOString();
mock.put('/Journal/meta.json', JSON.stringify({ v: 1, tags: [], vault: null, answered: [], feeds: [], tidy: null, folders: [{ id: 'f1', name: '현장', parentId: 'notes', updatedAt: 1 }] }));
mock.put('/사무실/자료/읽기.txt', '글');
const png = readFileSync('public/icon-192.png');
mock.put('/Journal/files/pic.png', png);
mock.put('/Journal/files/doc.txt', '첨부의 내용');
const att = [{ id: 'pic.png', name: '현장 사진.png', mime: 'image/png', size: png.length }, { id: 'doc.txt', name: '견적: 1차.txt', mime: 'text/plain', size: 16 }];
seed(mock, [
  { id: 'a', title: '첨부가 든 메모', at: ago(1), attachments: att, content: { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: '사진과 파일' }] }, { type: 'photo', attrs: { attId: 'pic.png', strokesId: null } }, { type: 'fileChip', attrs: { attId: 'doc.txt', name: '견적: 1차.txt' } }, { type: 'paragraph' }] } },
  { id: 'b', title: '받을 메모', body: '받을 메모의 첫 줄\n둘째 줄', at: ago(2) },
  { id: 'c', title: '회의', body: '회의 내용', at: ago(3) },
  { id: 'd', title: '읽기만', body: '고치지 않는다', at: ago(4), readOnly: true }
]);
const noteOf = (id) => JSON.parse(mock.text(`/Journal/notes/${id}.json`) ?? 'null');
/** 파일은 글보다 늦게 올라간다 */
const until = async (f) => { for (let i = 0; i < 40 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); return f(); };
const types = (n) => n.content.content.map((x) => x.type).filter((x) => x !== 'paragraph').join();

const d = await t.device({ viewport: { width: 1440, height: 900 } });
const P = d.page;
await P.clock.setSystemTime(NOW);
await t.connect(P);
await t.synced(P);
await P.getByRole('button', { name: '계층형' }).click();
const row = (name, p = P) => p.locator(`.list-pane article[aria-label="${name}"]`);
const paths = (dir) => [...mock.files.values()].map((f) => f.path).filter((p) => p.toLowerCase().startsWith(dir.toLowerCase())).map((p) => p.slice(dir.length));
const mid = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
/** 마우스로 끈다. hold면 놓지 않는다 */
const drag = async (from, to, hold) => {
  const [x, y] = Array.isArray(from) ? from : await mid(from);
  await P.mouse.move(x, y);
  await P.waitForTimeout(150);
  await P.mouse.down();
  await P.mouse.move(x + 12, y + 12, { steps: 3 });
  const [a, b] = Array.isArray(to) ? to : await mid(to);
  await P.mouse.move(a, b, { steps: 8 });
  await P.mouse.move(a + 1, b + 1);
  await P.waitForTimeout(100);
  if (!hold) { await P.mouse.up(); await P.waitForTimeout(300); }
};

await step('목록의 메모를 본문에 놓기', async () => {
  await row('받을 메모').click();
  const line = P.locator('.ProseMirror p', { hasText: '둘째 줄' });
  const b = await line.boundingBox();
  await drag(row('회의'), [b.x + 62, b.y + b.height / 2], true);
  ok('놓을 자리에 줄이 보이고 무엇을 할지 적힌다', await P.locator('.drop-line').count() === 1 && (await P.locator('.ghost-chip').innerText()).includes('메모 주소 넣기'));
  await d.shot('carry-link');
  await P.mouse.up();
  await P.waitForTimeout(700);
  const a = P.locator('.ProseMirror a');
  ok('그 메모의 주소가 제목으로 적힌다', (await a.innerText()) === '회의' && /#m\/c$/.test(await a.getAttribute('href')), await P.locator('.ProseMirror').innerHTML());
  ok('이어진 메모에 나온다', await P.getByRole('group', { name: '이어진 메모' }).getByRole('button', { name: '회의', exact: true }).count() === 1);
  await a.click();
  await P.locator('.title-input').waitFor();
  await P.waitForTimeout(300);
  ok('주소를 누르면 그 메모가 열리고, 가리키는 메모가 보인다', (await P.locator('.title-input').inputValue()) === '회의' && await P.getByRole('group', { name: '이 메모를 가리키는 메모' }).getByRole('button', { name: '받을 메모' }).count() === 1);
  await d.shot('carry-backlink');
});

await step('본문의 오른쪽 끝에 놓으면 나란히', async () => {
  const b = await P.locator('.editor-scroll').boundingBox();
  await drag(row('받을 메모'), [b.x + b.width - 40, b.y + 300]);
  ok('두 메모가 나란히 열린다', await P.locator('.main.dual .editor').count() === 2);
});

await step('나란히 연 메모 사이로 첨부 옮기기', async () => {
  const pane = (id) => P.locator(`.dual .editor[data-note="${id}"]`);
  const left = P.locator('.dual .editor').first();
  const from = await left.getAttribute('data-note');
  const to = await P.locator('.dual .editor').nth(1).getAttribute('data-note');
  ok('왼쪽과 오른쪽이 다른 메모다', from !== to);
  // 왼쪽 메모에 파일을 붙여 오른쪽 메모의 첫 줄 아래로 옮긴다
  await P.evaluate((id) => {
    const el = document.querySelector(`.editor[data-note="${id}"] .editor-scroll`), b = el.getBoundingClientRect(), dt = new DataTransfer();
    dt.items.add(new File(['나란히'], '나란히.txt', { type: 'text/plain' }));
    for (const type of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: b.x + b.width / 2, clientY: b.bottom - 20, dataTransfer: dt }));
  }, from);
  await pane(from).locator('.file-chip').waitFor();
  await P.waitForTimeout(300);
  await drag(pane(from).locator('.file-chip svg').first(), pane(to).locator('.ProseMirror p').first());
  await pane(to).locator('.file-chip', { hasText: '나란히.txt' }).waitFor();
  await P.waitForTimeout(400);
  ok('놓은 메모로 옮겨지고 원래 메모에서는 빠진다', await pane(from).locator('.file-chip').count() === 0 && await pane(to).locator('.file-chip').count() === 1);
  await pane(to).locator('.file-chip').getByRole('button', { name: '빼기' }).click();
  await left.getByRole('button', { name: '닫기' }).click();
  await P.waitForTimeout(300);
});

await step('첨부를 목록의 다른 메모로', async () => {
  await row('첨부가 든 메모').click();
  const pic = P.locator('.ProseMirror .photo img');
  await pic.waitFor();
  await drag(pic, row('회의'), true);
  ok('받을 메모에 테두리가 생긴다', await P.locator('article.into').count() === 1 && (await P.locator('article.into').innerText()).includes('회의'));
  await d.shot('carry-file');
  await P.mouse.up();
  await P.getByText('메모로 옮겼습니다').waitFor();
  await P.waitForTimeout(500);
  ok('이 메모에서는 빠진다', await P.locator('.ProseMirror .photo').count() === 0 && await P.locator('.ProseMirror .file-chip').count() === 1);
  await t.synced(P);
  const c = noteOf('c');
  ok('받은 메모의 본문과 첨부에 들어 있다', types(c) === 'photo' && c.attachments.length === 1 && c.attachments[0].name === '현장 사진.png' && c.content.content[0].content[0].text === '회의 내용', JSON.stringify(c.content));
  ok('파일도 새로 올라간다', c.attachments[0].id !== 'pic.png' && await until(() => paths('/Journal/files/').includes(c.attachments[0].id)), paths('/Journal/files/').join());
});

await step('읽기 모드인 메모에는 넣지 않는다', async () => {
  await drag(P.locator('.ProseMirror .file-chip svg').first(), row('읽기만'));
  await P.getByText('읽기 모드인 메모에는 넣을 수 없습니다').waitFor();
  ok('첨부는 그대로 있다', await P.locator('.ProseMirror .file-chip').count() === 1);
});

await step('바탕 화면으로 끌 때 싣는 것', async () => {
  await P.evaluate(() => window.addEventListener('dragstart', (e) => { window.__down = e.dataTransfer.getData('DownloadURL'); }));
  const chip = P.locator('.ProseMirror .file-chip');
  await chip.hover();
  await P.waitForTimeout(700);
  await drag(P.locator('.ProseMirror .file-chip svg').first(), [900, 700]);
  const [, mime, name, url] = /^([^:]+):([^:]+):(blob:.+)$/.exec(await P.evaluate(() => window.__down)) ?? [];
  ok('파일 종류와 이름과 받을 주소를 싣는다', mime === 'text/plain' && name === '견적_ 1차.txt' && !!url, await P.evaluate(() => window.__down));
  ok('그 주소에 파일의 내용이 있다', await P.evaluate((u) => fetch(u).then((r) => r.text()), url) === '첨부의 내용');
  ok('메모 안에 놓았으므로 첨부가 하나 그대로 있다', await P.locator('.ProseMirror .file-chip').count() === 1);
});

await step('첨부를 Drive로', async () => {
  await P.locator('.side-link', { hasText: 'Drive' }).scrollIntoViewIfNeeded();
  await drag(P.locator('.ProseMirror .file-chip svg').first(), P.locator('.side-link', { hasText: 'Drive' }));
  const box = P.getByRole('dialog', { name: '옮길 폴더 고르기' });
  await box.getByText('사무실').click();
  await box.getByText('자료').click();
  await box.getByRole('button', { name: '‘자료’로 옮기기' }).click();
  await P.getByText('폴더로 옮겼습니다').waitFor();
  ok('드롭박스의 그 폴더에 올라간다', mock.text('/사무실/자료/견적_ 1차.txt') === '첨부의 내용');
  await P.waitForTimeout(300);
  ok('메모에서는 빠진다', await P.locator('.ProseMirror .file-chip').count() === 0);
});

/** 창 밖에서 파일을 끌어 온 것처럼 한다 */
const outside = (x, y, names, last = 'drop') => P.evaluate(([x, y, names, last]) => {
  const dt = new DataTransfer();
  for (const n of names) dt.items.add(new File([`${n}의 내용`], n, { type: n.endsWith('.png') ? 'image/png' : 'text/plain' }));
  const at = document.elementFromPoint(x, y);
  for (const type of ['dragenter', 'dragover', ...(last === 'drop' ? ['drop'] : [])]) at.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: dt }));
}, [x, y, names, last]);

await step('바깥의 파일을 열린 메모에', async () => {
  await row('받을 메모').click();
  await P.waitForTimeout(300);
  const [x, y] = await mid(P.locator('.editor-scroll'));
  await outside(x, y, ['계약서.txt'], 'over');
  await P.waitForTimeout(100);
  ok('메모 위에 안내가 보인다', (await P.locator('.drop-box').innerText()) === '놓으면 이 메모에 붙입니다');
  await d.shot('carry-outside');
  await outside(x, y, ['계약서.txt']);
  await P.locator('.ProseMirror .file-chip', { hasText: '계약서.txt' }).waitFor();
  ok('안내가 사라진다', await P.locator('.drop-box').count() === 0);
});

await step('바깥의 파일을 목록에', async () => {
  await P.locator('.side-link', { hasText: '현장' }).click();
  await P.waitForTimeout(300);
  const [x, y] = await mid(P.locator('.list-pane'));
  await outside(x, y, ['도면 1.txt', '도면 2.txt'], 'over');
  await P.waitForTimeout(100);
  ok('어디에 들어갈지 적힌다', (await P.locator('.drop-box').innerText()).includes('‘현장’에 새 메모로'), await P.locator('.drop-box').innerText());
  await outside(x, y, ['도면 1.txt', '도면 2.txt']);
  await P.getByText('파일 2개를 새 메모에 넣었습니다').waitFor();
  await t.synced(P);
  const made = await until(() => paths('/Journal/notes/').map((p) => noteOf(p.replace('.json', ''))).find((n) => n?.attachments.some((a) => a.name === '도면 1.txt')));
  ok('보고 있던 폴더의 새 메모 하나에 모인다', made?.folderId === 'f1' && made.attachments.length === 2 && types(made) === 'fileChip,fileChip', JSON.stringify(made?.content));
});

await step('목록의 메모를 달력 날짜로', async () => {
  await P.locator('.side-link', { hasText: 'Inbox' }).click();
  await P.waitForTimeout(300);
  await drag(row('회의'), P.locator('.side-link', { hasText: 'Calendar' }), true);
  await P.locator('.cal-day[data-day="2026-12-30"]').waitFor();
  ok('Calendar 위에서 멈추면 끌던 채로 달력이 열린다', await P.locator('.ghost-chip').count() === 1);
  const [x, y] = await mid(P.locator('.cal-day[data-day="2026-12-30"]').first());
  await P.mouse.move(x, y, { steps: 6 });
  await P.waitForTimeout(100);
  ok('무엇을 할지 적힌다', (await P.locator('.ghost-chip').innerText()).includes('12월 30일 08시 리마인더'));
  await d.shot('carry-day');
  await P.mouse.up();
  await P.getByText('리마인더를 2026년 12월 30일 08시 00분으로 정했습니다').waitFor();
  ok('달력에 바로 보인다', await P.locator('.cal-day[data-day="2026-12-30"] .cal-item, [data-day="2026-12-30"]', { hasText: '회의' }).count() > 0);
  await t.synced(P);
  ok('리마인더가 저장된다', noteOf('c').reminder?.at === Date.parse('2026-12-30T08:00:00+09:00'), JSON.stringify(noteOf('c').reminder));
  await P.keyboard.press('Control+z');
  await t.synced(P);
  ok('되돌릴 수 있다', noteOf('c').reminder === null);
});

await step('손가락으로 달력 날짜로', async () => {
  const h = await t.device({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
  const T = h.page;
  await T.clock.setSystemTime(NOW);
  await t.connect(T);
  await t.synced(T);
  const cdp = await T.context().newCDPSession(T);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const box = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const r = row('받을 메모', T);
  const [x, y] = await box(r);
  await touch('touchStart', x, y);
  await T.waitForTimeout(500);
  await touch('touchMove', x + 20, y + 4);
  await T.waitForTimeout(150);
  const [cx, cy] = await box(T.locator('.side-link', { hasText: 'Calendar' }));
  await touch('touchMove', cx, cy);
  await T.locator('.cal-day[data-day="2026-12-31"]').first().waitFor();
  const [dx, dy] = await box(T.locator('.cal-day[data-day="2026-12-31"]').first());
  await touch('touchMove', dx, dy - 10);
  await touch('touchMove', dx, dy);
  await T.waitForTimeout(100);
  await touch('touchEnd');
  await T.getByText('12월 31일 08시 00분으로 정했습니다').waitFor();
  ok('길게 눌러 끌어도 된다', true);
  // 첨부를 길게 눌러 목록의 다른 메모로
  await T.locator('.side-link', { hasText: 'Inbox' }).tap();
  await row('회의', T).tap();
  const pic = T.locator('.ProseMirror .photo img');
  await pic.waitFor();
  const [px, py] = await box(pic);
  await touch('touchStart', px, py);
  await T.waitForTimeout(500);
  await touch('touchMove', px - 20, py);
  const [bx, by] = await box(r);
  await touch('touchMove', bx, by);
  await touch('touchMove', bx + 1, by);
  await T.waitForTimeout(100);
  ok('손가락으로 끄는 첨부도 받을 메모를 보여 준다', await T.locator('article.into').count() === 1);
  await touch('touchEnd');
  await T.getByText('메모로 옮겼습니다').waitFor();
  await T.waitForTimeout(300);
  ok('손가락으로도 옮겨진다', await T.locator('.ProseMirror .photo').count() === 0);
});
await t.finish();
