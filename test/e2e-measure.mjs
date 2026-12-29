// 도면에서 길이와 면적 재기 시험: node test/e2e-measure.mjs [스크린샷 폴더] [시험할 DWG]
import { readFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { devices, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('measure', 8880);
const dwg = process.argv[3];

/** 6000 × 4000 방과 가운데 벽 하나. 단위 번호를 바꿔 볼 수 있다. */
const dxf = (unit) => {
  const line = (a, b, c, d) => `  0\nLINE\n  8\n0\n 10\n${a}\n 20\n${b}\n 30\n0\n 11\n${c}\n 21\n${d}\n 31\n0\n`;
  const walls = [[0, 0, 6000, 0], [6000, 0, 6000, 4000], [6000, 4000, 0, 4000], [0, 4000, 0, 0], [2500, 0, 2500, 4000]];
  return Buffer.from(`  0\nSECTION\n  2\nHEADER\n  9\n$ACADVER\n  1\nAC1015\n  9\n$INSUNITS\n 70\n${unit}\n  0\nENDSEC\n  0\nSECTION\n  2\nENTITIES\n${walls.map((w) => line(...w)).join('')}  0\nENDSEC\n  0\nEOF\n`);
};
async function makePdf() {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (const n of [1, 2]) {
    const p = d.addPage([842, 595]);
    p.drawText(`plan ${n} S=1/100`, { x: 60, y: 540, size: 16, font: f });
    // 1:100에서 6000 × 3000
    p.drawRectangle({ x: 100, y: 200, width: 170.079 * 1, height: 85.039, borderWidth: 1, borderColor: rgb(0, 0, 0) });
  }
  return Buffer.from(await d.save());
}

const pc = await device({ viewport: { width: 1280, height: 820 } });
const P = pc.page;
const attach = async (page, name, mimeType, buffer) => {
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /파일 첨부/ }).click()]);
  await fc.setFiles({ name, mimeType, buffer });
};
const open = async (page, title, name, buffer) => {
  await page.getByRole('button', { name: '새 메모' }).first().click();
  await page.locator('.ProseMirror-focused').waitFor();
  await page.getByLabel('제목', { exact: true }).fill(title);
  await attach(page, name, '', buffer);
  await page.locator('.sheet-open img').waitFor({ timeout: 60000 });
  await page.locator('.sheet-open').click();
  await tool(page, '재기').waitFor();
  await page.waitForTimeout(600);
};
const tool = (page, name) => page.locator(':is(.sheet-bar, .kit, .held)').getByRole('button', { name, exact: true });
const close = async (page) => {
  await page.getByRole('button', { name: '필기 닫기' }).click();
  await page.locator('.editor-top').getByRole('button', { name: '닫기' }).click();
};
const value = (page) => page.locator('.gauge-value b').innerText();
/** 어두운 선이 차지하는 상자(화면 좌표) */
const inkBox = (page) => page.evaluate(() => {
  const c = document.querySelector('.board-layer');
  const r = c.getBoundingClientRect();
  const k = c.width / r.width;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let [x0, y0, x1, y1] = [1e9, 1e9, -1, -1];
  // 쪽 바깥은 비어 있다. 쪽 가장자리의 섞인 점은 뺀다.
  const edge = (x, y) => [[2, 0], [-2, 0], [0, 2], [0, -2]].some(([a, b]) => !d[((y + b) * c.width + x + a) * 4 + 3]);
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const i = (y * c.width + x) * 4;
    if (d[i + 3] && d[i] < 215 && Math.abs(d[i] - d[i + 2]) < 12 && !edge(x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  return [r.left + x0 / k, r.top + y0 / k, r.left + x1 / k, r.top + y1 / k];
});
const inks = () => [...mock.files.keys()].filter((k) => k.endsWith('.ink'));
const lastInk = () => JSON.parse(mock.text(inks().at(-1)));

await connect(P);
let room;

await step('도면에서 길이', async () => {
  await open(P, '방 도면', '방.dxf', dxf(4));
  await tool(P, '재기').click();
  await P.waitForTimeout(700);
  room = await inkBox(P);
  const [x0, y0, x1, y1] = room;
  ok('무엇을 하면 되는지 알려 준다', (await P.locator('.gauge').innerText()).includes('두 끝을 찍으세요'));
  // 모서리에서 조금 벗어나게 눌러도 끝점에 붙는다
  await P.mouse.click(x0 + 6, y1 - 5);
  await P.mouse.move(x1 - 7, y1 + 4);
  await pc.shot('m1-hover');
  await P.mouse.click(x1 - 7, y1 + 4);
  ok('끝점에 붙어 정확한 길이가 나온다', await value(P) === '6,000 mm', await value(P));
  await P.mouse.click(x1 - 5, y0 + 6);
  ok('이어 찍으면 더해진다', await value(P) === '10,000 mm' && (await P.locator('.gauge').innerText()).includes('2구간'), await value(P));
  await pc.shot('m2-length');
  await P.keyboard.press('Backspace');
  ok('Backspace로 한 점을 지운다', await value(P) === '6,000 mm');
  await P.keyboard.press('Control+z');
  await P.keyboard.press('Escape');
  ok('Esc는 재던 것만 비우고 도면은 닫지 않는다', await P.locator('.sheet').count() === 1 && await P.locator('.gauge-value').count() === 0);
  // 가운데 벽까지: 수선의 발
  await P.mouse.click(x0 + 4, (y0 + y1) / 2 + 60);
  const wall = x0 + (x1 - x0) * (2500 / 6000);
  await P.mouse.click(wall + 5, (y0 + y1) / 2 + 70);
  const v = Number((await value(P)).replace(/\D/g, ''));
  ok('벽까지 수직으로 잰다', v === 2500, String(v));
  await P.keyboard.press('Enter');
  await P.waitForTimeout(300);
  ok('Enter로 남기면 되돌릴 수 있는 필기가 된다', await P.getByRole('button', { name: '필기 되돌리기' }).isEnabled() && await P.locator('.gauge-value').count() === 0);
});

await step('도면에서 면적', async () => {
  const [x0, y0, x1, y1] = room;
  const wall = x0 + (x1 - x0) * (2500 / 6000);
  await tool(P, '면적').click();
  for (const [x, y] of [[wall, y0], [x1, y0], [x1, y1]]) await P.mouse.click(x, y);
  await P.mouse.click(wall, y1);
  ok('면적과 평, 둘레가 나온다', await value(P) === '14.00 m²' && (await P.locator('.gauge').innerText()).includes('4.23평 · 둘레 15.00 m'), await P.locator('.gauge').innerText());
  // 찍은 점을 끌어 옮긴다
  await P.mouse.move(wall, y1);
  await P.mouse.down();
  await P.mouse.move(x0 + 60, y1 - 30, { steps: 5 });
  await P.mouse.move(x0 + 3, y1 - 2, { steps: 5 });
  await P.mouse.up();
  ok('찍은 점을 끌면 값이 따라 바뀐다', await value(P) === '19.00 m²', await value(P));
  await pc.shot('m3-area');
  await P.getByRole('button', { name: '남기기' }).click();
  await P.waitForTimeout(500);
  await pc.shot('m4-kept');
  await P.getByRole('button', { name: '더 보기' }).click();
  const [dl] = await Promise.all([P.waitForEvent('download', { timeout: 15000 }), P.getByRole('button', { name: '필기를 얹어 PDF로 저장' }).click()]);
  const bytes = readFileSync(await dl.path());
  ok('PDF로 내보내면 치수도 함께 나온다', (await PDFDocument.load(bytes)).getPageCount() === 1);
  await close(P);
  await synced(P);
  const ink = lastInk();
  ok('남긴 치수가 드롭박스에 저장된다', ink.pages[0].map((s) => s.n?.[0].s).join('|') === '2,500 mm|19.00 m²', JSON.stringify(ink.pages[0]));
  await open(P, '치수 확인', 'again.pdf', bytes);
  await pc.shot('m5-exported');
  await close(P);
});

await step('단위가 이상한 도면', async () => {
  await open(P, '단위', '단위.dxf', dxf(6));
  await tool(P, '재기').click();
  ok('짐작한 단위임을 알린다', (await P.locator('.gauge').innerText()).includes('mm로 보았습니다'));
  await tool(P, '길이').click();
  await P.waitForTimeout(700);
  const [x0, , x1, y1] = await inkBox(P);
  await P.mouse.click(x0, y1);
  await P.mouse.click(x1, y1);
  ok('mm로 본 값', await value(P) === '6,000 mm', await value(P));
  await P.locator(':is(.sheet-bar, .kit, .held)').getByRole('button', { name: '도면 단위' }).click();
  await P.getByRole('button', { name: '도면의 1이 1 cm' }).click();
  ok('단위를 바꾸면 값도 바뀐다', await value(P) === '60,000 mm', await value(P));
  await close(P);
  await synced(P);
  ok('바꾼 단위를 기억한다', Object.keys(lastInk().scale ?? {}).length === 1);
});

await step('PDF', async () => {
  await open(P, 'PDF 도면', '평면.pdf', await makePdf());
  const was = await inkBox(P);
  const spots = [];
  const spot = async (what) => { await P.waitForTimeout(350); const x = await inkBox(P); spots.push([what, Math.round((x[0] - was[0]) * 10) / 10, Math.round((x[1] - was[1]) * 10) / 10]); };
  await tool(P, '재기').click();
  await P.getByLabel('축척 맞추기').waitFor();
  await spot('재기');
  const tallest = (await P.locator('.gauge').boundingBox()).height;
  await P.mouse.click(was[0] + 200, was[1] + 120);
  await spot('첫 점');
  const shortest = (await P.locator('.gauge').boundingBox()).height;
  await P.mouse.click(was[0] + 420, was[1] + 120);
  await spot('둘째 점');
  await P.getByRole('button', { name: '한 점 지우기' }).click();
  await P.getByRole('button', { name: '한 점 지우기' }).click();
  await spot('모두 지움');
  await tool(P, '이동').click();
  await spot('재기를 끝냄');
  ok('재는 동안 아래 칸의 높이가 바뀌어도 도면은 움직이지 않는다', spots.every(([, x, y]) => Math.abs(x) < 1.5 && Math.abs(y) < 1.5) && tallest !== shortest, JSON.stringify([spots, tallest, shortest]));
  await tool(P, '재기').click();
  await pc.shot('m6-fit');
  await P.getByRole('button', { name: '1:100' }).click();
  await P.waitForTimeout(500);
  const [, , , y1] = await inkBox(P);
  // 가장 아래에 있는 어두운 점은 네모의 아래 변이다
  const unit = (await P.locator('.board').boundingBox()).width - 24;
  const left = await P.evaluate((y) => {
    const c = document.querySelector('.board-layer');
    const r = c.getBoundingClientRect();
    const k = c.width / r.width;
    const d = c.getContext('2d').getImageData(0, Math.round((y - r.top) * k) - 6, c.width, 1).data;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i] < 100) return r.left + i / 4 / k;
    return -1;
  }, y1);
  const at = (n) => left + 0.5 + (n * unit) / 842;
  await P.mouse.click(at(0), y1 - 1);
  await P.mouse.click(at(170.079), y1 - 1);
  const v = Number((await value(P)).replace(/\D/g, ''));
  ok('축척 1:100으로 잰 값은 어림값으로 나온다', (await value(P)).startsWith('~') && Math.abs(v - 6000) < 80, await value(P));
  await pc.shot('m7-pdf');
  await P.keyboard.press('Escape');
  // 두 점으로 다시 맞춘다
  await P.locator(':is(.sheet-bar, .kit, .held)').getByRole('button', { name: /1:100/ }).click();
  await pc.shot('m7b-refit');
  await P.mouse.click(at(0), y1 - 1);
  await P.mouse.click(at(170.079), y1 - 1);
  await P.getByLabel('실제 길이(mm)').fill('12,000');
  await P.getByLabel('모든 쪽에 적용').check();
  await P.getByRole('button', { name: '맞추기', exact: true }).click();
  const name = await P.locator(':is(.sheet-bar, .kit, .held)').getByRole('button', { name: /^1:/ }).innerText();
  ok('아는 치수로 축척을 맞춘다', /^1:(19[7-9]|20[0-3])$/.test(name), name);
  await close(P);
  await synced(P);
  ok('모든 쪽의 축척을 저장한다', Object.keys(lastInk().scale).length === 2);
});

/** 도구를 하나씩 바꾸며 도구 줄의 높이와 도구들의 줄 수를 잰다 */
const bars = async (page) => {
  const seen = new Set();
  let off = '';
  for (const n of ['이동', '펜', '형광펜', '지우개', '올가미', '재기', '펜']) {
    await tool(page, n).click();
    await page.waitForTimeout(80);
    const x = await page.locator('.sheet-bar').evaluate((b) => {
      const t = b.querySelector('.sheet-tools'), side = b.querySelector('.sheet-side').getBoundingClientRect(), r = b.getBoundingClientRect();
      return { h: r.height, rows: new Set([...t.children].filter((e) => e.offsetHeight).map((e) => { const q = e.getBoundingClientRect(); return Math.round((q.top + q.height / 2) / 8); })).size, in: side.right <= innerWidth + 0.5 && [...t.children].every((e) => e.offsetHeight <= t.clientHeight + 1) };
    });
    seen.add(Math.round(x.h));
    if (x.rows !== 1 || !x.in) off += ` ${n}${JSON.stringify(x)}`;
  }
  return { h: [...seen], off };
};
await step('도구 줄', async () => {
  // PDF는 스케치의 도구줄을 쓴다(e2e-pdfplan). 사진과 캐드 도면은 위쪽의 한 줄이다.
  await P.locator('article', { hasText: '방 도면' }).click();
  await P.locator('.sheet-open').click();
  await tool(P, '재기').waitFor();
  for (const [w, h, most] of [[1280, 900, 60], [1000, 800, 60], [823, 1271, 60], [660, 900, 60], [393, 800, 110], [320, 640, 110]]) {
    await P.setViewportSize({ width: w, height: h });
    await P.waitForTimeout(120);
    const x = await bars(P);
    ok(`폭 ${w}: 도구를 바꿔도 도구 줄의 높이가 그대로다`, x.h.length === 1 && x.h[0] <= most && !x.off, `${x.h} ${x.off}`);
    await pc.shot(`m11-bar-${w}`);
  }
  await P.setViewportSize({ width: 1280, height: 820 });
  await close(P);
});

await step('읽기 모드', async () => {
  await P.locator('article', { hasText: '방 도면' }).click();
  await P.locator('.editor-top').getByRole('button', { name: '읽기 모드', exact: true }).click();
  await P.locator('.sheet-open').click();
  await tool(P, '재기').click();
  await P.waitForTimeout(500);
  const [x0, , x1, y1] = room;
  await tool(P, '길이').click();
  await P.mouse.click(x0, y1);
  await P.mouse.click(x1, y1);
  ok('읽기 모드에서도 잴 수 있지만 남기지는 않는다', await value(P) === '6,000 mm' && await P.getByRole('button', { name: '남기기' }).count() === 0 && await tool(P, '펜').count() === 0);
  await close(P);
});

if (dwg)
  await step('실제 도면', async () => {
    await open(P, '실제', 'real.dwg', readFileSync(dwg));
    await tool(P, '재기').click();
    const b = await P.locator('.board').boundingBox();
    const [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];
    await P.mouse.move(cx, cy);
    for (let i = 0; i < 5; i++) await P.mouse.wheel(0, -300);
    await P.waitForTimeout(900);
    const ms = await P.evaluate(async ([x, y]) => {
      const c = document.querySelectorAll('.board-layer')[1];
      const t = performance.now();
      for (let i = 0; i < 40; i++) c.dispatchEvent(new PointerEvent('pointermove', { clientX: x + i * 5, clientY: y + i * 3, pointerType: 'mouse', bubbles: true }));
      return (performance.now() - t) / 40;
    }, [cx, cy]);
    ok('큰 도면에서도 멈칫하지 않는다', ms < 16, `${ms}ms`);
    console.log(`     한 번 움직일 때 ${ms.toFixed(1)}ms`);
    await P.mouse.click(cx - 200, cy);
    await P.mouse.click(cx + 200, cy + 20);
    await P.mouse.move(cx + 220, cy + 120);
    await P.waitForTimeout(300);
    await pc.shot('m8-real');
    await close(P);
  });

await step('휴대폰', async () => {
  const m = await device({ ...devices['Galaxy S9+'], viewport: { width: 393, height: 800 } });
  const M = m.page;
  const touch = await m.ctx.newCDPSession(M);
  const fingers = (type, pts) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const tap = async (x, y) => { await fingers('touchStart', [[x, y]]); await fingers('touchEnd', []); await M.waitForTimeout(60); };
  await connect(M);
  await M.locator('article', { hasText: '치수 확인' }).waitFor();
  await M.getByRole('button', { name: '새 메모' }).first().click();
  await attach(M, '방.dxf', '', dxf(4));
  await M.locator('.sheet-open img').waitFor({ timeout: 20000 });
  await M.locator('.sheet-open').click();
  await tool(M, '재기').click();
  await M.waitForTimeout(700);
  await tool(M, '길이').click();
  const [x0, y0, x1, y1] = await inkBox(M);
  await tap(x0 + 10, y1 - 12);
  await tap(x1 - 12, y1 + 8);
  ok('손가락으로 대충 눌러도 끝점에 붙는다', await value(M) === '6,000 mm', await value(M));
  // 길게 눌러 돋보기로 맞춘다
  await fingers('touchStart', [[x1 - 40, y0 + 60]]);
  await M.waitForTimeout(450);
  await fingers('touchMove', [[x1 - 20, y0 + 30]]);
  await fingers('touchMove', [[x1 - 4, y0 + 6]]);
  await m.shot('m9-lens');
  await fingers('touchEnd', []);
  await M.waitForTimeout(100);
  ok('길게 눌러 옮긴 자리에 찍힌다', await value(M) === '10,000 mm', await value(M));
  await fingers('touchStart', [[200, 300]]);
  for (let i = 1; i <= 8; i++) await fingers('touchMove', [[200, 300 + i * 10]]);
  await fingers('touchEnd', []);
  await M.waitForTimeout(700);
  ok('끌면 화면만 움직인다', await value(M) === '10,000 mm');
  await m.shot('m10-phone');
});

await finish();
