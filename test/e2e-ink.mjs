// 6.1의 필기: 끝없이 이어지는 종이, 폭 맞춤, 새 펜과 즐겨찾기, 올가미
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { fakeAndroid, start } from './e2e-lib.mjs';

const t = await start('ink', 8985);
const { mock, ok, step } = t;
const tb = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1.5, init: fakeAndroid });
const P = tb.page;
await t.connect(P);
const cdp = await tb.ctx.newCDPSession(P);
const pen = (type, x, y, force = 0.5, more = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force, ...more });
const write = async (pts, force = 0.5) => {
  const f = (i) => (typeof force === 'function' ? force(i / (pts.length - 1)) : force);
  await pen('mousePressed', ...pts[0], f(0));
  for (let i = 1; i < pts.length; i++) await pen('mouseMoved', ...pts[i], f(i));
  await pen('mouseReleased', ...pts[pts.length - 1], 0);
  await P.waitForTimeout(40);
};
const line = (x0, y0, x1, y1, n = 24, wave = 0) => Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n + Math.sin(i * 0.9) * wave]);
const loop = (x0, y0, x1, y1) => [...line(x0, y0, x1, y0, 8), ...line(x1, y0, x1, y1, 8), ...line(x1, y1, x0, y1, 8), ...line(x0, y1, x0, y0, 8)];
const sheet = P.locator('.sheet');
const tool = (name) => sheet.getByRole('button', { name, exact: true });
const shut = async () => {
  await P.getByRole('button', { name: '필기 닫기' }).tap();
  await P.waitForTimeout(400);
  await t.synced(P);
};
const lastInk = () => JSON.parse(mock.text([...mock.files.keys()].filter((k) => k.endsWith('.ink')).at(-1)));
const all = () => Object.values(lastInk().pages).flat();
const reopen = async () => { await P.locator('.sheet-open').tap(); await tool('펜').waitFor(); await P.waitForTimeout(250); };
/** 네모 안에서 배경이 아닌 점의 수 */
const inked = (x, y, w, h) => P.evaluate(([x, y, w, h]) => {
  const c = document.querySelector('.board-layer');
  const b = c.getBoundingClientRect();
  const k = c.width / b.width;
  const d = c.getContext('2d').getImageData((x - b.x) * k, (y - b.y) * k, w * k, h * k).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] && Math.min(d[i], d[i + 1], d[i + 2]) < 190) n++;
  return n;
}, [x, y, w, h]);
/** 판의 왼쪽 끝과 오른쪽 끝이 종이 색인지 */
const edges = () => P.evaluate(() => {
  const c = document.querySelector('.board-layer');
  const at = (x) => [...c.getContext('2d').getImageData(x, c.height / 2, 1, 1).data].slice(0, 3).join();
  return [at(1), at(c.width - 2)].join(' ');
});
const WHITE = '255,255,255 255,255,255';
// 휴대 기기 흉내에서는 바퀴 값이 화면 배율로 나뉜다
const wheel = async (dy) => { await P.mouse.move(640, 500); await P.mouse.wheel(0, dy * 1.5); await P.waitForTimeout(150); };

await P.locator('.fab-row').getByRole('button', { name: '새 스케치' }).tap();
await tool('펜').waitFor();
await P.waitForTimeout(300);
const b = await P.locator('.board').boundingBox();

await step('끝없이 이어지는 종이', async () => {
  ok('처음부터 좌우 여백 없이 가득 찬다', await edges() === WHITE, await edges());
  ok('쪽 번호가 없다', await P.locator('.board-page').count() === 0);
  // 폭을 1280에 맞췄으므로 쪽 하나의 높이는 화면에서 1810px이다
  const page = (1123 * b.width) / 794;
  await wheel(page - 350);
  await write(line(300, b.y + 250, 330, b.y + 480), 0.6);
  ok('쪽 경계를 넘어 쓴 획이 잘리지 않는다', await inked(290, b.y + 255, 60, 80) > 50 && await inked(290, b.y + 370, 60, 80) > 50, `${await inked(290, b.y + 255, 60, 80)} ${await inked(290, b.y + 370, 60, 80)}`);
  await tb.shot('720-seam');
  await write(line(500, b.y + 420, 700, b.y + 430), 0.5);
  for (let i = 0; i < 4; i++) await wheel(3000);
  ok('아래로 끝없이 내려간다', await edges() === WHITE);
  await write(line(400, 400, 700, 420, 20, 12));
  await shut();
  const d = lastInk();
  const far = Math.max(...Object.keys(d.pages).map(Number));
  ok('한참 아래에 쓴 것도 그 자리에 남는다', far >= 7 && d.n === far + 1 + Math.floor(Math.max(...d.pages[far].flatMap((s) => s.p.filter((_, i) => i % 3 === 1))) / 1123) && d.pages[0].length === 1 && d.pages[1].length === 1, JSON.stringify([far, d.n, Object.entries(d.pages).map(([k, l]) => [k, l.length])]));
  ok('경계를 넘은 획은 시작한 쪽에 이어서 적힌다', d.pages[0][0].p.at(-2) > 1123, String(d.pages[0][0].p.at(-2)));
});

await step('화면에 맞추기', async () => {
  await reopen();
  for (let i = 0; i < 3; i++) await P.keyboard.down('Control').then(() => P.mouse.move(640, 400)).then(() => P.mouse.wheel(0, 300)).then(() => P.keyboard.up('Control'));
  await P.waitForTimeout(200);
  ok('줄이면 여백이 보인다', await edges() !== WHITE);
  await tool('화면에 맞추기').tap();
  await P.waitForTimeout(200);
  ok('화면에 맞추기를 누르면 좌우 여백 없이 가득 찬다', await edges() === WHITE, await edges());
  // 여기까지 한참 아래에 있었으므로 필기가 보이는지 다시 본다
  await wheel(-9000);
  for (let i = 0; i < 7; i++) await wheel(3000);
  ok('한참 아래에는 필기가 없다', await inked(0, b.y, b.width, b.height) === 0);
  await tool('화면에 맞추기').tap();
  await P.waitForTimeout(250);
  ok('필기가 없는 먼 곳에서 누르면 가까운 필기로 간다', await inked(0, b.y, b.width, b.height) > 50 && await edges() === WHITE);
  await tb.shot('727-back');
  await wheel(-9000);
  await tool('더 보기').tap();
  await P.getByRole('button', { name: '필기 모두 지우기' }).tap();
  await tool('필기 되돌리기').tap();
  await shut();
  ok('모두 지우기는 한 번에 되돌린다', all().length === 3, String(all().length));
  await reopen();
  await tool('더 보기').tap();
  await P.getByRole('button', { name: '필기 모두 지우기' }).tap();
});

/** 켜져 있는 펜을 한 번 더 눌러 설정을 펼친다 */
const opts = async () => { while (!(await P.locator('.tray').count())) await tool('펜').tap(); };
/** 펼친 설정이 쓸 자리를 가리지 않게 접는다 */
const fold = async () => { if (await P.locator('.tray').count()) await tool('펜').tap(); };
const NIBS = ['기본 펜', '만년필', '볼펜', '연필', '붓펜'];
const choose = async (name) => { await opts(); await tool('펜 종류').tap(); await P.locator('.pen-menu').getByRole('button', { name }).tap(); await fold(); };
await step('새 펜', async () => {
  await opts();
  await tool('굵기 7').tap();
  const press = (x) => 0.08 + 0.85 * Math.sin(Math.PI * x) ** 2;
  for (const [i, n] of NIBS.entries()) {
    await choose(n);
    await write(line(160, b.y + 90 + i * 110, 900, b.y + 90 + i * 110, 60, 26), press);
  }
  await opts();
  await tool('펜 종류').tap();
  await P.waitForTimeout(150);
  await tb.shot('721-nibs');
  ok('펜 다섯 가지를 모양과 함께 고른다', (await P.locator('.pen-menu .menu-item[aria-pressed]').allInnerTexts()).map((x) => x.trim()).join() === NIBS.join() && await P.locator('.pen-menu canvas').count() === 5);
  await P.keyboard.press('Escape');
  await shut();
  const l = all();
  ok('획마다 펜 종류가 남고 기본 펜은 예전 모습 그대로다', l.map((s) => s.b ?? '-').join() === '-,fountain,ball,pencil,brush' && !('b' in l[0]), l.map((s) => s.b).join());
  const spread = (s) => { const f = s.p.filter((_, i) => i % 3 === 2); return Math.max(...f) / Math.min(...f); };
  ok('붓펜은 굵기가 크게, 볼펜은 조금만 변한다', spread(l[4]) > spread(l[1]) && spread(l[1]) > spread(l[2]) && spread(l[2]) < 1.5, l.slice(1).map(spread).join());
  ok('기본 펜은 누르는 힘을 그대로 적는다', Math.abs(Math.max(...l[0].p.filter((_, i) => i % 3 === 2)) - 0.93) < 0.02);
});

await step('즐겨찾는 펜', async () => {
  await reopen();
  await choose('붓펜');
  await opts();
  await tool('색 #1f6fd1').tap();
  await tool('이 펜을 즐겨찾기에 넣기').tap();
  await choose('볼펜');
  await opts();
  await tool('굵기 2.5').tap();
  await tool('이 펜을 즐겨찾기에 넣기').tap();
  ok('즐겨찾기에 둘이 있다', await P.locator('.pen-fav').count() === 2 && await P.locator('.pen-fav.on').count() === 1);
  await P.locator('.pen-fav').first().tap();
  ok('누르면 종류와 색과 굵기가 한꺼번에 바뀐다', (await tool('펜 종류').innerText()).trim() === '붓펜' && await P.locator('.ink.on').getAttribute('aria-label') === '색 #1f6fd1' && (await tool('굵기 7').getAttribute('class')).includes('on'));
  await tb.shot('722-favs');
  await tool('펜 즐겨찾기에서 빼기').tap();
  ok('다시 누르면 빠진다', await P.locator('.pen-fav').count() === 1);
  await shut();
  await reopen();
  await opts();
  ok('다음에 열어도 남아 있다', await P.locator('.pen-fav').count() === 1);
  await tool('더 보기').tap();
  await P.getByRole('button', { name: '필기 모두 지우기' }).tap();
});

await step('올가미', async () => {
  await choose('볼펜');
  await write(line(200, b.y + 120, 320, b.y + 130, 20, 10));
  await write(line(340, b.y + 120, 440, b.y + 130, 20, 10));
  await write(line(800, b.y + 120, 950, b.y + 130, 20, 10));
  await tool('올가미').tap();
  ok('고르기 전에는 안내가 보인다', await P.locator('.lasso-hint').isVisible());
  await write(loop(170, b.y + 80, 470, b.y + 180));
  ok('둘러싼 것만 고른다', await tool('고른 필기 복사').isVisible());
  await tb.shot('723-lasso');
  await write(line(300, b.y + 125, 300, b.y + 425, 12));
  ok('안쪽을 끌면 옮겨진다', await inked(170, b.y + 80, 300, 100) === 0 && await inked(170, b.y + 380, 300, 100) > 100, `${await inked(170, b.y + 80, 300, 100)} ${await inked(170, b.y + 380, 300, 100)}`);
  ok('고르지 않은 것은 그대로다', await inked(780, b.y + 80, 200, 100) > 50);
  await tool('고른 필기를 색 #d23f31로').tap();
  await tool('고른 필기 복사').tap();
  await shut();
  let l = all();
  ok('색을 바꾸고 하나 더 만든다', l.length === 5 && l.filter((s) => s.c === '#d23f31').length === 4 && new Set(l.map((s) => s.id)).size === 5, JSON.stringify(l.map((s) => s.c)));
  await reopen();
  await tool('올가미').tap();
  await write(loop(760, b.y + 80, 990, b.y + 180));
  const w0 = l.find((s) => s.c !== '#d23f31');
  // 오른쪽 아래 모서리를 끌어 키운다
  const k = b.width / 794;
  const xs = w0.p.filter((_, i) => i % 3 === 0).map((x) => x * k + b.x);
  const ys = w0.p.filter((_, i) => i % 3 === 1).map((y) => y * k + b.y);
  const corner = [Math.max(...xs) + w0.w * k + 8, Math.max(...ys) + w0.w * k + 8];
  await write(line(...corner, corner[0] + 150, corner[1] + 30, 12));
  await tb.shot('724-bigger');
  await shut();
  l = all();
  const w1 = l.find((s) => s.id === w0.id);
  ok('모서리를 끌면 커지고 굵기도 함께 굵어진다', w1.w > w0.w * 1.4 && w1.p[0] >= w0.p[0] - 8, `${w0.w} -> ${w1.w}`);
  await reopen();
  await tool('올가미').tap();
  await write(loop(120, b.y + 340, 700, b.y + 520));
  await P.keyboard.press('Delete');
  await P.waitForTimeout(100);
  ok('Delete로 지운다', await inked(120, b.y + 340, 400, 180) === 0);
  await tool('필기 되돌리기').tap();
  await P.waitForTimeout(150);
  ok('되돌리면 모두 돌아온다', await inked(120, b.y + 340, 400, 180) > 100);
  await write(loop(120, b.y + 340, 700, b.y + 520));
  await P.keyboard.press('Control+c');
  await P.keyboard.press('Escape');
  await tool('필기 붙여넣기').tap();
  await shut();
  ok('담아 두었다가 보고 있는 자리에 붙인다', all().length === 9, String(all().length));
});

await step('글자로 바꾸기', async () => {
  await P.evaluate(() => { window.phone.ink = '3층 회의'; });
  await reopen();
  await tool('올가미').tap();
  await write(loop(120, b.y + 60, 1250, b.y + 700));
  await tool('글자로 바꾸기').tap();
  const box = P.getByLabel('읽은 글');
  await box.waitFor();
  ok('읽은 글을 보여 주고 고칠 수 있다', await box.inputValue() === '3층 회의' || (await box.inputValue()).startsWith('3층 회의\n'), await box.inputValue());
  await box.fill('4층 회의');
  await tb.shot('725-words');
  await P.locator('.words').getByRole('button', { name: '글자로 바꾸기' }).tap();
  await P.waitForTimeout(200);
  await tb.shot('726-text');
  await tool('더 보기').tap();
  const n0 = await P.evaluate(() => window.calls.ink.length);
  ok('획의 모양만 인식기에 넘긴다', n0 >= 1);
  await P.keyboard.press('Escape');
  await shut();
  const l = all();
  ok('필기가 그 자리의 글자로 바뀐다', l.length === 1 && l[0].x?.s === '4층 회의' && l[0].x.h > 20, JSON.stringify(l.map((s) => s.x)));
});

await step('PDF로 저장', async () => {
  await reopen();
  await choose('연필');
  await write(line(200, b.y + 560, 700, b.y + 570, 40, 14), 0.7);
  await choose('붓펜');
  const page = (1123 * b.width) / 794;
  await wheel(page - 350);
  await write(line(300, b.y + 250, 330, b.y + 480), 0.6);
  // 앱은 고른 자리에 나눠 적으므로, 만들어진 파일은 브라우저 저장으로 받아 본다
  await shut();
  const pc = await t.device({ viewport: { width: 1280, height: 820 } });
  const W = pc.page;
  await t.connect(W);
  await W.locator('article').first().click();
  await W.locator('.sheet-open').click();
  await W.getByRole('button', { name: '더 보기' }).click();
  ok('PC에는 글자로 바꾸기가 없지만 필기는 그대로 보인다', await W.locator('.board-layer').first().isVisible());
  const [dl] = await Promise.all([W.waitForEvent('download', { timeout: 15000 }), W.getByRole('button', { name: 'PDF로 저장' }).click()]);
  const bytes = readFileSync(await dl.path());
  const d = await PDFDocument.load(bytes);
  ok('A4로 나누어 저장하고, 경계를 넘은 획은 다음 장에도 있다', d.getPageCount() === 2 && Math.round(d.getPage(1).getWidth()) === 596, `${d.getPageCount()} ${d.getPage(0).getWidth()}`);
  await W.getByRole('button', { name: '필기 닫기' }).click();
  await W.waitForTimeout(300);
  const [fc] = await Promise.all([W.waitForEvent('filechooser'), W.getByRole('button', { name: /파일 첨부/ }).click()]);
  await fc.setFiles({ name: '저장본.pdf', mimeType: 'application/pdf', buffer: bytes });
  await W.waitForTimeout(1200);
  ok('필기를 닫고 바로 파일을 붙여도 필기가 남는다', await W.locator('.sheet-box').count() === 2);
  await W.locator('.sheet-open').nth(1).click({ timeout: 10000 });
  await W.locator('.board-page').waitFor({ timeout: 10000 });
  await W.waitForTimeout(900);
  await pc.shot('727-exported');
  const grey = () => W.evaluate(() => { const c = document.querySelector('.board-layer'); const at = (x) => c.getContext('2d').getImageData(x, c.height / 2, 1, 1).data[0]; return [at(1), at(c.width - 2)].join(); });
  ok('PDF는 읽기 좋은 크기로 열린다', await grey() !== '255,255', await grey());
  await W.getByRole('button', { name: '화면에 맞추기' }).click();
  await W.waitForTimeout(300);
  ok('PDF도 화면에 맞추기를 누르면 가득 찬다', await grey() === '255,255', await grey());
});

await t.finish();
