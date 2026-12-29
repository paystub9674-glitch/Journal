// 도면·PDF 보기와 필기 시험: node test/e2e-sheet.mjs [스크린샷 폴더] [시험할 DWG 파일들…]
import { readFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { devices, newDrawing, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('sheet', 8801);
const dwgs = process.argv.slice(3);

async function makePdf() {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (const [i, size] of [[0, [595, 842]], [1, [842, 595]], [2, [595, 842]]]) {
    const p = d.addPage(size);
    p.drawText(`Page ${i + 1} partition drawing sprinkler${i + 1}`, { x: 60, y: size[1] - 80, size: 18, font: f });
    p.drawRectangle({ x: 60, y: 120, width: 300, height: 200, borderColor: rgb(0, 0, 0.6), borderWidth: 1 });
    if (i === 2) p.setRotation(degrees(90));
  }
  return Buffer.from(await d.save());
}
const pdf = await makePdf();

const pc = await device({ viewport: { width: 1280, height: 820 } });
const P = pc.page;
const cdp = await pc.ctx.newCDPSession(P);
const pen = (type, x, y, more = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.6, ...more });
const write = async (pts, { hold = 0, after = [], ...more } = {}) => {
  await pen('mousePressed', ...pts[0], more);
  for (const [x, y] of pts.slice(1)) await pen('mouseMoved', x, y, more);
  if (hold) await P.waitForTimeout(hold);
  for (const [x, y] of after) await pen('mouseMoved', x, y, more);
  await pen('mouseReleased', ...(after[after.length - 1] ?? pts[pts.length - 1]), more);
};
const line = (x0, y0, x1, y1, n = 14, wave = 0) => Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n + Math.sin(i * 1.3) * wave]);
const attach = async (page, name, mimeType, buffer) => {
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /파일 첨부/ }).click()]);
  await fc.setFiles({ name, mimeType, buffer });
};
const newNote = async (page, title) => {
  await page.getByRole('button', { name: '새 메모' }).first().click();
  await page.locator('.ProseMirror-focused').waitFor();
  await page.getByLabel('제목', { exact: true }).fill(title);
};
const closeNote = (page) => page.locator('.editor-top').getByRole('button', { name: '닫기' }).click();
/** 판의 그림에서 배경이 아닌 점의 수 */
const inked = (page) => page.evaluate(() => {
  const c = document.querySelector('.board-layer');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] && (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200)) n++;
  return n;
});
const inks = () => [...mock.files.keys()].filter((k) => k.endsWith('.ink'));
const lastInk = () => JSON.parse(mock.text(inks()[inks().length - 1]));
const closeSheet = (page) => page.getByRole('button', { name: '필기 닫기' }).click();

await connect(P);

await step('PDF 붙이기', async () => {
  await newNote(P, '가벽 도면');
  await attach(P, '평면도.pdf', 'application/pdf', pdf);
  await P.locator('.sheet-open img').waitFor({ timeout: 15000 });
  ok('첫 쪽 미리보기와 쪽 수가 보인다', (await P.locator('.sheet-foot').innerText()).includes('3쪽'));
  await pc.shot('30-sheet-box');
  await P.locator('.sheet-open').click();
  await P.locator('.board-page').waitFor({ timeout: 10000 });
  await P.waitForTimeout(900);
  ok('쪽이 그려진다', await inked(P) > 500);
  await pc.shot('31-pdf');
});

await step('펜으로 쓰기', async () => {
  const b = await P.locator('.board').boundingBox();
  const [cx, cy] = [b.x + b.width / 2, b.y + 260];
  await write(line(cx - 200, cy, cx + 100, cy + 6, 16, 3), { hold: 800 });
  ok('손 도구여도 펜이 닿으면 쓰기로 바뀐다', await P.locator('.sheet').getByRole('button', { name: '펜', exact: true }).getAttribute('aria-pressed') === 'true');
  await write(line(cx - 200, cy + 60, cx + 100, cy + 66, 16, 3));
  const circle = Array.from({ length: 30 }, (_, i) => [cx + 60 * Math.cos((i / 29) * 6.4), cy + 170 + 55 * Math.sin((i / 29) * 6.4)]);
  await write(circle, { hold: 800, after: [[cx + 80, cy + 175], [cx + 120, cy + 178]] });
  const box = [...line(cx + 150, cy + 100, cx + 330, cy + 104, 8), ...line(cx + 330, cy + 104, cx + 326, cy + 220, 8), ...line(cx + 326, cy + 220, cx + 148, cy + 216, 8), ...line(cx + 148, cy + 216, cx + 152, cy + 102, 8)];
  await write(box, { hold: 800 });
  await P.locator('.sheet').getByRole('button', { name: '형광펜' }).click();
  await write(line(cx - 230, cy - 60, cx + 80, cy - 60, 10));
  await pc.shot('32-pdf-ink');
  await closeSheet(P);
  await P.waitForTimeout(500);
  await closeNote(P);
  await synced(P);
  const list = lastInk().pages[0];
  ok('기다리면 반듯한 선이 되고, 바로 떼면 쓴 그대로 남는다', list[0].g?.k === 'line' && list[0].g.p[1] === list[0].g.p[3] && !list[1].g, JSON.stringify(list.map((s) => s.g?.k)));
  ok('동그라미는 원이 되고 끌면 커진다', list[2].g?.k === 'ellipse' && list[2].g.p[2] === list[2].g.p[3] && list[2].w > 0 && list[2].g.p[2] > 60, JSON.stringify(list[2].g));
  ok('네모는 네 꼭짓점의 닫힌 도형이 된다', list[3].g?.k === 'poly' && list[3].g.closed && list[3].g.p.length === 8);
  ok('형광펜으로 쓴다', list[4].t === 'mark');
  ok('펜 압력을 남긴다', list[1].p.some((n, i) => i % 3 === 2 && Math.abs(n - 0.6) < 0.05));
});

await step('지우기와 되돌리기', async () => {
  const before = inks().length;
  await P.locator('article', { hasText: '가벽 도면' }).click();
  await P.locator('.sheet-open').click();
  await P.locator('.board-page').waitFor();
  await P.waitForTimeout(500);
  const b = await P.locator('.board').boundingBox();
  const [cx, cy] = [b.x + b.width / 2, b.y + 260];
  await P.locator('.sheet').getByRole('button', { name: '지우개', exact: true }).click();
  await write(line(cx - 190, cy + 40, cx - 190, cy + 90, 6));
  // 고른 도구를 한 번 더 누르면 설정이 열린다
  const rub = P.locator('.sheet').getByRole('button', { name: '지우개', exact: true });
  await rub.click();
  await P.getByRole('button', { name: '획 전체' }).click();
  await rub.click();
  await write(line(cx - 50, cy - 20, cx - 50, cy + 20, 6));
  await P.keyboard.press('Control+z');
  await P.keyboard.press('Control+Shift+z');
  await closeSheet(P);
  await P.waitForTimeout(500);
  await closeNote(P);
  await synced(P);
  const list = lastInk().pages[0];
  ok('획 전체 지우기와 닿은 만큼 지우기', list.length === 5 && list.filter((s) => s.g?.k === 'line' && s.g.p[1] === s.g.p[3]).length === 2, JSON.stringify(list.map((s) => s.g?.k ?? s.t)));
  const past = [...mock.files.keys()].filter((k) => k.startsWith('/journal/history/')).map((k) => mock.text(k)).join();
  ok('필기를 고치면 지금 것과 이전 버전이 쓰는 것만 남는다', inks().length === before + 1 && inks().slice(0, -1).every((k) => past.includes(k.split('/').pop())), `${before} -> ${inks().length}`);
  ok('카드에 도면이 보인다', await P.locator('article .sheet-thumb').count() === 1);
  await P.getByLabel('Search', { exact: true }).fill('sprinkler3');
  await P.waitForTimeout(200);
  ok('PDF 안의 글자로 메모를 찾는다', await P.locator('article').count() === 1);
  await P.getByLabel('찾기 지우기').click();
});

await step('PDF로 저장', async () => {
  await P.locator('article', { hasText: '가벽 도면' }).click();
  await P.locator('.sheet-open').click();
  await P.locator('.board-page').waitFor();
  await P.getByRole('button', { name: '더 보기' }).click();
  const [dl] = await Promise.all([P.waitForEvent('download', { timeout: 15000 }), P.getByRole('button', { name: '필기를 얹어 PDF로 저장' }).click()]);
  const bytes = readFileSync(await dl.path());
  const d = await PDFDocument.load(bytes);
  ok('필기를 얹은 PDF가 나온다', dl.suggestedFilename() === '평면도_필기.pdf' && d.getPageCount() === 3 && bytes.length > pdf.length + 1000);
  await closeSheet(P);
  await closeNote(P);
  // 만든 PDF를 다시 붙여 필기 자리가 맞는지 눈으로 볼 수 있게 한다
  await newNote(P, '다시 연 PDF');
  await attach(P, 'again.pdf', 'application/pdf', bytes);
  await P.locator('.sheet-open img').waitFor({ timeout: 15000 });
  await P.locator('.sheet-open').click();
  await P.waitForTimeout(1500);
  await pc.shot('33-pdf-exported');
  await closeSheet(P);
  await closeNote(P);
});

await step('캐드 도면', async () => {
  await newNote(P, '캐드');
  await attach(P, '배치도.dxf', '', readFileSync(new URL('./fixtures/plan.dxf', import.meta.url)));
  await P.locator('.sheet-open img').waitFor({ timeout: 20000 });
  await P.locator('.sheet-open').click();
  await P.locator('.sheet').getByRole('button', { name: '펜', exact: true }).waitFor();
  await P.waitForTimeout(800);
  ok('도면이 그려진다', await inked(P) > 1000);
  await pc.shot('34-dxf');
  const b = await P.locator('.board').boundingBox();
  await P.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  for (let i = 0; i < 5; i++) await P.mouse.wheel(0, -300);
  await P.waitForTimeout(600);
  await pc.shot('35-dxf-zoom');
  await write(line(b.x + 300, b.y + 300, b.x + 500, b.y + 305), { hold: 800 });
  await closeSheet(P);
  await P.waitForTimeout(400);
  await closeNote(P);
  await synced(P);
  const ink = lastInk();
  ok('도면 필기는 확대한 만큼 가늘고, 도면 자리를 함께 남긴다', ink.frame?.length === 4 && ink.pages[0][0].w < 1.5, JSON.stringify([ink.frame, ink.pages[0]?.[0]?.w]));
});

await step('멀리 떨어진 것이 있는 도면', async () => {
  // 본 도면에서 1km 떨어진 곳에 짧은 선을 하나 더한다
  const far = '  0\nLINE\n  5\nFFF0\n100\nAcDbEntity\n  8\n0\n100\nAcDbLine\n 10\n1000000.0\n 20\n0.0\n 30\n0.0\n 11\n1000100.0\n 21\n0.0\n 31\n0.0\n';
  const text = readFileSync(new URL('./fixtures/plan.dxf', import.meta.url), 'utf8').replace(/\r/g, '');
  const at = text.indexOf('  0\nENDSEC', text.indexOf('\n  2\nENTITIES\n'));
  await newNote(P, '멀리');
  await attach(P, '멀리.dxf', '', Buffer.from(text.slice(0, at) + far + text.slice(at)));
  await P.locator('.sheet-open img').waitFor({ timeout: 20000 });
  await P.locator('.sheet-open').click();
  await P.locator('.sheet').getByRole('button', { name: '펜', exact: true }).waitFor();
  await P.waitForTimeout(800);
  ok('본 도면이 화면에 차게 열린다', await inked(P) > 1000);
  // 천천히 끄는 동안에는 도면을 다시 그리지 않고, 손을 떼면 그린다
  await P.evaluate(() => {
    const o = CanvasRenderingContext2D.prototype.stroke;
    window.strokes = 0;
    CanvasRenderingContext2D.prototype.stroke = function (...a) { window.strokes++; return o.apply(this, a); };
  });
  const box = await P.locator('.board').boundingBox();
  const mid = [box.x + box.width / 2, box.y + box.height / 2];
  await P.mouse.move(...mid);
  await P.mouse.down();
  for (let i = 1; i <= 5; i++) { await P.mouse.move(mid[0] + i * 8, mid[1]); await P.waitForTimeout(200); }
  const during = await P.evaluate(() => window.strokes);
  await P.mouse.up();
  await P.waitForFunction(() => window.strokes > 0, null, { timeout: 5000 });
  ok('끄는 동안 다시 그리지 않고 떼면 선명해진다', during === 0, String(during));
  await P.getByRole('button', { name: '더 보기' }).click();
  const [dl] = await Promise.all([P.waitForEvent('download', { timeout: 15000 }), P.getByRole('button', { name: '필기를 얹어 PDF로 저장' }).click()]);
  const { width, height } = (await PDFDocument.load(readFileSync(await dl.path()))).getPage(0).getSize();
  ok('내보낸 PDF에도 본 도면이 꽉 찬다', width / height < 2, `${width} x ${height}`);
  await closeSheet(P);
  await closeNote(P);
});

await step('깨진 도면', async () => {
  await newNote(P, '깨진 도면');
  await attach(P, '깨짐.dwg', 'image/vnd.dwg', Buffer.from('AC1032 broken'));
  await P.waitForTimeout(1500);
  await P.locator('.sheet-open').click();
  await P.waitForTimeout(3000);
  await pc.shot('40-broken');
  await P.getByText('도면을 읽지 못했습니다').waitFor({ timeout: 8000 });
  await pc.shot('40-broken');
  await closeSheet(P);
  const [dl] = await Promise.all([P.waitForEvent('download'), P.locator('.sheet-foot button').first().click()]);
  ok('읽지 못하는 도면은 이유를 알리고 원본은 내려받을 수 있다', dl.suggestedFilename() === '깨짐.dwg');
  await closeNote(P);
});

for (const path of dwgs)
  await step(`DWG ${path}`, async () => {
    const name = path.split('/').pop();
    await newNote(P, name);
    const t = Date.now();
    await attach(P, name, 'image/vnd.dwg', readFileSync(path));
    await P.locator('.sheet-open img').waitFor({ timeout: 60000 });
    console.log(`     ${name} ${Date.now() - t}ms`);
    await P.locator('.sheet-open').click();
    await P.waitForTimeout(3500);
    ok(`${name} 도면이 그려진다`, await inked(P) > 300);
    await pc.shot(`dwg-${name}`);
    await closeSheet(P);
    await closeNote(P);
  });

await step('종이', async () => {
  await newDrawing(P);
  await P.locator('.sheet').waitFor();
  await P.getByRole('button', { name: '더 보기' }).waitFor();
  await closeSheet(P);
  await P.waitForTimeout(300);
  ok('아무것도 쓰지 않은 종이는 남지 않는다', await P.locator('.sheet-box').count() === 0);
  const cards = await P.locator('article').count();
  await closeNote(P);
  await P.waitForTimeout(300);
  ok('빈 종이만 있던 새 메모도 남지 않는다', await P.locator('article').count() === cards - 1 && (await P.locator('article').allInnerTexts()).every((t) => t.trim()));
  await newDrawing(P);
  await P.getByRole('button', { name: '더 보기' }).click();
  await P.getByRole('button', { name: '종이: 모눈' }).click();
  await P.keyboard.press('Escape');
  const b = await P.locator('.board').boundingBox();
  await P.mouse.move(b.x + 500, b.y + 200);
  await P.mouse.down();
  for (const [x, y] of line(500, 200, 760, 320, 20, 20)) await P.mouse.move(b.x + x, b.y + y);
  await P.mouse.up();
  await P.waitForTimeout(200);
  ok('종이에는 쪽 번호가 없다', await P.locator('.board-page').count() === 0);
  await pc.shot('36-paper');
  await P.keyboard.press('Escape');
  await P.locator('.sheet-open img').waitFor({ timeout: 8000 });
  await P.getByLabel('제목', { exact: true }).fill('배치 스케치');
  await P.waitForTimeout(500);
  await closeNote(P);
  await synced(P);
});

await step('1.0에서 그린 그림', async () => {
  const at = Date.now();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  mock.put('/journal/files/old.png', png);
  mock.put('/journal/files/old.json', JSON.stringify({ w: 400, h: 300, s: [{ t: 'pen', c: '#d23f31', w: 4, p: [50, 50, 0.5, 200, 60, 0.5, 350, 50, 0.5] }, { t: 'erase', c: '#000', w: 4, p: [200, 60, 0.5] }] }));
  mock.put('/journal/notes/old-note.json', JSON.stringify({
    id: 'old-note', title: '예전 그림', content: { type: 'doc', content: [{ type: 'photo', attrs: { attId: 'old.png', strokesId: 'old.json' } }, { type: 'paragraph' }] }, text: '',
    color: 'default', pinned: false, archived: false, archivedAt: null, trashed: false, trashedAt: null, folderId: null, tags: [], reminder: null, snoozeAt: null, firedAt: null, locked: false, enc: null,
    attachments: [{ id: 'old.png', name: '그림.png', mime: 'image/png', size: png.length }, { id: 'old.json', name: '그림.json', mime: 'application/json', size: 10 }], createdAt: at, editedAt: at, updatedAt: at
  }));
  await synced(P);
  await P.locator('article', { hasText: '예전 그림' }).click();
  await P.getByRole('button', { name: '그림 고치기' }).click();
  await P.locator('.sheet .kit').waitFor();
  await P.waitForTimeout(700);
  ok('예전 그림을 새 종이로 열어 이어 그린다', await inked(P) > 300);
  await closeSheet(P);
  await P.waitForTimeout(600);
  await closeNote(P);
  await synced(P);
  await P.waitForTimeout(500);
  ok('예전 그림도 카드에 보인다', await P.locator('article', { hasText: '예전 그림' }).locator('.sheet-thumb').count() === 1);
  const kept = [...mock.files.keys()].filter((k) => k.startsWith('/journal/history/old-note/')).map((k) => mock.text(k)).join();
  ok('바뀌기 전의 그림은 이전 버전에 남는다', ['old.png', 'old.json'].every((f) => kept.includes(f) && mock.files.has(`/journal/files/${f}`)));
});

await step('휴대폰', async () => {
  const m = await device({ ...devices['Galaxy S9+'], viewport: { width: 393, height: 800 } });
  const M = m.page;
  const touch = await m.ctx.newCDPSession(M);
  const fingers = (type, pts) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  await connect(M);
  await M.locator('article', { hasText: '가벽 도면' }).waitFor();
  await m.shot('37-phone-cards');
  await M.locator('article', { hasText: '가벽 도면' }).click();
  await M.locator('.sheet-open').click();
  await M.locator('.board-page').waitFor({ timeout: 10000 });
  await M.waitForTimeout(700);
  const n = await inked(M);
  ok('다른 기기에서도 필기가 보인다', n > 500);
  await fingers('touchStart', [[120, 400], [260, 500]]);
  for (let i = 1; i <= 8; i++) await fingers('touchMove', [[120 - i * 10, 400 - i * 14], [260 + i * 10, 500 + i * 14]]);
  await fingers('touchEnd', []);
  await M.waitForTimeout(700);
  await m.shot('38-phone-pinch');
  ok('두 손가락으로 확대한다', await inked(M) !== n);
  await fingers('touchStart', [[200, 500]]);
  for (let i = 1; i <= 8; i++) await fingers('touchMove', [[200, 500 - i * 30]]);
  await fingers('touchEnd', []);
  await M.waitForTimeout(900);
  const undo = M.getByRole('button', { name: '필기 되돌리기' });
  ok('한 손가락은 옮기기만 하고 쓰지 않는다', await undo.isDisabled());
  await M.getByRole('button', { name: '더 보기' }).click();
  await M.getByText('손가락으로도 쓰기').click();
  await M.keyboard.press('Escape');
  await M.locator('.sheet').getByRole('button', { name: '펜', exact: true }).click();
  await fingers('touchStart', [[150, 400]]);
  for (let i = 1; i <= 8; i++) await fingers('touchMove', [[150 + i * 12, 400 + i * 3]]);
  await fingers('touchEnd', []);
  await M.waitForTimeout(200);
  ok('손가락으로 쓰기를 켜면 손가락으로 쓴다', await undo.isEnabled());
  await m.shot('39-phone-ink');
});

await finish();
