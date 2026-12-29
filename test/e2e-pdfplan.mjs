// PDF를 스케치와 같은 화면에서 열어 필기하고, 축척을 맞추고, 그 위에 제도하기
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { devices, fakeAndroid, start } from './e2e-lib.mjs';
import { planPdf } from './plan-pdf.ts';
import { createServer } from 'vite';

const out = process.argv[2] ?? 'test-shots';
const t = await start('pdfplan', 9421, out);
const { mock, ok, step } = t;
const PT = 72 / 25.4;
mock.put('/도면/현장.pdf', Buffer.from(planPdf({ per: 100 })));
/** 서랍의 기본 블록을 그대로 그려 넣는다 */
const dev = await createServer({ server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
const { BASE } = await dev.ssrLoadModule('/src/sheet/symbase.ts');
await dev.close();

/** 치수 없이 위생기구와 가구만 있는 도면. 1/98.7이고 두 번째 쪽은 치수가 있는 1/50, 세 번째는 선이 없다. */
async function blocksPdf(per = 98.7) {
  const d = await PDFDocument.create();
  const p = d.addPage([842, 595]);
  const k = PT / per;
  const line = (l) => { for (let i = 2; i < l.length; i += 2) p.drawLine({ start: { x: 60 + l[i - 2] * k, y: 535 - l[i - 1] * k }, end: { x: 60 + l[i] * k, y: 535 - l[i + 1] * k }, thickness: 0.4, color: rgb(0, 0, 0) }); };
  const put = (id, x, y, turn = 0) => {
    const s = BASE.find((b) => b.id === `std:${id}`);
    const f = s.mm / 4000;
    const a = (turn * Math.PI) / 2;
    for (const l of s.l) line(l.flatMap((_, i) => { if (i % 2) return []; const [u, v] = [(l[i] - s.w / 2) * f, (l[i + 1] - s.h / 2) * f]; return [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)]; }));
  };
  line([3000, 3000, 8000, 3000, 8000, 6200, 3000, 6200, 3000, 3000]);
  put('toilet', 3600, 3355); put('toilet', 4700, 3355); put('toilet', 7650, 4400, 1); put('basin', 5000, 5975, 2); put('basin', 6000, 5975, 2);
  const [two] = await d.copyPages(await PDFDocument.load(planPdf({ per: 200, paper: [842, 595], fit: 0.8 })), [0]);
  d.addPage(two);
  const s = d.addPage([842, 595]);
  s.drawText('memo only', { x: 80, y: 400, size: 30, font: await d.embedFont(StandardFonts.Helvetica) });
  return Buffer.from(await d.save());
}

const tb = await t.device({ viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, init: fakeAndroid });
const P = tb.page;
await t.connect(P);
const cdp = await tb.ctx.newCDPSession(P);
const wait = (ms) => P.waitForTimeout(ms);
const pen = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.5 });
const draw = async (c, hold = false) => {
  await pen('mousePressed', ...c[0]);
  for (let i = 1; i < c.length; i++) for (let k = 1; k <= 12; k++) await pen('mouseMoved', c[i - 1][0] + ((c[i][0] - c[i - 1][0]) * k) / 12, c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * k) / 12);
  if (hold) await wait(520);
  await pen('mouseReleased', ...c[c.length - 1]);
  await wait(80);
};
const dab = async (x, y) => { await pen('mousePressed', x, y); await wait(40); await pen('mouseReleased', x, y); await wait(120); };
const sheet = P.locator('.sheet');
const tool = (name) => sheet.getByRole('button', { name, exact: true });
const card = P.locator('.scale-card');
const ink = () => JSON.parse(mock.text([...mock.files.keys()].filter((k) => k.endsWith('.ink')).at(-1)));
const menu = async (name) => { await tool('더 보기').tap(); await P.locator('.popover').getByRole('button', { name }).tap(); };
/** 쪽이 모두 보일 때 쪽의 pt 자리를 화면의 자리로 */
let at = null;
const look = async (w = 842, h = 595) => {
  await tool('화면에 맞추기').tap();
  await wait(250);
  const b = await P.locator('.board').boundingBox();
  // 필기에서는 폭에 가득 차고, 제도에서는 한 쪽이 모두 보인다
  const wide = await tool('블록').count() === 0;
  const k = wide ? b.width / w : Math.min((b.width - 24) / w, (b.height - 24) / h);
  at = wide ? (x, y) => [b.x + x * k, b.y + y * k] : (x, y) => [b.x + b.width / 2 + (x - w / 2) * k, b.y + b.height / 2 + (y - h / 2) * k];
};
const attach = async (title, name, buffer) => {
  await P.locator('.fab-row').getByRole('button', { name: '새 메모' }).tap();
  await P.locator('.ProseMirror').waitFor();
  await P.getByLabel('제목', { exact: true }).fill(title);
  const unfold = P.getByRole('button', { name: '서식 도구 펼치기' });
  if (await unfold.count()) await unfold.tap();
  const [fc] = await Promise.all([P.waitForEvent('filechooser'), P.getByRole('button', { name: /파일 첨부/ }).click()]);
  await fc.setFiles({ name, mimeType: 'application/pdf', buffer });
  await P.locator('.sheet-open img').waitFor({ timeout: 60000 });
};
const enter = async () => { await P.locator('.sheet-open').first().tap(); await tool('재기').waitFor(); await wait(500); };
const leave = async () => { await tool('필기 닫기').tap(); await wait(400); await t.synced(P); };

await step('PDF도 스케치와 같은 도구줄로 열리고, 펜을 대면 바로 써진다', async () => {
  await attach('화장실 도면', '화장실.pdf', await blocksPdf());
  await enter();
  ok('스케치의 도구줄이 보인다', await P.locator('.kit').count() === 1 && await P.locator('.sheet-bar').count() === 0);
  ok('처음에는 옮기는 손이다', await tool('이동').getAttribute('aria-pressed') === 'true');
  await look();
  await tb.shot('open');
  await draw([at(500, 100), at(700, 110)]);
  ok('펜을 대면 펜으로 바뀐다', await tool('펜').getAttribute('aria-pressed') === 'true' && await tool('필기 되돌리기').isEnabled());
  await tool('더 보기').tap();
  ok('더 보기 맨 위에 파일 이름이 있다', (await P.locator('.popover .menu-name').textContent()) === '화장실.pdf');
  await P.keyboard.press('Escape');
});

await step('제도로 바꾸면 도면에서 블록을 찾아 축척을 제안한다', async () => {
  await tool('제도').tap();
  await card.waitFor();
  await card.getByRole('button', { name: '이 축척으로' }).waitFor({ timeout: 30000 });
  await wait(300);
  await tb.shot('offer');
  const text = await card.textContent();
  ok('찾은 블록으로 1/98.7에 가까운 축척을 낸다', /1\/9[89](\.\d)?/.test(text) && text.includes('양변기 3개') && text.includes('세면대 2개'), text);
  ok('찾은 블록이 도면 위에 겹쳐 보인다', await P.evaluate(() => {
    const c = document.querySelectorAll('.board-layer')[1];
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 120 && d[i] > 180 && d[i + 1] < 110) n++;
    return n > 200;
  }));
  await card.getByRole('button', { name: '이 축척으로' }).tap();
  await tool('제도펜').waitFor();
  await wait(400);
  await tb.shot('plan');
  ok('밝은 바탕에 도면을 둔 채 제도의 도구가 나온다', await P.locator('.sheet.dusk').count() === 0 && await tool('블록').count() === 1 && await tool('OSNAP').count() === 1);
  ok('제도하는 동안 가로로 붙잡는다', JSON.stringify(await P.evaluate(() => window.calls.lie)) === '[false,true]', JSON.stringify(await P.evaluate(() => window.calls.lie)));
});

/** 펜 서랍이 열려 도면을 가리면 접는다 */
const take = async (name) => { await tool(name).tap(); await wait(80); if (await P.locator('.tray').count()) await tool(name).tap(); };
const K = PT / 98.7;
const M = (x, y) => at(60 + x * K, 60 + y * K);
/** 저장된 제도의 좌표를 PDF에 그려진 도면의 mm로 */
const real = (plan, n) => ((n / plan.size[0]) * 842 - 60) / K;
const lies = () => P.evaluate(() => window.calls.lie);
const near = (a, b, d) => Math.abs(a - b) <= d;

await step('PDF 위에 벽을 긋고 블록을 놓는다', async () => {
  await look();
  await take('펜');
  await draw([M(3040, 3030), M(7960, 2980)], true);
  await take('제도펜');
  // 제도펜의 첫 점도 PDF의 모서리에 달라붙는다
  await draw([M(3030, 6170), M(7900, 6230)]);
  await tb.shot('wall');
  await tool('블록').tap();
  await sheet.getByRole('button', { name: /^양변기/ }).first().tap();
  await dab(...M(5600, 4600));
  await wait(200);
  await tb.shot('drawn');
  await tool('필기').tap();
  await tool('재기').waitFor();
  await wait(300);
  await tb.shot('back');
  ok('필기로 돌아가면 가로 고정이 풀린다', (await lies()).at(-1) === false);
  await leave();
  const d = ink();
  const plan = d.plans?.[0];
  ok('제도한 것이 쪽마다 따로 저장된다', d.pages[0].length === 1 && plan?.pages[0].length === 3 && plan.under === undefined && near(plan.per / 98.7, 1, 0.015), JSON.stringify(plan)?.slice(0, 400));
  const [wall, rule] = plan.pages[0].filter((s) => s.g && !s.y).map((s) => s.g.p.map((n) => real(plan, n)));
  ok('벽의 끝이 PDF의 모서리에 달라붙는다', [3000, 3000, 8000, 3000].every((n, i) => near(wall[i], n, 4)), JSON.stringify(wall));
  ok('제도펜도 달라붙는다', [3000, 6200, 8000, 6200].every((n, i) => near(rule[i], n, 4)), JSON.stringify(rule));
  const sym = plan.pages[0].find((s) => s.y);
  const std = BASE.find((b) => b.id === sym.y.id);
  ok('블록은 실제 크기로 놓인다', near(Math.hypot(sym.g.p[2] - sym.g.p[0], sym.g.p[3] - sym.g.p[1]) * 10, (std.mm * std.w) / 4000, 2), JSON.stringify(sym.g.p));
  ok('메모의 미리보기에도 제도한 것이 보인다', await P.evaluate(async () => {
    const i = document.querySelector('.sheet-open img');
    await i.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [i.naturalWidth, i.naturalHeight];
    const g = c.getContext('2d');
    g.drawImage(i, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let k = 0; k < d.length; k += 4) if (d[k + 1] - d[k] > 60 && d[k + 1] - d[k + 2] > 30) n++;
    return n > 100;
  }));
});

await step('다른 쪽으로 넘기면 그 쪽의 축척을 따로 알아본다', async () => {
  await enter();
  await tool('제도').tap();
  await tool('블록').waitFor();
  ok('맞춰 둔 쪽은 다시 묻지 않는다', await card.count() === 0);
  await sheet.getByRole('button', { name: '다음 쪽' }).tap();
  await card.waitFor();
  await card.getByText(/적힌 치수/).waitFor({ timeout: 20000 });
  const text = await card.textContent();
  await tb.shot('second');
  ok('두 번째 쪽은 적힌 치수로 1/250을 낸다', text.includes('2쪽의') && text.includes('1/250') && /적힌 치수 \d+곳 가운데 \d+곳/.test(text), text);
  await card.getByLabel('모든 쪽에 적용').tap();
  await card.getByRole('button', { name: '이 축척으로' }).tap();
  await tool('블록').waitFor();
  await wait(300);
  await sheet.getByRole('button', { name: '앞 쪽' }).tap();
  await wait(500);
  await tb.shot('all');
  await leave();
  const d = ink();
  const plan = d.plans[0];
  const wall = plan.pages[0].find((s) => s.g && !s.y).g.p.map((n) => real(plan, n));
  ok('모든 쪽에 적용하면 세 쪽이 같은 축척이 된다', [0, 1, 2].every((i) => near(d.scale[i] * PT, 250, 0.5)) && near(plan.per, 250, 0.5), JSON.stringify(d.scale));
  ok('축척이 바뀌어도 그린 것은 PDF의 같은 자리에 있다', [3000, 3000, 8000, 3000].every((n, i) => near(wall[i], n, 4)), JSON.stringify(wall));
  const sym = plan.pages[0].find((s) => s.y);
  const std = BASE.find((b) => b.id === sym.y.id);
  ok('블록은 새 축척의 실제 크기가 된다', near(Math.hypot(sym.g.p[2] - sym.g.p[0], sym.g.p[3] - sym.g.p[1]) * 10, (std.mm * std.w) / 4000, 2));
});

await step('블록을 끌어 크기를 맞추면 축척이 정해진다', async () => {
  await enter();
  await look();
  await menu(/^축척 맞추기/);
  await card.getByRole('button', { name: '직접 맞추기' }).tap({ timeout: 30000 });
  await wait(300);
  await tb.shot('own');
  await card.getByRole('button', { name: '블록으로 맞추기' }).tap();
  await sheet.getByRole('button', { name: /^양변기/ }).first().tap();
  await card.getByText('모서리를 끌어').waitFor();
  await wait(300);
  const first = await card.locator('b').innerText();
  await tb.shot('probe');
  ok('고른 블록이 지금 축척대로 놓인다', /^1\/9[89]/.test(first), first);
  // 블록의 자리를 분홍 선에서 찾는다
  const pink = () => P.evaluate(() => {
    const c = document.querySelectorAll('.board-layer')[1];
    const r = c.getBoundingClientRect();
    const k = c.width / r.width;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let [x0, y0, x1, y1] = [1e9, 1e9, -1, -1];
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const i = (y * c.width + x) * 4; if (d[i + 3] > 120 && d[i] > 180 && d[i + 1] < 110) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
    return [r.left + x0 / k, r.top + y0 / k, r.left + x1 / k, r.top + y1 / k];
  });
  let b = await pink();
  // 첫 번째 양변기(가운데 3600, 3355) 위로 옮기고, 왼쪽 위를 물통의 모서리에 맞춘 다음 오른쪽 아래를 두 배로 끈다
  await pen('mousePressed', (b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
  const to = M(3600, 3355);
  for (let i = 1; i <= 10; i++) await pen('mouseMoved', (b[0] + b[2]) / 2 + ((to[0] - (b[0] + b[2]) / 2) * i) / 10, (b[1] + b[3]) / 2 + ((to[1] - (b[1] + b[3]) / 2) * i) / 10);
  await pen('mouseReleased', ...to);
  await wait(200);
  b = await pink();
  ok('끌면 도면의 같은 자리로 옮겨진다', near((b[0] + b[2]) / 2, to[0], 6) && near((b[1] + b[3]) / 2, to[1], 6), JSON.stringify([b, to]));
  await pen('mousePressed', b[2], b[3]);
  for (let i = 1; i <= 10; i++) await pen('mouseMoved', b[2] + ((b[2] - b[0]) * i) / 10, b[3] + ((b[3] - b[1]) * i) / 10);
  await pen('mouseReleased', b[2] + (b[2] - b[0]), b[3] + (b[3] - b[1]));
  await wait(200);
  const twice = await card.locator('b').innerText();
  ok('두 배로 키우면 축척의 분모가 반이 된다', near(Number(twice.slice(2)), 49.5, 2.5), twice);
  await tb.shot('probe-2');
  await card.getByRole('button', { name: '90° 돌리기' }).tap();
  await card.getByRole('button', { name: '뒤집기' }).tap();
  ok('돌리고 뒤집어도 축척은 그대로다', await card.locator('b').innerText() === twice);
  await card.getByRole('button', { name: '이 축척으로' }).tap();
  await card.waitFor({ state: 'detached' });
  await tool('더 보기').tap();
  ok('더 보기에 지금 축척이 보인다', (await P.locator('.popover').getByRole('button', { name: /^축척 맞추기/ }).innerText()).includes(twice));
  await P.keyboard.press('Escape');
  await leave();
  ok('계산한 값 그대로 저장된다', near(ink().scale[0] * PT, Number(twice.slice(2)), 0.06) && near(ink().plans[0].per, Number(twice.slice(2)), 0.06), JSON.stringify([ink().scale, twice]));
});

await step('선이 없는 쪽은 직접 맞추게 하고, 두 점으로도 맞춘다', async () => {
  await enter();
  await tool('제도').tap();
  await sheet.getByRole('button', { name: '다음 쪽' }).waitFor();
  await sheet.getByRole('button', { name: '다음 쪽' }).tap();
  await wait(300);
  await sheet.getByRole('button', { name: '다음 쪽' }).tap();
  await wait(500);
  ok('마지막 쪽에서는 더 넘기지 않는다', await sheet.getByRole('button', { name: '다음 쪽' }).isDisabled());
  await menu(/^축척 맞추기/);
  await card.getByText('저절로 알아낼 수 없습니다').waitFor();
  await tb.shot('scan');
  await card.getByRole('button', { name: '두 점으로 맞추기' }).tap();
  await look();
  await dab(...at(100, 300));
  await dab(...at(500, 300));
  await tb.shot('two-points');
  await P.getByLabel('실제 길이(mm)').fill('8000');
  await P.getByRole('button', { name: '맞추기', exact: true }).tap();
  await wait(500);
  await tb.shot('points');
  ok('맞춘 다음에는 하던 제도로 돌아간다', await tool('블록').count() === 1 && await P.locator('.gauge').count() === 0);
  await leave();
  // 400pt가 8000 mm이면 1pt는 20 mm
  ok('두 점의 길이로 그 쪽의 축척만 정해진다', near(ink().scale[2], 20, 0.15) && !near(ink().scale[0], 20, 1), JSON.stringify(ink().scale));
});

await step('가로 고정은 더 보기에서 풀 수 있고, 풀어 둔 것을 기억한다', async () => {
  await enter();
  await tool('제도').tap();
  await tool('블록').waitFor();
  ok('제도하면 가로로 붙잡는다', (await lies()).at(-1) === true);
  await menu('가로 고정 해제');
  await wait(150);
  ok('풀면 바로 놓아준다', (await lies()).at(-1) === false);
  await leave();
  await enter();
  await tool('제도').tap();
  await tool('블록').waitFor();
  await wait(150);
  ok('풀어 둔 것을 기억한다', (await lies()).at(-1) === false);
  await menu('가로로 고정');
  await wait(150);
  ok('다시 고정할 수 있다', (await lies()).at(-1) === true);
  await leave();
  ok('닫으면 풀린다', (await lies()).at(-1) === false);
});

await step('지우개와 올가미는 다른 쪽 그림을 건드리지 않고 알려 준다', async () => {
  await enter();
  await look();
  await take('지우개');
  await draw([M(5000, 2700), M(5000, 3300)]);
  await P.getByText(/제도로 그린 것/).waitFor({ timeout: 3000 });
  await tb.shot('other');
  await tool('제도').tap();
  await tool('블록').waitFor();
  await look();
  await tool('지우개').tap();
  if (await P.locator('.popover, .tray').count()) await P.keyboard.press('Escape');
  await draw([M(5000, 2700), M(5000, 3300)]);
  await wait(200);
  await tool('필기 되돌리기').tap();
  await tool('필기 다시 실행').tap();
  await leave();
  ok('제도에서는 벽이 지워지고 되돌리기도 된다', ink().plans[0].pages[0].length === 2 && ink().pages[0].length === 1, JSON.stringify(ink().plans[0].pages[0].map((s) => s.g)));
});

/** 다른 프로그램(poppler)으로 한 쪽을 그려 초록 점을 센다 */
const green = (data, page = 1) => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-pdf-'));
  writeFileSync(join(dir, 'a.pdf'), data);
  execFileSync('pdftoppm', ['-r', '72', '-f', String(page), '-l', String(page), '-singlefile', join(dir, 'a.pdf'), join(dir, 'p')]);
  const b = readFileSync(join(dir, 'p.ppm')).subarray(-842 * 595 * 3);
  let n = 0;
  for (let i = 0; i < b.length; i += 3) if (b[i + 1] - b[i] > 60 && b[i + 1] - b[i + 2] > 30) n++;
  return n;
};

const pc = await t.device({ viewport: { width: 1280, height: 820 } });
const D = pc.page;
await t.connect(D);
await step('PC에서 이어 그리고, 합친 PDF로 내보낸다', async () => {
  await D.locator('article, .tree-list .item, .note-row').filter({ hasText: '화장실 도면' }).first().click();
  await D.locator('.sheet-open').click();
  const T = (name) => D.locator('.sheet').getByRole('button', { name, exact: true });
  await T('재기').waitFor();
  await wait(700);
  await pc.shot('pc-note');
  ok('PC에서도 스케치의 도구줄이고 마우스는 옮기는 손이다', await D.locator('.kit').count() === 1 && await T('이동').getAttribute('aria-pressed') === 'true');
  await T('제도').click();
  await T('블록').waitFor();
  await wait(400);
  await pc.shot('pc-plan');
  await T('더 보기').click();
  ok('PDF 위에서는 도면 깔기와 A4 축척이 없다', await D.locator('.popover').getByText(/PDF 도면 깔기|A4/).count() === 0);
  await pc.shot('pc-more');
  const [dl] = await Promise.all([D.waitForEvent('download', { timeout: 15000 }), D.getByRole('button', { name: '필기를 얹어 PDF로 저장' }).click()]);
  const bytes = readFileSync(await dl.path());
  ok('내보낸 PDF에 제도한 것이 얹혀 있다', green(bytes) > 100, String(green(bytes)));
  ok('쪽 수와 크기는 원본 그대로다', (await PDFDocument.load(bytes)).getPageCount() === 3 && Math.round((await PDFDocument.load(bytes)).getPage(0).getWidth()) === 842);
  await T('필기 닫기').click();
  await D.locator('.editor-top').getByRole('button', { name: '닫기' }).click();
});

await step('Drive의 PDF도 같은 화면에서 제도하고, 파일에 저장한다', async () => {
  const T = (name) => D.locator('.sheet').getByRole('button', { name, exact: true });
  const row = () => D.locator('.drive-row').filter({ hasText: '현장.pdf' });
  await D.locator('.side').getByRole('button', { name: 'Drive', exact: true }).click();
  await D.locator('.drive-row').filter({ hasText: '도면' }).first().locator('.drive-open').click();
  await row().locator('.drive-open').click();
  await T('재기').waitFor({ timeout: 10000 });
  await wait(600);
  ok('스케치의 도구줄로 열린다', await D.locator('.kit').count() === 1);
  await T('제도').click();
  const c = D.locator('.scale-card');
  await c.getByText('1/100').waitFor({ timeout: 20000 });
  await c.getByRole('button', { name: '이 축척으로' }).click();
  await T('블록').waitFor();
  await T('화면에 맞추기').click();
  await wait(300);
  const b = await D.locator('.board').boundingBox();
  const k = Math.min((b.width - 24) / 2384, (b.height - 24) / 1684);
  const px = (x, y) => [b.x + b.width / 2 + (x - 1192) * k, b.y + b.height / 2 + (y - 842) * k];
  // 도면의 바깥벽은 (150, 150)에서 오른쪽으로 14,400 mm
  const [p0, p1] = [px(150, 150), px(150 + 144 * PT, 150)];
  await T('펜').click();
  await wait(80);
  if (await D.locator('.tray').count()) await T('펜').click();
  await D.mouse.move(p0[0] + 3, p0[1] + 2);
  await D.mouse.down();
  await D.mouse.move(p1[0] - 3, p1[1] + 1, { steps: 14 });
  await wait(520);
  await D.mouse.up();
  await wait(200);
  await pc.shot('drive-plan');
  await T('필기 닫기').click();
  const ask = D.getByRole('dialog', { name: '저장할지 묻기' });
  await ask.getByRole('button', { name: '이 파일에 저장' }).click();
  await D.locator('.toast', { hasText: '필기를 PDF에 저장했습니다' }).waitFor();
  const saved = mock.files.get('/도면/현장.pdf').data;
  const list = (await PDFDocument.load(saved)).getPage(0).node.Annots()?.asArray() ?? [];
  ok('파일에 제도한 것이 들어간다', list.length === 1, String(list.length));
  await row().locator('.drive-open').click();
  await T('재기').waitFor({ timeout: 10000 });
  await T('제도').click();
  await T('블록').waitFor();
  await wait(400);
  await pc.shot('drive-again');
  ok('다시 열면 축척을 묻지 않고 이어서 고칠 수 있다', await D.locator('.scale-card').count() === 0);
  await T('필기 닫기').click();
});

await step('휴대폰 세로와 가로에서 축척 칸의 단추가 모두 보인다', async () => {
  for (const [w, h] of [[393, 800], [320, 640], [800, 360]]) {
    const m = await t.device({ ...devices['Galaxy S9+'], viewport: { width: w, height: h }, screen: { width: w, height: h }, init: fakeAndroid });
    const F = m.page;
    await t.connect(F);
    await F.waitForTimeout(400);
    const drive = F.locator('.side').getByRole('button', { name: 'Drive', exact: true });
    if (!(await drive.evaluate((e) => e.getBoundingClientRect().x >= 0 && !!e.offsetWidth))) { await F.getByRole('button', { name: /메뉴/ }).first().tap(); await F.waitForTimeout(300); }
    await drive.tap();
    await F.locator('.drive-row').filter({ hasText: '도면' }).first().locator('.drive-open').tap();
    await F.locator('.drive-row').filter({ hasText: '현장.pdf' }).locator('.drive-open').tap();
    await F.locator('.kit').getByRole('button', { name: '더 보기', exact: true }).tap();
    await F.locator('.popover').getByRole('button', { name: /^축척 맞추기/ }).tap();
    const c = F.locator('.scale-card');
    await c.getByText('1/100').waitFor({ timeout: 20000 });
    const inside = () => c.locator('button, p').evaluateAll((l) => l.every((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5; }));
    ok(`${w}×${h}: 제안`, await inside());
    await m.shot(`card-${w}`);
    await c.getByRole('button', { name: '직접 맞추기' }).tap();
    ok(`${w}×${h}: 직접 맞추기`, await inside());
    await m.shot(`own-${w}`);
    await m.ctx.close();
  }
});

await t.finish();
